/**
 * Lossless backup export — the SINGLE producer of the original
 * `/api/admin/download-backup` payload shape.
 *
 * Both the HTTP endpoint (`server/routes.js`) and the CLI script
 * (`scripts/export-backup.mjs`) call this function, so the two can never drift.
 * Every field the original export carried is emitted (verified field-for-field
 * against `recovery/data-private/iqra-full-backup.json`), which makes the file
 * re-importable through `scripts/import-backup.mjs` without data loss.
 */
import { all, one, parseJson, nowIso, DATA_DIR } from "./db.js";
import * as S from "./serializers.js";
import fs from "node:fs";
import path from "node:path";
import { decryptField } from "./auth.js";
import { ammanStampNow, getLessonCatalog, directorIds, specialPrepayIds, allow40minIds } from "./logic.js";
import { getUiConfig } from "./config.js";

const decryptFieldSafe = (v) => { try { return decryptField(v); } catch { return ""; } };
const BRANDING_DIR = path.join(DATA_DIR, "branding");

/**
 * FINANCIAL/POLICY settings that MUST survive a backup → restore round-trip:
 * the lesson catalogue (type × duration × compensation) and the exceptional
 * accounting configuration. The EFFECTIVE values are emitted (resolved from the
 * code defaults when no explicit setting exists) so a restore can never silently
 * revert the academy's pricing policy. Secrets such as `session_secret` are never
 * written into an export file.
 */
function exportSettings() {
  const o = { lesson_catalog: getLessonCatalog() };
  try { o.director_teacher_ids = [...directorIds()]; } catch {}
  try { o.special_prepay_teacher_ids = [...specialPrepayIds()]; } catch {}
  try { o.allow_40min_teacher_ids = [...allow40minIds()]; } catch {}
  const spRow = one("SELECT value_json FROM settings WHERE key = 'special_prepay_rate'");
  o.special_prepay_rate = spRow ? parseJson(spRow.value_json, 2) : 2;
  // CLIENT_07 — the owner's platform configuration travels with the backup, and
  // so do the uploaded branding assets it references (inlined as base64) so a
  // restore into an empty data dir reconstructs the exact appearance.
  const ui = getUiConfig();
  o.ui_config = ui;
  const refs = new Set();
  if (ui.branding?.logoAsset) refs.add(ui.branding.logoAsset);
  for (const id of ["female", "male"]) { const a = ui.certificates?.[id]?.backgroundAsset; if (a) refs.add(a); }
  const assets = {};
  for (const name of refs) {
    if (!/^[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(name)) continue;
    const p = path.join(BRANDING_DIR, name);
    try { if (fs.existsSync(p)) assets[name] = fs.readFileSync(p).toString("base64"); } catch {}
  }
  if (Object.keys(assets).length) o.branding_assets = assets;
  return o;
}

/**
 * @param {{ today: string, weekStart: string }} ctx
 * @returns {{ exportedAt:string, exportedAtAmman:string, teacherCount:number, studentCount:number, teachers:object[] }}
 */
export function buildBackupPayload({ today, weekStart }) {
  const teachers = all("SELECT * FROM teachers ORDER BY sort_order ASC, created_at ASC");
  const out = teachers.map((t) => {
    const full = S.serializeTeacherFull(t, { today, weekStart });
    const flags = all("SELECT * FROM audit_flags WHERE teacher_id = ? ORDER BY sort_order ASC, at ASC", t.id)
      .map((f) => ({
        id: f.id, kind: f.kind, studentName: f.student_name, label: f.label,
        detail: f.detail, at: f.at, atAmman: f.at_amman,
      }));
    const rawStudents = all("SELECT * FROM students WHERE teacher_id = ? AND archived = 0 ORDER BY sort_order ASC, created_at ASC", t.id);
    const rawById = new Map(rawStudents.map((r) => [r.id, r]));
    const obj = {
      id: t.id, name: t.name, gender: t.gender, phone: t.phone || "", cliq: t.cliq || "",
      pin: t.pin_enc ? decryptFieldSafe(t.pin_enc) : "", token: t.access_token,
      generalNote: t.general_note || "",
      settlements: full.settlements,
      students: full.students.map((s) => {
        const raw = rawById.get(s.id) || {};
        // Reproduce the original export's key ORDER and its "omit-when-empty"
        // convention (field-presence counts verified against the source export:
        // customRate/customCycle 331, hifz 1369, certificates 199,
        // parentPhone/sessionCards 344, lastSession* 1106, isStopped 10,
        // prevStoppedNote 8, zeroedStoppedAt 4 — all out of 1530 students).
        const o = { id: s.id, name: s.name, schedule: s.schedule, sessionType: s.sessionType };
        if (s.customRate != null) o.customRate = s.customRate;
        if (s.customCycle != null) o.customCycle = s.customCycle;
        o.paid = s.paid;
        o.unpaid = s.unpaid;
        o.status = s.status;
        o.subscriptionStatus = s.subscriptionStatus;
        o.note = s.note;
        if (s.hifz !== undefined) o.hifz = s.hifz;
        if ((s.certificates || []).length) o.certificates = s.certificates;
        if (s.parentPhone) o.parentPhone = s.parentPhone;
        if ((s.sessionCards || []).length) o.sessionCards = s.sessionCards;
        o.log = s.log;
        if (raw.last_session_date) o.lastSessionDate = raw.last_session_date;
        if (raw.last_session_added_at) o.lastSessionAddedAt = raw.last_session_added_at;
        if (raw.last_session_added_at_amman) o.lastSessionAddedAtAmman = raw.last_session_added_at_amman;
        if (raw.is_stopped) o.isStopped = true;
        if (raw.prev_stopped_note) o.prevStoppedNote = raw.prev_stopped_note;
        if (raw.zeroed_stopped_at) o.zeroedStoppedAt = raw.zeroed_stopped_at;
        return o;
      }),
      updatedAt: t.updated_at, lastSavedAtAmman: t.last_saved_at_amman || "", lastSavedBy: t.last_saved_by || "",
      lastVisitedAt: t.last_visited_at, lastVisitedAtAmman: t.last_visited_at_amman,
      lastUpdatedAt: t.last_updated_at, lastUpdatedAtAmman: t.last_updated_at_amman,
      generalNoteResolved: parseJson(t.general_note_resolved, null),
      payoutReady: !!t.payout_ready,
      payoutReadyAt: t.payout_ready_at || null,
      payoutReadyAtAmman: t.payout_ready_at_amman || null,
      payoutReadySnapshot: t.payout_ready_snapshot ? parseJson(t.payout_ready_snapshot, null) : null,
      preparedPayroll: null,
      lastSettlementNotice: parseJson(t.last_settlement_notice, null),
      pendingClearance: null,
      auditFlags: flags,
    };
    const intake = parseJson(t.intake_json, null);
    if (intake) obj.intake = S.serializeIntake(t);
    return obj;
  });
  return {
    exportedAt: nowIso(),
    exportedAtAmman: ammanStampNow(),
    teacherCount: out.length,
    studentCount: out.reduce((n, t) => n + t.students.length, 0),
    // Additive (CLIENT_06): the maintained financial configuration travels with
    // the backup so a restore never silently reverts prices to their defaults.
    settings: exportSettings(),
    teachers: out,
  };
}
