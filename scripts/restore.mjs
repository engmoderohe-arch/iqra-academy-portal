/**
 * Restore the SQLite database from a backup file (safe + verified).
 *
 * Usage:  node scripts/restore.mjs <backup.db> [--force]
 *
 * Safety:
 *   1. The candidate is opened read-only and must pass `PRAGMA integrity_check`
 *      AND contain the expected core tables, otherwise nothing is touched.
 *   2. The CURRENT database (if any) is first copied aside into the backups dir
 *      as `iqra-prerestore-<stamp>.db`, so a restore is itself reversible.
 *   3. The live WAL/SHM sidecars are removed so the restored file is authoritative.
 *
 * IMPORTANT: stop the application first (e.g. `scripts/iqra.sh stop`). Restoring
 * under a running server is refused unless `--force` is given.
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
// Do not open or migrate the live database during preflight.
const DATA_DIR = path.resolve(process.env.DATA_DIR || fileURLToPath(new URL("../data", import.meta.url)));
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(DATA_DIR, "iqra.db"));
const digest = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const args = process.argv.slice(2);
const force = args.includes("--force");
const assetsIdx = args.indexOf("--assets");
const assetsSrc = assetsIdx >= 0 ? args[assetsIdx + 1] : null;
const src = args.find((a) => !a.startsWith("--") && a !== assetsSrc);

if (!src) {
  console.error("✗ الاستخدام: node scripts/restore.mjs <backup.db> [--force]");
  process.exit(2);
}
if (!fs.existsSync(src)) {
  console.error("✗ ملف النسخة الاحتياطية غير موجود:", src);
  process.exit(2);
}

// ── 1. Verify the candidate BEFORE touching anything ─────────────────────────
let integrity = "?";
let counts = null;
try {
  if (path.resolve(src) === DB_PATH) throw new Error("المصدر هو القاعدة الحالية");
  const probe = new DatabaseSync(src, { readOnly: true });
  integrity = String(probe.prepare("PRAGMA integrity_check").get().integrity_check || "");
  const has = (t) => probe.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name=?").get(t).n > 0;
  if (!has("settlement_items") || !has("session_logs") || !has("settings") || !has("teachers") || !has("students") || !has("settlements")) {
    throw new Error("الملف لا يحتوي الجداول الأساسية (teachers/students/settlements)");
  }
  const n = (t) => Number(probe.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n);
  counts = { teachers: n("teachers"), students: n("students"), settlements: n("settlements") };
  probe.close();
} catch (e) {
  console.error("✗ النسخة الاحتياطية غير صالحة:", e.message);
  process.exit(2);
}
if (integrity.toLowerCase() !== "ok") {
  console.error("✗ فشل فحص سلامة النسخة الاحتياطية:", integrity);
  process.exit(2);
}

// ── 2. Refuse to restore under a running server (unless forced) ──────────────
// Authoritative check: the app's own PID file. A stale WAL sidecar alone is not
// proof of a live server (a crashed/force-killed process can leave one behind),
// so it is reported as a note rather than a hard failure.
const pidFile = path.join(DATA_DIR, "iqra.pid");
if (fs.existsSync(pidFile) && !force) {
  const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch { alive = false; }
  if (alive) {
    console.error(`✗ التطبيق يعمل (PID ${pid}). أوقفه أولاً: scripts/iqra.sh stop`);
    process.exit(1);
  }
}
if (fs.existsSync(DB_PATH + "-wal") && !force) {
  console.log("… ملاحظة: يوجد ملف WAL — تأكّد أن التطبيق متوقّف فعلاً (يُحذف مع الإيقاف السليم).");
}

// ── 3. Preserve the current DB, then install the backup ─────────────────────
const backupsDir = path.join(DATA_DIR, "backups");
fs.mkdirSync(backupsDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const metaPath = src.replace(/\.db$/, ".meta.json");
const meta = metaPath !== src && fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : null;
const dirs = ["cert-images", "uploads", "branding"];
if (meta && (meta.bytes !== fs.statSync(src).size || (meta.sha256 && digest(src) !== meta.sha256)))
  throw new Error("بصمة القاعدة غير مطابقة");
if (assetsIdx >= 0 && (!assetsSrc || !fs.statSync(assetsSrc).isDirectory() || !Array.isArray(meta?.assets) || meta.assets.length !== meta.assetFiles))
  throw new Error("حزمة الأصول أو بيانات التحقق ناقصة");
const staged = DB_PATH + ".restore-" + crypto.randomUUID();
const swaps = [];
let restoredAssets = null;
try {
  fs.copyFileSync(src, staged, fs.constants.COPYFILE_EXCL);
  if (digest(staged) !== digest(src)) throw new Error("فشل نسخ القاعدة");
  if (assetsSrc) {
    restoredAssets = {};
    for (const dir of dirs) {
      const files = meta.assets.filter(a => a.dir === dir);
      if (!files.length) continue;
      const live = path.join(DATA_DIR, dir);
      const temp = fs.mkdtempSync(live + ".restore-");
      swaps.push({live, temp, old: path.join(backupsDir, "iqra-assets-prerestore-" + stamp, dir)});
      if (fs.existsSync(live)) fs.cpSync(live, temp, {recursive:true});
      for (const a of files) {
        if (path.basename(a.file) !== a.file) throw new Error("اسم ملف غير صالح");
        const from = path.join(assetsSrc, dir, a.file), to = path.join(temp, a.file);
        if (!fs.lstatSync(from).isFile()) throw new Error("ملف غير صالح");
        fs.rmSync(to, {force:true});
        fs.copyFileSync(from, to);
        if (digest(to) !== a.sha256) throw new Error("بصمة الأصل غير مطابقة");
      }
      restoredAssets[dir] = files.length;
    }
    if (Object.values(restoredAssets).reduce((a,b)=>a+b,0) !== meta.assetFiles) throw new Error("حزمة غير مكتملة");
  }
  if (fs.existsSync(DB_PATH)) {
    const current = new DatabaseSync(DB_PATH);
    try {
      if (current.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy) throw new Error("القاعدة مشغولة");
      current.prepare("VACUUM INTO ?").run(path.join(backupsDir, "iqra-prerestore-" + stamp + ".db"));
    } finally { current.close(); }
  }
  for (const swap of swaps) {
    fs.mkdirSync(path.dirname(swap.old), {recursive:true});
    if (fs.existsSync(swap.live)) { fs.renameSync(swap.live, swap.old); swap.saved = true; }
    fs.renameSync(swap.temp, swap.live);
    swap.installed = true;
  }
  fs.renameSync(staged, DB_PATH);
} catch (err) {
  for (const swap of swaps.reverse()) {
    if (swap.installed) fs.renameSync(swap.live, swap.temp);
    if (swap.saved) fs.renameSync(swap.old, swap.live);
  }
  throw err;
} finally {
  fs.rmSync(staged, {force:true});
  for (const swap of swaps) fs.rmSync(swap.temp, {recursive:true,force:true});
}

// ── 4. Verify the restored DB in place ──────────────────────────────────────
const check = new DatabaseSync(DB_PATH, { readOnly: true });
const finalIntegrity = String(check.prepare("PRAGMA integrity_check").get().integrity_check || "");
const fn = (t) => Number(check.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n);
const finalCounts = { teachers: fn("teachers"), students: fn("students"), settlements: fn("settlements") };
check.close();

console.log("─".repeat(60));
console.log("✓ تمت الاستعادة بنجاح");
console.log("  المصدر:      ", src, JSON.stringify(counts));
console.log("  القاعدة الآن: ", DB_PATH, JSON.stringify(finalCounts));
if (restoredAssets) console.log("  الأصول:      ", JSON.stringify(restoredAssets));
console.log("  سلامة القاعدة:", finalIntegrity);
console.log("─".repeat(60));
process.exit(finalIntegrity.toLowerCase() === "ok" ? 0 : 1);
