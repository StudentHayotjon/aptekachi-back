import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.client";
import { AppError } from "../utils/app-error.util";
import { MedicationReportQueryDto, MedicationReportResponse } from "../dtos/report.dto";
import { ageAt, buildReportSections, buildReportSlots, listDayKeys, parseDayKey, toDayKey } from "../utils/report-statistics.util";
import { FamilyService } from "./family.service";

interface ReportSubject {
    owner: Prisma.MedicationScheduleWhereInput;
    fullName: string;
    age: number | null;
}

// Hisobot faqat bitta odam uchun tuziladi (DoseService.list esa barcha ruxsat etilganlarni aralashtiradi).
// Ruxsat qoidalari DoseService.isReadable bilan bir xil: o'zi, o'z oila a'zosi yoki ulangan akkaunt.
const resolveSubject = async (requesterId: string, query: MedicationReportQueryDto, now: Date): Promise<ReportSubject> => {
    if (query.familyMemberId) {
        const familyMemberIds = await FamilyService.resolveFamilyMemberIds(requesterId);
        const member = familyMemberIds.includes(query.familyMemberId)
            ? await prisma.familyMember.findUnique({ where: { id: query.familyMemberId } })
            : null;
        if (!member) {
            throw new AppError(404, "Oila a'zosi topilmadi");
        }
        return { owner: { familyMemberId: member.id }, fullName: member.fullName, age: ageAt(member.birthDate, now) };
    }

    const subjectId = query.subjectId ?? requesterId;
    if (subjectId !== requesterId) {
        const linkedSubjectIds = await FamilyService.resolveLinkedSubjectIds(requesterId);
        if (!linkedSubjectIds.includes(subjectId)) {
            throw new AppError(404, "Foydalanuvchi topilmadi");
        }
    }
    const user = await prisma.user.findUnique({ where: { id: subjectId }, select: { id: true, fullName: true } });
    if (!user) {
        throw new AppError(404, "Foydalanuvchi topilmadi");
    }
    // User modelida tug'ilgan sana saqlanmaydi — yosh o'ylab topilmaydi
    return { owner: { patientId: user.id }, fullName: user.fullName, age: null };
};

export class ReportService {
    // PDF mobil ilovada yaratiladi; server faqat hisoblangan ma'lumotni qaytaradi va hech narsani saqlamaydi
    public static async medication(requesterId: string, query: MedicationReportQueryDto): Promise<MedicationReportResponse> {
        const now = new Date();
        if (query.to > toDayKey(now)) {
            throw new AppError(400, "Kelajakdagi sanani tanlab bo'lmaydi");
        }

        const subject = await resolveSubject(requesterId, query, now);
        const rangeStart = parseDayKey(query.from);
        const rangeEnd = parseDayKey(query.to);
        rangeEnd.setDate(rangeEnd.getDate() + 1);
        const inRange = { gte: rangeStart, lt: rangeEnd };

        const schedules = await prisma.medicationSchedule.findMany({
            where: {
                AND: [
                    subject.owner,
                    {
                        OR: [
                            { startDate: { lt: rangeEnd }, OR: [{ endDate: null }, { endDate: { gte: rangeStart } }] },
                            { doseEvents: { some: { scheduledAt: inRange } } }
                        ]
                    }
                ]
            },
            select: {
                id: true,
                drugName: true,
                dosageNote: true,
                scheduleTimes: true,
                startDate: true,
                endDate: true,
                isActive: true,
                createdAt: true
            }
        });

        const events = schedules.length
            ? await prisma.doseEvent.findMany({
                  where: { scheduleId: { in: schedules.map((schedule) => schedule.id) }, scheduledAt: inRange },
                  select: { scheduleId: true, scheduledAt: true, status: true, confirmedAt: true }
              })
            : [];

        const slots = buildReportSlots(schedules, events, query.from, query.to, now);

        return {
            reportId: `APT-${query.from.replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`,
            generatedAt: now,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            period: { from: query.from, to: query.to, days: listDayKeys(query.from, query.to).length },
            patient: { fullName: subject.fullName, age: subject.age },
            ...buildReportSections(slots, query.from, query.to)
        };
    }
}
