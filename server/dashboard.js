/**
 * CLIENT_02 — Administration dashboard statistics.
 *
 * Every figure here is computed LIVE from the authoritative records
 * (`session_logs`, `students`, `settlements`) — never from a denormalised counter.
 * Two date notions are kept strictly apart, because the client explicitly asked
 * for it:
 *
 *   • OCCURRENCE date  = `session_logs.date`  — the calendar day the session took
 *     place (Amman). This is "sessions completed today".
 *   • RECORD date      = `session_logs.created_at` converted to Amman — the moment
 *     the teacher pressed save. This is "sessions recorded today" and it also
 *     distinguishes a teacher who merely logged in from one who actually recorded.
 *
 * Outstanding (unaccounted) sessions:
 *   `students.unpaid` is a running counter. Sessions logged since the migration
 *   live in `session_logs`; the FIFO convention (a student's earliest sessions are
 *   settled first) lets us split the unaccounted balance into the part that falls
 *   in the current Gregorian month and the historical part carried over. The raw
 *   counter is always reported alongside so the two can be reconciled.
 *
 * The month-scoped figures only ever see post-migration session rows — the
 * historical counter itself is preserved and reported verbatim, never rewritten.
 */
import { all } from "./db.js";
import { AR_DIG, getArMonthLabel, todayIso } from "./logic.js";

const ar = (n) => AR_DIG(String(n));
const monthOf = (iso) => String(iso || "").slice(0, 7);

/** Amman calendar day for an ISO-UTC instant (created_at). */
function ammanDay(isoUtc) {
  if (!isoUtc) return "";
  const d = new Date(isoUtc);
  return Number.isNaN(d.getTime()) ? "" : todayIso(d);
}

