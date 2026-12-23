/**
 * Business rules — ported 1:1 from the original frontend source
 * (recovery/original-assets/_root/app.js__v=179) so that server responses are
 * behaviourally identical to the original Tab.bot backend.
 *
 * Every function below documents the app.js line range it was ported from.
 */
import { getSetting } from "./db.js";

export const TZ = "Asia/Amman";
export const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export const AR_WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
export const AR_MONTHS = [
  "كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران",
  "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول",
];

/** app.js:602 */
export const AR_DIG = (n) => String(n).replace(/[0-9]/g, (d) => AR_DIGITS[d]);

/** app.js:985 */
export function parseArNum(v, allowNeg = false) {
  const s0 = String(v ?? "").trim().replace(/[٠-٩]/g, (ch) => String(AR_DIGITS.indexOf(ch))).replace(/[−–—]/g, "-");
  const neg = allowNeg && (s0.startsWith("-") || s0.endsWith("-"));
  const digits = s0.replace(/[^0-9]/g, "");
  if (digits === "") return 0;
  const n = Number.parseInt(digits, 10) || 0;
  return neg ? -n : n;
}

// ── Enums (app.js:1034-1046) ────────────────────────────────────────────────
export const PUBLIC_SESSION_TYPES = ["قرآن ٣٠ دقيقة", "قرآن ٤٥ دقيقة (٢.٢٥ د)", "لغة عربية (٢.٥ د)", "سعر خاص (حسب الملاحظة)"];
export const SESSION_TYPES = ["قرآن ٣٠ دقيقة", "قرآن ٤٠ دقيقة (٢ د)", "قرآن ٤٥ دقيقة (٢.٢٥ د)", "لغة عربية (٢.٥ د)", "سعر خاص (حسب الملاحظة)"];
export const SCHEDULES = ["حصة/أسبوع", "حصتان/أسبوع", "٣ حصص/أسبوع", "٤ حصص/أسبوع", "يومي"];
export const SUB_STATUSES = ["نشط", "متوقف مؤقتاً", "مجمّد", "متوقف", "متوقف نهائياً", "منقول"];

// Hard-coded ids from the original source. These are DATA (which real records are
// treated specially), so they live in settings with these values as defaults.
const DEFAULT_DIRECTOR_TEACHER_IDS = ["t_47dfd461971e"];
const DEFAULT_SPECIAL_PREPAY_TEACHER_IDS = ["t_7559ee2cafb4"];
const DEFAULT_ALLOW_40MIN_TEACHER_IDS = ["t_7bb5ee9b7daf"];
const DEFAULT_SPECIAL_PREPAY_RATE = 2;

const idSet = (key, fallback) => new Set(getSetting(key, fallback) || fallback);
const getSet = (key) => getSetting(key, null);

export const directorIds = () => idSet("director_teacher_ids", DEFAULT_DIRECTOR_TEACHER_IDS);
export const specialPrepayIds = () => idSet("special_prepay_teacher_ids", DEFAULT_SPECIAL_PREPAY_TEACHER_IDS);
export const allow40minIds = () => idSet("allow_40min_teacher_ids", DEFAULT_ALLOW_40MIN_TEACHER_IDS);

const asId = (t) => (t && typeof t === "object" ? t.id : t);
export const isDirectorTeacher = (t) => directorIds().has(asId(t));
export const isSpecialPrepayTeacher = (t) => specialPrepayIds().has(asId(t));
export const isExcludedFromPayroll = (t) => isDirectorTeacher(t) || isSpecialPrepayTeacher(t);

/** app.js:1042 — the assignable lesson types, driven by the maintained catalogue. */
export function getTeacherSessionTypes(teacher, student) {
  const allowed = Boolean((teacher && allow40minIds().has(asId(teacher))) || (student && String(student.sessionType || "").includes("٤٠")));
  const all = activeLessonCatalog().map((e) => e.name);
  return allowed ? all : all.filter((n) => !String(n).includes("٤٠"));
}

// ── Date helpers ────────────────────────────────────────────────────────────

const ammanFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
});
const ammanParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

