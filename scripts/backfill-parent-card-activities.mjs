import { migrationSource } from "./migration-source.mjs";
/**
 * Backfill historical parent-card «activities» into session_cards.
 *
 * WHY THIS EXISTS
 * The original production data (captured in the read-only export) stores each
 * parent card's «activities» array (تفسير/قصص/أنشطة). The FIRST migration that
 * built app/data-baseline/iqra.db predated the `activities_json`/`tajweed_json`
 * columns, so it silently dropped that field: the baseline (and every
 * acceptance copy made from it) carries the cards but with empty activities.
 * `scripts/import-backup.mjs` has since been fixed to carry the field, but the
 * baseline is a pre-built artifact, so existing environments need this one-off,
 * ADDITIVE backfill to actually retain the historical activities.
 *
 * WHAT IT DOES
 *   • ensures the two additive columns exist (same DDL as server/db.js),
 *   • matches cards by `id` against the read-only source export,
 *   • writes `activities_json` (and `tajweed_json` when the source has one)
 *     ONLY where the column is currently empty — never overwrites real data.
 *
 * SAFETY
 *   • Additive and idempotent: re-running is a no-op.
 *   • Reversible: the two columns can be reset to '[]' to undo.
 *   • Touches no other table, column, row id or count.
 *
 * Usage:
 *   node scripts/backfill-parent-card-activities.mjs --dir data-baseline [--dry-run]
 *   node scripts/backfill-parent-card-activities.mjs --dir data-acceptance
 *   DATA_DIR=data-acceptance node scripts/backfill-parent-card-activities.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : d; };

const DIR = val("--dir", process.env.DATA_DIR || "");
const DRY = has("--dry-run");
const SOURCE = val("--source", null) || migrationSource("export-backup-merged.json");

if (!DIR) { console.error("✗ حدّد مجلد البيانات: --dir data-baseline | --dir data-acceptance (أو DATA_DIR)"); process.exit(2); }
const DB = path.resolve(APP, DIR, "iqra.db");
if (!fs.existsSync(DB)) { console.error("✗ لا توجد قاعدة:", DB); process.exit(2); }
if (!fs.existsSync(SOURCE)) { console.error("✗ لا يوجد المصدر:", SOURCE); process.exit(2); }

// ── collect source card → { activities, tajweed } ────────────────────────────
const export_ = JSON.parse(fs.readFileSync(SOURCE, "utf8"));
const src = new Map();
const seen = new Set();
const used = new Set();
(function walk(o) {
  if (!o || typeof o !== "object" || seen.has(o)) return;
  seen.add(o);
  if (Array.isArray(o.sessionCards)) {
    for (const c of o.sessionCards) {
      if (!c || !c.id) continue;
      // Mirror the importer even when the first occurrence has no activity.
      let id = String(c.id);
      let suffix = 2;
      while (used.has(id)) id = c.id + "__dup" + suffix++;
      used.add(id);
      const activities = Array.isArray(c.activities) ? c.activities.filter(Boolean) : [];
      const tajweed = Array.isArray(c.tajweedTopics) ? c.tajweedTopics.filter(Boolean)
        : (typeof c.tajweedTopics === "string" && c.tajweedTopics.trim() ? [c.tajweedTopics.trim()] : []);
      if (activities.length || tajweed.length) src.set(id, { activities, tajweed, studentId: o.id });
    }
  }
  for (const k of Object.keys(o)) walk(o[k]);
})(export_);

// ── open target, ensure columns, backfill ───────────────────────────────────
const db = new DatabaseSync(DB, { readOnly: DRY });
if (!DRY) db.exec("BEGIN IMMEDIATE");
const cols = new Set(db.prepare("PRAGMA table_info(session_cards)").all().map((c) => c.name));
if (!DRY) {
  if (!cols.has("activities_json")) db.exec("ALTER TABLE session_cards ADD COLUMN activities_json TEXT NOT NULL DEFAULT '[]'");
  if (!cols.has("tajweed_json")) db.exec("ALTER TABLE session_cards ADD COLUMN tajweed_json TEXT NOT NULL DEFAULT '[]'");
}
const hasAct = cols.has("activities_json") || !DRY;
const hasTaj = cols.has("tajweed_json") || !DRY;

const empty = (v) => v == null || v === "" || v === "[]";
const selCols = hasAct && hasTaj ? "id, activities_json a, tajweed_json t" : "id, '[]' a, '[]' t";
const rows = db.prepare(`SELECT student_id, ${selCols} FROM session_cards`).all();
const updAct = hasAct ? db.prepare("UPDATE session_cards SET activities_json = ? WHERE id = ?") : null;
const updTaj = hasTaj ? db.prepare("UPDATE session_cards SET tajweed_json = ? WHERE id = ?") : null;

let matched = 0, actWritten = 0, tajWritten = 0, already = 0;

for (const r of rows) {
  const s = src.get(r.id);
  if (!s) continue;
  if (s.studentId !== r.student_id) throw new Error("Card owner mismatch");
  matched++;
  if (s.activities.length && empty(r.a)) {
    if (!DRY) updAct.run(JSON.stringify(s.activities), r.id);
    actWritten++;
  } else if (s.activities.length) already++;
  if (s.tajweed.length && empty(r.t)) {
    if (!DRY) updTaj.run(JSON.stringify(s.tajweed), r.id);
    tajWritten++;
  }
}
if (!DRY) db.exec("COMMIT");

const finalCount = hasAct
  ? db.prepare("SELECT COUNT(*) c FROM session_cards WHERE activities_json <> '[]'").get().c
  : actWritten;
db.close();

console.log(`${DRY ? "· [تجربة] " : "✓ "}backfill ${path.basename(DIR)}`);
console.log(`  المصدر: ${src.size} بطاقة بأنشطة · طوبقت: ${matched}`);
console.log(`  كُتب activities: ${actWritten} · tajweed: ${tajWritten} · كانت محفوظة: ${already}`);
console.log(`  النتيجة: ${finalCount} بطاقة بأنشطة في القاعدة`);
