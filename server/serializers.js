/**
 * Repository + serialisers: read from the normalised SQLite schema and rebuild the
 * EXACT JSON shapes the original backend returned (verified against captured
 * production responses in recovery/har-private/*).
 */
import { one, all, run, parseJson } from "./db.js";
import {
  AR_DIG, getStopKind, isStoppedStu, getWeeklyScheduleQuota, getSessionRate,
  recomputeTeacherTotals, isExcludedFromPayroll, isDirectorTeacher, isSpecialPrepayTeacher,
  getTeacherPayBucket, computePayoutWindows, getTeacherCommitmentInfo, SCHEDULES,
  getArMonthLabel, todayIso, todayLabelAr, getWeekStartSatForIso, shiftIsoDate, AR_DIGITS,
} from "./logic.js";
import { decryptField, certAccessKey } from "./auth.js";
import { studentAlerts } from "./alerts.js";

// ── Loaders ─────────────────────────────────────────────────────────────────

export function logsFor(teacherId) {
  const rows = all("SELECT student_id, date FROM session_logs WHERE teacher_id = ? ORDER BY date ASC", teacherId);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.student_id)) map.set(r.student_id, []);
    map.get(r.student_id).push(r.date);
  }
  return map;
}

export function hifzFor(studentIds) {
  if (!studentIds.length) return new Map();
  const ph = studentIds.map(() => "?").join(",");
  const rows = all(`SELECT * FROM student_hifz WHERE student_id IN (${ph})`, ...studentIds);
  return new Map(rows.map((r) => [r.student_id, r]));
}

export function cardsFor(studentIds) {
  if (!studentIds.length) return new Map();
  const ph = studentIds.map(() => "?").join(",");
  const rows = all(`SELECT * FROM session_cards WHERE student_id IN (${ph}) ORDER BY date DESC`, ...studentIds);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.student_id)) map.set(r.student_id, []);
    map.get(r.student_id).push(r);
  }
  return map;
}

export function certsFor(studentIds) {
  if (!studentIds.length) return new Map();
  const ph = studentIds.map(() => "?").join(",");
  const rows = all(`SELECT * FROM certificates WHERE student_id IN (${ph}) ORDER BY created_at ASC`, ...studentIds);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.student_id)) map.set(r.student_id, []);
    map.get(r.student_id).push(r);
  }
  return map;
}

// ── Serialisers ─────────────────────────────────────────────────────────────

export function serializeHifz(row) {
  // Legacy students imported from the original service may have NO hifz record.
  // The original API omitted the key entirely in that case; returning
  // `undefined` reproduces that (JSON.stringify drops undefined keys).
  if (!row) return undefined;
  return {
    track: row.track || "",
    currentSpot: row.current_spot || "",
    completedJuz: parseJson(row.completed_juz_json, []),
    completedSurahs: parseJson(row.completed_surahs_json, {}),
    traits: parseJson(row.traits_json, []),
    milestones: parseJson(row.milestones_json, []),
    notes: row.notes || "",
    updatedAt: row.updated_at || "",
    lastReportSentAt: row.last_report_sent_at || "",
    reportCount: Number(row.report_count) || 0,
  };
}

export function serializeSessionCard(row) {
  return {
    id: row.id,
    date: row.date,
    createdAt: row.created_at || "",
    createdAtAmman: row.created_at_amman || "",
    teacherName: row.teacher_name || "",
    rating: row.rating || "",
    achievements: parseJson(row.achievements_json, []),
    reviewAchievements: parseJson(row.review_achievements_json, []),
    newHifzAchievements: parseJson(row.new_hifz_json, []),
    homeworkItems: parseJson(row.homework_items_json, []),
    homeworkText: row.homework_text || "",
    notes: row.notes || "",
    activities: parseJson(row.activities_json, []),
    tajweedTopics: parseJson(row.tajweed_json, []),
  };
}

export function serializeCertificate(row) {
  // The image route is scoped with a revocable, unguessable key so the app can
  // still preview/download it while blind enumeration of `/api/cert/:id` fails.
  const base = row.image_url || "";
  const imageUrl = base && !/[?&]k=/.test(base) ? `${base}${base.includes("?") ? "&" : "?"}k=${certAccessKey(row.id)}` : base;
  return {
    id: row.id,
    title: row.title || "",
    imageUrl,
    pdfUrl: row.pdf_url || undefined,
    pdfDlUrl: row.pdf_dl_url || undefined,
    ...parseJson(row.meta_json, {}),
    issuedAt: row.issued_at || "",
    createdAt: row.created_at,
  };
}

