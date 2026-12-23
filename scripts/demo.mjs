/**
 * ISOLATED DEMO environment — safe, reproducible, no private data.
 *
 * Prepares a completely separate demo database (default: app/data-demo, which is
 * git-ignored) with a demo administrator, one demo teacher and a few demo
 * students, then starts the server in the foreground. It NEVER touches the
 * preserved migration database (app/data/iqra.db) or any private export.
 *
 * Usage:
 *   node scripts/demo.mjs            # uses ./data-demo, prints URLs + credentials
 *   DEMO_DATA_DIR=/abs/path node scripts/demo.mjs
 *
 * Stop with Ctrl-C.
 */
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEMO_DIR = process.env.DEMO_DATA_DIR || path.join(APP, "data-demo");

// ── Point the whole process at the demo database BEFORE importing db.js ──────
process.env.DATA_DIR = DEMO_DIR;
fs.mkdirSync(DEMO_DIR, { recursive: true });

const { migrate, run, one, nowIso } = await import("../server/db.js");
const { hashSecret } = await import("../server/auth.js");
migrate();

// ── Demo secrets (generated per run so nothing predictable is committed) ─────
const SITE = process.env.ADMIN_SITE_TOKEN || "adm_demo_" + crypto.randomBytes(6).toString("hex");
process.env.ADMIN_SITE_TOKEN = SITE;
process.env.SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(48).toString("base64url");
process.env.NODE_ENV = process.env.NODE_ENV || "development";

const ADMIN = { username: "demo_admin", password: "demo-password-123", pin: "1234" };
const TEACHER = { id: "t_demo_teacher", token: "iq_demo_teacher", name: "معلمة العرض", pin: "1234" };

const now = nowIso();

// Admin (idempotent): rotate to the known demo credentials every run.
{
  const pw = hashSecret(ADMIN.password), pn = hashSecret(ADMIN.pin);
  const existing = one("SELECT id FROM admin_users WHERE username = ?", ADMIN.username);
  if (existing) {
    run(`UPDATE admin_users SET password_hash=?,password_salt=?,pin_hash=?,pin_salt=?,display_name=?,role='superadmin',active=1,failed_attempts=0,locked_until=NULL,updated_at=? WHERE id=?`,
      pw.hash, pw.salt, pn.hash, pn.salt, "إدارة العرض التجريبي", now, existing.id);
  } else {
    run(`INSERT INTO admin_users (id,username,password_hash,password_salt,pin_hash,pin_salt,display_name,role,active,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
      "adm_demo", ADMIN.username, pw.hash, pw.salt, pn.hash, pn.salt, "إدارة العرض التجريبي", "superadmin", now, now);
  }
}

// Teacher (idempotent) with a readable demo PIN.
{
  const tp = hashSecret(TEACHER.pin);
  run(`INSERT INTO teachers (id,name,gender,phone,cliq,access_token,pin_hash,pin_salt,pin_is_set,sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,1,0,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,access_token=excluded.access_token,pin_hash=excluded.pin_hash,pin_salt=excluded.pin_salt,pin_is_set=1,updated_at=excluded.updated_at`,
    TEACHER.id, TEACHER.name, "female", "0790000000", "", TEACHER.token, tp.hash, tp.salt, now, now);
}

// A few demo students (idempotent).
const STUDENTS = [
  { id: "s_demo_1", name: "طالبة العرض الأولى", schedule: "يومي", paid: 12, unpaid: 2 },
  { id: "s_demo_2", name: "طالبة العرض الثانية", schedule: "حصتان/أسبوع", paid: 3, unpaid: 0 },
  { id: "s_demo_3", name: "طالبة العرض الثالثة", schedule: "حصتان/أسبوع", paid: 0, unpaid: 4 },
];
for (const s of STUDENTS) {
  run(`INSERT INTO students (id,teacher_id,name,schedule,session_type,paid,unpaid,status,subscription_status,sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,schedule=excluded.schedule,paid=excluded.paid,unpaid=excluded.unpaid,updated_at=excluded.updated_at`,
    s.id, TEACHER.id, s.name, s.schedule, "قرآن ٣٠ دقيقة", s.paid, s.unpaid, "active", "نشط", 0, now, now);
}

const PORT = process.env.PORT && process.env.PORT !== "0" ? process.env.PORT : "3010";
const HOST = process.env.HOST || "127.0.0.1";

console.log("─".repeat(64));
console.log("  العرض التجريبي المحلي — أكاديمية اقرأ");
console.log("─".repeat(64));
console.log(`  قاعدة العرض (معزولة): ${DEMO_DIR}`);
console.log(`  لوحة الإدارة:  http://${HOST}:${PORT}/?admin=${SITE}`);
console.log(`    المستخدم: ${ADMIN.username} · كلمة المرور: ${ADMIN.password} · PIN: ${ADMIN.pin}`);
console.log(`  بوابة المعلمة: http://${HOST}:${PORT}/?t=${TEACHER.token}`);
console.log(`    PIN المعلمة: ${TEACHER.pin}`);
console.log(`  انضمام عام:    http://${HOST}:${PORT}/?join=female  ·  /?join=male`);
console.log("─".repeat(64));
console.log("  (الإيقاف بـ Ctrl-C — القاعدة الخاصة بالإنتاج لا تُلمَس)");
console.log("─".repeat(64));

const child = spawn("node", ["server/index.js"], { cwd: APP, stdio: "inherit", env: process.env });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
