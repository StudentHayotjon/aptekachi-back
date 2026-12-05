import { z } from "zod";

const MAX_RANGE_DAYS = 366;
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Sana YYYY-MM-DD formatida bo'lishi kerak");

// Davr server lokal vaqti (TZ) bo'yicha butun kunlar: from kunining 00:00 dan to kunining 23:59:59 gacha.
// familyMemberId (akkauntsiz oila a'zosi) yoki subjectId (faqat-ko'rish uchun ulangan akkaunt) berilmasa —
// hisobot so'rovchining o'zi uchun tuziladi.
export const medicationReportQuerySchema = z
    .object({
        from: dateKey,
        to: dateKey,
        familyMemberId: z.string().uuid().optional(),
        subjectId: z.string().uuid().optional()
    })
    .refine((query) => !(query.familyMemberId && query.subjectId), {
        message: "familyMemberId va subjectId bir vaqtda berilmaydi"
    })
    .refine((query) => query.from <= query.to, {
        message: "Boshlanish sanasi tugash sanasidan keyin bo'lmasligi kerak"
    })
    .refine((query) => (Date.parse(query.to) - Date.parse(query.from)) / 86_400_000 < MAX_RANGE_DAYS, {
        message: `Hisobot davri ${MAX_RANGE_DAYS} kundan oshmasligi kerak`
    });

export type MedicationReportQueryDto = z.infer<typeof medicationReportQuerySchema>;

// PENDING — vaqti hali kelmagan; UNMARKED — vaqti o'tgan, lekin hech narsa belgilanmagan
// (bazada PENDING yoki umuman hodisa yaratilmagan). UNMARKED o'tkazib yuborilgan deb hisoblanmaydi.
export type ReportDoseStatus = "TAKEN" | "SKIPPED" | "UNMARKED" | "PENDING";

export interface ReportCounts {
    planned: number; // vaqti kelgan (yoki oldindan belgilangan) dozalar — foiz maxraji
    taken: number;
    skipped: number;
    unmarked: number;
    pending: number; // vaqti hali kelmagan, hisob-kitobga kirmaydi
    adherencePercent: number | null; // planned = 0 bo'lsa null — "Ma'lumot mavjud emas"
}

export interface ReportDrugRow extends ReportCounts {
    drugName: string;
    dosageNote: string | null;
}

export interface ReportDailyRow extends ReportCounts {
    date: string; // YYYY-MM-DD
}

export interface ReportCalendarRow {
    drugName: string;
    dosageNote: string | null;
    time: string; // HH:mm
    cells: Record<string, ReportDoseStatus>; // kalit — YYYY-MM-DD; shu kunda doza bo'lmasa kalit yo'q
}

export interface ReportLogEntry {
    date: string; // YYYY-MM-DD
    drugName: string;
    dosageNote: string | null;
    scheduledTime: string; // HH:mm
    recordedTime: string | null; // HH:mm — ilovada belgilangan vaqt, haqiqiy ichish vaqti emas
    scheduledAt: Date;
    recordedAt: Date | null;
    status: ReportDoseStatus;
}

export interface MedicationReportResponse {
    reportId: string; // saqlanmaydi — faqat PDF'da ko'rsatish uchun
    generatedAt: Date;
    timezone: string;
    period: { from: string; to: string; days: number };
    patient: { fullName: string; age: number | null };
    summary: ReportCounts;
    byDrug: ReportDrugRow[];
    daily: ReportDailyRow[];
    calendar: ReportCalendarRow[];
    log: ReportLogEntry[];
}
