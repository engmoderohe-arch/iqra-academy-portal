/**
 * Unit tests for the business rules ported from the original frontend
 * (`recovery/original-assets/_root/app.js__v=179`).
 *
 * These tests are self-contained: they run against a throwaway SQLite database
 * in a temp directory, so they need neither the production data nor a running
 * server. Run with `npm test` (or `node --test tests/unit/`).
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

// Point the DB layer at a scratch directory BEFORE importing it.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "iqra-unit-"));
process.env.DATA_DIR = TMP;
process.env.DB_PATH = path.join(TMP, "unit.db");

let L;
before(async () => {
  const { migrate } = await import("../../server/db.js");
  migrate();
  L = await import("../../server/logic.js");
});

// ── Arabic digits & numeric parsing ─────────────────────────────────────────

test("AR_DIG converts Latin digits to Arabic-Indic", () => {
  assert.equal(L.AR_DIG(2026), "٢٠٢٦");
  assert.equal(L.AR_DIG("105 جلسة"), "١٠٥ جلسة");
});

test("parseArNum reads Arabic-Indic digits, strips separators, handles negatives", () => {
  assert.equal(L.parseArNum("٤٢٠"), 420);
  assert.equal(L.parseArNum("١٢٣٤"), 1234);
  assert.equal(L.parseArNum(""), 0);
  assert.equal(L.parseArNum(null), 0);
  assert.equal(L.parseArNum("-٥", true), -5);
  assert.equal(L.parseArNum("٥-", true), -5);
  assert.equal(L.parseArNum("-٥"), 5, "negative ignored unless allowNeg");
});

// ── Enumerations (must stay 1:1 with the original) ──────────────────────────

test("enumerations match the original exactly", () => {
  assert.deepEqual(L.SCHEDULES, ["حصة/أسبوع", "حصتان/أسبوع", "٣ حصص/أسبوع", "٤ حصص/أسبوع", "يومي"]);
  assert.equal(L.SUB_STATUSES.length, 6);
  assert.equal(L.SESSION_TYPES.length, 5);
  assert.equal(L.PUBLIC_SESSION_TYPES.length, 4, "the 40-minute type is NOT public");
  assert.ok(L.SESSION_TYPES.some((x) => x.includes("٤٠")));
  assert.ok(!L.PUBLIC_SESSION_TYPES.some((x) => x.includes("٤٠")));
});

// ── Quotas, rates, cycles ───────────────────────────────────────────────────

test("getWeeklyScheduleQuota maps every schedule preset", () => {
  assert.equal(L.getWeeklyScheduleQuota("حصة/أسبوع"), 1);
  assert.equal(L.getWeeklyScheduleQuota("حصتان/أسبوع"), 2);
  assert.equal(L.getWeeklyScheduleQuota("٣ حصص/أسبوع"), 3);
  assert.equal(L.getWeeklyScheduleQuota("٤ حصص/أسبوع"), 4);
  assert.equal(L.getWeeklyScheduleQuota("يومي"), 5);
  assert.equal(L.getWeeklyScheduleQuota(""), 2, "default quota is 2");
});

test("formatQuotaSessionsAr uses the original Arabic wording", () => {
  assert.equal(L.formatQuotaSessionsAr(1), "حصة واحدة");
  assert.equal(L.formatQuotaSessionsAr(2), "حصتين");
  assert.equal(L.formatQuotaSessionsAr(5), "5 حصص");
});

test("getSessionRate derives the JOD rate from the session type", () => {
  assert.equal(L.getSessionRate("قرآن ٤٥ دقيقة (٢.٢٥ د)"), 2.25);
  assert.equal(L.getSessionRate("قرآن ٤٠ دقيقة (٢ د)"), 2);
  assert.equal(L.getSessionRate("لغة عربية (٢.٥ د)"), 2.5);
  assert.equal(L.getSessionRate("قرآن ٣٠ دقيقة"), 1.5, "default rate");
  assert.equal(L.getSessionRate("قرآن ٣٠ دقيقة", { customRate: 3.5 }), 3.5, "per-student override wins");
});

test("the special-prepay teacher is billed at the prepay rate regardless of type", () => {
  const teacher = { id: "t_7559ee2cafb4" };
  assert.equal(L.isSpecialPrepayTeacher(teacher), true);
  assert.equal(L.isExcludedFromPayroll(teacher), true);
  assert.equal(L.getSessionRate("لغة عربية (٢.٥ د)", null, teacher), 2);
});

test("director teacher is excluded from payroll", () => {
  const d = { id: "t_47dfd461971e" };
  assert.equal(L.isDirectorTeacher(d), true);
  assert.equal(L.isExcludedFromPayroll(d), true);
  assert.equal(L.getTeacherPayBucket(d, "2026-12-19"), "special");
});

test("defaultCycleSessions rounds down to whole weekly cycles", () => {
  // daily (quota 20): 41 unpaid -> 40
  assert.equal(L.defaultCycleSessions({ unpaid: 41, schedule: "يومي" }), 40);
  // 3/week (quota 12): 11 unpaid -> 0 (not a full cycle yet)
  assert.equal(L.defaultCycleSessions({ unpaid: 11, schedule: "٣ حصص/أسبوع" }), 0);
  assert.equal(L.defaultCycleSessions({ unpaid: 0, schedule: "يومي" }), 0);
  // explicitly stopped student settles the whole outstanding balance
  assert.equal(L.defaultCycleSessions({ unpaid: 7, schedule: "يومي", subscriptionStatus: "متوقف نهائياً" }), 7);
});

test("defaultCycleSessions honours an explicit customCycle block", () => {
  // customCycle of 5: 13 unpaid -> 10 (two whole blocks); 4 unpaid -> 0
  assert.equal(L.defaultCycleSessions({ unpaid: 13, schedule: "يومي", customCycle: 5 }), 10);
  assert.equal(L.defaultCycleSessions({ unpaid: 4, schedule: "يومي", customCycle: 5 }), 0);
  assert.equal(L.defaultCycleSessions({ unpaid: 10, schedule: "يومي", customCycle: 5 }), 10);
});

// ── Dates, week start, labels ───────────────────────────────────────────────

test("Arabic day labels match the original formatting", () => {
  assert.equal(L.formatArabicDayDate("2026-12-19"), "السبت 2026/12/19");
  assert.equal(L.formatArabicDayShort("2026-12-19"), "السبت 19/12");
  assert.equal(L.formatArabicDayDate("bad"), "bad", "invalid input is echoed back");
});

test("todayLabelAr produces the original API label", () => {
  assert.equal(L.todayLabelAr(new Date("2026-12-19T09:00:00Z")), "السبت، ١٩ كانون الأول ٢٠٢٦");
});

test("getArMonthLabel renders the Arabic month name", () => {
  assert.equal(L.getArMonthLabel("2026-12"), "كانون الأول 2026");
  assert.equal(L.getArMonthLabel("2026-01"), "كانون الثاني 2026");
  assert.equal(L.getArMonthLabel(""), "الشهر الحالي");
});

test("the week starts on Saturday (Amman)", () => {
  assert.equal(L.getWeekStartSatForIso("2026-12-19"), "2026-12-19", "Saturday is its own week start");
  assert.equal(L.getWeekStartSatForIso("2026-12-20"), "2026-12-19", "Sunday belongs to the Saturday week");
  assert.equal(L.getWeekStartSatForIso("2026-12-18"), "2026-12-12", "Friday belongs to the previous Saturday week");
});

test("shiftIsoDate moves across month and year boundaries", () => {
  assert.equal(L.shiftIsoDate("2026-12-31", 1), "2027-01-01");
  assert.equal(L.shiftIsoDate("2026-01-01", -1), "2025-12-31");
  assert.equal(L.shiftIsoDate("2026-12-19", 0), "2026-12-19");
});

test("groupLogDatesWithCounts preserves duplicate session days", () => {
  const out = L.groupLogDatesWithCounts(["2026-12-01", "2026-12-01", "2026-12-03"]);
  assert.deepEqual(out, [{ date: "2026-12-01", count: 2 }, { date: "2026-12-03", count: 1 }]);
});

test("getStudentLastSessionInfo labels today's last session", () => {
  const today = L.getStudentLastSessionInfo({ log: ["2026-12-19"] }, "2026-12-19");
  assert.equal(today.isToday, true);
  assert.ok(today.text.includes("اليوم"));
  const older = L.getStudentLastSessionInfo({ log: ["2026-12-01"] }, "2026-12-19");
  assert.equal(older.isToday, false);
  assert.ok(older.text.includes("الثلاثاء 2026/12/01"));
});

test("getStudentLastSessionInfo wording matches the original app verbatim", () => {
  // Guards the «أُضيفت» spelling and the two no-date variants (app.js:1103/1111).
  const none = L.getStudentLastSessionInfo({ log: [], lastSessionDate: null, total: 0, unpaid: 0 }, "2026-12-19");
  assert.equal(none.text, "آخر حصة أُضيفت: لم تُضف حصص بعد");
  const priorBalance = L.getStudentLastSessionInfo({ log: [], lastSessionDate: null, total: 0, unpaid: 3 }, "2026-12-19");
  assert.equal(priorBalance.text, "آخر حصة أُضيفت: غير مسجّل بالتاريخ بعد (من الرصيد السابق)");
});

// ── Stop/status classification and ordering ─────────────────────────────────

test("getStopKind distinguishes temporary from final stops", () => {
  assert.equal(L.getStopKind({ subscriptionStatus: "متوقف مؤقتاً" }), "temp");
  assert.equal(L.getStopKind({ subscriptionStatus: "مجمّد" }), "temp");
  assert.equal(L.getStopKind({ subscriptionStatus: "متوقف", note: "سافر للعمرة أسبوع" }), "temp");
  assert.equal(L.getStopKind({ subscriptionStatus: "متوقف", note: "ترك الأكاديمية" }), "full");
  assert.equal(L.getStopKind({ subscriptionStatus: "نشط" }), "");
  assert.equal(L.getStopKind({ subscriptionStatus: "متوقف" }), "full", "a bare stop with no note is final");
});

test("isStoppedStu / isTempStoppedStu classify without crossing over", () => {
  const temp = { subscriptionStatus: "متوقف مؤقتاً" };
  const full = { subscriptionStatus: "متوقف" };
  assert.equal(L.isStoppedStu(temp), false);
  assert.equal(L.isTempStoppedStu(temp), true);
  assert.equal(L.isStoppedStu(full), true);
  assert.equal(L.isTempStoppedStu(full), false);
});

test("getTeacherCommitmentInfo tiers on the 7-day red boundary", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  const daysAgo = (n) => new Date(now - n * 86400000).toISOString();
  assert.equal(L.getTeacherCommitmentInfo({ lastVisitedAt: daysAgo(0), todaySessions: 1 }, now).tier, "active");
  assert.equal(L.getTeacherCommitmentInfo({ lastVisitedAt: daysAgo(2) }, now).tier, "grey");
  assert.equal(L.getTeacherCommitmentInfo({ lastVisitedAt: daysAgo(6) }, now).tier, "grey", "6 days is still grey");
  assert.equal(L.getTeacherCommitmentInfo({ lastVisitedAt: daysAgo(7) }, now).tier, "red", "7 days flips to red");
  assert.equal(L.getTeacherCommitmentInfo({}, now).tier, "red", "never visited is red");
});

test("sortStudentsForView is stable and puts stopped students last", () => {
  const a = { name: "نشط ١" };
  const b = { name: "متوقف نهائياً", subscriptionStatus: "متوقف نهائياً" };
  const c = { name: "نشط ٢" };
  const d = { name: "مؤقت", subscriptionStatus: "مجمّد" };
  const out = L.sortStudentsForView([b, a, d, c]).map((s) => s.name);
  assert.deepEqual(out, ["نشط ١", "نشط ٢", "مؤقت", "متوقف نهائياً"]);
});

// ── Pay buckets & payroll roll-up ───────────────────────────────────────────

test("getTeacherPayBucket follows paid/ready/not_ready", () => {
  assert.equal(L.getTeacherPayBucket({ lastPaidMonth: "2026-12" }, "2026-12-19"), "paid");
  assert.equal(L.getTeacherPayBucket({ payoutReady: true }, "2026-12-19"), "ready");
  assert.equal(L.getTeacherPayBucket({}, "2026-12-19"), "not_ready");
  assert.equal(L.getTeacherPayBucket({ lastPaidMonth: "2026-11" }, "2026-12-19"), "not_ready", "previous month does not count");
});

test("recomputeTeacherTotals sums per-student counters and balances", () => {
  const t = {
    students: [
      { paid: 10, unpaid: 3, todayCount: 1, log: ["2026-12-19"] },
      { paid: 2, unpaid: 4, todayCount: 0, log: ["2026-12-18", "2026-12-19"] },
    ],
  };
  L.recomputeTeacherTotals(t, { today: "2026-12-19", weekStart: "2026-12-19" });
  assert.equal(t.todaySessions, 1);
  assert.equal(t.weekSessions, 2, "only 2026-12-19 falls inside the Saturday week");
  assert.equal(t.totalPaid, 12);
  assert.equal(t.totalUnpaid, 7);
  assert.equal(t.studentCount, 2);
});

// ── Payout windows ──────────────────────────────────────────────────────────

test("payout windows are gender-specific and December locks the female window", () => {
  const w = L.computePayoutWindows("2026-12-19");
  assert.equal(w.male.decFemalePreLaunch, false);
  assert.deepEqual(w.male.windowDays, [27, 28, 29]);
  assert.equal(w.male.isDateInWindow, false, "19 Dec is not inside 27-29");
  // Recovered from the LIVE production capture (2026-12-19): the window is still
  // upcoming this month, so `nextWindow*` is THIS month — not the following one.
  assert.equal(w.male.nextWindowMonth, "2026-12", "nextWindowMonth = the next SUBMITTABLE window (still December)");
  assert.deepEqual(w.male.windowDates, ["2026-12-27", "2026-12-28", "2026-12-29"]);
  assert.equal(w.male.isWindowClosedThisMonth, false);
  assert.equal(w.male.state, "upcoming");
  // Date labels use the SERVER's Arabic-Indic D/M format (not the frontend helper).
  assert.deepEqual(w.male.windowDateLabelsAr, ["الأحد ٢٧/١٢", "الإثنين ٢٨/١٢", "الثلاثاء ٢٩/١٢"]);
  assert.equal(w.male.firstDateFullLabelAr, "الأحد ٢٧/١٢/٢٠٢٦");
  assert.equal(w.male.opensAtLabelAr, "الأحد ٢٧/١٢/٢٠٢٦ الساعة ١٢:٠٠ صباحاً");
  assert.equal(w.male.endsAtLabelAr, "الثلاثاء ٢٩/١٢/٢٠٢٦ الساعة ١١:٥٩ مساءً");
  assert.deepEqual(w.female.windowDays, [13, 14, 15]);
  assert.equal(w.female.decFemalePreLaunch, true, "December 2026 is the female pre-launch month");
  assert.equal(w.female.canSubmitWindow, false);
  // Female pre-launch: the whole window shifts to January (27-29 male logic N/A).
  assert.deepEqual(w.female.windowDates, ["2027-01-13", "2027-01-14", "2027-01-15"]);
  assert.equal(w.female.nextWindowMonth, "2027-01");
  assert.equal(w.female.isWindowClosedThisMonth, false, "pre-launch is not a 'closed' month");
  assert.deepEqual(w.female.windowDateLabelsAr, ["الأربعاء ١٣/١", "الخميس ١٤/١", "الجمعة ١٥/١"]);
});

// ── KPI bands (calibrated composite: bands/labels are exact) ────────────────

test("KPI star bands and labels match the original exactly", async () => {
  const { KPI_STARS } = await import("../../server/serializers.js");
  assert.deepEqual(KPI_STARS, [
    { min: 90, stars: 5, label: "متميز جداً" },
    { min: 76, stars: 4, label: "متميز" },
    { min: 60, stars: 3, label: "جيد جداً" },
    { min: 42, stars: 2, label: "بحاجة لمتابعة" },
    { min: 0, stars: 1, label: "منخفض" },
  ]);
  const band = (s) => KPI_STARS.find((b) => s >= b.min);
  assert.equal(band(90).label, "متميز جداً");
  assert.equal(band(89).label, "متميز");
  assert.equal(band(76).label, "متميز");
  assert.equal(band(60).label, "جيد جداً");
  assert.equal(band(59).label, "بحاجة لمتابعة");
  assert.equal(band(42).label, "بحاجة لمتابعة");
  assert.equal(band(41).label, "منخفض");
});

test("computeKpi treats a teacher with no active students as new", async () => {
  const { computeKpi } = await import("../../server/serializers.js");
  const k = computeKpi({ id: "t" }, [], { today: "2026-12-19" });
  assert.equal(k.isNew, true);
  assert.equal(k.score, null);
  assert.equal(k.label, "جديد");
});

test("computeKpi scores a fully-active, settled teacher at the top band", async () => {
  const { computeKpi } = await import("../../server/serializers.js");
  const students = [{
    subscriptionStatus: "نشط", schedule: "يومي",
    log: Array.from({ length: 40 }, () => "2026-12-19"),
    hifz: { traits: ["t"], milestones: ["m"] },
  }];
  const k = computeKpi({ id: "t" }, students, {
    today: "2026-12-19",
    settlements: [{ date: "2026-12-10" }],
  });
  assert.equal(k.isNew, false);
  assert.equal(k.breakdown.settlement, 10, "settled this month");
  assert.ok(k.score >= 90, `expected top band, got ${k.score}`);
  assert.equal(k.label, "متميز جداً");
  assert.equal(k.stars, 5);
});

// ── D3: KPI strategy registry (isolated, opt-in unverified alternative) ──────
test("KPI strategy defaults to calibrated-162 and is the only freely selectable one", async () => {
  const K = await import("../../server/kpi.js");
  delete process.env.KPI_STRATEGY;
  delete process.env.KPI_UNVERIFIED_ACK;
  assert.equal(K.resolveKpiStrategy(), "calibrated-162");
  assert.equal(K.KPI_STRATEGIES["calibrated-162"].verified, true);
  assert.equal(K.KPI_STRATEGIES["evidence-published"].verified, false);
});

test("unverified KPI strategy stays disabled without explicit acknowledgement", async () => {
  const K = await import("../../server/kpi.js");
  const students = [{
    subscriptionStatus: "نشط", schedule: "يومي",
    log: Array.from({ length: 40 }, () => "2026-12-19"),
    hifz: { traits: ["t"], milestones: ["m"], updatedAt: "2026-12-05T00:00:00Z" },
  }];
  const args = { today: "2026-12-19", settlements: [{ date: "2026-12-10" }] };
  const asDefault = K.computeKpi({ id: "t" }, students, args);

  process.env.KPI_STRATEGY = "evidence-published";
  delete process.env.KPI_UNVERIFIED_ACK;
  const blocked = K.computeKpi({ id: "t" }, students, args);
  assert.deepEqual(blocked.breakdown, asDefault.breakdown, "unverified strategy must fall back to default");
  assert.equal(blocked.strategy, undefined, "no strategy key on the default path");

  process.env.KPI_UNVERIFIED_ACK = "1";
  const enabled = K.computeKpi({ id: "t" }, students, args);
  assert.equal(enabled.strategy, "evidence-published");
  assert.equal(enabled.strategyVerified, false);
  assert.equal(enabled.breakdown.achievements, 45, "updated-fraction candidate → 45");
  assert.equal(enabled.breakdown.settlement, 10);
  assert.equal(enabled.breakdown.logging, 20);
  assert.equal(enabled.breakdown.schedule, 20);
  assert.equal(enabled.score, enabled.breakdown.logging + enabled.breakdown.schedule + enabled.breakdown.achievements + enabled.breakdown.settlement);

  delete process.env.KPI_STRATEGY;
  delete process.env.KPI_UNVERIFIED_ACK;
});

test("recovered-evidence-v1 (unverified) exposes the independent-recovery candidate only when acked", async () => {
  const K = await import("../../server/kpi.js");
  assert.equal(K.KPI_STRATEGIES["recovered-evidence-v1"].verified, false);

  // 4 active students, exactly 1 updated this month → achievements = ceil(45·1/4) = 12,
  // which distinguishes the recovered "monthly update" term from a simple round().
  const mk = (updated) => ({
    subscriptionStatus: "نشط", schedule: "حصة/أسبوع",
    log: ["2026-12-19"],
    hifz: updated ? { traits: ["t"], updatedAt: "2026-12-05T00:00:00Z" } : {},
  });
  const students = [mk(true), mk(false), mk(false), mk(false)];
  const args = { today: "2026-12-19", settlements: [{ date: "2026-12-10" }] };

  process.env.KPI_STRATEGY = "recovered-evidence-v1";
  delete process.env.KPI_UNVERIFIED_ACK;
  const blocked = K.computeKpi({ id: "t" }, students, args);
  assert.equal(blocked.strategy, undefined, "must fall back to the default without acknowledgement");

  process.env.KPI_UNVERIFIED_ACK = "1";
  const k = K.computeKpi({ id: "t" }, students, args);
  assert.equal(k.strategy, "recovered-evidence-v1");
  assert.equal(k.strategyVerified, false);
  assert.equal(k.breakdown.achievements, 12, "ceil(45 · 1/4) monthly-update term");
  assert.equal(k.breakdown.settlement, 10);
  assert.equal(k.score, k.breakdown.logging + k.breakdown.schedule + k.breakdown.achievements + k.breakdown.settlement);

  delete process.env.KPI_STRATEGY;
  delete process.env.KPI_UNVERIFIED_ACK;
});

test("default KPI output shape is unchanged (no strategy key, same keys)", async () => {
  const { computeKpi } = await import("../../server/serializers.js");
  const k = computeKpi({ id: "t" }, [], { today: "2026-12-19" });
  assert.deepEqual(Object.keys(k).sort(), ["activeStudents", "breakdown", "cycleLabel", "cycleNote", "isNew", "label", "monthKey", "score", "stars", "tier", "weights", "weightsVer"].sort());
});
