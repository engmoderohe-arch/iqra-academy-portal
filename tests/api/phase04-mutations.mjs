/**
 * PHASE 04 — local mutation-coverage suite (isolated fixture).
 *
 * Boots a DEDICATED server instance against a throwaway COPY of the database
 * (DATA_DIR = temp) so every write endpoint can be exercised and verified
 * WITHOUT touching the verified dev DB or production. Covers the 36 mutation
 * consumers the frontend actually calls, plus the shape-probe for all write
 * routes (no 5xx / no unhandled crash).
 *
 * Usage: node app/tests/api/phase04-mutations.mjs
 * Output: recovery/har-private/phase04-mutations.json
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const APP = path.join(ROOT, "app");
const SRC_DB = path.join(APP, "data", "iqra.db");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "iqra-phase04-"));
const TMP_DB = path.join(TMP, "iqra.db");
const PORT = 3199;
const SITE = "adm_phase04_" + crypto.randomBytes(6).toString("hex");
const ADMIN = { username: "phase04_" + crypto.randomBytes(3).toString("hex"), password: crypto.randomBytes(12).toString("base64url"), pin: String(1000 + (crypto.randomBytes(2).readUInt16BE(0) % 9000)) };
const board = [];
const t0 = Date.now();
const rec = (name, ok, detail = "") => { board.push({ name, ok, detail }); };

process.on("exit", () => { try { execFileSync("pkill", ["-f", `PORT=${PORT}`]); } catch {} });

// 1) consistent snapshot copy
execFileSync("sqlite3", [SRC_DB, `.backup '${TMP_DB}'`]);
// 2) seed a known admin in the copy
execFileSync("node", ["scripts/seed-admin.mjs"], {
  cwd: APP, env: { ...process.env, DATA_DIR: TMP, ADMIN_USERNAME: ADMIN.username, ADMIN_PASSWORD: ADMIN.password, ADMIN_PIN: ADMIN.pin },
});

// 3) boot the dedicated server
const srv = spawn("node", ["server/index.js"], {
  cwd: APP,
  env: { ...process.env, DATA_DIR: TMP, PORT: String(PORT), HOST: "127.0.0.1", ADMIN_SITE_TOKEN: SITE, RATE_MAX: "100000" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
srv.stdout.on("data", (d) => (serverLog += d));
srv.stderr.on("data", (d) => (serverLog += d));

const base = `http://127.0.0.1:${PORT}`;
async function waitUp() { for (let i = 0; i < 100; i++) { try { const r = await fetch(`${base}/api/version`); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 150)); } return false; }

function dbOpen() { return new DatabaseSync(TMP_DB); }
let adminHdr = {};
async function j(p, opts = {}) {
  const r = await fetch(base + p, { ...opts, headers: { ...(opts.headers || {}), ...(opts.admin === false ? {} : adminHdr) } });
  let body = null; try { body = await r.json(); } catch {}
  return { status: r.status, body };
}

const run = async () => {
  if (!await waitUp()) { rec("server boot", false, serverLog.slice(-400)); return; }
  rec("server boot", true, `/api/version ok on :${PORT}`);
  // admin login
  const login = await fetch(`${base}/api/admin-auth/login`, { method: "POST", headers: { "Content-Type": "application/json", "X-Admin-Token": SITE }, body: JSON.stringify(ADMIN) });
  const lb = await login.json();
  if (!lb.ok) { rec("admin login", false, JSON.stringify(lb)); return; }
  adminHdr = { "Content-Type": "application/json", "X-Admin-Token": SITE, "X-Admin-Session": lb.sessionToken };
  rec("admin login", true, "session issued");

  const db = dbOpen();
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);

  // ── lifecycle: teachers ──
  let r = await j("/api/admin/teacher/upsert", { method: "POST", body: JSON.stringify({ name: "معلم اختبار فور", gender: "male", phone: "0790000000", cliq: "X", pin: "1357" }) });
  const tid = r.body?.teacher?.id;
  rec("admin teacher/upsert (create)", r.status === 200 && tid && q("SELECT id FROM teachers WHERE id=?", tid), `id=${tid}`);
  r = await j("/api/admin/teacher/upsert", { method: "POST", body: JSON.stringify({ id: tid, name: "معلم اختبار محدّث", gender: "male" }) });
  rec("admin teacher/upsert (update)", r.status === 200 && q("SELECT name FROM teachers WHERE id=?", tid)?.name === "معلم اختبار محدّث");
  r = await j("/api/admin/teacher/reset-pin", { method: "POST", body: JSON.stringify({ id: tid, pin: "2468" }) });
  rec("admin teacher/reset-pin", r.status === 200 && q("SELECT pin_is_set FROM teachers WHERE id=?", tid)?.pin_is_set === 1);
  r = await j("/api/admin/teacher/intake", { method: "POST", body: JSON.stringify({ teacherId: tid, ready: true, slots: 3 }) });
  rec("admin teacher/intake", r.status === 200 && /teacher_intake_/.test(JSON.stringify(all("SELECT key FROM settings"))));

  // teacher-side (token = access_token; PIN reset above)
  const tok = q("SELECT access_token FROM teachers WHERE id=?", tid).access_token;
  const th = { "Content-Type": "application/json", "X-Teacher-Token": tok };
  r = await fetch(`${base}/api/teacher/verify-pin`, { method: "POST", headers: th, body: JSON.stringify({ pin: "0000" }) });
  rec("teacher verify-pin (wrong → 401)", r.status === 401);
  r = await fetch(`${base}/api/teacher/verify-pin`, { method: "POST", headers: th, body: JSON.stringify({ pin: "2468" }) });
  const pinTok = (await r.json()).pinToken;
  rec("teacher verify-pin (right → pinToken)", r.status === 200 && Boolean(pinTok));
  const tp = { ...th, "X-Teacher-Pin-Token": pinTok };

  r = await fetch(`${base}/api/teacher/pin`, { method: "POST", headers: tp, body: JSON.stringify({ pin: "9999" }) });
  rec("teacher /pin (set)", r.status === 200);
  r = await fetch(`${base}/api/teacher/profile`, { method: "POST", headers: tp, body: JSON.stringify({ name: "معلم اختبار الملف", phone: "0791111111", cliq: "" }) });
  rec("teacher /profile", r.status === 200 && q("SELECT name FROM teachers WHERE id=?", tid)?.name === "معلم اختبار الملف");
  r = await fetch(`${base}/api/teacher/intake`, { method: "POST", headers: th, body: JSON.stringify({ ready: true, slots: 2 }) });
  rec("teacher /intake", r.status === 200);
  r = await fetch(`${base}/api/teacher/payout-ready`, { method: "POST", headers: tp, body: JSON.stringify({ ready: true }) });
  rec("teacher /payout-ready", r.status === 200 || r.status === 409);
  r = await fetch(`${base}/api/teacher/student/add`, { method: "POST", headers: tp, body: JSON.stringify({ name: "طالب اختبار فور", schedule: "حصتان/أسبوع", sessionType: "قرآن ٣٠ دقيقة", subscriptionStatus: "نشط", paid: 0, unpaid: 4 }) });
  rec("teacher student/add", r.status === 200 && all("SELECT id FROM students WHERE teacher_id=?", tid).length === 1);
  const sid = all("SELECT id FROM students WHERE teacher_id=?", tid)[0].id;
  r = await fetch(`${base}/api/teacher/student/edit`, { method: "POST", headers: tp, body: JSON.stringify({ id: sid, name: "طالب اختبار معدّل", schedule: "٣ حصص/أسبوع", sessionType: "قرآن ٣٠ دقيقة", subscriptionStatus: "نشط", paid: 1, unpaid: 3 }) });
  rec("teacher student/edit", r.status === 200 && q("SELECT name FROM students WHERE id=?", sid)?.name === "طالب اختبار معدّل");
  r = await fetch(`${base}/api/teacher/student/hifz`, { method: "POST", headers: tp, body: JSON.stringify({ studentId: sid, track: "حفظ", currentSpot: "سورة الملك", traits: ["الالتزام بالحضور"], completedJuz: [30] }) });
  rec("teacher student/hifz", r.status === 200 && Boolean(q("SELECT student_id FROM student_hifz WHERE student_id=?", sid)));
  r = await fetch(`${base}/api/teacher/student/prepay`, { method: "POST", headers: tp, body: JSON.stringify({ studentId: sid, sessions: 1 }) });
  rec("teacher student/prepay", r.status === 200 && q("SELECT unpaid FROM students WHERE id=?", sid)?.unpaid === 2);
  r = await fetch(`${base}/api/teacher/session-card`, { method: "POST", headers: tp, body: JSON.stringify({ studentId: sid, date: "2026-12-19", rating: 5, homeworkText: "مراجعة" }) });
  rec("teacher /session-card", r.status === 200);
  r = await fetch(`${base}/api/teacher/settle`, { method: "POST", headers: tp, body: JSON.stringify({ items: [{ id: sid, sessions: 2 }], deductionJd: 0, note: "اختبار" }) });
  rec("teacher /settle", r.status === 200 && all("SELECT id FROM settlements WHERE teacher_id=?", tid).length >= 1);
  r = await fetch(`${base}/api/teacher/save`, { method: "POST", headers: tp, body: JSON.stringify({ students: all("SELECT id,name,schedule,session_type,subscription_status,paid,unpaid,note FROM students WHERE teacher_id=?", tid).map((s) => ({ id: s.id, name: s.name, schedule: s.schedule, sessionType: s.session_type, subscriptionStatus: s.subscription_status, paid: s.paid, unpaid: s.unpaid, note: s.note })) }) });
  rec("teacher /save", r.status === 200);
  r = await fetch(`${base}/api/teacher/student/delete`, { method: "POST", headers: tp, body: JSON.stringify({ id: sid }) });
  rec("teacher student/delete", r.status === 200 && q("SELECT archived FROM students WHERE id=?", sid)?.archived === 1);

  // ── lifecycle: admin student ops on a real existing student ──
  const someStudent = q("SELECT id, teacher_id FROM students WHERE archived=0 LIMIT 1");
  r = await j("/api/admin/student/upsert", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, student: { id: someStudent.id, name: "طالب اداري معدّل", schedule: "حصتان/أسبوع", sessionType: "قرآن ٣٠ دقيقة", subscriptionStatus: "نشط", paid: 2, unpaid: 2 } }) });
  rec("admin student/upsert (update)", r.status === 200 && q("SELECT name FROM students WHERE id=?", someStudent.id)?.name === "طالب اداري معدّل");
  r = await j("/api/admin/student/hifz", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, studentId: someStudent.id, track: "حفظ", currentSpot: "الجزء ٣٠" }) });
  rec("admin student/hifz", r.status === 200);
  r = await j("/api/admin/student/prepay", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, studentId: someStudent.id, sessions: 1 }) });
  rec("admin student/prepay", r.status === 200);
  r = await j("/api/admin/teacher/settle", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, settlements: [] }) });
  rec("admin teacher/settle", r.status === 200);
  r = await j("/api/admin/special-prepay/settle", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, settlements: [] }) });
  rec("admin special-prepay/settle", r.status === 200);
  r = await j("/api/admin/session-card", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, studentId: someStudent.id, date: "2026-12-19" }) });
  rec("admin session-card", r.status === 200);
  r = await j("/api/admin/receipt/create", { method: "POST", body: JSON.stringify({ teacherName: "اختبار إيصال", gender: "male", grossJod: 10, totalJod: 10 }) });
  rec("admin receipt/create", r.status === 200 && r.body?.id && q("SELECT id FROM snapshots WHERE id=?", r.body.id));
  r = await j("/api/admin/alert/resolve", { method: "POST", body: JSON.stringify({ kind: "extra", teacherId: someStudent.teacher_id, studentId: someStudent.id }) });
  rec("admin alert/resolve", r.status === 200 && all("SELECT id FROM alert_resolutions").length >= 1);
  r = await j("/api/admin/alerts/resolve-all", { method: "POST", body: JSON.stringify({ items: [{ kind: "extra", teacherId: someStudent.teacher_id, studentId: someStudent.id }] }) });
  rec("admin alerts/resolve-all", r.status === 200);
  // transfer: admin student/transfer
  const toTeacher = q("SELECT id FROM teachers WHERE archived=0 AND id<>? LIMIT 1", someStudent.teacher_id).id;
  r = await j("/api/admin/student/transfer", { method: "POST", body: JSON.stringify({ fromTeacherId: someStudent.teacher_id, toTeacherId: toTeacher, studentId: someStudent.id, carryAccount: true, financialNote: "اختبار" }) });
  rec("admin student/transfer", r.status === 200 && r.body?.transfer?.id && q("SELECT id FROM transfers WHERE id=?", r.body.transfer.id));
  // trash restore: delete the test teacher then restore
  r = await j("/api/admin/teacher/delete", { method: "POST", body: JSON.stringify({ id: tid }) });
  const trashRow = all("SELECT id FROM trash WHERE restored_at IS NULL ORDER BY at DESC LIMIT 1")[0];
  rec("admin teacher/delete", r.status === 200 && q("SELECT archived FROM teachers WHERE id=?", tid)?.archived === 1);
  r = await j("/api/admin/trash/restore", { method: "POST", body: JSON.stringify({ id: trashRow?.id }) });
  rec("admin trash/restore", r.status === 200 && q("SELECT archived FROM teachers WHERE id=?", tid)?.archived === 0);
  r = await j("/api/admin/student/certificate/delete", { method: "POST", body: JSON.stringify({ teacherId: someStudent.teacher_id, studentId: someStudent.id, certId: "__none__" }) });
  rec("admin student/certificate/delete (graceful 404)", r.status === 404);
  r = await j("/api/admin/student/delete", { method: "POST", body: JSON.stringify({ teacherId: toTeacher, studentId: "__none__" }) });
  rec("admin student/delete (graceful 404)", r.status === 404);
  r = await j("/api/admin-auth/logout", { method: "POST", body: "{}" });
  rec("admin-auth/logout", r.status === 200);

  // ── Phase A: shape-probe every write route with {} (never 5xx) ──
  const writeRoutes = [
    ["POST", "/api/public/register"], ["POST", "/api/public/login"], ["POST", "/api/snapshot/create"],
    ["POST", "/api/report-pdf"], ["POST", "/api/cert-pdf"], ["POST", "/api/teacher/verify-pin"], ["POST", "/api/teacher/pin"],
    ["POST", "/api/teacher/profile"], ["POST", "/api/teacher/intake"], ["POST", "/api/teacher/payout-ready"], ["POST", "/api/teacher/save"],
    ["POST", "/api/teacher/student/add"], ["POST", "/api/teacher/student/edit"], ["POST", "/api/teacher/student/delete"],
    ["POST", "/api/teacher/student/hifz"], ["POST", "/api/teacher/student/prepay"], ["POST", "/api/teacher/session-card"],
    ["POST", "/api/teacher/settle"], ["POST", "/api/admin-auth/login"], ["POST", "/api/admin-auth/logout"],
    ["POST", "/api/admin/teacher/upsert"], ["POST", "/api/admin/teacher/delete"], ["POST", "/api/admin/teacher/reset-pin"],
    ["POST", "/api/admin/teacher/intake"], ["POST", "/api/admin/student/upsert"], ["POST", "/api/admin/student/delete"],
    ["POST", "/api/admin/student/hifz"], ["POST", "/api/admin/student/prepay"], ["POST", "/api/admin/student/certificate/delete"],
    ["POST", "/api/admin/student/transfer"], ["POST", "/api/admin/teacher/settle"], ["POST", "/api/admin/special-prepay/settle"],
    ["POST", "/api/admin/session-card"], ["POST", "/api/admin/receipt/create"], ["POST", "/api/admin/trash/restore"],
    ["POST", "/api/admin/alert/resolve"], ["POST", "/api/admin/alerts/resolve-all"],
  ];
  const shape = [];
  for (const [mth, p] of writeRoutes) {
    const rr = await fetch(base + p, { method: mth, headers: { "Content-Type": "application/json", "X-Admin-Token": SITE, "X-Admin-Session": "invalid" }, body: "{}" });
    shape.push({ route: `${mth} ${p}`, status: rr.status, serverError: rr.status >= 500 });
  }
  const fivexx = shape.filter((s) => s.serverError);
  rec("shape-probe: no 5xx on any write route", fivexx.length === 0, fivexx.map((s) => s.route + "→" + s.status).join(", ") || "all < 500");

  // ── write-endpoint authorization: anonymous callers must be refused ──
  const anonB64 = Buffer.from("%PDF-1.4 anon probe").toString("base64");
  for (const [label, path, body] of [
    ["report-pdf", "/api/report-pdf", { dataBase64: anonB64 }],
    ["cert-pdf", "/api/cert-pdf", { certId: "__none__", dataBase64: anonB64 }],
    ["snapshot/create", "/api/snapshot/create", { teacherId: "x" }],
  ]) {
    const rr = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    rec(`${label} anonymous → 401/403 (write protected)`, rr.status === 401 || rr.status === 403, "status " + rr.status);
  }

  db.close();
  fs.writeFileSync(path.join(ROOT, "recovery", "har-private", "phase04-mutations.json"), JSON.stringify({
    generatedAt: new Date().toISOString(), durationMs: Date.now() - t0,
    database: "isolated copy (temp)", port: PORT,
    passed: board.filter((b) => b.ok).length, failed: board.filter((b) => !b.ok).length,
    board, shapeProbe: shape,
  }, null, 2));
  console.log(board.map((b) => `${b.ok ? "✓" : "✗"} ${b.name}${b.detail ? "  [" + b.detail + "]" : ""}`).join("\n"));
  console.log(`\nlive-endpoint checks: ${board.filter((b) => b.ok).length}/${board.length} passed; shape-probe routes: ${shape.length}, 5xx: ${fivexx.length}`);
};

try { await run(); }
catch (e) { console.error("SUITE ERROR:", e.message); rec("suite", false, e.message); }
finally {
  try { srv.kill("SIGKILL"); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
process.exit(board.some((b) => !b.ok) ? 1 : 0);