export function buildDashboardStats({ today, weekStart }) {
  const monthKey = monthOf(today);
  const teachers = all("SELECT id, name, gender, phone FROM teachers WHERE archived = 0");
  const tById = new Map(teachers.map((t) => [t.id, t]));
  const logs = all("SELECT id, student_id, teacher_id, date, created_at, created_at_amman FROM session_logs");

  // ── session counts by scope (occurrence vs record) ────────────────────────
  let todayOccurrence = 0, weekOccurrence = 0, monthOccurrence = 0;
  let monthMale = 0, monthFemale = 0, weekMale = 0, weekFemale = 0;
  let recordedToday = 0, importedRows = 0;
  const recordedByTeacher = new Map();   // teacher_id -> count (recorded today)
  const occurrenceByTeacher = new Map(); // teacher_id -> today occurrence count
  const monthByTeacher = new Map();      // teacher_id -> month occurrence count
  const monthGenderByTeacher = new Map();

  for (const l of logs) {
    const g = tById.get(l.teacher_id)?.gender || "";
    const isToday = l.date === today;
    const inWeek = weekStart && l.date >= weekStart && l.date <= today;
    const inMonth = monthOf(l.date) === monthKey;
    // Migrated/historical rows were imported in one batch and carry no Amman
    // registration stamp; only genuine in-app registrations do. They are counted
    // in the occurrence figures but deliberately excluded from «recorded today»
    // so the migration batch is never mistaken for today's teacher activity.
    if (!l.created_at_amman) importedRows++;
    if (isToday) { todayOccurrence++; occurrenceByTeacher.set(l.teacher_id, (occurrenceByTeacher.get(l.teacher_id) || 0) + 1); }
    if (inWeek) { weekOccurrence++; if (g === "female") weekFemale++; else if (g === "male") weekMale++; }
    if (inMonth) {
      monthOccurrence++;
      if (g === "female") monthFemale++; else if (g === "male") monthMale++;
      monthByTeacher.set(l.teacher_id, (monthByTeacher.get(l.teacher_id) || 0) + 1);
      monthGenderByTeacher.set(l.teacher_id, g);
    }
    if (l.created_at_amman && ammanDay(l.created_at) === today) {
      recordedToday++;
      recordedByTeacher.set(l.teacher_id, (recordedByTeacher.get(l.teacher_id) || 0) + 1);
    }
  }

  const teacherRow = (id, sessions) => {
    const t = tById.get(id);
    return t ? { id, name: t.name, gender: t.gender, sessions } : { id, name: "—", gender: "", sessions };
  };
  const recordingToday = [...recordedByTeacher.entries()]
    .map(([id, n]) => teacherRow(id, n))
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name, "ar"));
  const occurringToday = [...occurrenceByTeacher.entries()]
    .map(([id, n]) => teacherRow(id, n))
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name, "ar"));

  const rankingsMonth = [...monthByTeacher.entries()]
    .map(([id, n]) => ({ ...teacherRow(id, n) }))
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name, "ar"));
  const topOf = (gender) => rankingsMonth.find((t) => t.gender === gender) || null;

  // ── outstanding (unaccounted) — counter + FIFO split by month ─────────────
  const students = all(`SELECT id, teacher_id, name, paid, unpaid, subscription_status, note, is_stopped, last_session_date
                          FROM students WHERE archived = 0`);
  const logsByStudent = new Map();
  for (const l of logs) {
    if (!logsByStudent.has(l.student_id)) logsByStudent.set(l.student_id, []);
    logsByStudent.get(l.student_id).push(l.date);
  }
  for (const arr of logsByStudent.values()) arr.sort();

  let totalUnpaid = 0, paidTotal = 0, monthUnpaidSessions = 0, historicalUnpaidSessions = 0;
  let studentsWithUnpaid = 0, stoppedStudents = 0, subAlerts = 0;
  const currentMonthUnpaidByStudent = [];
  for (const s of students) {
    const paid = Number(s.paid) || 0;
    const unpaid = Number(s.unpaid) || 0;
    totalUnpaid += unpaid;
    paidTotal += paid;
    if (unpaid > 0) studentsWithUnpaid++;
    if (s.subscription_status && s.subscription_status !== "نشط") subAlerts++;
    if (s.is_stopped) stoppedStudents++;
    const dates = logsByStudent.get(s.id) || [];
    // FIFO: the first `paid` logged sessions are accounted, the tail is unaccounted.
    const unaccounted = dates.slice(Math.min(paid, dates.length));
    let cm = 0;
    for (const d of unaccounted) {
      if (monthOf(d) === monthKey) cm++;
      else historicalUnpaidSessions++;
    }
    monthUnpaidSessions += cm;
    if (cm > 0) {
      currentMonthUnpaidByStudent.push({
        studentId: s.id, studentName: s.name,
        teacherId: s.teacher_id, teacherName: tById.get(s.teacher_id)?.name || "",
        gender: tById.get(s.teacher_id)?.gender || "",
        unpaid, currentMonth: cm, loggedSessions: dates.length, paid,
      });
    }
  }

  // ── unaccounted counter reconciliation (≥0 guard) ─────────────────────────
  const historicalUnpaidCounter = Math.max(0, totalUnpaid - Math.min(totalUnpaid, monthUnpaidSessions));

  return {
    today, todayLabel: null, weekStart, monthKey, monthLabel: getArMonthLabel(monthKey),
    sessions: {
      today: { occurrence: todayOccurrence, recorded: recordedToday },
      week: { occurrence: weekOccurrence, byGender: { male: weekMale, female: weekFemale } },
      month: { occurrence: monthOccurrence, byGender: { male: monthMale, female: monthFemale } },
      allTimeLogged: logs.length,
      importedRows,
    },
    teachers: {
      recordingToday: { count: recordingToday.length, list: recordingToday },
      occurringToday: { count: occurringToday.length, list: occurringToday },
      topMaleMonth: topOf("male"),
      topFemaleMonth: topOf("female"),
      rankingsMonth: rankingsMonth.slice(0, 25),
      rankedCount: rankingsMonth.length,
    },
    outstanding: {
      total: totalUnpaid,
      currentMonth: monthUnpaidSessions,
      historical: historicalUnpaidCounter,
      historicalSessions: historicalUnpaidSessions,
      paidTotal,
      studentsWithUnpaid,
      byGender: {
        male: currentMonthUnpaidByStudent.filter((x) => x.gender === "male").reduce((n, x) => n + x.currentMonth, 0),
        female: currentMonthUnpaidByStudent.filter((x) => x.gender === "female").reduce((n, x) => n + x.currentMonth, 0),
      },
    },
    alerts: { subAlerts, stoppedStudents },
    labels: { totalUnpaidAr: ar(totalUnpaid), monthUnpaidAr: ar(monthUnpaidSessions) },
  };
}

