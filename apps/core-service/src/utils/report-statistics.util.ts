import { DoseStatus } from "@prisma/client";
import {
    ReportCalendarRow,
    ReportCounts,
    ReportDailyRow,
    ReportDoseStatus,
    ReportDrugRow,
    ReportLogEntry
} from "../dtos/report.dto";

// Hisobot statistikasi — bazaga tegmaydigan sof funksiyalar (unit testlar shu faylni tekshiradi).
// Barcha kun/soat chegaralari server lokal vaqti (TZ) bo'yicha — dose-scheduler.job.ts va
// DoseService.setScheduleDayStatus ham dozalarni shu vaqtda yaratadi.

export interface ReportScheduleInput {
    id: string;
    drugName: string;
    dosageNote: string | null;
    scheduleTimes: string[];
    startDate: Date;
    endDate: Date | null;
    isActive: boolean;
    createdAt: Date;
}

export interface ReportEventInput {
    scheduleId: string;
    scheduledAt: Date;
    status: DoseStatus;
    confirmedAt: Date | null;
}

export interface ReportSlot {
    scheduleId: string;
    drugName: string;
    dosageNote: string | null;
    scheduledAt: Date;
    recordedAt: Date | null;
    status: ReportDoseStatus;
}

export interface ReportSections {
    summary: ReportCounts;
    byDrug: ReportDrugRow[];
    daily: ReportDailyRow[];
    calendar: ReportCalendarRow[];
    log: ReportLogEntry[];
}

const pad = (n: number): string => n.toString().padStart(2, "0");

export const toDayKey = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const toTimeKey = (date: Date): string => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

export const parseDayKey = (key: string): Date => {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day);
};

export const listDayKeys = (from: string, to: string): string[] => {
    const days: string[] = [];
    const cursor = parseDayKey(from);
    const last = parseDayKey(to);
    while (cursor <= last) {
        days.push(toDayKey(cursor));
        cursor.setDate(cursor.getDate() + 1);
    }
    return days;
};

// Bazadagi hodisalar va jadvaldan kutilgan vaqt-slotlarni birlashtiradi. Hodisa faqat cron ishlagan
// kunlari yaratiladi (bepul hostingda server uxlab qolishi mumkin), shuning uchun faol jadvalning
// hodisasi yo'q o'tgan sloti ham "belgilanmagan" sifatida hisobga olinadi. Jadval yaratilishidan
// oldingi slotlar qo'shilmaydi — foydalanuvchi ularni belgilay olmas edi.
export const buildReportSlots = (
    schedules: ReportScheduleInput[],
    events: ReportEventInput[],
    from: string,
    to: string,
    now: Date
): ReportSlot[] => {
    const rangeStart = parseDayKey(from);
    const rangeEnd = parseDayKey(to);
    rangeEnd.setDate(rangeEnd.getDate() + 1);
    const inRange = (date: Date): boolean => date >= rangeStart && date < rangeEnd;

    const scheduleById = new Map(schedules.map((schedule) => [schedule.id, schedule]));
    const slotKey = (scheduleId: string, scheduledAt: Date): string => `${scheduleId}|${scheduledAt.getTime()}`;
    const slots = new Map<string, ReportSlot>();

    for (const event of events) {
        const schedule = scheduleById.get(event.scheduleId);
        if (!schedule || !inRange(event.scheduledAt)) {
            continue;
        }
        let status: ReportDoseStatus;
        if (event.status === DoseStatus.TAKEN || event.status === DoseStatus.SKIPPED) {
            status = event.status;
        } else {
            status = event.scheduledAt <= now ? "UNMARKED" : "PENDING";
        }
        slots.set(slotKey(event.scheduleId, event.scheduledAt), {
            scheduleId: schedule.id,
            drugName: schedule.drugName,
            dosageNote: schedule.dosageNote,
            scheduledAt: event.scheduledAt,
            recordedAt: status === "TAKEN" || status === "SKIPPED" ? event.confirmedAt : null,
            status
        });
    }

    const days = listDayKeys(from, to);
    for (const schedule of schedules) {
        // Nofaol jadval qachon to'xtatilgani saqlanmaydi — uning faqat mavjud hodisalari olinadi
        if (!schedule.isActive) {
            continue;
        }
        const lastDay = schedule.endDate ? toDayKey(schedule.endDate) : null;
        for (const day of days) {
            if (lastDay !== null && day > lastDay) {
                break;
            }
            const date = parseDayKey(day);
            for (const time of schedule.scheduleTimes) {
                const [hours, minutes] = time.split(":").map(Number);
                const scheduledAt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes, 0, 0);
                if (scheduledAt < schedule.startDate || scheduledAt < schedule.createdAt) {
                    continue;
                }
                const key = slotKey(schedule.id, scheduledAt);
                if (slots.has(key)) {
                    continue;
                }
                slots.set(key, {
                    scheduleId: schedule.id,
                    drugName: schedule.drugName,
                    dosageNote: schedule.dosageNote,
                    scheduledAt,
                    recordedAt: null,
                    status: scheduledAt <= now ? "UNMARKED" : "PENDING"
                });
            }
        }
    }

    return [...slots.values()].sort(
        (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime() || a.drugName.localeCompare(b.drugName)
    );
};

