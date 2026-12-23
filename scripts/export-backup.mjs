/**
 * Export the whole database back into the ORIGINAL backup shape
 * (the format `/api/admin/download-backup` produced on Tab.bot), so existing
 * external tooling and the academy's own records keep working.
 *
 * Uses the SAME lossless builder as the HTTP endpoint (server/backup-export.js),
 * so a CLI export and an API export are byte-for-byte equivalent in structure and
 * the file round-trips through scripts/import-backup.mjs without data loss.
 *
 * Usage: node scripts/export-backup.mjs [out-file]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { one, migrate } from "../server/db.js";
import { buildBackupPayload } from "../server/backup-export.js";
import { todayIso, getWeekStartSatForIso } from "../server/logic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
migrate();

const today = todayIso();
const weekStart = getWeekStartSatForIso(today);
const payload = buildBackupPayload({ today, weekStart });

const file = process.argv[2] || path.join(ROOT, "app", "data", "backups", `iqra-backup-${today}.json`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(payload, null, 2), "utf8");

const settlements = one("SELECT COUNT(*) n FROM settlements").n;
console.log("─".repeat(60));
console.log("✓ تم تصدير النسخة الاحتياطية:", file);
console.log(`  معلمون: ${payload.teacherCount} · طلاب: ${payload.studentCount} · تسويات: ${settlements}`);
console.log("─".repeat(60));
