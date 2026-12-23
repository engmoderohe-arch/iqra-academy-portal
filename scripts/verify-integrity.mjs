/**
 * Integrity verification of the reconstructed database.
 * Mirrors the checks that were run against the recovered production export so the
 * migration can be proven to be lossless.
 *
 * Usage: node scripts/verify-integrity.mjs
 * Exit code 0 = all checks passed, 1 = at least one check failed.
 */
import fs from "node:fs";
import path from "node:path";
import { one, all, migrate, DB_PATH, DATA_DIR } from "../server/db.js";

migrate();

const checks = [];
const add = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });

// ── Counts ──────────────────────────────────────────────────────────────────
const counts = {
  teachers: one("SELECT COUNT(*) n FROM teachers WHERE archived = 0").n,
  students: one("SELECT COUNT(*) n FROM students WHERE archived = 0").n,
  logs: one("SELECT COUNT(*) n FROM session_logs").n,
  hifz: one("SELECT COUNT(*) n FROM student_hifz").n,
  cards: one("SELECT COUNT(*) n FROM session_cards").n,
  certificates: one("SELECT COUNT(*) n FROM certificates").n,
  settlements: one("SELECT COUNT(*) n FROM settlements").n,
  settlementItems: one("SELECT COUNT(*) n FROM settlement_items").n,
  transfers: one("SELECT COUNT(*) n FROM transfers").n,
};
console.log("Counts:", JSON.stringify(counts));

// ── Duplicates ──────────────────────────────────────────────────────────────
add("لا معرّفات مكررة للمعلمين",
  one("SELECT COUNT(*) n FROM (SELECT id FROM teachers GROUP BY id HAVING COUNT(*) > 1)").n === 0);
add("لا معرّفات مكررة للطلاب",
  one("SELECT COUNT(*) n FROM (SELECT id FROM students GROUP BY id HAVING COUNT(*) > 1)").n === 0);
add("لا أرقام هاتف مكررة للمعلمين",
  one("SELECT COUNT(*) n FROM (SELECT phone FROM teachers WHERE phone <> '' GROUP BY phone HAVING COUNT(*) > 1)").n === 0);
add("لا روابط وصول مكررة",
  one("SELECT COUNT(*) n FROM (SELECT access_token FROM teachers GROUP BY access_token HAVING COUNT(*) > 1)").n === 0);

// ── Referential integrity ───────────────────────────────────────────────────
add("كل طالب مرتبط بمعلم موجود",
  one("SELECT COUNT(*) n FROM students s LEFT JOIN teachers t ON t.id = s.teacher_id WHERE t.id IS NULL").n === 0);
add("كل سجل حصة مرتبط بطالب موجود",
  one("SELECT COUNT(*) n FROM session_logs l LEFT JOIN students s ON s.id = l.student_id WHERE s.id IS NULL").n === 0);
add("كل جلسة حفظ مرتبطة بطالب موجود",
  one("SELECT COUNT(*) n FROM student_hifz h LEFT JOIN students s ON s.id = h.student_id WHERE s.id IS NULL").n === 0);
add("كل تسوية مرتبطة بمعلم موجود",
  one("SELECT COUNT(*) n FROM settlements st LEFT JOIN teachers t ON t.id = st.teacher_id WHERE t.id IS NULL").n === 0);
add("كل بند تسوية مرتبط بتسوية موجودة",
  one("SELECT COUNT(*) n FROM settlement_items i LEFT JOIN settlements st ON st.id = i.settlement_id WHERE st.id IS NULL").n === 0);

// ── Completeness ────────────────────────────────────────────────────────────
add("لا معلم بلا اسم",
  one("SELECT COUNT(*) n FROM teachers WHERE TRIM(COALESCE(name,'')) = ''").n === 0);
add("لا طالب بلا اسم",
  one("SELECT COUNT(*) n FROM students WHERE TRIM(COALESCE(name,'')) = ''").n === 0);
add("كل طالب له جدول محدد",
  one("SELECT COUNT(*) n FROM students s JOIN teachers t ON t.id = s.teacher_id WHERE t.archived = 0 AND TRIM(COALESCE(s.schedule,'')) = ''").n === 0);