// Qabul intizomi = qabul qilingan / vaqti kelgan rejalashtirilgan dozalar × 100. Vaqti kelmagan (PENDING)
// dozalar maxrajga kirmaydi; oldindan belgilangan (TAKEN/SKIPPED) bo'lsa — kiradi, chunki qayd mavjud.
export const countSlots = (slots: ReportSlot[]): ReportCounts => {
    const counts = { taken: 0, skipped: 0, unmarked: 0, pending: 0 };
    for (const slot of slots) {
        if (slot.status === "TAKEN") counts.taken++;
        else if (slot.status === "SKIPPED") counts.skipped++;
        else if (slot.status === "UNMARKED") counts.unmarked++;
        else counts.pending++;
    }
    const planned = counts.taken + counts.skipped + counts.unmarked;
    return {
        planned,
        ...counts,
        adherencePercent: planned === 0 ? null : Math.round((counts.taken / planned) * 1000) / 10
    };
};

const groupBy = <K>(slots: ReportSlot[], keyOf: (slot: ReportSlot) => K): Map<K, ReportSlot[]> => {
    const groups = new Map<K, ReportSlot[]>();
    for (const slot of slots) {
        const key = keyOf(slot);
        const group = groups.get(key);
        if (group) group.push(slot);
        else groups.set(key, [slot]);
    }
    return groups;
};

const drugKey = (slot: ReportSlot): string => `${slot.drugName}\u0000${slot.dosageNote ?? ""}`;

export const buildReportSections = (slots: ReportSlot[], from: string, to: string): ReportSections => {
    const byDrug = [...groupBy(slots, drugKey).values()]
        .map((group) => ({ drugName: group[0].drugName, dosageNote: group[0].dosageNote, ...countSlots(group) }))
        .sort((a, b) => a.drugName.localeCompare(b.drugName));

    const slotsByDay = groupBy(slots, (slot) => toDayKey(slot.scheduledAt));
    const daily = listDayKeys(from, to).map((date) => ({ date, ...countSlots(slotsByDay.get(date) ?? []) }));

    const calendar = [...groupBy(slots, (slot) => `${drugKey(slot)}\u0000${toTimeKey(slot.scheduledAt)}`).values()]
        .map((group) => ({
            drugName: group[0].drugName,
            dosageNote: group[0].dosageNote,
            time: toTimeKey(group[0].scheduledAt),
            cells: Object.fromEntries(group.map((slot) => [toDayKey(slot.scheduledAt), slot.status]))
        }))
        .sort((a, b) => a.drugName.localeCompare(b.drugName) || a.time.localeCompare(b.time));

    const log = slots.map((slot) => ({
        date: toDayKey(slot.scheduledAt),
        drugName: slot.drugName,
        dosageNote: slot.dosageNote,
        scheduledTime: toTimeKey(slot.scheduledAt),
        recordedTime: slot.recordedAt ? toTimeKey(slot.recordedAt) : null,
        scheduledAt: slot.scheduledAt,
        recordedAt: slot.recordedAt,
        status: slot.status
    }));

    return { summary: countSlots(slots), byDrug, daily, calendar, log };
};

// To'liq yillar; tug'ilgan sana noma'lum bo'lsa null (PDF'da ko'rsatilmaydi)
export const ageAt = (birthDate: Date | null, at: Date): number | null => {
    if (!birthDate) {
        return null;
    }
    let age = at.getFullYear() - birthDate.getFullYear();
    const beforeBirthday =
        at.getMonth() < birthDate.getMonth() || (at.getMonth() === birthDate.getMonth() && at.getDate() < birthDate.getDate());
    if (beforeBirthday) age--;
    return age >= 0 ? age : null;
};