/** Today's calendar date in Asia/Amman as YYYY-MM-DD. */
export function todayIso(d = new Date()) {
  const p = Object.fromEntries(ammanParts.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** 12-hour Amman time label used across the UI, e.g. "٠٤:٠٩ م". */
export function ammanTimeLabel(d = new Date()) {
  const p = Object.fromEntries(ammanParts.formatToParts(d).map((x) => [x.type, x.value]));
  let h = Number(p.hour);
  const suffix = h >= 12 ? "م" : "ص";
  h = h % 12; if (h === 0) h = 12;
  return `${AR_DIG(String(h).padStart(2, "0"))}:${AR_DIG(p.minute)} ${suffix}`;
}

/** Full Amman timestamp label, e.g. "١٩/١٢/٢٠٢٦ · ٠٤:٠٩ م". */
export function ammanStamp(d = new Date()) {
  const p = Object.fromEntries(ammanParts.formatToParts(d).map((x) => [x.type, x.value]));
  return `${AR_DIG(p.day)}/${AR_DIG(p.month)}/${AR_DIG(p.year)} · ${ammanTimeLabel(d)}`;
}

/** app.js:1055 — e.g. "السبت 2026/12/19" */
export function formatArabicDayDate(iso) {
  const p = parseIsoYmd(iso);
  if (!p) return String(iso || "");
  const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
  return `${wd} ${p.y}/${String(p.mo).padStart(2, "0")}/${String(p.d).padStart(2, "0")}`;
}

/** app.js:1062 — e.g. "السبت 19/12" */
export function formatArabicDayShort(iso) {
  const p = parseIsoYmd(iso);
  if (!p) return String(iso || "");
  const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
  return `${wd} ${p.d}/${p.mo}`;
}

/** The `todayLabel` the original API returned: "السبت، ١٩ كانون الأول ٢٠٢٦" */
export function todayLabelAr(d = new Date()) {
  const iso = todayIso(d);
  const p = parseIsoYmd(iso);
  const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
  return `${wd}، ${AR_DIG(p.d)} ${AR_MONTHS[p.mo - 1]} ${AR_DIG(p.y)}`;
}

/**
 * The original's Amman "stamp" format: "١٩/١٢/٢٠٢٦ · ٠٩:٥٣ م" (Arabic-Indic
 * digits, 12-hour clock with ص/م). Shared by the API, the audit trail and the
 * lossless backup export so every timestamp is byte-for-byte consistent.
 */
export function ammanStampNow(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(d).map((x) => [x.type, x.value]));
  let h = Number(parts.hour);
  const suffix = h >= 12 ? "م" : "ص";
  h = h % 12; if (h === 0) h = 12;
  return `${AR_DIG(parts.day)}/${AR_DIG(parts.month)}/${AR_DIG(parts.year)} · ${AR_DIG(String(h).padStart(2, "0"))}:${AR_DIG(parts.minute)} ${suffix}`;
}

/** app.js:1049 */
export function parseIsoYmd(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "").trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, mo, d };
}

/** app.js:1156 */
export function shiftIsoDate(iso, deltaDays) {
  const p = parseIsoYmd(iso);
  if (!p) return String(iso || "");
  const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d + Number(deltaDays || 0)));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** app.js:1163 — the app's week starts on SATURDAY (Amman). */
export function getWeekStartSatForIso(iso) {
  const p = parseIsoYmd(iso);
  if (!p) return "";
  const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d));
  const dow = dt.getUTCDay();
  const back = (dow + 1) % 7;
  return shiftIsoDate(iso, -back);
}

/** app.js:1147 */
export function groupLogDatesWithCounts(dates) {
  const counts = new Map();
  for (const d of dates || []) {
    if (!d) continue;
    counts.set(d, (counts.get(d) || 0) + 1);
  }
  return [...counts.entries()].map(([date, count]) => ({ date, count }));
}

/** app.js:1022 */
export function getArMonthLabel(ym) {
  const [y, m] = String(ym || "").split("-");
  const mi = parseInt(m, 10) || 0;
  return AR_MONTHS[mi - 1] ? `${AR_MONTHS[mi - 1]} ${y}` : (ym || "الشهر الحالي");
}

// ── Stop / status classification (app.js:1184-1222) ─────────────────────────

// Student records reach these helpers either as camelCase objects (from the
// serializers) or as raw SQLite rows (snake_case). Accept both — otherwise every
// subscription-status branch silently evaluates as undefined.
const subOf = (s) => (s.subscriptionStatus !== undefined ? s.subscriptionStatus : s.subscription_status) || "";
const isStoppedFlag = (s) => Boolean(s.isStopped !== undefined ? s.isStopped : s.is_stopped);