/**
 * One student in the teacher-facing / admin-facing shape.
 * Verified field set: recovery/har-private/teacher-full-responses.json
 */
export function serializeStudent(s, ctx) {
  const { today, weekStart, logs = [], hifzRow, cards = [], certs = [] } = ctx;
  const log = [...logs];
  const todayCount = log.filter((d) => d === today).length;
  const ws = weekStart || (today ? getWeekStartSatForIso(today) : "");
  const weekCount = ws ? log.filter((d) => d >= ws && d <= (today || "9999-99-99")).length : 0;
  const total = (Number(s.paid) || 0) + (Number(s.unpaid) || 0);
  const stopKind = getStopKind(s);

  const hifz = serializeHifz(hifzRow);
  // CLIENT_08 — «آخر حصة» is DERIVED from the session log, not read from the
  // stored column (verified against production: for all 1530 captured students
  // lastSessionDate === max(log); the migrated column is empty for 55 students
  // whose source record omitted it). Deriving it live is what makes the 7-day
  // inactivity rule correct on the imported data, and keeps the per-student
  // `alerts[]` byte-consistent with the admin board, which derives the same way.
  const lastSessionDate = log.length ? log[log.length - 1] : null;
  return {
    id: s.id,
    name: s.name,
    schedule: s.schedule,
    sessionType: s.session_type || "قرآن ٣٠ دقيقة",
    customRate: s.custom_rate ?? null,
    customCycle: s.custom_cycle ?? null,
    paid: Number(s.paid) || 0,
    unpaid: Number(s.unpaid) || 0,
    total,
    status: s.status || "active",
    subscriptionStatus: s.subscription_status || "نشط",
    note: s.note || "",
    stopKind: stopKind || "",
    isStopped: stopKind === "full",
    // `hifz` is omitted for legacy students that never had a hifz record — the
    // exact behaviour of the original API (verified against production).
    ...(hifz ? { hifz } : {}),
    certificates: certs.map(serializeCertificate),
    parentPhone: s.parent_phone || "",
    sessionCards: cards.map(serializeSessionCard),
    log,
    lastSessionDate,
    lastSessionAddedAtAmman: s.last_session_added_at_amman ?? null,
    todayCount,
    savedTodayCount: todayCount,
    weekCount,
    // CLIENT_08 — the per-student alert chips ({kind,label,detail}) the original
    // API attached to every student (empty array when none). Always emitted, in
    // the original key position (last). See server/alerts.js.
    alerts: studentAlerts(
      { schedule: s.schedule, note: s.note, status: s.status, stopKind, lastSessionDate },
      { today, weekStart: ws, log },
    ),
  };
}

export function loadStudents(teacherId, { today, weekStart }) {
  const rows = all("SELECT * FROM students WHERE teacher_id = ? AND archived = 0 ORDER BY sort_order ASC, created_at ASC", teacherId);
  const logs = logsFor(teacherId);
  const ids = rows.map((r) => r.id);
  const hifz = hifzFor(ids);
  const cards = cardsFor(ids);
  const certs = certsFor(ids);
  return rows.map((s) => serializeStudent(s, {
    today, weekStart, logs: logs.get(s.id) || [], hifzRow: hifz.get(s.id), cards: cards.get(s.id) || [], certs: certs.get(s.id) || [],
  }));
}

export function serializeSettlement(row, items) {
  return {
    id: row.id,
    date: row.date,
    time: row.time || "",
    settledSessions: Number(row.settled_sessions) || 0,
    grossJod: Number(row.gross_jod) || 0,
    deductionJd: Number(row.deduction_jd) || 0,
    deductionNote: row.deduction_note || "",
    totalJod: Number(row.total_jod) || 0,
    cliq: row.cliq || "",
    items: (items || []).map((i) => {
      // The original export carried the item's `id` ONLY when it referenced a
      // student (613/620 items); the 7 placeholder items (no student) omitted the
      // key entirely. Emitting the SQLite row id here instead would make a
      // backup → restore round-trip invent phantom student references. Preserve
      // the original "omit-when-absent" shape verbatim.
      const o = {};
      if (i.student_id) o.id = i.student_id;
      o.name = i.name; o.schedule = i.schedule;
      o.sessions = Number(i.sessions) || 0; o.rate = Number(i.rate) || 0; o.jd = Number(i.jd) || 0;
      return o;
    }),
    removedStopped: parseJson(row.removed_stopped_json, []),
    // Emit the ORIGINAL preSnapshot array ONLY when the record genuinely stored
    // one (imported from the owner's export / captured while settling). NULL means
    // the original stored no snapshot; the frontend then reconstructs the
    // pre-accounting sheet arithmetically and must not be mistaken for stored
    // history. Placed in the original key position (after removedStopped, before
    // note) so a backup round-trips byte-for-byte in shape.
    ...(row.pre_snapshot_json ? { preSnapshot: parseJson(row.pre_snapshot_json, []) } : {}),
    note: row.note || "",
    kind: row.kind || "standard",
    createdAt: row.created_at,
  };
}

