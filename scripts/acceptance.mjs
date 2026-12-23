import { migrationSource } from "./migration-source.mjs";
/**
 * CLIENT ACCEPTANCE environment management.
 *
 *   node scripts/acceptance.mjs init     # (re)build acceptance from the protected
 *                                        #  baseline + create a secure admin
 *   node scripts/acceptance.mjs reset    # restore acceptance to the baseline
 *
 * The acceptance database is a WRITABLE copy of the verified migration baseline.
 * The baseline itself is never opened for writing here. Credentials are written
 * to app/data-acceptance/OWNER-ACCESS.txt (git-ignored) — never to source code.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_DIR = path.join(APP, "data-baseline");
const ACCEPT_DIR = path.join(APP, "data-acceptance");
const BASELINE = path.join(BASELINE_DIR, "iqra.db");
const ACCEPT_DB = path.join(ACCEPT_DIR, "iqra.db");
const ENV_FILE = path.join(ACCEPT_DIR, "acceptance.env");
const ACCESS = path.join(ACCEPT_DIR, "OWNER-ACCESS.txt");

const cmd = process.argv[2] || "init";

if (!fs.existsSync(BASELINE)) {
  console.error("✗ لا توجد قاعدة أساس مُتحقَّقة:", BASELINE);
  console.error("  شغّل الترحيل أولاً (migrate + import-backup) لبناء الأساس.");
  process.exit(1);
}
fs.mkdirSync(ACCEPT_DIR, { recursive: true });

// ── reset: atomic copy of the baseline into the acceptance DB ────────────────
// `reset` restores the DATA only; it must also (re)create the acceptance admin
// account, otherwise a baseline copy would have no working login and the env
// would be unusable after a reset.
function reset() {
  const stage = fs.mkdtempSync(path.join(ACCEPT_DIR, ".reset-"));
  try {
    const tmp = path.join(stage, "iqra.db");
    fs.copyFileSync(BASELINE, tmp);
    fs.chmodSync(tmp, 0o600);
    const source = migrationSource();
    if (source) execFileSync(process.execPath, ["scripts/backfill-parent-card-activities.mjs",
      "--dir", stage, "--source", source], { cwd: APP, stdio: "pipe" });
    for (const ext of ["-wal", "-shm"]) fs.rmSync(ACCEPT_DB + ext, { force: true });
    fs.renameSync(tmp, ACCEPT_DB);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  syncCertAssets();
  seedAcceptanceAdmin();
  console.log("✓ أُعيد ضبط بيئة القبول من الأساس المُتحقَّق:", path.relative(APP, ACCEPT_DB));
}

// ── acceptance admin account (credentials from the git-ignored env, else new) ──
function loadEnvFile() {
  const env = {};
  if (fs.existsSync(ENV_FILE)) for (const line of fs.readFileSync(ENV_FILE, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2];
  }
  return env;
}
function seedAcceptanceAdmin(existingEnv) {
  const env = existingEnv || loadEnvFile();
  if (!fs.existsSync(ENV_FILE)) return null; // nothing to seed yet (init will create it)
  const password = env.OWNER_PASSWORD || crypto.randomBytes(9).toString("base64url");
  const pin = env.OWNER_PIN || String(100000 + (crypto.randomBytes(3).readUIntBE(0, 3) % 900000));
  execFileSync("node", ["scripts/seed-admin.mjs"], {
    cwd: APP, stdio: "pipe",
    env: { ...process.env, DATA_DIR: ACCEPT_DIR, ADMIN_USERNAME: "owner", ADMIN_PASSWORD: password, ADMIN_PIN: pin, ADMIN_DISPLAY_NAME: "إدارة الأكاديمية (قبول العميل)" },
  });
  return { username: "owner", password, pin };
}

// ── certificate/image assets live beside the DB, so they must follow it ──────
function syncCertAssets() {
  const base = path.join(BASELINE_DIR, "cert-images");
  const canonical = path.resolve(APP, "..", "recovery", "data-private", "cert-images");
  const source = fs.existsSync(base) ? base : (fs.existsSync(canonical) ? canonical : null);
  if (!source) { console.warn("⚠ لا مصدر لصور الشهادات — ستبقى الشهادات بلا صور في القبول"); return; }
  try {
    execFileSync("node", ["scripts/sync-cert-assets.mjs", "--source", source, "--data", ACCEPT_DIR, "--quiet"], { cwd: APP, stdio: "pipe" });
  } catch (e) { console.warn("⚠ فشل مزامنة صور الشهادات:", String(e.stderr || e.message).trim()); }
}

if (cmd === "reset") { reset(); process.exit(0); }
if (cmd !== "init") { console.error("الاستخدام: node scripts/acceptance.mjs {init|reset}"); process.exit(2); }

reset();

// ── env: stable secrets for this machine (git-ignored) ───────────────────────
let env = {};
if (fs.existsSync(ENV_FILE)) for (const line of fs.readFileSync(ENV_FILE, "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2];
}
env.DATA_DIR = ACCEPT_DIR;
env.HOST = "127.0.0.1";
env.PORT = env.PORT || "3030";
env.NODE_ENV = env.NODE_ENV || "development";
env.SESSION_SECRET = env.SESSION_SECRET || crypto.randomBytes(48).toString("base64url");
env.ADMIN_SITE_TOKEN = env.ADMIN_SITE_TOKEN || ("adm_" + crypto.randomBytes(16).toString("hex"));
env.BACKUP_KEEP = env.BACKUP_KEEP || "14";

// ── secure admin account (credentials stored separately, never in source) ─────
const ADMIN = {
  username: "owner",
  password: env.OWNER_PASSWORD || crypto.randomBytes(9).toString("base64url"),
  pin: env.OWNER_PIN || String(100000 + (crypto.randomBytes(3).readUIntBE(0, 3) % 900000)),
};
env.OWNER_PASSWORD = ADMIN.password; env.OWNER_PIN = ADMIN.pin;

execFileSync("node", ["scripts/seed-admin.mjs"], {
  cwd: APP, stdio: "pipe",
  env: { ...process.env, DATA_DIR: ACCEPT_DIR, ADMIN_USERNAME: ADMIN.username, ADMIN_PASSWORD: ADMIN.password, ADMIN_PIN: ADMIN.pin, ADMIN_DISPLAY_NAME: "إدارة الأكاديمية (قبول العميل)" },
});

fs.writeFileSync(ENV_FILE, Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });

const cfg = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8"));
fs.writeFileSync(ACCESS, [
  "أكاديمية اقرأ — بيانات دخول بيئة قبول العميل (محلية، سرّية)",
  "=".repeat(60),
  `التاريخ: ${new Date().toISOString()}`,
  `قاعدة البيانات: ${ACCEPT_DB}`,
  "",
  "لوحة الإدارة:",
  `  الرابط:    http://127.0.0.1:${env.PORT}/?admin=${env.ADMIN_SITE_TOKEN}`,
  `  المستخدم:  ${ADMIN.username}`,
  `  كلمة المرور: ${ADMIN.password}`,
  `  PIN:       ${ADMIN.pin}`,
  "",
  "ملاحظة: هذا الملف سرّي ومُهمَل من Git. لا تشاركه ولا ترفعه.",
  "=".repeat(60),
].join("\n"), { mode: 0o600 });

console.log("─".repeat(60));
console.log("✓ بيئة القبول جاهزة (نسخة قابلة للكتابة من الأساس المُتحقَّق)");
console.log(`  الإصدار: ${cfg.version}`);
console.log(`  القاعدة: ${ACCEPT_DB}`);
console.log(`  الإعداد: ${ENV_FILE}  ·  بيانات الدخول: ${ACCESS}`);
console.log(`  لوحة الإدارة: http://127.0.0.1:${env.PORT}/?admin=<مخفي في الملف>`);
console.log("─".repeat(60));