export function getStopKind(s) {
  if (!s) return "";
  if (subOf(s) === "متوقف مؤقتاً" || subOf(s) === "مجمّد") return "temp";
  if (subOf(s) === "متوقف" || subOf(s) === "متوقف نهائياً" || isStoppedFlag(s)) {
    const n0 = String(s.note || "").trim();
    if (subOf(s) === "متوقف نهائياً" && n0.startsWith("متوقف — منقول إلى")) return "full";
    if (/(?:مؤقت|مؤقتا|مؤقتاً|امتحان|امتحانات|إمتحان|إمتحانات|اختبار|اختبارات|سفر|مسافر|مسافرة|إجازة|اجازة|اجازه|مجمّد|مجمد|راحة|استراحة|حالياً|حاليا|حتى\s+\d|يعود|تعود|ظرف|عزاء|أسبوع|اسبوع)/.test(n0)) return "temp";
    return "full";
  }
  const note = String(s.note || "").trim();
  if (!note) return "";
  if (/(?:يمكن|ممكن|ربما|احتمال|قد\s+يتوقف|قد\s+تتوقف)/.test(note)) return "";
  if (/(?:وقفنا|وقف\s+(?:لدى|عند)|وقفت\s+(?:لدى|عند))/.test(note) && !/(?:متوقف|متوقفة|متوقفه|منسحب|انسحب|انقطع|ترك(?:ت)?\s+الأكاديمية)/.test(note)) return "";
  const isTemp = /(?:مؤقت|مؤقتا|مؤقتاً|امتحان|امتحانات|إمتحان|إمتحانات|اختبار|اختبارات|سفر|مسافر|مسافرة|إجازة|اجازة|اجازه|مجمّد|مجمد|راحة|استراحة|حالياً|حاليا|حتى\s+\d|يعود|تعود|ظرف|عزاء|أسبوعين|اسبوعين|أسبوع|اسبوع)/.test(note);
  const isStop = /(?:^|[\s\/،,\.\-\(\)])(?:متوقف|متوقفة|متوقفه|توقف|توقفت|موقوف|موقوفة|موقوفه|موقف|موقفة|وقف|وقفت|منسحب|منسحبة|انسحب|انسحبت|انقطع|انقطعت|منقطع|منقطعة|ترك|تركت)(?=$|[\s\/،,\.\-\(\):!])/.test(note);
  if (isTemp && (isStop || /(?:مؤقت|إجازة|اجازة|سفر|امتحان|إمتحان|مجمّد|مجمد)/.test(note))) return "temp";
  if (isStop) return "full";
  return "";
}

export const isStoppedStu = (s) => getStopKind(s) === "full";
export const isTempStoppedStu = (s) => getStopKind(s) === "temp";

export function isTransferredLeaving(s) {
  if (!s) return false;
  if (s.status === "transferred" || subOf(s) === "منقول") return true;
  const note = String(s.note || "").trim();
  if (!note || /منقول(?:ة)?\s+من/.test(note)) return false;
  return /(?:^|[\s\/،,\.\-\(\)])(?:انتقل|انتقلت|منتقل|منتقلة|منقول|منقولة|نقل\s+إلى|نقل\s+الى|نقل\s+ل(?:معلم|معلمة|شيخ|أستاذ|استاذ)|تم\s+نقل(?:ه|ها)?)(?=$|[\s\/،,\.\-\(\):!])/.test(note);
}

/** app.js:1172 */
export function studentStatusRank(s) {
  if (!s) return 0;
  const k = getStopKind(s);
  if (k === "full") return 3;
  if (k === "temp") return 2;
  if (s.status === "transferred" || s.subscriptionStatus === "منقول") return 1;
  return 0;
}

/** app.js:1180 — stable sort used by the teacher sheet. */
export function sortStudentsForView(list) {
  return [...(list || [])].map((s, i) => ({ s, i })).sort((a, b) => {
    const ra = studentStatusRank(a.s), rb = studentStatusRank(b.s);
    if (ra !== rb) return ra - rb;
    return a.i - b.i;
  }).map((x) => x.s);
}

