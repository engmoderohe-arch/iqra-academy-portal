/**
 * Migration diff — compare a NEW source export (the original app's own
 * /api/admin/download-backup JSON) against the CURRENT database, WITHOUT writing
 * anything. Reports, per entity, exactly which records are NEW (present only in
 * the source), UPDATED (present in both but the compared fields differ) and
 * REMOVED (present only in the DB).
 *
 * This is the "new/updated detection" step of the migration workflow
 * (docs/FINAL_DATA_MIGRATION_AR.md). It is strictly READ-ONLY: it never imports,
 * never deletes, and never touches the source file.
 *
 * Usage:
 *   DATA_DIR=<dir> node scripts/migration-diff.mjs <source-export.json> [--json out.json]
 *
 * Exit code: 0 on a clean comparison; 2 if the source is unreadable/invalid.
 * (Differences are DATA, not errors — a newer source legitimately has them.)
 */
import fs from "node:fs";
import path from "node:path";
import { one, all, migrate } from "../server/db.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const jsonFlag = args.indexOf("--json");

if (!file || !fs.existsSync(file)) {
  console.error("✗ الاستخدام: node scripts/migration-diff.mjs <source-export.json> [--json out.json]");
  process.exit(2);
}

let backup;
try {
  backup = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
  console.error("✗ تعذّر قراءة/تحليل ملف المصدر:", e.message);
  process.exit(2);
}

migrate();

// ── Flatten the export into id-keyed maps ────────────────────────────────────
// Only CANONICAL, round-trip-faithful fields are compared. Volatile timestamps
// and importer-derived defaults are normalized exactly the way the importer
// stores them, so a clean round-trip reports ZERO differences.
const eq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const S_SCHED = (v) => String(v || "حصتان/أسبوع");
const S_STATUS = (v) => String(v || "active");
const S_SUB = (v) => String(v || "نشط");
const S_TRACK = (v) => String(v || "حفظ القرآن الكريم");

const src = { teachers: new Map(), students: new Map(), settlements: new Map(), logs: new Map(), hifz: new Map(), cards: new Map(), certificates: new Map() };
const usedCardIds = new Set(); // mirror the importer's duplicate-id disambiguation
for (const t of backup.teachers || []) {
  if (!t?.id) continue;
  src.teachers.set(t.id, { name: t.name, gender: t.gender, phone: String(t.phone || ""), cliq: String(t.cliq || ""), token: t.token || `iq_${t.id}` });
  (t.students || []).forEach((s) => {
    if (!s?.id) return;
    src.students.set(s.id, { teacherId: t.id, name: s.name, schedule: S_SCHED(s.schedule), paid: Number(s.paid) || 0, unpaid: Number(s.unpaid) || 0, status: S_STATUS(s.status), subscriptionStatus: S_SUB(s.subscriptionStatus) });
    for (const d of (Array.isArray(s.log) ? s.log : [])) src.logs.set(`${s.id}|${d}`, { date: d });
    const h = s.hifz;
    const hasHifz = Boolean(String(h?.track || "").trim() || String(h?.currentSpot || "").trim() ||
      (Array.isArray(h?.completedJuz) && h.completedJuz.length) || (h?.completedSurahs && Object.keys(h.completedSurahs).length) ||
      (Array.isArray(h?.traits) && h.traits.length) || (Array.isArray(h?.milestones) && h.milestones.length) ||
      String(h?.notes || "").trim() || Number(h?.reportCount) > 0);
    if (hasHifz) src.hifz.set(s.id, { track: S_TRACK(h.track), currentSpot: String(h.currentSpot || "") });
    (s.sessionCards || []).forEach((c) => {
      if (!c?.id) return;
      let cardId = String(c.id);
      if (usedCardIds.has(cardId)) { let k = 2; while (usedCardIds.has(`${cardId}__dup${k}`)) k++; cardId = `${cardId}__dup${k}`; }
      usedCardIds.add(cardId);
      src.cards.set(cardId, { date: String(c.date || "") });
    });
    (s.certificates || []).forEach((c) => { if (c?.id) src.certificates.set(c.id, { title: String(c.title || "") }); });
  });
  (t.settlements || []).forEach((st, si) => {
    if (!st) return;
    const sid = st.id || `${t.id}__settle__${si}`; // mirror the importer's synthetic id
    src.settlements.set(sid, { date: String(st.date || ""), settledSessions: Number(st.settledSessions) || 0, items: (st.items || []).length });
  });
}

