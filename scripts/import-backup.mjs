import { migrationSource } from "./migration-source.mjs";
/**
 * Import a backup JSON (the shape produced by the original app's own
 * /api/admin/download-backup) into the reconstructed database.
 *
 * Usage:  node scripts/import-backup.mjs [path-to-backup.json] [--wipe]
 *
 * Teacher PINs arrive as plaintext in the original export. They are immediately
 * re-stored as (a) a scrypt hash for verification and (b) an AES-256-GCM
 * ciphertext for the admin-only display chip. The plaintext is never persisted.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { db, migrate, run, all, one, tx, nowIso, toJson, parseJson, setSetting, DATA_DIR } from "../server/db.js";
import { hashSecret, encryptField } from "../server/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const APP_ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const wipe = args.includes("--wipe");
const file = args.find((a) => !a.startsWith("--"))
  || migrationSource("iqra-full-backup.json");

if (!fs.existsSync(file)) {
  console.error("✗ لم يُعثر على ملف النسخة الاحتياطية:", file);
  process.exit(1);
}

migrate();
const backup = JSON.parse(fs.readFileSync(file, "utf8"));
const teachers = backup.teachers || [];
const stamp = nowIso();

let nT = 0, nS = 0, nL = 0, nH = 0, nC = 0, nCert = 0, nSet = 0, nItems = 0, nFlags = 0;
const warnings = [];
// The original service did not enforce global uniqueness of session-card ids
// (one collision exists in production). Keep every card, disambiguating the id.
const usedCardIds = new Set();

tx(() => {
  if (wipe) {
    for (const t of ["settlement_items", "settlements", "session_cards", "certificates", "session_logs",
      "student_hifz", "students", "transfers", "trash", "snapshots", "alert_resolutions", "audit_flags", "hosted_files", "teachers"]) {
      db.exec(`DELETE FROM ${t}`);
    }
    console.log("… تم تفريغ الجداول (--wipe)");
  }

  teachers.forEach((t, ti) => {
    if (!t.id || !t.name) { warnings.push(`معلم بلا معرّف/اسم في الفهرس ${ti}`); return; }
    const gender = t.gender === "female" ? "female" : "male";
    const token = t.token || `iq_${t.id}`;

    let pinHash = null, pinSalt = null, pinEnc = null, pinIsSet = 0;
    const plainPin = String(t.pin ?? "").trim();
    if (plainPin) {
      const h = hashSecret(plainPin);
      pinHash = h.hash; pinSalt = h.salt;
      pinEnc = encryptField(plainPin);
      pinIsSet = 1;
    }

    run(
      `INSERT INTO teachers (id,name,gender,phone,cliq,access_token,pin_hash,pin_salt,pin_enc,pin_is_set,
        general_note,general_note_resolved,last_settlement_notice,payout_ready,payout_ready_at,payout_ready_at_amman,payout_ready_snapshot,intake_json,
        last_visited_at,last_visited_at_amman,last_updated_at,last_updated_at_amman,last_saved_at_amman,last_saved_by,
        sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,gender=excluded.gender,phone=excluded.phone,cliq=excluded.cliq,
         access_token=excluded.access_token,pin_hash=excluded.pin_hash,pin_salt=excluded.pin_salt,pin_enc=excluded.pin_enc,
         pin_is_set=excluded.pin_is_set,general_note=excluded.general_note,updated_at=excluded.updated_at`,
      t.id, String(t.name).trim(), gender, String(t.phone || ""), String(t.cliq || ""), token,
      pinHash, pinSalt, pinEnc, pinIsSet,
      String(t.generalNote || ""),
      t.generalNoteResolved ? toJson(t.generalNoteResolved) : null,
      t.lastSettlementNotice ? toJson(t.lastSettlementNotice) : null,
      t.payoutReady ? 1 : 0, t.payoutReadyAt || null, t.payoutReadyAtAmman || null,
      t.payoutReadySnapshot ? toJson(t.payoutReadySnapshot) : null,
      t.intake ? toJson(t.intake) : null,
      t.lastVisitedAt || null, t.lastVisitedAtAmman || null, t.lastUpdatedAt || null, t.lastUpdatedAtAmman || null,
      t.lastSavedAtAmman || null, t.lastSavedBy || null, ti, t.updatedAt || stamp, t.updatedAt || stamp,
    );
    nT++;

    // NOTE: every teacher in the official export — including the short-lived
    // «اختبار تقني مؤقت» test accounts — is imported as ACTIVE. Production's own
    // dashboard reports all 186 (maleTeachers 64 + femaleTeachers 122), so
    // archiving them here would under-count every admin aggregate.

    // …set the payroll snapshot fields from the teacher's latest settlement.
    // Only settlements that actually accounted sessions count: two production
    // settlements exist with zero sessions and zero items, and the original never
    // marked those teachers as «تمت محاسبته» (the dashboard tab showed 105/181,
    // i.e. exactly the same count as summary.monthlyPaidCount).
    const latest = (t.settlements || []).filter((s) => s && (Number(s.settledSessions) || 0) > 0)
      .slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0];
    if (latest) {
      run("UPDATE teachers SET last_paid_date = ?, last_paid_month = ?, last_paid_sessions = ?, last_paid_jod = ? WHERE id = ?",
        String(latest.date || ""), String(latest.date || "").slice(0, 7),
        Number(latest.settledSessions) || 0, Number(latest.totalJod) || 0, t.id);
    }

    // …and import the audit flags that feed the admin «التنبيهات» board.
    // The official export (/api/admin/download-backup) does NOT include the alert
    // resolution records, yet the captured production board was observed EMPTY
    // (GET /api/admin/alerts → {items:[],total:0}) while these 11 audit flags were
    // still present on the teachers. The resolution state is therefore seeded to
    // reproduce that observed production state; the flags themselves remain
    // stored (the app's own «✅ تم حل الملاحظة» action produces the same records).
    (t.auditFlags || []).forEach((f, fi) => {
      if (!f) return;
      const fid = f.id || `af_${t.id}_${fi}`;
      run(`INSERT INTO audit_flags (id,teacher_id,kind,student_name,label,detail,at,at_amman,sort_order)
           VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET teacher_id=excluded.teacher_id,kind=excluded.kind,student_name=excluded.student_name,
             label=excluded.label,detail=excluded.detail,at=excluded.at,at_amman=excluded.at_amman,sort_order=excluded.sort_order`,
        fid, t.id, String(f.kind || ""), String(f.studentName || ""),
        String(f.label || ""), String(f.detail || ""), String(f.at || ""), String(f.atAmman || ""), fi);
      run(`INSERT OR IGNORE INTO alert_resolutions (id,alert_key,kind,teacher_id,flag_id,student_id,resolved_at,resolved_by)
           VALUES (?,?,?,?,?,?,?,?)`,
        `ar_${fid}`, `flag:${fid}`, String(f.kind || ""), t.id, fid, f.studentId || null, stamp, "import:observed-empty-board");
      nFlags++;
    });

    (t.settlements || []).forEach((st, si) => {
      if (!st) return;
      const sid = st.id || `${t.id}__settle__${si}`;
      if (!st.id) warnings.push(`تسوية بلا معرّف لدى ${t.name} — أُعطي معرّفاً ${sid}`);
      // The original never stores grossJod/deductionJd for *every* settlement:
      // two production rows omit them entirely. Its own rendering logic derives
      // them on the fly (app.js:1515, 1835, 2028):
      //   grossJd = st.grossJod !== undefined ? Number(st.grossJod)
      //                                       : Σ items.jd
      //   dedJd   = Number(st.deductionJd) || 0
      // Verified against all 104 settlements that DO carry grossJod: grossJod
      // equals Σ items.jd in every single one (104/104). We therefore reproduce
      // the same derivation instead of defaulting to 0 (which would break the
      // invariant gross − deduction == total).
      const itemsJd = Math.round((st.items || []).reduce((n, it) => n + (Number(it?.jd) || 0), 0) * 100) / 100;
      const grossJod = (st.grossJod !== undefined && st.grossJod !== null) ? Number(st.grossJod) : itemsJd;
      const dedJod = (st.deductionJd !== undefined && st.deductionJd !== null) ? Number(st.deductionJd) : 0;
      const totalJod = (st.totalJod !== undefined && st.totalJod !== null)
        ? Number(st.totalJod)
        : Math.max(0, Math.round((grossJod - dedJod) * 100) / 100);
      run(`INSERT INTO settlements (id,teacher_id,kind,date,time,settled_sessions,gross_jod,deduction_jd,deduction_note,
            total_jod,cliq,removed_stopped_json,pre_snapshot_json,note,created_at,created_at_amman)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET teacher_id=excluded.teacher_id,kind=excluded.kind,date=excluded.date,time=excluded.time,
             settled_sessions=excluded.settled_sessions,gross_jod=excluded.gross_jod,deduction_jd=excluded.deduction_jd,
             deduction_note=excluded.deduction_note,total_jod=excluded.total_jod,cliq=excluded.cliq,
             removed_stopped_json=excluded.removed_stopped_json,pre_snapshot_json=excluded.pre_snapshot_json,note=excluded.note`,
        sid, t.id, st.kind || "standard", String(st.date || ""), String(st.time || ""),
        Number(st.settledSessions) || 0, grossJod, dedJod,
        String(st.deductionNote || ""), totalJod, String(st.cliq || ""),
        toJson(st.removedStopped || []),
        // Preserve the ORIGINAL preSnapshot verbatim when the export carries it
        // (23/108 settlements). NULL when it does not — never fabricate one.
        (Array.isArray(st.preSnapshot) && st.preSnapshot.length) ? toJson(st.preSnapshot) : null,
        String(st.note || ""), st.createdAt || (st.date ? `${st.date}T00:00:00.000Z` : stamp), st.time || null);
      nSet++;
      // Idempotent re-import: replace this settlement's line items wholesale.
      run("DELETE FROM settlement_items WHERE settlement_id = ?", sid);
      (st.items || []).forEach((it, k) => {
        run(`INSERT INTO settlement_items (settlement_id,student_id,name,schedule,sessions,rate,jd,sort_order)
             VALUES (?,?,?,?,?,?,?,?)`,
          sid, it.id || null, String(it.name || ""), String(it.schedule || ""),
          Number(it.sessions) || 0, Number(it.rate) || 0, Number(it.jd) || 0, k);
        nItems++;
      });
    });

    (t.students || []).forEach((s, si) => {
      if (!s.id || !s.name) { warnings.push(`طالب بلا معرّف/اسم لدى ${t.name}`); return; }
      run(`INSERT INTO students (id,teacher_id,name,schedule,session_type,custom_rate,custom_cycle,paid,unpaid,status,
            subscription_status,note,parent_phone,last_session_date,last_session_added_at,last_session_added_at_amman,
            is_stopped,prev_stopped_note,zeroed_stopped_at,
            sort_order,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET teacher_id=excluded.teacher_id,name=excluded.name,schedule=excluded.schedule,
             session_type=excluded.session_type,custom_rate=excluded.custom_rate,custom_cycle=excluded.custom_cycle,
             paid=excluded.paid,unpaid=excluded.unpaid,status=excluded.status,subscription_status=excluded.subscription_status,
             note=excluded.note,parent_phone=excluded.parent_phone,last_session_date=excluded.last_session_date,
             last_session_added_at=excluded.last_session_added_at,last_session_added_at_amman=excluded.last_session_added_at_amman,
             is_stopped=excluded.is_stopped,prev_stopped_note=excluded.prev_stopped_note,zeroed_stopped_at=excluded.zeroed_stopped_at,
             sort_order=excluded.sort_order,updated_at=excluded.updated_at`,
        s.id, t.id, String(s.name).trim(), String(s.schedule || "حصتان/أسبوع"),
        String(s.sessionType || "قرآن ٣٠ دقيقة"), s.customRate ?? null, s.customCycle ?? null,
        Number(s.paid) || 0, Number(s.unpaid) || 0, String(s.status || "active"),
        String(s.subscriptionStatus || "نشط"), String(s.note || ""), String(s.parentPhone || ""),
        s.lastSessionDate || null, s.lastSessionAddedAt || null, s.lastSessionAddedAtAmman || null,
        s.isStopped ? 1 : 0, String(s.prevStoppedNote || ""), s.zeroedStoppedAt || null,
        si, stamp, stamp);
      nS++;

      const log = Array.isArray(s.log) ? s.log.filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
      // Idempotent re-import: drop this student's previously-imported session
      // logs, then re-insert EVERY imported entry — INCLUDING duplicate dates,
      // which the original legitimately records (a student may have two sessions
      // on one day; the dashboard's monthly counter sums all of them). We only
      // skip a date already covered by a NON-imported log (an app/settlement
      // entry), so incremental re-imports never double-count.
      run("DELETE FROM session_logs WHERE student_id = ? AND source = 'imported'", s.id);
      const otherDates = new Set(all("SELECT date FROM session_logs WHERE student_id = ? AND source <> 'imported'", s.id).map((r) => r.date));
      for (const d of log) {
        if (otherDates.has(d)) continue;
        run(`INSERT INTO session_logs (student_id,teacher_id,date,created_at,created_at_amman,source)
             VALUES (?,?,?,?,?,'imported')`,
          s.id, t.id, d, stamp, null);
        nL++;
      }

      const h = s.hifz || {};
      // A hifz record exists in the original data iff its (always non-empty)
      // track was set. Legacy students without one have no `hifz` key at all.
      const hasHifz = Boolean(
        String(h.track || "").trim() ||
        String(h.currentSpot || "").trim() ||
        (Array.isArray(h.completedJuz) && h.completedJuz.length) ||
        (h.completedSurahs && Object.keys(h.completedSurahs).length) ||
        (Array.isArray(h.traits) && h.traits.length) ||
        (Array.isArray(h.milestones) && h.milestones.length) ||
        String(h.notes || "").trim() || Number(h.reportCount) > 0
      );
      if (hasHifz) {
        run(`INSERT INTO student_hifz (student_id,teacher_id,track,current_spot,completed_juz_json,completed_surahs_json,
              traits_json,milestones_json,notes,updated_at,last_report_sent_at,report_count)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(student_id) DO UPDATE SET teacher_id=excluded.teacher_id,track=excluded.track,current_spot=excluded.current_spot,
               completed_juz_json=excluded.completed_juz_json,completed_surahs_json=excluded.completed_surahs_json,
               traits_json=excluded.traits_json,milestones_json=excluded.milestones_json,notes=excluded.notes,
               updated_at=excluded.updated_at,last_report_sent_at=excluded.last_report_sent_at,report_count=excluded.report_count`,
          s.id, t.id, String(h.track || "حفظ القرآن الكريم"), String(h.currentSpot || ""),
          toJson(h.completedJuz || []), toJson(h.completedSurahs || {}), toJson(h.traits || []),
          toJson(h.milestones || []), String(h.notes || ""), h.updatedAt || null,
          h.lastReportSentAt || null, Number(h.reportCount) || 0);
        nH++;
      }

      (s.sessionCards || []).forEach((c) => {
        if (!c || !c.id) return;
        let cardId = String(c.id);
        if (usedCardIds.has(cardId)) {
          const base = cardId;
          let k = 2;
          while (usedCardIds.has(`${base}__dup${k}`)) k++;
          cardId = `${base}__dup${k}`;
          warnings.push(`معرّف بطاقة مكرر (${base}) — أُعيد ترقيمه إلى ${cardId}`);
        }
        usedCardIds.add(cardId);
        run(`INSERT INTO session_cards (id,student_id,teacher_id,date,created_at,created_at_amman,teacher_name,rating,
              achievements_json,review_achievements_json,new_hifz_json,homework_items_json,homework_text,notes,
              activities_json,tajweed_json)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET student_id=excluded.student_id,teacher_id=excluded.teacher_id,date=excluded.date,
               created_at=excluded.created_at,created_at_amman=excluded.created_at_amman,teacher_name=excluded.teacher_name,
               rating=excluded.rating,achievements_json=excluded.achievements_json,review_achievements_json=excluded.review_achievements_json,
               new_hifz_json=excluded.new_hifz_json,homework_items_json=excluded.homework_items_json,
               homework_text=excluded.homework_text,notes=excluded.notes,
               activities_json=excluded.activities_json,tajweed_json=excluded.tajweed_json`,
          cardId, s.id, t.id, String(c.date || ""), c.createdAt || null, c.createdAtAmman || null,
          c.teacherName || t.name, c.rating || "", toJson(c.achievements || []),
          toJson(c.reviewAchievements || []), toJson(c.newHifzAchievements || []),
          toJson(c.homeworkItems || []), String(c.homeworkText || ""), String(c.notes || ""),
          toJson(c.activities || []), toJson(c.tajweedTopics || []));
        nC++;
      });

      (s.certificates || []).forEach((cert) => {
        if (!cert || !cert.id) return;
        const { id, title, imageUrl, pdfUrl, pdfDlUrl, issuedAt, createdAt, ...meta } = cert;
        run(`INSERT INTO certificates (id,student_id,teacher_id,title,image_url,pdf_url,pdf_dl_url,meta_json,issued_at,created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET student_id=excluded.student_id,teacher_id=excluded.teacher_id,title=excluded.title,
               image_url=excluded.image_url,pdf_url=excluded.pdf_url,pdf_dl_url=excluded.pdf_dl_url,meta_json=excluded.meta_json,
               issued_at=excluded.issued_at,created_at=excluded.created_at`,
          id, s.id, t.id, String(title || ""), String(imageUrl || ""), pdfUrl || null, pdfDlUrl || null,
          toJson(meta), issuedAt || null, createdAt || stamp);
        nCert++;
      });
    });
  });

  run("INSERT INTO app_meta (key,value) VALUES ('imported_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", stamp);
});

// CLIENT_06 — restore the maintained financial configuration (lesson catalogue +
// exceptional accounting) when the backup carries it. Additive and idempotent:
// older backups without a `settings` object leave the current values untouched.
let nSettings = 0;
const RESTORABLE_SETTING_KEYS = ["lesson_catalog", "director_teacher_ids", "special_prepay_teacher_ids", "allow_40min_teacher_ids", "special_prepay_rate", "ui_config"];
if (backup.settings && typeof backup.settings === "object") {
  for (const k of RESTORABLE_SETTING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(backup.settings, k)) {
      setSetting(k, backup.settings[k]);
      nSettings++;
    }
  }
}

// CLIENT_07 — restore the uploaded branding image files the configuration
// references, so a restore into an empty data dir reconstructs the appearance.
let nAssets = 0;
if (backup.settings && backup.settings.branding_assets && typeof backup.settings.branding_assets === "object") {
  const brandDir = path.join(DATA_DIR, "branding");
  fs.mkdirSync(brandDir, { recursive: true });
  for (const [name, b64] of Object.entries(backup.settings.branding_assets)) {
    if (!/^[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(name)) continue;
    try { fs.writeFileSync(path.join(brandDir, name), Buffer.from(String(b64), "base64")); nAssets++; } catch {}
  }
}

const counts = {
  teachers: one("SELECT COUNT(*) n FROM teachers").n,
  students: one("SELECT COUNT(*) n FROM students").n,
  session_logs: one("SELECT COUNT(*) n FROM session_logs").n,
  hifz: one("SELECT COUNT(*) n FROM student_hifz").n,
  session_cards: one("SELECT COUNT(*) n FROM session_cards").n,
  certificates: one("SELECT COUNT(*) n FROM certificates").n,
  settlements: one("SELECT COUNT(*) n FROM settlements").n,
  settlement_items: one("SELECT COUNT(*) n FROM settlement_items").n,
  audit_flags: one("SELECT COUNT(*) n FROM audit_flags").n,
};

console.log("─".repeat(60));
console.log("تم الاستيراد من:", file);
console.log("  مستورد:  معلمون", nT, "· طلاب", nS, "· سجلات حصص", nL, "· حفظ", nH, "· بطاقات", nC, "· شهادات", nCert, "· تسويات", nSet, `(${nItems} بند)`, "· تنبيهات", nFlags);
console.log("  في القاعدة:", JSON.stringify(counts));
if (nSettings) console.log("  ⚙️ تهيئة مالية مُستعادة (أنواع الحصص/الأسعار والاستثناءات):", nSettings, "مفتاحاً");
if (nAssets) console.log("  🎨 ملفات الهوية البصرية المُستعادة:", nAssets, "ملفاً");
if (warnings.length) console.log("  ⚠️ تحذيرات:", warnings.length, warnings.slice(0, 5));

// ── certificate IMAGES: the JSON export has metadata only; sync the recovered
//    assets so an import never yields certificates without their images. ──────
if (nCert > 0) {
  const source = process.env.CERT_SOURCE_DIR || path.join(ROOT, "recovery", "data-private", "cert-images");
  if (fs.existsSync(source)) {
    try {
      execFileSync("node", [path.join(__dirname, "sync-cert-assets.mjs"), "--source", source, "--quiet"], {
        cwd: APP_ROOT, stdio: "pipe", env: process.env,
      });
      console.log("  صور الشهادات: زُومنت من المخزن المرجعي");
    } catch (e) { console.log("  ⚠️ تعذّرت مزامنة صور الشهادات:", String(e.stderr || e.message).trim()); }
  } else {
    console.log("  ⚠️ لا مخزن لصور الشهادات (CERT_SOURCE_DIR) — الشهادات بلا صور حتى تُستعاد");
  }
}
console.log("─".repeat(60));