// ── Lesson catalogue (CLIENT_06) ─────────────────────────────────────────────
// The client-confirmed teacher compensation for each (lesson type × duration) is
// trusted CONFIGURATION, not code: it lives in `settings.lesson_catalog` and is
// managed by the administrator (add / edit / deactivate). The values below are
// only the recovered DEFAULTS — the behaviour the original hardcoded — plus the
// one type the client newly confirmed (Islamic education 30 min = 3.00 JOD).
//
// `name` is the exact `students.session_type` string (a stable legacy value), so
// a catalogue entry maps a stored session type to its structured configuration:
//   id · Arabic name · kind · durationMin · rate · currency · active · effectiveFrom
// Rate resolution NEVER keys off a client name — it reads this catalogue.
export const DEFAULT_LESSON_CATALOG = [
  { id: "lt_quran_30",     name: "قرآن ٣٠ دقيقة",           kind: "quran",   durationMin: 30, rate: 1.5,  currency: "JOD", active: true, effectiveFrom: null, system: true },
  { id: "lt_quran_40",     name: "قرآن ٤٠ دقيقة (٢ د)",      kind: "quran",   durationMin: 40, rate: 2,    currency: "JOD", active: true, effectiveFrom: null, system: true },
  { id: "lt_quran_45",     name: "قرآن ٤٥ دقيقة (٢.٢٥ د)",   kind: "quran",   durationMin: 45, rate: 2.25, currency: "JOD", active: true, effectiveFrom: null, system: true },
  { id: "lt_arabic_30",    name: "لغة عربية (٢.٥ د)",        kind: "arabic",  durationMin: 30, rate: 2.5,  currency: "JOD", active: true, effectiveFrom: null, system: true },
  { id: "lt_islamic_30",   name: "تربية إسلامية ٣٠ دقيقة",   kind: "islamic", durationMin: 30, rate: 3,    currency: "JOD", active: true, effectiveFrom: null, system: true },
  { id: "lt_custom_price", name: "سعر خاص (حسب الملاحظة)",  kind: "custom",  durationMin: 30, rate: 1.5,  currency: "JOD", active: true, effectiveFrom: null, system: true, aliases: ["سعر خاص"] },
];

export const LESSON_KINDS = ["quran", "arabic", "islamic", "custom"];

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** The maintained catalogue (settings-driven), falling back to the defaults. */
export function getLessonCatalog() {
  const list = getSetting("lesson_catalog", null);
  return Array.isArray(list) && list.length ? list : DEFAULT_LESSON_CATALOG;
}

/** Only the entries an administrator may currently assign to new students. */
export const activeLessonCatalog = () => getLessonCatalog().filter((e) => e && e.active !== false);

/** Resolve a stored `session_type` to its catalogue entry (exact name or alias). */
export function findLesson(sessionType) {
  const s = String(sessionType || "").trim();
  if (!s) return null;
  return getLessonCatalog().find((e) =>
    String(e.name || "").trim() === s ||
    (Array.isArray(e.aliases) && e.aliases.some((a) => String(a).trim() === s))) || null;
}

/** The catalogue compensation for a session type, or null when absent. */
export function resolveLessonRate(sessionType) {
  const e = findLesson(sessionType);
  return e && Number.isFinite(Number(e.rate)) ? round2(e.rate) : null;
}

/** Structured lesson meta for statements (type / duration / rate), or null. */
export function getLessonMeta(sessionType) {
  const e = findLesson(sessionType);
  if (!e) return null;
  return {
    id: e.id, name: e.name, kind: e.kind || "custom",
    durationMin: Number(e.durationMin) || 0, rate: Number(e.rate) || 0,
    currency: e.currency || "JOD", active: e.active !== false,
  };
}

// A stored session type that is NOT in the catalogue but is a legitimate legacy
// "custom price" marker (the price then comes from `students.custom_rate`).
const LEGACY_ASSIGNABLE = new Set(["سعر خاص", "سعر خاص (حسب الملاحظة)"]);

/**
 * A session type may be assigned to a NEW student only when it is an ACTIVE
 * catalogue entry (or the legacy custom-price marker). Deactivating a catalogue
 * entry therefore blocks new assignments without touching history.
 */
export function isAssignableSessionType(sessionType) {
  const s = String(sessionType || "").trim();
  if (!s) return false;
  if (LEGACY_ASSIGNABLE.has(s)) return true;
  return activeLessonCatalog().some((e) => String(e.name || "").trim() === s);
}

// ── Quotas, rates, cycles ───────────────────────────────────────────────────

