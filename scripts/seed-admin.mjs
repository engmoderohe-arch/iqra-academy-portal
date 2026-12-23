/**
 * Create (or update) the administration account.
 *
 * Usage:
 *   ADMIN_USERNAME=... ADMIN_PASSWORD=... ADMIN_PIN=... node scripts/seed-admin.mjs
 *
 * Credentials are read from the environment so they are never written into the
 * repository, shell history or process listing. Only scrypt hashes are stored.
 * If the account already exists, its password/PIN are rotated.
 */
import crypto from "node:crypto";
import { migrate, one, run, nowIso, makeId } from "../server/db.js";
import { hashSecret } from "../server/auth.js";

migrate();

const username = String(process.env.ADMIN_USERNAME || "").trim();
const password = String(process.env.ADMIN_PASSWORD || "");
const pin = String(process.env.ADMIN_PIN || "");
const displayName = String(process.env.ADMIN_DISPLAY_NAME || "إدارة الأكاديمية").trim();
const role = String(process.env.ADMIN_ROLE || "superadmin").trim();

if (!username || !password || !pin) {
  console.error("✗ يجب تمرير ADMIN_USERNAME و ADMIN_PASSWORD و ADMIN_PIN عبر متغيرات البيئة.");
  console.error("  مثال: ADMIN_USERNAME=admin ADMIN_PASSWORD='…' ADMIN_PIN='…' npm run seed:admin");
  process.exit(1);
}
if (password.length < 8) { console.error("✗ كلمة المرور يجب أن تكون ٨ أحرف على الأقل."); process.exit(1); }
if (!/^\d{4,6}$/.test(pin)) { console.error("✗ رمز PIN يجب أن يكون من ٤ إلى ٦ أرقام."); process.exit(1); }

const pw = hashSecret(password);
const pn = hashSecret(pin);
const existing = one("SELECT id FROM admin_users WHERE username = ?", username);
const now = nowIso();

if (existing) {
  run(
    `UPDATE admin_users SET password_hash=?, password_salt=?, pin_hash=?, pin_salt=?,
       display_name=?, role=?, active=1, failed_attempts=0, locked_until=NULL, updated_at=? WHERE id=?`,
    pw.hash, pw.salt, pn.hash, pn.salt, displayName, role, now, existing.id,
  );
  console.log(`✓ تم تحديث حساب الإدارة: ${username}`);
} else {
  run(
    `INSERT INTO admin_users (id,username,password_hash,password_salt,pin_hash,pin_salt,display_name,role,active,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
    makeId("adm", 6), username, pw.hash, pw.salt, pn.hash, pn.salt, displayName, role, now, now,
  );
  console.log(`✓ تم إنشاء حساب الإدارة: ${username}`);
}

// Rotate the signing secret if the caller supplies a new one.
if (process.env.SESSION_SECRET) {
  run(
    `INSERT INTO settings (key, value_json, updated_at) VALUES ('session_secret', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    JSON.stringify(process.env.SESSION_SECRET), now,
  );
  console.log("✓ تم تحديث سر الجلسات (SESSION_SECRET).");
}
void crypto;
