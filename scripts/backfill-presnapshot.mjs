/**
 * Backfill authentic `preSnapshot` into an ALREADY-imported database.
 *
 * The additive column `settlements.pre_snapshot_json` is added automatically on
 * boot (db.js ensureColumns), but a database imported BEFORE that column existed
 * has it NULL for every row. Importing the owner's official export again via
 * `scripts/import-backup.mjs` also fills it; this script does the same backfill
 * without re-importing, so an existing staging DB regains the authentic snapshots.
 *
 * Strictly additive and idempotent: only sets `pre_snapshot_json` where it is
 * currently NULL/empty AND the source export genuinely carries a snapshot.
 * Nothing is ever synthesized. Local DB only — never touches production.
 *
 * Usage: DATA_DIR=<dir> node scripts/backfill-presnapshot.mjs <source-export.json>
 */
import fs from "node:fs";
import path from "node:path";
import { one, migrate } from "../server/db.js";

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!file || !fs.existsSync(file)) {
  console.error("Usage: DATA_DIR=<dir> node scripts/backfill-presnapshot.mjs <source-export.json>");
  process.exit(2);
}
migrate();
const payload = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
const { db } = await import("../server/db.js");

let candidates = 0, filled = 0, already = 0, orphan = 0;
const upd = db.prepare("UPDATE settlements SET pre_snapshot_json = ? WHERE id = ? AND (pre_snapshot_json IS NULL OR pre_snapshot_json = '')");

db.exec("BEGIN");
try {
  for (const t of payload.teachers || []) {
    for (const st of t.settlements || []) {
      if (!st || !st.id) continue;
      if (!(Array.isArray(st.preSnapshot) && st.preSnapshot.length)) continue;
      candidates++;
      const exists = one("SELECT pre_snapshot_json FROM settlements WHERE id = ?", st.id);
      if (!exists) { orphan++; continue; }
      if (exists.pre_snapshot_json) { already++; continue; }
      const r = upd.run(JSON.stringify(st.preSnapshot), st.id);
      filled += r.changes;
    }
  }
  db.exec("COMMIT");
} catch (e) {
  try { db.exec("ROLLBACK"); } catch {}
  throw e;
}
console.log(`✓ preSnapshot backfill — candidates ${candidates} · filled ${filled} · already-present ${already} · orphan(not-in-db) ${orphan}`);