/** app.js:1131 */
export function getWeeklyScheduleQuota(schedule) {
  const sc = String(schedule || "");
  if (sc.includes("يومي") || sc.includes("٥") || sc.includes("5")) return 5;
  if (sc.includes("٤") || sc.includes("4")) return 4;
  if (sc.includes("٣") || sc.includes("3")) return 3;
  if (sc.includes("حصتان") || sc.includes("٢") || sc.includes("2")) return 2;
  if (sc.includes("حصة/أسبوع") || sc.includes("حصة واحدة") || sc.includes("١") || sc.includes("1")) return 1;
  return 2;
}

/** app.js:1141 */
export function formatQuotaSessionsAr(n) {
  if (n === 1) return "حصة واحدة";
  if (n === 2) return "حصتين";
  return `${n} حصص`;
}

/** app.js:1482 */
export function getSessionRate(sessionType, stu, teacher) {
  if (isSpecialPrepayTeacher(teacher)) return getSetting("special_prepay_rate", DEFAULT_SPECIAL_PREPAY_RATE);
  const cr = Number(stu?.customRate);
  if (Number.isFinite(cr) && cr > 0) return Math.round(cr * 100) / 100;
  // CLIENT_06: the maintained lesson catalogue (type × duration) is the authority.
  // A stored session type that matches a catalogue entry takes ITS configured rate
  // — duration alone never decides (a 30-min Quran ≠ a 30-min Arabic ≠ a 30-min
  // Islamic lesson). The legacy matcher below remains only as a safety fallback
  // for any stored value that predates the catalogue.
  const catRate = resolveLessonRate(sessionType);
  if (catRate !== null) return catRate;
  const s = String(sessionType || "");
  if (s.includes("٤٥") || s.includes("45") || s.includes("2.25") || s.includes("٢.٢٥")) return 2.25;
  if (s.includes("٤٠") || s.includes("40") || s.includes("٢ د") || s.includes("2 د")) return 2;
  if (s.includes("عربية") || s.includes("عربي") || s.includes("2.5") || s.includes("٢.٥")) return 2.5;
  return 1.5;
}

/** app.js:1493 */
export function defaultCycleSessions(s) {
  const u = Number(s.unpaid) || 0;
  if (u <= 0) return 0;
  const stopped = getStopKind(s) === "full";
  if (stopped || isTransferredLeaving(s)) return u;
  const cc = parseInt(s?.customCycle, 10);
  if (Number.isFinite(cc) && cc >= 1) return u >= cc ? Math.floor(u / cc) * cc : 0;
  const sc = String(s.schedule || "");
  if (sc.includes("يومي") || sc.includes("٥") || sc.includes("5")) return u >= 20 ? Math.floor(u / 20) * 20 : 0;
  if (sc.includes("٤") || sc.includes("4")) return u >= 16 ? Math.floor(u / 16) * 16 : 0;
  if (sc.includes("٣") || sc.includes("3")) return u >= 12 ? Math.floor(u / 12) * 12 : 0;
  if (sc.includes("حصتان") || sc.includes("2")) return u >= 8 ? Math.floor(u / 8) * 8 : 0;
  if (sc.includes("حصة/أسبوع") || sc.includes("1")) return u >= 4 ? Math.floor(u / 4) * 4 : 0;
  return u;
}

/** app.js:996 */
export function getTeacherCommitmentInfo(t, nowMs = Date.now()) {
  const tsList = [t.lastVisitedAt, t.lastUpdatedAt].filter(Boolean).map((x) => Date.parse(x)).filter((ms) => Number.isFinite(ms) && ms > 0);
  const lastMs = tsList.length ? Math.max(...tsList) : 0;
  const daysInactive = lastMs ? Math.max(0, Math.floor((nowMs - lastMs) / 86400000)) : 999;
  const todayS = Number(t.todaySessions) || 0;
  const weekS = Number(t.weekSessions) || 0;
  const lastAmman = t.lastUpdatedAtAmman || t.lastVisitedAtAmman || t.lastSavedAtAmman || "";
  let tier = "active";
  if (!lastMs || daysInactive >= 7) tier = "red";
  else if (daysInactive >= 2) tier = "grey";
  else tier = "active";
  const isStar = tier === "active" && (todayS > 0 || weekS >= 3);
  const score = (todayS * 10) + (weekS * 2) + (lastMs ? 1 : 0);
  const daysLabel = !lastMs ? "لم يدخل بعد" : (daysInactive === 0 ? "اليوم" : (daysInactive === 1 ? "أمس (يوم واحد)" : (daysInactive === 2 ? "منذ يومين" : `منذ ${daysInactive} أيام`)));
  return { tier, isStar, daysInactive, daysLabel, lastMs, lastAmman, todayS, weekS, score };
}