/**
 * Drill-down rows behind each dashboard statistic, so every number the admin sees
 * can be traced to the actual teachers, students and session records.
 */
export function buildDashboardDetail(metric, params = {}, { today, weekStart }) {
  const monthKey = monthOf(today);
  const q = String(params.q || "").trim();

  if (metric === "sessions-today" || metric === "sessions-recorded-today" || metric === "sessions-week" || metric === "sessions-month") {
    const where = metric === "sessions-today" ? "l.date = ?"
      : metric === "sessions-week" ? "l.date >= ? AND l.date <= ?"
      : "l.date LIKE ?";
    const args = metric === "sessions-today" ? [today]
      : metric === "sessions-week" ? [weekStart, today]
      : [`${monthKey}-%`];
    const rows = all(
      `SELECT l.id, l.date, l.created_at, l.teacher_id, t.name AS teacher_name, t.gender,
              l.student_id, s.name AS student_name
         FROM session_logs l JOIN teachers t ON t.id = l.teacher_id JOIN students s ON s.id = l.student_id
        WHERE ${where} ORDER BY l.date DESC, l.id DESC LIMIT 2000`, ...args);
    return {
      metric, today, weekStart, monthKey,
      rows: rows.map((r) => ({
        id: r.id, date: r.date, recordedAt: r.created_at, teacherId: r.teacher_id, teacherName: r.teacher_name,
        gender: r.gender, studentId: r.student_id, studentName: r.student_name,
      })),
    };
  }

  if (metric === "teachers-recording-today" || metric === "teachers-occurring-today" || metric === "rankings-month") {
    const stats = buildDashboardStats({ today, weekStart });
    const list = metric === "teachers-recording-today" ? stats.teachers.recordingToday.list
      : metric === "teachers-occurring-today" ? stats.teachers.occurringToday.list
      : stats.teachers.rankingsMonth;
    const filtered = q ? list.filter((t) => t.name.includes(q)) : list;
    return { metric, today, rows: filtered };
  }

  if (metric === "outstanding" || metric === "outstanding-month") {
    const rows = all(
      `SELECT s.id, s.name, s.paid, s.unpaid, s.subscription_status, s.last_session_date,
              t.id AS teacher_id, t.name AS teacher_name, t.gender
         FROM students s JOIN teachers t ON t.id = s.teacher_id
        WHERE s.archived = 0 AND s.unpaid > 0 ORDER BY s.unpaid DESC LIMIT 2000`);
    let out = rows.map((r) => ({
      studentId: r.id, studentName: r.name, paid: Number(r.paid) || 0, unpaid: Number(r.unpaid) || 0,
      subscriptionStatus: r.subscription_status, lastSessionDate: r.last_session_date,
      teacherId: r.teacher_id, teacherName: r.teacher_name, gender: r.gender,
    }));
    if (q) out = out.filter((x) => x.studentName.includes(q) || x.teacherName.includes(q));
    return { metric, today, rows: out.slice(0, 500) };
  }

  return { metric, today, rows: [] };
}

export { ammanDay as _ammanDay };
