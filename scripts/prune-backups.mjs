/**
 * Backup retention: keep the newest N database backups (and their .meta.json),
 * delete the rest. Deterministic and safe — it only ever touches files that
 * match this app's own naming scheme inside the backups directory.
 *
 * Usage:  node scripts/prune-backups.mjs [--keep N] [--max-age-days D] [dir]
 *   --keep N        keep the N most recent `iqra-*.db` (default 14)
 *   --max-age-days D  additionally delete any backup older than D days (optional)
 *   dir             backups directory (default: $DATA_DIR/backups)
 *
 * Exit code 0. Prints exactly which files were removed.
 */
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../server/db.js";

const args = process.argv.slice(2);
const numArg = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const keep = numArg("--keep", 14);
const maxAgeDays = numArg("--max-age-days", 0);
const dir = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a)) || path.join(DATA_DIR, "backups");

if (!fs.existsSync(dir)) {
  console.log("… لا يوجد مجلد نسخ احتياطية:", dir);
  process.exit(0);
}

const all = fs.readdirSync(dir)
  .filter((f) => /^iqra-.*\.db$/.test(f))
  .map((f) => {
    const full = path.join(dir, f);
    return { f, full, mtime: fs.statSync(full).mtimeMs };
  })
  .sort((a, b) => b.mtime - a.mtime); // newest first

const cutoff = maxAgeDays > 0 ? Date.now() - maxAgeDays * 86400_000 : 0;
const removed = [];
all.forEach((b, i) => {
  const tooOld = cutoff > 0 && b.mtime < cutoff;
  if (i < keep && !tooOld) return;
  for (const victim of [b.full, b.full.replace(/\.db$/, ".meta.json")]) {
    if (fs.existsSync(victim)) { fs.rmSync(victim, { force: true }); removed.push(path.basename(victim)); }
  }
});

console.log("─".repeat(60));
console.log(`تقليم النسخ الاحتياطية — المجلد: ${dir}`);
console.log(`  الموجود: ${all.length} · محفوظ: ${Math.min(keep, all.length)} (keep=${keep}${maxAgeDays ? ", max-age-days=" + maxAgeDays : ""}) · حُذف: ${removed.length}`);
if (removed.length) console.log("  الحذف:", removed.join(", "));
console.log("─".repeat(60));