/** app.js:1014 */
export function getTeacherPayBucket(t, todayStr) {
  if (isExcludedFromPayroll(t)) return "special";
  const curM = String(todayStr || "").slice(0, 7);
  if (t && t.lastPaidMonth && curM && t.lastPaidMonth === curM) return "paid";
  if (t && t.payoutReady) return "ready";
  return "not_ready";
}

/** app.js:1234 — recomputes per-student today/week counts and teacher roll-ups. */
export function recomputeTeacherTotals(t, { today, weekStart }) {
  let todaySessions = 0, weekSessions = 0, totalUnpaid = 0, totalPaid = 0;
  const ws = weekStart || (today ? getWeekStartSatForIso(today) : "");
  const td = today || "9999-99-99";
  for (const s of t.students || []) {
    s.total = (Number(s.paid) || 0) + (Number(s.unpaid) || 0);
    const logArr = Array.isArray(s.log) ? s.log : [];
    const curToday = Number(s.todayCount) || 0;
    if (ws) {
      const logWeek = logArr.filter((d) => d >= ws && d <= td).length;
      s.weekCount = Math.max(logWeek, curToday);
    }
    todaySessions += curToday;
    weekSessions += Number(s.weekCount) || 0;
    totalUnpaid += Number(s.unpaid) || 0;
    totalPaid += Number(s.paid) || 0;
  }
  t.todaySessions = todaySessions;
  t.weekSessions = weekSessions;
  t.totalUnpaid = totalUnpaid;
  t.totalPaid = totalPaid;
  t.studentCount = (t.students || []).length;
  return t;
}

/** app.js:1102 — "last session added" info used by the teacher sheet. */
export function getStudentLastSessionInfo(s, today) {
  const logArr = Array.isArray(s?.log) ? s.log.filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
  const fallbackDate = (typeof s?.lastSessionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.lastSessionDate.trim())) ? s.lastSessionDate.trim() : "";
  const lastDate = logArr.length ? logArr[logArr.length - 1] : fallbackDate;
  const td = today || "";
  if (lastDate) {
    const formatted = formatArabicDayDate(lastDate);
    if (td && lastDate === td) {
      return { hasDate: true, isToday: true, lastDate, formatted, text: `آخر حصة أُضيفت: اليوم (${formatted})` };
    }
    return { hasDate: true, isToday: false, lastDate, formatted, text: `آخر حصة أُضيفت: ${formatted}` };
  }
  if ((Number(s?.total) || 0) > 0 || (Number(s?.unpaid) || 0) > 0) {
    return { hasDate: false, isToday: false, lastDate: "", formatted: "", text: "آخر حصة أُضيفت: غير مسجّل بالتاريخ بعد (من الرصيد السابق)" };
  }
  return { hasDate: false, isToday: false, lastDate: "", formatted: "", text: "آخر حصة أُضيفت: لم تُضف حصص بعد" };
}

// ── Payout windows ──────────────────────────────────────────────────────────
/**
 * The window in which a teacher may submit their payout statement, per gender.
 * Male teachers: days 27-29 of the Gregorian month.
 * Female teachers: days 13-15 (their monthly system began later — the emulator
 * exposes this via `decFemalePreLaunch`).
 * Observed in production: GET /api/admin/overview → payoutWindows.
 */
export const PAYOUT_WINDOW_DAYS = () => getSetting("payout_window_days", { male: [27, 28, 29], female: [13, 14, 15] });
export const FEMALE_PRELAUNCH_MONTHS = () => getSetting("female_prelaunch_months", ["2026-12"]);