// ── Read the current DB into the same shape ─────────────────────────────────
const dbCur = {
  teachers: new Map(all("SELECT id,name,gender,phone,cliq,access_token FROM teachers").map((r) => [r.id, { name: r.name, gender: r.gender, phone: String(r.phone || ""), cliq: String(r.cliq || ""), token: r.access_token }])),
  students: new Map(all("SELECT id,teacher_id,name,schedule,paid,unpaid,status,subscription_status FROM students").map((r) => [r.id, { teacherId: r.teacher_id, name: r.name, schedule: S_SCHED(r.schedule), paid: Number(r.paid) || 0, unpaid: Number(r.unpaid) || 0, status: S_STATUS(r.status), subscriptionStatus: S_SUB(r.subscription_status) }])),
  settlements: new Map(all("SELECT s.id,s.date,s.settled_sessions,(SELECT COUNT(*) FROM settlement_items i WHERE i.settlement_id=s.id) items FROM settlements s").map((r) => [r.id, { date: String(r.date || ""), settledSessions: Number(r.settled_sessions) || 0, items: Number(r.items) || 0 }])),
  logs: new Map(all("SELECT student_id,date FROM session_logs").map((r) => [`${r.student_id}|${r.date}`, { date: r.date }])),
  hifz: new Map(all("SELECT h.student_id,h.track,h.current_spot FROM student_hifz h").map((r) => [r.student_id, { track: S_TRACK(r.track), currentSpot: String(r.current_spot || "") }])),
  cards: new Map(all("SELECT id,date FROM session_cards").map((r) => [r.id, { date: String(r.date || "") }])),
  certificates: new Map(all("SELECT id,title FROM certificates").map((r) => [r.id, { title: String(r.title || "") }])),
};

function diffTable(a, b) { // a = source, b = current DB
  const isNew = [], isRemoved = [], isUpdated = [];
  for (const [k, va] of a) {
    if (!b.has(k)) { isNew.push(k); continue; }
    const vb = b.get(k);
    const fields = Object.keys(va).filter((f) => !eq(va[f], vb[f]));
    if (fields.length) isUpdated.push({ key: k, fields });
  }
  for (const k of b.keys()) if (!a.has(k)) isRemoved.push(k);
  return { new: isNew, updated: isUpdated, removed: isRemoved };
}

const report = {};
for (const table of Object.keys(src)) report[table] = diffTable(src[table], dbCur[table]);

const totals = {
  new: Object.values(report).reduce((a, r) => a + r.new.length, 0),
  updated: Object.values(report).reduce((a, r) => a + r.updated.length, 0),
  removed: Object.values(report).reduce((a, r) => a + r.removed.length, 0),
};

const out = {
  generatedAt: new Date().toISOString(),
  source: file,
  database: one("SELECT COUNT(*) n FROM teachers").n >= 0 ? "current DATA_DIR" : "?",
  sourceCounts: Object.fromEntries(Object.entries(src).map(([k, v]) => [k, v.size])),
  dbCounts: Object.fromEntries(Object.entries(dbCur).map(([k, v]) => [k, v.size])),
  perTable: Object.fromEntries(Object.entries(report).map(([k, r]) => [k, { new: r.new.length, updated: r.updated.length, removed: r.removed.length }])),
  totals,
  details: report,
};

console.log("─".repeat(64));
console.log("فرق الترحيل — المصدر مقابل القاعدة الحالية (قراءة فقط)");
console.log("  المصدر:", file);
console.log("  جديدة:", totals.new, "· محدّثة:", totals.updated, "· مفقودة من المصدر:", totals.removed);
for (const [k, r] of Object.entries(report)) {
  if (r.new.length || r.updated.length || r.removed.length) {
    console.log(`  • ${k}: +${r.new.length} ~${r.updated.length} -${r.removed.length}`);
  }
}
console.log("─".repeat(64));

if (jsonFlag >= 0) fs.writeFileSync(args[jsonFlag + 1], JSON.stringify(out, null, 2));
