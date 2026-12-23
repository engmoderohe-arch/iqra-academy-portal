/**
 * Import OPERATIONAL records that the official data export
 * (/api/admin/download-backup) does NOT include — student transfers and the
 * recycle-bin (trash) list. Those records were recovered directly from the
 * authenticated admin API capture.
 *
 * Usage:  node scripts/import-operational.mjs [path-to-admin-capture.json]
 *
 * Default source (private, never committed):
 *   recovery/har-private/admin-api-full.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate, run, one, tx, toJson } from "../server/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const file = process.argv[2] || path.join(ROOT, "recovery", "har-private", "admin-api-full.json");
if (!fs.existsSync(file)) {
  console.error("✗ لم يُعثر على ملف الالتقاط:", file);
  process.exit(1);
}

migrate();
const cap = JSON.parse(fs.readFileSync(file, "utf8"));
const transfers = cap["/api/admin/overview"]?.body?.transfers || [];
const trash = cap["/api/admin/trash"]?.body?.items || [];

let nTr = 0, nTh = 0;
tx(() => {
  for (const t of transfers) {
    run(`INSERT OR REPLACE INTO transfers (id,date,time,created_at,student_name,schedule,from_teacher_id,from_teacher_name,
            old_student_id,to_teacher_id,to_teacher_name,new_student_id,owed_unpaid_to_old,keep_old_record,carry_account,financial_note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      t.id, String(t.date || ""), String(t.time || ""), t.createdAt || "",
      String(t.studentName || ""), String(t.schedule || ""), t.fromTeacherId || null, t.fromTeacherName || null,
      t.oldStudentId || null, t.toTeacherId || null, t.toTeacherName || null, t.newStudentId || null,
      Number(t.owedUnpaidToOld) || 0, t.keepOldRecord ? 1 : 0, t.carryAccount ? 1 : 0, String(t.financialNote || ""));
    nTr++;
  }
  for (const item of trash) {
    run(`INSERT OR REPLACE INTO trash (id,kind,label,payload_json,by_who,at,at_amman)
         VALUES (?,?,?,?,?,?,?)`,
      item.id, String(item.kind || ""), String(item.label || ""), toJson(item.payload || {}),
      String(item.byWho || ""), item.at || "", item.atAmman || null);
    nTh++;
  }
});

console.log("─".repeat(60));
console.log("تم استيراد السجلات التشغيلية من:", file);
console.log("  تنقلات:", nTr, "· سلة المحذوفات:", nTh);
console.log("  في القاعدة: تنقلات", one("SELECT COUNT(*) n FROM transfers").n, "· سلة", one("SELECT COUNT(*) n FROM trash").n);
console.log("─".repeat(60));