function buildPayoutWindow(gender, todayAmman) {
  const days = PAYOUT_WINDOW_DAYS()[gender] || [27, 28, 29];
  const [cy, cm] = todayAmman.split("-").map(Number);
  const curMonth = `${cy}-${String(cm).padStart(2, "0")}`;
  const curMonthNameAr = getArMonthLabel(curMonth);
  const prelaunch = gender === "female" && FEMALE_PRELAUNCH_MONTHS().includes(curMonth);

  const mkDates = (y, m) => days.filter(d => d <= new Date(Date.UTC(y, m, 0)).getUTCDate()).map((d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  const curDates = mkDates(cy, cm);
  const day = Number(todayAmman.slice(8, 10));
  const isDateInWindow = !prelaunch && days.includes(day);

  // Next month (used when the current month's window already closed, or during pre-launch).
  const nm = cm === 12 ? 1 : cm + 1;
  const ny = cm === 12 ? cy + 1 : cy;
  const nextDates = mkDates(ny, nm);
  const nextMonth = `${ny}-${String(nm).padStart(2, "0")}`;

  // ── Semantics recovered from the LIVE production capture (2026-12-19) ──────
  //   • `windowDates` = THIS month's scheduled days — EXCEPT during the female
  //     pre-launch month, where the whole window is shifted to the next month.
  //   • `nextWindow*` = the next SUBMITTABLE window (this month's while it is
  //     still upcoming, otherwise next month's).
  //   • `isWindowClosedThisMonth` = the current month's days are entirely past
  //     (never true during pre-launch).
  //   • the window-date labels use Arabic-Indic digits as `WEEKDAY D/M` (short)
  //     and `WEEKDAY D/M/YYYY` (full) — the SERVER's own format, distinct from
  //     the frontend `formatArabicDayShort/Date` helpers (which stay unchanged).
  const closedThisMonth = !prelaunch && !curDates.some(date => date >= todayAmman);
  const windowDates = prelaunch || !curDates.length ? nextDates : curDates;
  const upwardMonth = (prelaunch || closedThisMonth) ? nextMonth : curMonth;
  const upwardDates = (prelaunch || closedThisMonth) ? nextDates : curDates;

  const payShort = (iso) => {
    const p = parseIsoYmd(iso);
    if (!p) return String(iso || "");
    const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
    return `${wd} ${AR_DIG(p.d)}/${AR_DIG(p.mo)}`;
  };
  const payFull = (iso) => {
    const p = parseIsoYmd(iso);
    if (!p) return String(iso || "");
    const wd = AR_WEEKDAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] || "";
    return `${wd} ${AR_DIG(p.d)}/${AR_DIG(p.mo)}/${AR_DIG(p.y)}`;
  };

  const first = windowDates[0], last = windowDates[windowDates.length - 1];
  const winLabels = windowDates.map(payShort);

  return {
    enforcedNow: true,
    decFemalePreLaunch: prelaunch,
    gender,
    curMonth,
    curMonthNameAr,
    todayAmman,
    windowDays: windowDates.map(d => Number(d.slice(-2))),
    windowDates,
    windowDateLabelsAr: winLabels,
    firstDateFullLabelAr: payFull(first),
    scheduleSummaryAr: gender === "female"
      ? `موعد رفع كشف المستحقات القادم (بدء تطبيق النظام الشهري للمعلمات): ${winLabels.join("، ")} — ومن لم ترفع كشفها خلال هذه الأيام تُرحَّل مستحقاتها للشهر القادم`
      : `موعد رفع كشف المستحقات هذا الشهر: ${winLabels.join("، ")} — ومن لم يرفع جدوله خلال هذه الأيام تُرحَّل مستحقاته تلقائياً للشهر القادم`,
    state: isDateInWindow ? "open" : (closedThisMonth ? "closed" : "upcoming"),
    isDateInWindow,
    isWindowClosedThisMonth: closedThisMonth,
    canSubmitWindow: isDateInWindow,
    opensAtLabelAr: `${payFull(first)} الساعة ١٢:٠٠ صباحاً`,
    endsAtLabelAr: `${payFull(last)} الساعة ١١:٥٩ مساءً`,
    hoursRemaining: 0,
    remainingLabelAr: "",
    nextWindowMonth: upwardMonth,
    nextWindowMonthNameAr: getArMonthLabel(upwardMonth),
    nextWindowDays: upwardDates.map(d => Number(d.slice(-2))),
    nextWindowDateLabelsAr: upwardDates.map(payShort),
    nextWindowSummaryAr: `${upwardDates.map(payShort).join("، ")} (${getArMonthLabel(upwardMonth)})`,
  };
}

export function computePayoutWindows(todayAmman) {
  return { male: buildPayoutWindow("male", todayAmman), female: buildPayoutWindow("female", todayAmman) };
}