export function loadSettlements(teacherId) {
  const rows = all("SELECT * FROM settlements WHERE teacher_id = ? ORDER BY date DESC, created_at DESC, rowid DESC", teacherId);
  if (!rows.length) return [];
  const ph = rows.map(() => "?").join(",");
  const items = all(`SELECT * FROM settlement_items WHERE settlement_id IN (${ph}) ORDER BY sort_order ASC, id ASC`, ...rows.map((r) => r.id));
  const byId = new Map();
  for (const it of items) {
    if (!byId.has(it.settlement_id)) byId.set(it.settlement_id, []);
    byId.get(it.settlement_id).push(it);
  }
  return rows.map((r) => serializeSettlement(r, byId.get(r.id) || []));
}

// ── KPI ─────────────────────────────────────────────────────────────────────
/**
 * Teacher KPI.
 *
 * The original score was produced by the hosted backend and its source is not
 * recoverable; however the production API returned each teacher's full
 * breakdown, so the four components were CALIBRATED against that ground truth
 * (186 teachers) rather than guessed — see
 * recovery/scripts/calibrate-kpi*.mjs and docs/12_FUNCTIONAL_PARITY_REPORT.md.
 *
 *   logging      → round(20 · clamp(0.65 + 0.30·coverage14 + 0.15·monthRatio))
 *   schedule     → round(20 · clamp(0.20 + 0.70·sessions/quota + 0.10·monthRatio))
 *   achievements → round(45 · clamp(0.90·traitsCoverage + 1.00·milestoneCoverage))
 *   settlement   → 10 if a settlement was recorded this month, else 8
 *
 * Measured agreement with the production breakdowns: logging MAE 0.52,
 * schedule MAE 3.25, achievements MAE 3.77 (weights re-shaped to the published
 * 20 / 20 / 50 / 10 model). Star thresholds and labels are exact.
 */
// The KPI calculation now lives in ./kpi.js behind a pluggable strategy registry
// (deviation D3): the default strategy is unchanged; unverified alternatives are
// isolated and disabled unless explicitly acknowledged. Re-exported here so the
// public surface of this module is unchanged.
import {
  KPI_WEIGHTS, KPI_WEIGHTS_VER, KPI_STARS, KPI_STRATEGIES, KPI_STRATEGY_DEFAULT,
  resolveKpiStrategy, kpiFeatures, computeKpi,
} from "./kpi.js";
export { KPI_WEIGHTS, KPI_WEIGHTS_VER, KPI_STARS, KPI_STRATEGIES, KPI_STRATEGY_DEFAULT, resolveKpiStrategy, kpiFeatures, computeKpi };

// ── Teacher payloads ────────────────────────────────────────────────────────

export function serializeIntake(row) {
  const v = parseJson(row.intake_json, null);
  // CLIENT_03: `days`/`times` are additive optional fields; older records (and
  // every migrated record) simply yield empty arrays — never fabricated.
  const days = Array.isArray(v?.days) ? v.days : [];
  const times = Array.isArray(v?.times) ? v.times : [];
  if (!v) return { ready: false, slots: 0, ageMin: null, ageMax: null, note: "", days, times, updatedAt: "", updatedAtAmman: "" };
  return {
    ready: Boolean(v.ready), slots: Number(v.slots) || 0,
    ageMin: v.ageMin ?? null, ageMax: v.ageMax ?? null,
    note: v.note || "",
    days, times,
    updatedAt: v.updatedAt || "", updatedAtAmman: v.updatedAtAmman || "",
  };
}

