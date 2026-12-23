/**
 * Unit tests for settlement serialization — specifically that the original's
 * authentic `preSnapshot` is preserved VERBATIM and is NEVER synthesized.
 *
 * A settlement the original stored a snapshot for must round-trip it in the
 * original key position (after `removedStopped`, before `note`). A settlement
 * with NO stored snapshot must NOT emit the key at all, so a reconstructed
 * "pre-accounting" sheet (computed live in the UI) can never be mistaken for
 * stored history.
 *
 * Self-contained: points the DB layer at a scratch dir before importing it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "iqra-ser-"));
process.env.DATA_DIR = TMP;
process.env.DB_PATH = path.join(TMP, "ser.db");

const { serializeSettlement } = await import("../../server/serializers.js");

const baseRow = {
  id: "st_1", date: "2026-12-11", time: "10:00", settled_sessions: 2, gross_jod: 3,
  deduction_jd: 0, deduction_note: "", total_jod: 3, cliq: "", removed_stopped_json: "[]",
  note: "", kind: "standard", created_at: "2026-12-11T00:00:00.000Z",
};
const items = [{ student_id: "s_1", name: "طالب", schedule: "حصتان/أسبوع", sessions: 2, rate: 1.5, jd: 3, sort_order: 0 }];

test("settlement with no stored snapshot emits NO preSnapshot key", () => {
  const out = serializeSettlement({ ...baseRow, pre_snapshot_json: null }, items);
  assert.equal("preSnapshot" in out, false);
});

test("empty-string snapshot is treated as absent (no fabricated key)", () => {
  const out = serializeSettlement({ ...baseRow, pre_snapshot_json: "" }, items);
  assert.equal("preSnapshot" in out, false);
});

test("stored snapshot is emitted verbatim in the original key position", () => {
  const snap = [{ id: "s_1", name: "طالب", schedule: "حصتان/أسبوع", sessionType: "قرآن ٣٠ دقيقة", subscriptionStatus: "نشط", status: "active", note: "", paid: 5, unpaid: 2, total: 7 }];
  const out = serializeSettlement({ ...baseRow, pre_snapshot_json: JSON.stringify(snap) }, items);
  assert.deepEqual(out.preSnapshot, snap);
  const keys = Object.keys(out);
  assert.equal(keys[keys.indexOf("removedStopped") + 1], "preSnapshot");
  assert.equal(keys[keys.indexOf("preSnapshot") + 1], "note");
});

test("settlement round-trips its stored snapshot unchanged (import→serialize) so export never drops it", () => {
  const snap = [{ id: "s_9", name: "طالبة", schedule: "حصة/أسبوع", sessionType: "قرآن ٣٠ دقيقة", subscriptionStatus: "متوقف", status: "active", note: "ملاحظة", paid: 0, unpaid: 4, total: 4 }];
  const row = { ...baseRow, pre_snapshot_json: JSON.stringify(snap) };
  const first = serializeSettlement(row, items);
  const second = serializeSettlement({ ...row, pre_snapshot_json: JSON.stringify(first.preSnapshot) }, items);
  assert.deepEqual(second.preSnapshot, snap);
});
