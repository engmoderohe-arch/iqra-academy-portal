/**
 * CLIENT_08 — Smart-alert rules (recovered from the production system and verified
 * byte-for-byte against the migrated dataset).
 *
 * The original «التنبيهات الذكية والرقابة» board exposes seven channels:
 *   reactivated · tamper · extra · note · inactive · slow   (+ the «all» filter)
 *
 *   • reactivated / tamper — PERSISTED events (audit_flags). Recorded when a
 *     teacher action actually happened (a stopped student resumed, or a teacher
 *     moved accounted counters without the administration). See routes.js.
 *   • extra — LIVE: sessions logged this week beyond the student's weekly
 *     programme, plus the board-only «two sessions on one day» variation.
 *   • inactive — LIVE: an active student with no session for ≥ 7 days and no
 *     explanatory note.
 *   • slow — LIVE: an active student who completed fewer than their weekly
 *     programme over the last 14 days (with enough history to judge).
 *   • note — teacher observations. The original surfaced observations through the
 *     «آخر تحديثات وملاحظات المعلمين» activity feed (the hifz/achievement board),
 *     NOT as compliance warnings; the captured board carried zero advisory items
 *     and academic activity must stay separated from compliance. This module
 *     therefore never turns a teacher's general note into a violation.
 *
 * The three LIVE channels are recomputed on every read — there is no permanent
 * notification table (a resolved warning is hidden by the short-lived client
 * guard / the persisted resolution row, and reappears only if the violation
 * genuinely recurs). All labels/details/keys below are verbatim from the
 * production capture (recovery/data-private/snapshots/*).
 */
import { getWeeklyScheduleQuota, getStopKind, shiftIsoDate } from "./logic.js";

/**
 * The weekly programme size used by the 14-day «slow» rule.
 *
 * Recovered (and confirmed against the production labels): a daily programme
 * («يومي») counts as SEVEN sessions per week here — the captured label for a
 * daily student read «(6 من 14 حصة آخر أسبوعين)». The weekly «extra» rule instead
 * caps a daily programme at five (`getWeeklyScheduleQuota`), so the two rules
 * genuinely use different denominators and must not share one helper.
 */
export function slowWeeklyQuota(schedule) {
  const sc = String(schedule || "");
  if (sc.includes("يومي")) return 7;
  if (sc.includes("٥") || sc.includes("5")) return 5;
  if (sc.includes("٤") || sc.includes("4")) return 4;
  if (sc.includes("٣") || sc.includes("3")) return 3;
  if (sc.includes("حصتان") || sc.includes("٢") || sc.includes("2")) return 2;
  if (sc.includes("حصة/أسبوع") || sc.includes("حصة واحدة") || sc.includes("١") || sc.includes("1")) return 1;
  return 2;
}

/** Active = not stopped in any way and not transferred/archived. */
export function isActiveStudent(stopKind, status) {
  return (stopKind || "") === "" && (String(status || "active") || "active") === "active";
}

/**
 * The alerts the original API attached to EACH student object (`student.alerts`).
 * Ordered exactly like production: inactive, slow, then the weekly extra.
 * (The board-only same-day duplicate is deliberately NOT part of the student
 * object — production never emitted it there.)
 *
 * @param {object} s  raw curriculum row OR a camelCase student object
 * @param {object} ctx { today, weekStart, log }
 * @returns {Array<{kind:string,label:string,detail:string}>}
 */
export function studentAlerts(s, { today, weekStart, log = [] }) {
  const out = [];
  if (!today) return out;
  const stopKind = s.stopKind !== undefined ? s.stopKind : getStopKind(s);
  const status = s.status || "active";
  const note = s.note || "";
  const lastSessionDate = s.lastSessionDate !== undefined ? s.lastSessionDate : s.last_session_date;

  if (isActiveStudent(stopKind, status)) {
    // ── inactive (🔕): «a week or more passed with no sessions» ────────────────
    // Active student, a latest-session date that is ≥ 7 days old, and NO note
    // giving a reason. A non-empty note suppresses the warning (that is exactly
    // why a note-bearing sibling «ريان» was flagged «slow» but never «inactive»).
    if (lastSessionDate && lastSessionDate <= shiftIsoDate(today, -7) && !String(note).trim()) {
      out.push({
        kind: "inactive",
        label: `🔕 مرّ أسبوع فأكثر بلا حصص (آخر حصة ${lastSessionDate})`,
        detail: "طالب نشط لم تُضَف له أي حصة منذ ٧ أيام فأكثر ولا توجد ملاحظة توضّح السبب",
      });
    }
    // ── slow (🐢): fewer than the programme over the last 14 days ──────────────
    // `n` = sessions inside [today-13 .. today]; the programme needs `m = 2·quota`.
    // The warning fires when n < quota (i.e. 2n < m) AND the student has at least
    // ~10 days of recorded history (first session on/before today-10) — this is
    // what stops a student who only recently started from being flagged «slow».
    // Boundary is empirically pinned by production: today-9 → 15 false positives,
    // today-11 → 14 false negatives, today-10 → exact.
    const wq = slowWeeklyQuota(s.schedule);
    const m = wq * 2;
    const from = shiftIsoDate(today, -13);
    const n = (log || []).filter((d) => d >= from && d <= today).length;
    const first = log && log.length ? [...log].sort()[0] : null;
    if (first && first <= shiftIsoDate(today, -10) && n * 2 < m) {
      out.push({
        kind: "slow",
        label: `🐢 بطء/ضعف التزام (${n} من ${m} حصة آخر أسبوعين)`,
        detail: `أنجز ${n} حصة فقط خلال ١٤ يوماً بينما برنامجه يتطلب ${m} حصة`,
      });
    }
  }

  // ── extra (⚡): more sessions this week than the programme allows ────────────
  // Independent of the stop state (a stopped student may still carry make-ups).
  // Uses the same quota + week window as the teacher-side pre-add warning
  // (CLIENT_02 «⚠️ تنبيه قبل الإضافة»), so the two can never disagree.
  const quota = getWeeklyScheduleQuota(s.schedule);
  const wk = weekStart ? (log || []).filter((d) => d >= weekStart && d <= today).length : 0;
  if (wk > quota) {
    out.push({
      kind: "extra",
      label: `⚡ زيادة عن البرنامج (${wk} من أصل ${quota}/أسبوع)`,
      detail: `أُضيف له ${wk} حصص هذا الأسبوع بينما برنامجه «${s.schedule}»`,
    });
  }
  return out;
}

/**
 * The board-only «extra» variation: two or more sessions logged for the same
 * student on a single day within the running week. Chosen only when the weekly
 * excess did NOT already fire (the excess takes precedence, matching production).
 * Returns null when there is no such day.
 */
export function sameDayExtraAlert(log, { today, weekStart }) {
  if (!weekStart) return null;
  const byDate = new Map();
  for (const d of log || []) {
    if (d >= weekStart && d <= today) byDate.set(d, (byDate.get(d) || 0) + 1);
  }
  let best = null;
  for (const [date, n] of byDate) {
    if (n >= 2 && (!best || n > best.n || (n === best.n && date > best.date))) best = { date, n };
  }
  if (!best) return null;
  return {
    date: best.date,
    label: `⚡ أضاف +${best.n} حصص بنفس اليوم`,
    detail: `تم تسجيل ${best.n} حصص للطالب في يوم واحد (${best.date}) — يرجى التحقق`,
  };
}
