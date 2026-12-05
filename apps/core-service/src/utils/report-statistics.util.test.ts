import { test } from "node:test";
import assert from "node:assert/strict";
import { DoseStatus } from "@prisma/client";
import {
    ageAt,
    buildReportSections,
    buildReportSlots,
    countSlots,
    listDayKeys,
    ReportEventInput,
    ReportScheduleInput
} from "./report-statistics.util";

// Barcha sanalar lokal vaqtda — util ham server lokal vaqti bilan ishlaydi
const at = (day: string, time: string): Date => {
    const [y, m, d] = day.split("-").map(Number);
    const [hh, mm] = time.split(":").map(Number);
    return new Date(y, m - 1, d, hh, mm);
};

const schedule = (overrides: Partial<ReportScheduleInput> = {}): ReportScheduleInput => ({
    id: "s1",
    drugName: "Dori A",
    dosageNote: "1 tabletka",
    scheduleTimes: ["20:00"],
    startDate: at("2026-11-01", "00:00"),
    endDate: null,
    isActive: true,
    createdAt: at("2026-11-01", "00:00"),
    ...overrides
});

const event = (scheduleId: string, day: string, time: string, status: DoseStatus, confirmed?: string): ReportEventInput => ({
    scheduleId,
    scheduledAt: at(day, time),
    status,
    confirmedAt: confirmed ? at(day, confirmed) : null
});

const days = listDayKeys("2026-11-28", "2026-12-04");

test("namuna PDF: 14 dozadan 12 tasi qabul qilingan — 85,7%", () => {
    const a = schedule({ id: "a" });
    const b = schedule({ id: "b", drugName: "Dori B", dosageNote: "1 kapsula", scheduleTimes: ["09:00"] });
    const events = [
        ...days.map((day) => event("a", day, "20:00", day === "2026-12-01" ? DoseStatus.SKIPPED : DoseStatus.TAKEN, "20:08")),
        ...days.filter((day) => day !== "2026-11-30").map((day) => event("b", day, "09:00", DoseStatus.TAKEN, "09:05"))
    ];
    const slots = buildReportSlots([a, b], events, "2026-11-28", "2026-12-04", at("2026-12-05", "10:00"));
    const report = buildReportSections(slots, "2026-11-28", "2026-12-04");

    assert.deepEqual(report.summary, { planned: 14, taken: 12, skipped: 1, unmarked: 1, pending: 0, adherencePercent: 85.7 });
    assert.deepEqual(
        report.byDrug.map((row) => [row.drugName, row.planned, row.taken, row.skipped, row.unmarked, row.adherencePercent]),
        [
            ["Dori A", 7, 6, 1, 0, 85.7],
            ["Dori B", 7, 6, 0, 1, 85.7]
        ]
    );
    assert.equal(report.daily.length, 7);
    assert.deepEqual(report.daily.find((row) => row.date === "2026-11-30")?.taken, 1);
    assert.equal(report.calendar.find((row) => row.drugName === "Dori B")?.cells["2026-11-30"], "UNMARKED");
    assert.equal(report.log.length, 14);
    assert.equal(report.log[0].scheduledTime, "09:00");
    assert.equal(report.log[0].recordedTime, "09:05");
});

test("belgilanmagan doza o'tkazib yuborilgan deb hisoblanmaydi", () => {
    const slots = buildReportSlots([schedule()], [event("s1", "2026-11-28", "20:00", DoseStatus.PENDING)], "2026-11-28", "2026-11-28", at("2026-11-29", "08:00"));
    const counts = countSlots(slots);
    assert.equal(counts.unmarked, 1);
    assert.equal(counts.skipped, 0);
    assert.equal(counts.adherencePercent, 0);
});

test("vaqti kelmagan dozalar foizga kirmaydi", () => {
    const s = schedule({ scheduleTimes: ["08:00", "20:00"] });
    const slots = buildReportSlots([s], [event("s1", "2026-12-04", "08:00", DoseStatus.TAKEN, "08:10")], "2026-12-04", "2026-12-04", at("2026-12-04", "12:00"));
    const counts = countSlots(slots);
    assert.equal(counts.planned, 1);
    assert.equal(counts.pending, 1);
    assert.equal(counts.adherencePercent, 100);
});

test("oldindan belgilangan bugungi doza hisobga olinadi", () => {
    const slots = buildReportSlots([schedule()], [event("s1", "2026-12-04", "20:00", DoseStatus.TAKEN, "08:00")], "2026-12-04", "2026-12-04", at("2026-12-04", "09:00"));
    assert.deepEqual(countSlots(slots), { planned: 1, taken: 1, skipped: 0, unmarked: 0, pending: 0, adherencePercent: 100 });
});

test("rejalashtirilgan doza bo'lmasa foiz null", () => {
    const report = buildReportSections([], "2026-11-01", "2026-11-07");
    assert.equal(report.summary.adherencePercent, null);
    assert.equal(report.summary.planned, 0);
    assert.equal(report.daily.length, 7);
    assert.equal(report.daily[0].adherencePercent, null);
});

test("hodisa yaratilmagan o'tgan slot belgilanmagan sifatida qo'shiladi", () => {
    const slots = buildReportSlots([schedule()], [], "2026-11-28", "2026-11-30", at("2026-12-01", "08:00"));
    assert.equal(slots.length, 3);
    assert.ok(slots.every((slot) => slot.status === "UNMARKED"));
});

test("jadval yaratilishidan oldingi va tugaganidan keyingi slotlar qo'shilmaydi", () => {
    const s = schedule({ createdAt: at("2026-11-29", "21:00"), endDate: at("2026-12-01", "00:00") });
    const slots = buildReportSlots([s], [], "2026-11-28", "2026-12-04", at("2026-12-05", "08:00"));
    assert.deepEqual(
        slots.map((slot) => slot.scheduledAt.getDate()),
        [30, 1]
    );
});

test("nofaol jadvaldan faqat mavjud hodisalar olinadi", () => {
    const s = schedule({ isActive: false });
    const slots = buildReportSlots([s], [event("s1", "2026-11-28", "20:00", DoseStatus.TAKEN, "20:01")], "2026-11-28", "2026-11-30", at("2026-12-01", "08:00"));
    assert.equal(slots.length, 1);
    assert.equal(slots[0].status, "TAKEN");
});

test("davrdan tashqaridagi hodisalar kiritilmaydi", () => {
    const s = schedule({ isActive: false });
    const slots = buildReportSlots([s], [event("s1", "2026-11-27", "20:00", DoseStatus.TAKEN)], "2026-11-28", "2026-11-30", at("2026-12-01", "08:00"));
    assert.equal(slots.length, 0);
});

test("yosh to'liq yillarda hisoblanadi", () => {
    assert.equal(ageAt(new Date(2000, 11, 10), new Date(2026, 11, 5)), 25);
    assert.equal(ageAt(new Date(2000, 11, 5), new Date(2026, 11, 5)), 26);
    assert.equal(ageAt(null, new Date()), null);
});