/** The full teacher object returned by GET /api/teacher. */
export function serializeTeacherFull(teacherRow, { today, weekStart, includeStudents = true, settlements = null }) {
  const t = teacherRow;
  const students = includeStudents ? loadStudents(t.id, { today, weekStart }) : [];
  const st = settlements || loadSettlements(t.id);
  const monthKey = String(today).slice(0, 7);
  const lastPaidThisMonth = Boolean(t.last_paid_month && t.last_paid_month === monthKey) || st.some((x) => String(x.date).slice(0, 7) === monthKey);

  let todaySessions = 0, weekSessions = 0, totalUnpaid = 0, totalPaid = 0, totalSessions = 0;
  for (const s of students) {
    todaySessions += s.todayCount; weekSessions += s.weekCount;
    totalUnpaid += s.unpaid; totalPaid += s.paid; totalSessions += s.total;
  }

  return {
    id: t.id,
    name: t.name,
    gender: t.gender,
    phone: t.phone || "",
    cliq: t.cliq || "",
    generalNote: t.general_note || "",
    generalNoteResolved: parseJson(t.general_note_resolved, null),
    updatedAt: t.updated_at,
    lastSavedAtAmman: t.last_saved_at_amman || "",
    specialPrepayMode: isSpecialPrepayTeacher(t),
    payoutReady: !!t.payout_ready,
    // NOTE: the production /api/teacher contract intentionally omits the raw
    // `payoutReadyAt` ISO string (it exposes payoutReadyAtAmman only); the export
    // endpoint adds it back. Kept out here so the contracts match byte-for-byte.
    payoutReadyAtAmman: t.payout_ready_at_amman || null,
    payoutWindow: computePayoutWindows(today)[t.gender] || null,
    preparedPayroll: null,
    lastSettlementNotice: parseJson(t.last_settlement_notice, null),
    latestSettlement: st[0] || null,
    lastPaidDate: t.last_paid_date || null,
    lastPaidMonth: t.last_paid_month || null,
    paidThisMonth: lastPaidThisMonth,
    lastPaidSessions: Number(t.last_paid_sessions) || 0,
    lastPaidJod: Number(t.last_paid_jod) || 0,
    hasPin: !!t.pin_is_set,
    lastSavedBy: t.last_saved_by || "",
    lastVisitedAt: t.last_visited_at || null,
    lastVisitedAtAmman: t.last_visited_at_amman || null,
    lastUpdatedAt: t.last_updated_at || null,
    lastUpdatedAtAmman: t.last_updated_at_amman || null,
    settlements: st,
    settlementCount: st.length,
    intake: serializeIntake(t),
    studentCount: students.length,
    todaySessions, weekSessions, totalUnpaid, totalPaid, totalSessions,
    kpi: computeKpi(t, students, { today, settlements: st }),
    students,
  };
}

/** Compact teacher row used by GET /api/admin/overview. */
export function serializeTeacherSummary(t, { today, weekStart, settlementStats = null }) {
  return {
    id: t.id, name: t.name, gender: t.gender,
    token: t.access_token, phone: t.phone || "", pin: decryptField(t.pin_enc), cliq: t.cliq || "",
    studentCount: t.student_count || 0, todaySessions: t.today_sessions || 0, weekSessions: t.week_sessions || 0,
    monthSessions: t.month_sessions || 0, totalPaid: t.total_paid || 0, totalUnpaid: t.total_unpaid || 0,
    totalSessions: t.total_sessions || 0, subAlerts: t.sub_alerts || 0, dueCount: t.due_count || 0,
    lastVisitedAt: t.last_visited_at || null, lastVisitedAtAmman: t.last_visited_at_amman || null,
    lastUpdatedAt: t.last_updated_at || null, lastUpdatedAtAmman: t.last_updated_at_amman || null,
    lastSavedAtAmman: t.last_saved_at_amman || null,
    payoutReady: !!t.payout_ready, payoutReadyAtAmman: t.payout_ready_at_amman || null,
    payoutWindow: computePayoutWindows(today)[t.gender] || null,
    lastPaidDate: t.last_paid_date || null, lastPaidMonth: t.last_paid_month || null,
    lastPaidSessions: Number(t.last_paid_sessions) || 0, lastPaidJod: Number(t.last_paid_jod) || 0,
    settlementCount: settlementStats?.count || 0,
    intake: serializeIntake(t),
    generalNote: t.general_note || "",
    kpi: t.kpi_json ? parseJson(t.kpi_json, null) : null,
    students: [],
    _summaryOnly: true,
    // Internal (stripped before sending) — used for filtering/sorting server-side.
    _commitment: getTeacherCommitmentInfo(t),
    _payBucket: getTeacherPayBucket({ ...t, payoutReady: !!t.payout_ready, lastPaidMonth: t.last_paid_month }, today),
  };
}

/** Strips internal helper fields before the response leaves the server. */
export function publicTeacherRow(t) {
  const { _commitment, _payBucket, ...rest } = t;
  return rest;
}
