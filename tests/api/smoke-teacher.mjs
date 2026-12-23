/**
 * Local end-to-end smoke test of the reconstructed backend.
 *
 * Compares the LOCAL /api/teacher response against the ORIGINAL production
 * response captured for the same teacher (recovery/har-private), field by field,
 * without ever printing secrets (PINs, tokens).
 *
 * Usage: node tests/api/smoke-teacher.mjs [baseUrl]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { one, all } from "../../server/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..", "..");
const BASE = process.argv[2] || "http://127.0.0.1:3100";

const backup = JSON.parse(fs.readFileSync(path.join(ROOT, "recovery", "data-private", "iqra-full-backup.json"), "utf8"));

// The teacher with the richest record set in the local DB.
const pick = one(`SELECT t.id, t.name, t.access_token AS token, t.gender, COUNT(s.id) n
                    FROM teachers t JOIN students s ON s.teacher_id = t.id
                   WHERE t.archived = 0 GROUP BY t.id ORDER BY n DESC LIMIT 1`);
if (!pick) { console.error("✗ لا توجد بيانات"); process.exit(1); }

const src = backup.teachers.find((t) => t.id === pick.id);
const pin = String(src?.pin ?? "");

const j = async (url, opts) => {
  const r = await fetch(BASE + url, opts);
  return { status: r.status, body: await r.json().catch(() => null) };
};

let pass = 0, fail = 0;
const check = (name, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? " — " + detail : ""}`); }
};

console.log("─".repeat(64));
console.log(`Smoke test against ${BASE}`);
console.log(`Teacher: ${pick.name} (${pick.n} students)`);
console.log("─".repeat(64));

// 1) Locked response (no PIN token)
const locked = await j("/api/teacher", { headers: { "X-Teacher-Token": pick.token } });
check("قفل PIN يعمل (pinLocked=true)", locked.status === 200 && locked.body?.pinLocked === true);
check("لا تُسرّب بيانات عند القفل", locked.body?.teacher && Object.keys(locked.body.teacher).length <= 6);

// 2) Exchange PIN for a token
const v = await j("/api/teacher/verify-pin", {
  method: "POST", headers: { "Content-Type": "application/json", "X-Teacher-Token": pick.token },
  body: JSON.stringify({ pin }),
});
check("verify-pin يعيد رمزاً صالحاً", v.status === 200 && typeof v.body?.pinToken === "string" && v.body.pinToken.length > 20);
const pinTok = v.body?.pinToken || "";

// 3) Full payload
const full = await j("/api/teacher", { headers: { "X-Teacher-Token": pick.token, "X-Teacher-Pin-Token": pinTok } });
const T = full.body?.teacher || {};
check("رأس الاستجابة ok=true", full.body?.ok === true);
check("todayLabel عربي بصيغة الأصل", /،/.test(String(full.body?.todayLabel || "")));
check("schedules = 5 قيم", Array.isArray(full.body?.schedules) && full.body.schedules.length === 5);
check("عدد الطلاب مطابق للقاعدة", (T.students || []).length === pick.n, `${(T.students || []).length} vs ${pick.n}`);
const expKeys = ["id","name","gender","phone","cliq","generalNote","updatedAt","payoutReady","payoutWindow",
  "latestSettlement","lastPaidDate","lastPaidMonth","paidThisMonth","hasPin","settlements","intake",
  "studentCount","todaySessions","weekSessions","totalUnpaid","totalPaid","totalSessions","kpi","students"];
const missing = expKeys.filter((k) => !(k in T));
check("كل حقول المعلم الأصلية موجودة", missing.length === 0, missing.join(","));
const s0 = (T.students || [])[0] || {};
const sExp = ["id","name","schedule","sessionType","customRate","customCycle","paid","unpaid","total","status",
  "subscriptionStatus","note","stopKind","isStopped","certificates","parentPhone","sessionCards","log",
  "lastSessionDate","lastSessionAddedAtAmman","todayCount","weekCount"];
const sMissing = sExp.filter((k) => !(k in s0));
check("كل حقول الطالب الأصلية موجودة", sMissing.length === 0, sMissing.join(","));
check("payoutWindow يحتوي الحقول الأصلية",
  ["enforcedNow","curMonth","windowDays","windowDates","opensAtLabelAr","endsAtLabelAr","nextWindowSummaryAr"]
    .every((k) => k in (T.payoutWindow || {})));
check("kpi يرجع كائناً بالتقييم", T.kpi && typeof T.kpi.score === "number" && typeof T.kpi.stars === "number");

// 4) Totals recomputed correctly
const sum = (a, f) => (a || []).reduce((n, x) => n + (Number(f(x)) || 0), 0);
check("مجموع الرصيد المدفوع صحيح", T.totalPaid === sum(T.students, (s) => s.paid));
check("مجموع الرصيد غير المدفوع صحيح", T.totalUnpaid === sum(T.students, (s) => s.unpaid));
check("todaySessions مطابق", T.todaySessions === sum(T.students, (s) => s.todayCount));

// 5) Log multiset integrity (duplicates preserved)
const { all: dbAll } = await import("../../server/db.js");
const dbLog = dbAll("SELECT student_id, date FROM session_logs WHERE teacher_id = ?", pick.id);
check("عدد سجلات الحصص في القاعدة مطابق للواجهة",
  dbLog.length === sum(T.students, (s) => (s.log || []).length), `${dbLog.length}`);

// 6) Admin auth (3 factors)
// A throwaway, test-only admin account is provisioned at runtime with a random
// username/password/PIN so that NO credential is ever hard-coded in the repo.
const { one: dbOne, run: dbRun, makeId: dbMakeId, nowIso: dbNow } = await import("../../server/db.js");
const { hashSecret: dbHash } = await import("../../server/auth.js");
const admUser = `smoke_${Math.random().toString(36).slice(2, 10)}`;
const admPass = `Pw-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const admPin = String(Math.floor(100000 + Math.random() * 900000));
dbRun("DELETE FROM admin_users WHERE username = ?", admUser);
const ph = dbHash(admPass), pinh = dbHash(admPin);
dbRun(`INSERT INTO admin_users (id,username,password_hash,password_salt,pin_hash,pin_salt,display_name,role,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
  dbMakeId("adm"), admUser, ph.hash, ph.salt, pinh.hash, pinh.salt, "فحص آلي", "superadmin", dbNow(), dbNow());
// Guarantee the throwaway admin is removed even if the run aborts (e.g. rate-limited).
const cleanupAdmin = () => { try { dbRun("DELETE FROM admin_users WHERE username = ?", admUser); } catch {} };
process.on("exit", cleanupAdmin);
process.on("uncaughtException", (e) => { cleanupAdmin(); throw e; });

// The setting is stored JSON-encoded in `value_json` (see server/db.js getSetting).
const siteRow = dbOne("SELECT value_json FROM settings WHERE key = 'admin_site_token'");
let storedSite = "";
try { storedSite = siteRow ? JSON.parse(siteRow.value_json) : ""; } catch { storedSite = siteRow?.value_json || ""; }
const site = process.env.ADMIN_SITE_TOKEN || storedSite || "";
let adm = null;
if (!site) {
  console.log("  ⚠️ تخطّي اختبارات الإدارة — لم يُضبط ADMIN_SITE_TOKEN ولم يوجد إعداد محفوظ");
} else {
  const badSite = await j("/api/admin/overview", { headers: { "X-Admin-Token": "wrong" } });
  check("رمز الموقع الخاطئ مرفوض", badSite.status === 403);
  const needLogin = await j("/api/admin/overview", { headers: { "X-Admin-Token": site } });
  check("الموقع الصحيح بدون جلسة يطلب دخولاً", needLogin.status === 401 && needLogin.body?.code === "admin_login_required");
  const login = await j("/api/admin-auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Token": site },
    body: JSON.stringify({ username: admUser, password: admPass, pin: admPin }),
  });
  check("دخول الإدارة بالثلاثة عوامل", login.status === 200 && typeof login.body?.sessionToken === "string");
  adm = { "X-Admin-Token": site, "X-Admin-Session": login.body?.sessionToken || "" };
  const badPin = await j("/api/admin-auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Token": site },
    body: JSON.stringify({ username: admUser, password: admPass, pin: "000000" }),
  });
  check("رمز PIN خاطئ مرفوض", badPin.status === 401);

// 7) Admin overview
console.log("─".repeat(64));
console.log("اختبار لوحة الإدارة (قراءة فقط)");
console.log("─".repeat(64));
const ov = await j("/api/admin/overview", { headers: adm });
const S = ov.body?.summary || {};
check("overview.ok", ov.body?.ok === true);
// NOTE: the official export contains 186 teachers / 1530 students and production's
// own dashboard reports exactly that (maleTeachers 64 + femaleTeachers 122). Every
// teacher — including the short-lived «اختبار تقني مؤقت» test accounts — is ACTIVE,
// so the dashboard must show the full roster.
check("عدد المعلمين النشطين = 186", S.totalTeachers === 186, String(S.totalTeachers));
check("ذكور 64 / إناث 122", S.maleTeachers === 64 && S.femaleTeachers === 122, `${S.maleTeachers}/${S.femaleTeachers}`);
check("عدد الطلاب = 1530", S.totalStudents === 1530, String(S.totalStudents));
check("payoutWindows للجنسين", ov.body?.payoutWindows?.male && ov.body?.payoutWindows?.female);
check("لا تُسرّب الحقول الداخلية _commitment/_payBucket",
  !(ov.body?.teachers || []).some((t) => "_commitment" in t || "_payBucket" in t));

const idx = await j("/api/admin/student-index-all", { headers: adm });
// Production's index covers EVERY teacher (including zero-student and archived
// ones) — verified against the captured /api/admin/student-index-all (191 entries).
check("فهرس الطلاب يغطي كل المعلمين",
  Object.keys(idx.body?.map || {}).length === one("SELECT COUNT(*) n FROM teachers").n,
  `${Object.keys(idx.body?.map || {}).length} vs ${one("SELECT COUNT(*) n FROM teachers").n}`);

const hb = await j("/api/admin/hifz-board", { headers: adm });
check("لوحة الحفظ ترجع عناصر", Array.isArray(hb.body?.items) && hb.body.items.length > 0, String(hb.body?.items?.length));
const al = await j("/api/admin/alerts", { headers: adm });
check("التنبيهات ترجع مصفوفة", Array.isArray(al.body?.items));
const tr = await j("/api/admin/trash", { headers: adm });
check("سلة المحذوفات تُرجِع مصفوفة", Array.isArray(tr.body?.items));

// 8) Backup export round-trip (structure only — never print data)
const bk = await j("/api/admin/download-backup", { headers: adm });
check("التصدير الكامل يعمل", bk.body?.ok === true && bk.body?.teacherCount === 186, String(bk.body?.teacherCount));
check("عدد الطلاب في التصدير = 1530", bk.body?.studentCount === 1530, String(bk.body?.studentCount));
check("لا كلمات مرور مكشوفة في التصدير", !JSON.stringify(bk.body).includes("password"));
} // end admin section

// 9) Security: no plaintext PIN at rest
const leaked = dbAll("SELECT id FROM teachers WHERE pin_enc IS NULL AND pin_is_set = 1");
check("كل رمز PIN مُشفّر داخلياً", leaked.length === 0, `${leaked.length}`);

console.log("─".repeat(64));
console.log(`Result: ${pass} passed, ${fail} failed`);
console.log("─".repeat(64));
dbRun("DELETE FROM admin_users WHERE username = ?", admUser);
process.exit(fail ? 1 : 0);