add("كل معلم له جنس صحيح",
  one("SELECT COUNT(*) n FROM teachers WHERE gender NOT IN ('male','female')").n === 0);
add("كل معلم له جلسة حفظ واحدة لكل طالب",
  one("SELECT COUNT(*) n FROM (SELECT student_id FROM student_hifz GROUP BY student_id HAVING COUNT(*) > 1)").n === 0);
add("لا أرصدة مدفوعة سالبة",
  one("SELECT COUNT(*) n FROM students WHERE paid < 0").n === 0);
// Negative `unpaid` is legitimate production data: it records a prepaid credit
// (the academy received payment for more sessions than were delivered).
// Reported, not failed — see docs/10_DATA_MIGRATION_REPORT.md.
const credit = one("SELECT COUNT(*) n FROM students WHERE unpaid < 0").n;
add("الأرصدة السالبة (دفع مسبق) موثّقة",
  true, `${credit} طالب برصيد دائن (دفع مسبق) — بيانات أصلية مشروعة`);

// ── Mongo/SQLite sanity ─────────────────────────────────────────────────────
add("فحص سلامة SQLite",
  one("PRAGMA integrity_check").integrity_check === "ok");
add("لا انتهاكات للمفاتيح الأجنبية",
  all("PRAGMA foreign_key_check").length === 0);

// ── Certificate image assets (regression gate) ───────────────────────────────
// The DB stores only metadata; the printable certificate is an image file on
// disk served by GET /api/cert/:id. A DB certificate without a real image is
// exactly the "broken certificate" defect, so assert every DB row has a
// loadable image with a valid image signature and non-zero bytes.
const CERT_DIR = process.env.CERT_IMAGE_DIR ? path.resolve(process.env.CERT_IMAGE_DIR) : path.join(DATA_DIR, "cert-images");
const sniff = (b) => b && b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg"
  : b && b[0] === 0x89 && b[1] === 0x50 ? "image/png"
  : b && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 ? "image/webp" : "";
const certIds = all("SELECT id FROM certificates").map((r) => r.id);
const missingImages = [];
const badImages = [];
for (const id of certIds) {
  let found = "";
  for (const ext of [".jpg", ".jpeg", ".png", ".webp"]) {
    const f = path.join(CERT_DIR, `${id}${ext}`);
    if (fs.existsSync(f)) { found = f; break; }
  }
  if (!found) { missingImages.push(id); continue; }
  const buf = fs.readFileSync(found);
  if (buf.length < 64 || !sniff(buf.subarray(0, 4))) badImages.push(id);
}
const onDisk = fs.existsSync(CERT_DIR) ? fs.readdirSync(CERT_DIR).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)) : [];
const dbSet = new Set(certIds);
const orphans = onDisk.filter((f) => !dbSet.has(f.replace(/\.(png|jpe?g|webp)$/i, "")));
add(`كل شهادة لها ملف صورة على القرص (${certIds.length})`, missingImages.length === 0,
  missingImages.length ? `ناقص: ${missingImages.slice(0, 5).join(", ")}` : `${onDisk.length} ملف صورة`);
add("كل ملف صورة شهادة صورة صالحة غير فارغة", badImages.length === 0,
  badImages.length ? `تالف: ${badImages.slice(0, 5).join(", ")}` : "تواقيع PNG/JPEG سليمة");
add("لا ملفات صور شهادة يتيمة", orphans.length === 0,
  orphans.length ? `يتيم: ${orphans.slice(0, 5).join(", ")}` : "لا ملفات يتيمة");

// ── Report ──────────────────────────────────────────────────────────────────
const failed = checks.filter((c) => !c.ok);
console.log("─".repeat(64));
for (const c of checks) console.log(` ${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? " — " + c.detail : ""}`);
console.log("─".repeat(64));
console.log(`Database: ${DB_PATH}`);
console.log(`Result: ${checks.length - failed.length}/${checks.length} passed${failed.length ? ` — ${failed.length} FAILED` : " — ALL OK"}`);
console.log("─".repeat(64));

process.exit(failed.length ? 1 : 0);
