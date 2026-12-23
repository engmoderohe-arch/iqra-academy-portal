/**
 * HTTP API — a faithful re-implementation of every endpoint the original
 * application exposed. Contract verified against captured production responses
 * (recovery/har-private/*) and the call-site inventory in docs/05_API_INVENTORY.md.
 */
import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { one, all, run, tx, nowIso, makeId, parseJson, toJson, getSetting, audit, DATA_DIR } from "./db.js";
import * as S from "./serializers.js";
import { buildBackupPayload } from "./backup-export.js";
import {
  SCHEDULES, PUBLIC_SESSION_TYPES, computePayoutWindows, todayIso, todayLabelAr,
  getWeekStartSatForIso, isStoppedStu, getStopKind, isDirectorTeacher, isSpecialPrepayTeacher,
  isExcludedFromPayroll, getTeacherPayBucket, getTeacherCommitmentInfo, getSessionRate,
  defaultCycleSessions, AR_DIG, getArMonthLabel, getWeeklyScheduleQuota, ammanStampNow,
  directorIds, specialPrepayIds, allow40minIds,
  getLessonCatalog, activeLessonCatalog, isAssignableSessionType, LESSON_KINDS,
} from "./logic.js";
import { studentAlerts, sameDayExtraAlert } from "./alerts.js";
import {
  requireAdmin, requireTeacher, requireTeacherOrAdmin, requireHostedReportWriter, requireTeacherPinUnlocked, adminLogin, revokeAdminSession,
  isValidAdminSiteToken, findTeacherByPhone, setTeacherPin, teacherPinOk, makePinToken, teacherPinLocked, recordTeacherPinFailure, clearTeacherPinFailures,
  hashSecret, getAdminSession, isValidCertAccessKey,
} from "./auth.js";
import { renderCertificate, rendererReady, LAYOUT_PATH, CERT_TEMPLATES, resolveTemplate, juzCertificateText } from "./certificate.js";
import {
  settingsPayload, applyCategory, resetCategory, restoreVersion, importConfig,
  publicConfig, currentConfig,
} from "./config.js";
import { buildDashboardStats, buildDashboardDetail } from "./dashboard.js";
import { startWatcher, subscribe, currentVersion, notifyChange } from "./events.js";

export const router = express.Router();
startWatcher();
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
// CLIENT_07 — owner-uploaded branding assets (logo / certificate background /
// signature). Validated image bytes only, stored OUTSIDE the served static tree
// and served through an authenticated-shaped, traversal-proof route below.
const BRANDING_DIR = path.join(DATA_DIR, "branding");
fs.mkdirSync(BRANDING_DIR, { recursive: true });
// Certificate IMAGES issued by the academy (the original served them at
// /api/cert/:id as a rendered image). Recovered read-only from the source system;
// see recovery/scripts/recover-cert-assets.mjs. Served by GET /api/cert/:id below.
// The original serves BOTH image/png and image/jpeg assets (its frontend reads the
// real Content-Type to pick the download extension), so the served type/extension
// MUST follow the true bytes — not be forced to PNG.
const CERT_IMAGE_DIR = process.env.CERT_IMAGE_DIR
  ? path.resolve(process.env.CERT_IMAGE_DIR)
  : path.join(DATA_DIR, "cert-images");
fs.mkdirSync(CERT_IMAGE_DIR, { recursive: true });

const IMAGE_MIME_BY_EXT = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const IMAGE_EXT_BY_MIME = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
function sniffImageMime(buf) {
  if (buf && buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf && buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return "image/webp";
  return "";
}
/**
 * CLIENT_07 — pixel dimensions of a validated raster image, read straight from
 * the bytes (PNG IHDR / JPEG SOFn / WEBP VP8x). Used to bound an owner-uploaded
 * branding asset so a hostile or absurd image can never be persisted.
 */
function imageDimensions(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // WEBP (RIFF....WEBP)
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45) {
    const fourcc = buf.toString("ascii", 12, 16);
    if (fourcc === "VP8X") {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h };
    }
    if (fourcc === "VP8 ") {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return { width: w, height: h };
    }
    return null;
  }
  // JPEG — walk the segment markers to the SOFn frame header.
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) { off++; continue; }
      const marker = buf[off + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
      }
      const len = buf.readUInt16BE(off + 2);
      if (len < 2) break;
      off += 2 + len;
    }
    return null;
  }
  return null;
}
// Resolve a certificate image on disk regardless of stored extension order.
function resolveCertImage(id) {
  for (const ext of [".jpg", ".jpeg", ".png", ".webp"]) {
    const disk = path.join(CERT_IMAGE_DIR, `${id}${ext}`);
    if (fs.existsSync(disk)) {
      let mime = "";
      try { mime = sniffImageMime(fs.readFileSync(disk).subarray(0, 4)); } catch {}
      return { disk, mime: mime || IMAGE_MIME_BY_EXT[ext] || "application/octet-stream" };
    }
  }
  return null;
}
/**
 * CLIENT_07 — resolve the owner-configured branding overlay for a certificate
 * template. Returns `{}` (no change) whenever the owner has not customised the
 * template, so default issuance stays byte-identical to before.
 */
function certificateBranding(templateId) {
  const cfg = (currentConfig().certificates || {})[templateId] || {};
  const out = {};
  if (/^#[0-9a-fA-F]{6}$/.test(String(cfg.accent || ""))) out.accent = String(cfg.accent).toUpperCase();
  if (cfg.headerText) out.headerText = String(cfg.headerText).slice(0, 120);
  if (cfg.signatureText) out.signatureText = String(cfg.signatureText).slice(0, 80);
  if (cfg.backgroundAsset && /^[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(cfg.backgroundAsset)) {
    const p = path.join(BRANDING_DIR, cfg.backgroundAsset);
    if (fs.existsSync(p)) out.platePath = p;
  }
  return out;
}

const ok = (res, extra = {}) => res.json({ ok: true, ...extra });
const fail = (res, status, error, code = "error") => res.status(status).json({ ok: false, code, error });

// ── Hard limits for anonymous-reachable write surfaces ───────────────────────
// These bound the bytes an authenticated teacher/admin may store, and are the
// last line of defence if any upstream guard were ever bypassed.
const HOSTED_FILE_MAX_BYTES = Number(process.env.HOSTED_FILE_MAX_BYTES || 8 * 1024 * 1024); // 8 MB
const SNAPSHOT_MAX_BYTES = Number(process.env.SNAPSHOT_MAX_BYTES || 256 * 1024); // 256 KB
// PDF / JPEG / PNG magic-number sniffing — the hosted-file store accepts ONLY
// these three real formats, so arbitrary bytes (HTML/SVG/zip/executables) can
// never be persisted and later served back from /files/:id/:name.
const MAGIC_PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
function sniffHostedType(buf) {
  if (!buf || !buf.length) return null;
  if (buf.length >= 5 && MAGIC_PDF.every((v, i) => buf[i] === v)) return "application/pdf";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "image/png";
  return null;
}
// Strict base64 decode with an early byte-budget check (before allocation) and
// canonical-alphabet validation, so oversized/garbage payloads are rejected
// without ever reaching the filesystem.
function decodeBase64Strict(raw, maxBytes) {
  const s = String(raw == null ? "" : raw).replace(/\s+/g, "");
  if (!s) return null;
  if (s.length > Math.ceil(maxBytes / 3) * 4 + 8) return null; // 4/3 expansion + padding slack
  if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  const buf = Buffer.from(s, "base64");
  if (!buf.length || buf.length > maxBytes) return null;
  return buf;
}

const clock = () => {
  const today = todayIso();
  return { today, todayLabel: todayLabelAr(), weekStart: getWeekStartSatForIso(today) };
};

/** Express middleware that stamps the Amman clock onto the request. */
router.use((req, _res, next) => { Object.assign(req, clock()); next(); });
// Successful mutations can change state without changing the row count or timestamp.
router.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    res.once("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 300) notifyChange();
    });
  }
  next();
});

const hasTwoWords = (v) => String(v ?? "").trim().split(/\s+/).filter(Boolean).length >= 2;
const normPhone = (v) => String(v ?? "").replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/[^0-9]/g, "");

// ═══════════════════════════════════════════════════════════════════════════
// META / PWA
// ═══════════════════════════════════════════════════════════════════════════

router.get("/api/version", (_req, res) => {
  res.json({ ok: true, version: Number(getSetting("app_version", 179)) });
});

router.get("/api/manifest", (req, res) => {
  const mode = String(req.query.mode || "teacher");
  const isAdmin = mode === "admin";
  const start = String(req.query.start || "/");
  res.type("application/manifest+json").json({
    id: `/?pwa=${mode}`,
    name: isAdmin ? "إدارة أكاديمية اقرأ التعليمية" : "بوابة المعلمين — أكاديمية اقرأ",
    short_name: isAdmin ? "إدارة اقرأ" : "أكاديمية اقرأ",
    description: isAdmin ? "لوحة إدارة أكاديمية اقرأ التعليمية" : "بوابة المعلمين والمعلمات — أكاديمية اقرأ التعليمية",
    start_url: start || "/", scope: "/", display: "standalone", dir: "rtl", lang: "ar",
    background_color: isAdmin ? "#0D4A3A" : "#FAF6EC", theme_color: "#0D4A3A",
    icons: isAdmin
      ? [{ src: "/icon-admin-192.png?v=77", sizes: "192x192", type: "image/png", purpose: "any" },
         { src: "/icon-admin-512.png?v=77", sizes: "512x512", type: "image/png", purpose: "any" }]
      : [{ src: "/icon-teacher-192.png?v=77", sizes: "192x192", type: "image/png", purpose: "any" },
         { src: "/icon-teacher-512.png?v=77", sizes: "512x512", type: "image/png", purpose: "any" }],
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PUBLIC — registration, login, snapshots
// ═══════════════════════════════════════════════════════════════════════════

router.post("/api/public/register", (req, res) => {
  const b = req.body || {};
  const name = String(b.name || "").trim();
  const gender = b.gender === "female" ? "female" : "male";
  const phone = String(b.phone || "").trim();
  const cliq = String(b.cliq || "").trim();
  const pin = String(b.pin || "").trim();

  if (!hasTwoWords(name)) return fail(res, 400, "يرجى كتابة اسم المعلم أو المعلمة الكامل (مقطعين على الأقل)");
  if (!normPhone(phone) || normPhone(phone).length < 7) return fail(res, 400, "رقم الواتساب غير صحيح");
  if (cliq.length < 3) return fail(res, 400, "يرجى إدخال رقم الكليك أو المحفظة (حقل إجباري)");
  if (pin && !/^\d{4,6}$/.test(pin)) return fail(res, 400, "الرمز السري يجب أن يكون من ٤ إلى ٦ أرقام");

  const existing = findTeacherByPhone(phone);
  if (existing && existing.archived === 0) return fail(res, 409, "هذا الرقم مسجّل مسبقاً — استخدم «دخول مسجّل مسبقاً»");

  const now = nowIso();
  const id = makeId("t", 6);
  const token = makeId("iq", 8);
  const students = Array.isArray(b.students) ? b.students : [];

  tx(() => {
    run(
      `INSERT INTO teachers (id,name,gender,phone,cliq,access_token,general_note,last_saved_by,last_visited_at,
        last_visited_at_amman,last_updated_at,last_updated_at_amman,last_saved_at_amman,created_at,updated_at)
       VALUES (?,?,?,?,?,?,'','teacher-register',?,?,?,?,?,?,?)`,
      id, name, gender, phone, cliq, token, now, ammanStampNow(), now, ammanStampNow(), ammanStampNow(), now, now,
    );
    let i = 0;
    for (const s of students) {
      const sName = String(s.name || "").trim();
      if (!sName) continue;
      insertStudent({ teacherId: id, name: sName, schedule: s.schedule, sessionType: s.sessionType,
        subscriptionStatus: s.subscriptionStatus, paid: s.paid, unpaid: s.unpaid, note: s.note, sortOrder: i++ });
    }
    if (pin) setTeacherPin(one("SELECT * FROM teachers WHERE id = ?", id), pin);
  });

  audit({ actorType: "public", action: "teacher_register", entity: "teacher", entityId: id, ip: req.ctx.ip });
  const t = one("SELECT * FROM teachers WHERE id = ?", id);
  ok(res, { token, pinToken: pin ? makePinToken(id) : null, teacherId: id, name: t.name, gender: t.gender });
});

router.post("/api/public/login", (req, res) => {
  const { phone, pin } = req.body || {};
  const t = findTeacherByPhone(phone);
  if (!t) return fail(res, 404, "لم نجد حساباً بهذا الرقم — تأكد من الرقم أو سجّل من رابط المجموعة");

  if (t.pin_is_set && String(pin || "").trim()) {
    if (teacherPinLocked(t)) {
      return fail(res, 423, "تم قفل الرمز السري لكثرة المحاولات الخاطئة — يرجى التواصل مع إدارة الأكاديمية لإعادة تعيينه");
    }
    if (!teacherPinOk(t, String(pin).trim())) {
      const locked = recordTeacherPinFailure(t);
      return fail(res, locked ? 423 : 401, locked
        ? "تم قفل الرمز السري لكثرة المحاولات الخاطئة — يرجى التواصل مع إدارة الأكاديمية لإعادة تعيينه"
        : "الرمز السري غير صحيح");
    }
    clearTeacherPinFailures(t);
  } else if (t.pin_is_set && !String(pin || "").trim()) {
    // Allowed: the teacher can still reach the PIN gate and unlock from there.
    return ok(res, { token: t.access_token, name: t.name, pinRequired: true, pinToken: null });
  }

  run("UPDATE teachers SET last_visited_at = ?, last_visited_at_amman = ?, updated_at = ? WHERE id = ?",
    nowIso(), ammanStampNow(), nowIso(), t.id);
  ok(res, { token: t.access_token, name: t.name, pinToken: t.pin_is_set ? makePinToken(t.id) : null });
});

router.get("/api/public/snapshot", (req, res) => {
  const id = String(req.query.id || "").trim();
  const row = id ? one("SELECT * FROM snapshots WHERE id = ? AND revoked = 0", id) : null;
  if (!row) return fail(res, 404, "رابط الكشف غير صالح أو لم يعد متوفراً");
  if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return fail(res, 410, "انتهت صلاحية رابط الكشف");
  ok(res, { snapshot: parseJson(row.payload_json, null) });
});

router.post("/api/snapshot/create", requireTeacherOrAdmin, (req, res) => {
  const b = req.body || {};
  if (typeof b !== "object" || Array.isArray(b)) return fail(res, 400, "بيانات غير صالحة");
  const payload = b.snapshot ?? b;
  const serialized = toJson(payload);
  if (serialized.length > SNAPSHOT_MAX_BYTES) return fail(res, 413, "حجم كشف المشاركة كبير جدًا");
  // Record ownership: a teacher may only mint a share link for their OWN sheet.
  if (req.teacher) {
    const tid = String(b.teacherId || "").trim();
    if (tid && tid !== req.teacher.id) return fail(res, 403, "لا يمكنك مشاركة كشف معلّم آخر", "not_owner");
  }
  const id = makeId("snap", 6);
  const days = Number(getSetting("snapshot_ttl_days", 30));
  run("INSERT INTO snapshots (id,payload_json,created_at,expires_at,created_by,revoked) VALUES (?,?,?,?,?,0)",
    id, serialized, nowIso(), new Date(Date.now() + days * 86400000).toISOString(), req.teacher ? "teacher" : "admin");
  const url = `/api/public/snapshot?id=${id}`;
  ok(res, { id, url, snapId: id, viewUrl: `/?snap=${id}` });
});

// ═══════════════════════════════════════════════════════════════════════════
// HOSTED FILES — report PDFs / certificate PDFs / official receipts
// ═══════════════════════════════════════════════════════════════════════════

function storeFile(kind, filename, mimeType, bytes) {
  const id = makeId(kind === "report" ? "rep" : "file", 16);
  const safe = String(filename || "file.pdf").replace(/[^\w.\-]+/g, "_").slice(-80);
  const disk = path.join(UPLOAD_DIR, `${id}__${safe}`);
  fs.writeFileSync(disk, bytes, { flag: "wx" });
  try {
    run("INSERT INTO hosted_files (id,kind,filename,mime_type,bytes,storage_path,created_at) VALUES (?,?,?,?,?,?,?)",
      id, kind, safe, mimeType, bytes.length, disk, nowIso());
  } catch (error) {
    fs.rmSync(disk, { force: true });
    throw error;
  }
  return { id, filename: safe };
}

// report-pdf: hosts a generated PDF/JPEG/PNG (statement, achievement, session
// card, payroll receipt). Requires an authenticated teacher OR admin — the
// only legitimate callers. The declared mimeType is IGNORED; the real type is
// sniffed from the magic bytes so a caller can never smuggle another format.
router.post("/api/report-pdf", requireHostedReportWriter, (req, res) => {
  const { dataBase64, filename } = req.body || {};
  if (!dataBase64) return fail(res, 400, "لا توجد بيانات للملف");
  const bytes = decodeBase64Strict(dataBase64, HOSTED_FILE_MAX_BYTES);
  if (!bytes) return fail(res, 400, "بيانات الملف غير صالحة أو تجاوزت الحد المسموح");
  const sniffed = sniffHostedType(bytes);
  if (!sniffed) return fail(res, 415, "نوع الملف غير مدعوم (PDF/JPEG/PNG فقط)");
  const f = storeFile("report", filename || "report.pdf", sniffed, bytes);
  ok(res, { id: f.id, url: `/files/${f.id}/${encodeURIComponent(f.filename)}`, dlUrl: `/files/${f.id}/${encodeURIComponent(f.filename)}?dl=1` });
});

// cert-pdf: stores the certificate PDF and records its URL on the certificate
// row. Requires an authenticated admin OR the teacher who owns the certificate's
// student (record ownership). The payload must be a real PDF.
router.post("/api/cert-pdf", requireTeacherOrAdmin, (req, res) => {
  const { certId, dataBase64 } = req.body || {};
  const cid = String(certId || "").trim();
  if (!cid || !dataBase64) return fail(res, 400, "بيانات ناقصة");
  const cert = one("SELECT c.*, s.teacher_id AS owner_teacher_id FROM certificates c JOIN students s ON s.id = c.student_id WHERE c.id = ?", cid);
  if (!cert) return fail(res, 404, "الشهادة غير موجودة");
  if (req.teacher && cert.owner_teacher_id !== req.teacher.id) return fail(res, 403, "لا يمكنك تعديل شهادة طالب لا يتبع لك", "not_owner");
  const bytes = decodeBase64Strict(dataBase64, HOSTED_FILE_MAX_BYTES);
  if (!bytes) return fail(res, 400, "بيانات الملف غير صالحة أو تجاوزت الحد المسموح");
  if (sniffHostedType(bytes) !== "application/pdf") return fail(res, 415, "الملف يجب أن يكون PDF صالحًا");
  const f = storeFile("cert", `certificate-${cid}.pdf`, "application/pdf", bytes);
  const url = `/files/${f.id}/${encodeURIComponent(f.filename)}`;
  run("UPDATE certificates SET pdf_url = ?, pdf_dl_url = ? WHERE id = ?", url, `${url}?dl=1`, cid);
  ok(res, { pdfUrl: url, dlUrl: `${url}?dl=1` });
});

router.get("/files/:id/:name", (req, res) => {
  const row = one("SELECT * FROM hosted_files WHERE id = ?", req.params.id);
  if (!row || !fs.existsSync(path.join(UPLOAD_DIR, path.basename(row.storage_path)))) return fail(res, 404, "الملف غير موجود");
  if (req.params.name !== row.filename) return fail(res, 404, "الملف غير موجود");
  res.setHeader("Cache-Control", "private, no-store");
  if (req.query.dl) res.setHeader("Content-Disposition", `attachment; filename="${row.filename}"`);
  res.type(row.mime_type).sendFile(path.resolve(path.join(UPLOAD_DIR, path.basename(row.storage_path))));
});

// Certificate IMAGE — the original rendered/served an image per certificate at
// `/api/cert/:id` and every certificate's `imageUrl` points here. We serve the
// byte-identical recovered asset, with the TRUE content type + extension (the
// original emits image/jpeg for some certificates and image/png for others).
// `?dl=1` forces a download. Verified against the source system — see
// recovery/data-private/cert-images/manifest.json.
//
// PRIVACY: the original endpoint was fully open and enumerable. Access is now
// granted only to (a) an authenticated admin session, (b) the teacher who owns
// the certificate's student, or (c) a request carrying the scoped, revocable
// `?k=` key that the API appends to `imageUrl` (see serializers.js /
// auth.js:certAccessKey). Everything else is refused, so certificates can no
// longer be harvested by guessing ids.
router.get("/api/cert/:id", (req, res) => {
  const id = String(req.params.id || "").replace(/[^\w.-]+/g, "");
  const cert = one("SELECT c.*, s.teacher_id AS owner_teacher_id FROM certificates c JOIN students s ON s.id = c.student_id WHERE c.id = ?", id);
  if (!cert) return fail(res, 404, "الشهادة غير موجودة");

  const keyOk = isValidCertAccessKey(id, req.query.k);
  const adminOk = isValidAdminSiteToken(req.ctx.adminSiteHeader) || isValidAdminSiteToken(req.ctx.siteToken)
    ? Boolean(getAdminSession(req.ctx.adminSessionToken)) : false;
  const teacherToken = req.ctx.teacherHeader || req.ctx.teacherToken;
  const teacherOk = teacherToken
    ? Boolean(one("SELECT 1 AS x FROM teachers WHERE access_token = ? AND id = ?", String(teacherToken), cert.owner_teacher_id))
    : false;
  if (!keyOk && !adminOk && !teacherOk) {
    return fail(res, 403, "الوصول إلى الشهادة غير مصرّح به — استخدم رابط الشهادة الصادر من الأكاديمية.", "cert_forbidden");
  }

  const hit = resolveCertImage(id);
  if (!hit) return fail(res, 404, "صورة الشهادة غير متوفرة");
  const ext = IMAGE_EXT_BY_MIME[hit.mime] || "png";
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.query.dl) res.setHeader("Content-Disposition", `attachment; filename="iqra-certificate-${id}.${ext}"`);
  else res.setHeader("Content-Disposition", `inline; filename="iqra-certificate-${id}.${ext}"`);
  res.type(hit.mime).sendFile(path.resolve(hit.disk));
});

// ═══════════════════════════════════════════════════════════════════════════
// TEACHER PORTAL
// ═══════════════════════════════════════════════════════════════════════════

/**
 * CLIENT_05/06 — the SERVER-owned exceptional-accounting policy. Shared by the
 * admin overview and the teacher portal so the teacher view can resolve the same
 * policy (e.g. the configurable 40-minute programme) without any hardcoded name.
 */
function exceptionsPayload() {
  return {
    directorIds: [...directorIds()],
    specialPrepayIds: [...specialPrepayIds()],
    allow40minIds: [...allow40minIds()],
    specialPrepayRate: getSetting("special_prepay_rate", 2),
  };
}

router.get("/api/teacher", requireTeacher, (req, res) => {
  const t = req.teacher;
  tx(() => run("UPDATE teachers SET last_visited_at = ?, last_visited_at_amman = ? WHERE id = ?",
    nowIso(), ammanStampNow(), t.id));

  if (!req.pinUnlocked) {
    return res.json({
      ok: true, pinLocked: true, today: req.today, todayLabel: req.todayLabel, weekStart: req.weekStart,
      lessonCatalog: activeLessonCatalog(),
      exceptions: exceptionsPayload(),
      teacher: { id: t.id, name: t.name, gender: t.gender, hasPin: true, pinLocked: true },
    });
  }
  const fresh = one("SELECT * FROM teachers WHERE id = ?", t.id);
  ok(res, {
    today: req.today, todayLabel: req.todayLabel, weekStart: req.weekStart, schedules: SCHEDULES,
    // CLIENT_06 — the assignable lesson types, resolved from the maintained
    // catalogue so the teacher picks a type/duration and the rate follows.
    lessonCatalog: activeLessonCatalog(),
    exceptions: exceptionsPayload(),
    teacher: S.serializeTeacherFull(fresh, { today: req.today, weekStart: req.weekStart }),
  });
});

router.post("/api/teacher/verify-pin", requireTeacher, (req, res) => {
  const pin = String(req.body?.pin || "").trim();
  if (!req.teacher.pin_is_set) return ok(res, { pinToken: makePinToken(req.teacher.id) });
  if (teacherPinLocked(req.teacher)) {
    return fail(res, 423, "تم قفل الرمز السري لكثرة المحاولات الخاطئة — يرجى التواصل مع إدارة الأكاديمية لإعادة تعيينه");
  }
  if (!teacherPinOk(req.teacher, pin)) {
    const locked = recordTeacherPinFailure(req.teacher);
    return fail(res, locked ? 423 : 401, locked
      ? "تم قفل الرمز السري لكثرة المحاولات الخاطئة — يرجى التواصل مع إدارة الأكاديمية لإعادة تعيينه"
      : "الرمز السري غير صحيح");
  }
  clearTeacherPinFailures(req.teacher);
  tx(() => run("UPDATE teachers SET last_visited_at = ?, last_visited_at_amman = ? WHERE id = ?",
    nowIso(), ammanStampNow(), req.teacher.id));
  // Return the SAME full payload as GET /api/teacher so the portal can render the
  // sheet immediately after a fresh-device unlock. The client consumes
  // res.teacher/today/todayLabel/weekStart here (CLIENT_02 defect: unlocking on a
  // new device previously returned only pinToken → «reading 'students'» crash).
  const fresh = one("SELECT * FROM teachers WHERE id = ?", req.teacher.id);
  ok(res, {
    pinToken: makePinToken(req.teacher.id),
    today: req.today, todayLabel: req.todayLabel, weekStart: req.weekStart, schedules: SCHEDULES,
    teacher: S.serializeTeacherFull(fresh, { today: req.today, weekStart: req.weekStart }),
  });
});

router.post("/api/teacher/pin", requireTeacher, (req, res) => {
  const pin = String(req.body?.pin || "").trim();
  if (!/^\d{4,6}$/.test(pin)) return fail(res, 400, "الرمز السري يجب أن يكون من ٤ إلى ٦ أرقام");
  setTeacherPin(req.teacher, pin);
  const fresh = one("SELECT * FROM teachers WHERE id = ?", req.teacher.id);
  ok(res, { pinToken: makePinToken(req.teacher.id), teacher: S.serializeTeacherFull(fresh, { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/profile", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const { name, phone, cliq } = req.body || {};
  const newName = String(name || "").trim();
  if (!hasTwoWords(newName)) return fail(res, 400, "يرجى كتابة الاسم الكامل (مقطعين على الأقل)");
  tx(() => run("UPDATE teachers SET name = ?, phone = ?, cliq = ?, last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?",
    newName, String(phone || "").trim(), String(cliq || "").trim(), nowIso(), ammanStampNow(), nowIso(), req.teacher.id));
  audit({ actorType: "teacher", actorId: req.teacher.id, action: "profile_update", entity: "teacher", entityId: req.teacher.id, ip: req.ctx.ip });
  const fresh = one("SELECT * FROM teachers WHERE id = ?", req.teacher.id);
  ok(res, { teacher: S.serializeTeacherFull(fresh, { today: req.today, weekStart: req.weekStart }) });
});

// ── CLIENT_03: teacher availability («استقبال طلاب جدد») ─────────────────────
// The ORIGINAL record shape (ready · slots · ageMin · ageMax · note · timestamps)
// is preserved verbatim inside teachers.intake_json. The client additionally asked
// for structured available teaching DAYS and TIME SLOTS; both live in the SAME
// JSON object, so the historical shape is untouched and any reader that ignores
// them is unaffected. Nothing here is guessed — days/times are new, optional and
// empty for every migrated record.
const INTAKE_DAYS = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];
const INTAKE_TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const timeToMin = (x) => { const [h, m] = String(x).split(":").map(Number); return h * 60 + m; };
function normIntakeDays(v) {
  if (!Array.isArray(v)) return [];
  const seen = new Set();
  for (const d of v) { const k = String(d || "").trim().toLowerCase(); if (INTAKE_DAYS.includes(k)) seen.add(k); }
  return INTAKE_DAYS.filter((k) => seen.has(k));
}
function normIntakeTimes(v) {
  if (!Array.isArray(v)) return [];
  const out = []; const seen = new Set();
  for (const t of v) {
    if (!t || typeof t !== "object") continue;
    const s = String(t.start || "").trim(), e = String(t.end || "").trim();
    if (!INTAKE_TIME_RE.test(s) || !INTAKE_TIME_RE.test(e)) continue;   // malformed time rejected
    if (timeToMin(s) >= timeToMin(e)) continue;                        // inverted/zero range rejected
    const pad = (x) => { const [h, m] = String(x).split(":").map(Number); return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; };
    const key = `${pad(s)}-${pad(e)}`;
    if (seen.has(key)) continue;                                       // duplicate slot collapsed
    seen.add(key);
    out.push({ start: pad(s), end: pad(e) });
  }
  return out.slice(0, 8);
}
/** Normalises any intake payload into the canonical stored shape. */
function normIntake(from = {}) {
  const ready = Boolean(from.ready);
  let slots = Math.max(0, Math.min(30, Number(from.slots) || 0));      // negative capacity → 0
  if (ready && slots < 1) slots = 1;
  const clampAge = (v) => (v === null || v === undefined || v === "" ? null : Math.max(3, Math.min(99, Number(v) || 0)) || null);
  let ageMin = clampAge(from.ageMin), ageMax = clampAge(from.ageMax);
  if (ageMin !== null && ageMax !== null && ageMin > ageMax) { const tmp = ageMin; ageMin = ageMax; ageMax = tmp; }
  const active = ready && slots > 0;
  return {
    ready: active, slots: active ? slots : 0,
    ageMin, ageMax,
    note: String(from.note ?? "").trim().slice(0, 300),
    days: normIntakeDays(from.days),
    times: normIntakeTimes(from.times),
    updatedAt: nowIso(), updatedAtAmman: ammanStampNow(),
  };
}

router.post("/api/teacher/intake", requireTeacher, (req, res) => {
  // A teacher may only ever write their OWN availability (req.teacher.id).
  const intake = normIntake(req.body || {});
  tx(() => run("UPDATE teachers SET intake_json = ?, last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?",
    toJson(intake), nowIso(), ammanStampNow(), nowIso(), req.teacher.id));
  notifyChange();
  ok(res, { intake, teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/payout-ready", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const ready = Boolean(req.body?.ready);
  const pw = computePayoutWindows(req.today)[req.teacher.gender];
  if (ready && !pw.canSubmitWindow && pw.enforcedNow) {
    return fail(res, 409, `رفع الكشف متاح فقط خلال أيام ${pw.windowDateLabelsAr.join("، ")} — ${pw.scheduleSummaryAr}`);
  }
  tx(() => {
    if (ready) {
      const stus = S.loadStudents(req.teacher.id, { today: req.today, weekStart: req.weekStart });
      const snap = stus.filter((s) => s.unpaid > 0).map((s) => ({ id: s.id, name: s.name, schedule: s.schedule, paid: s.paid, unpaid: s.unpaid, stopKind: s.stopKind }));
      run("UPDATE teachers SET payout_ready = 1, payout_ready_at = ?, payout_ready_at_amman = ?, payout_ready_snapshot = ?, updated_at = ? WHERE id = ?",
        nowIso(), ammanStampNow(), toJson(snap), nowIso(), req.teacher.id);
    } else {
      run("UPDATE teachers SET payout_ready = 0, payout_ready_at = NULL, payout_ready_at_amman = NULL, updated_at = ? WHERE id = ?", nowIso(), req.teacher.id);
    }
  });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/save", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const b = req.body || {};
  const tid = req.teacher.id;
  if (b.sheetDate && b.sheetDate !== req.today) return fail(res, 409, "تغيّر اليوم، حدّث الكشف قبل الحفظ");
  const reactivated = [];
  const stopRejected = [];

  tx(() => {
    run("UPDATE teachers SET cliq = ?, general_note = ?, last_saved_by = ?, last_saved_at_amman = ?, last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?",
      String(b.cliq ?? req.teacher.cliq ?? ""), String(b.generalNote ?? req.teacher.general_note ?? ""), "teacher",
      ammanStampNow(), nowIso(), ammanStampNow(), nowIso(), tid);

    for (const s of Array.isArray(b.students) ? b.students : []) {
      const row = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(s.id), tid);
      if (!row) continue;
      // CLIENT_08 — an ARCHIVED (deleted) student is never written to and never
      // reactivated. The archived row only survives in the trash for 90 days; a
      // teacher's stale sheet (or a tampered payload) must not revive it. Transferred
      // students are handled by the «full stop» rejection below.
      if (Number(row.archived) === 1) continue;
      if (s.schedule !== undefined) run("UPDATE students SET schedule = ?, updated_at = ? WHERE id = ?", String(s.schedule), nowIso(), row.id);
      if (s.note !== undefined) run("UPDATE students SET note = ?, updated_at = ? WHERE id = ?", String(s.note), nowIso(), row.id);

      // Session logging: replace today's entries with todayCount, then add any explicit dates.
      const dates = Array.isArray(s.addDates) ? s.addDates : [];
      if (dates.some(d => typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
          !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0,10) !== d) ||
          (s.todayCount !== undefined && !Number.isInteger(Number(s.todayCount)))) {
        throw Object.assign(new Error("تاريخ الحصة أو عددها غير صالح"), { status: 400 });
      }
      if (dates.length || s.todayCount !== undefined) {
        const cnt = Math.max(0, Math.min(5, Number(s.todayCount) || 0));
        const adding = cnt > 0 || dates.length > 0;

        // A student stopped permanently («متوقف نهائياً») must NOT receive new
        // sessions — the original rejects this and leaves the student stopped.
        if (adding && getStopKind(row) === "full") {
          stopRejected.push({ studentId: row.id, studentName: row.name });
          continue;
        }

        const logsBefore = one("SELECT COUNT(*) AS n FROM session_logs WHERE student_id = ?", row.id).n;
        // A makeup-only save has no authority to replace today's sessions.
        const existing = all("SELECT id FROM session_logs WHERE student_id = ? AND date = ? AND source = 'teacher' ORDER BY id", row.id, req.today);
        const fixed = one("SELECT COUNT(*) n FROM session_logs WHERE student_id=? AND date=? AND source!='teacher'", row.id, req.today).n;
        const desired = Math.max(0, cnt - fixed);
        if (s.todayCount !== undefined) {
          if (s.expectedTodayCount !== undefined && s.expectedTodayCount !== existing.length + fixed && cnt !== existing.length + fixed)
            throw Object.assign(new Error("تغيّر عدد الحصص، حدّث الكشف قبل الحفظ"), { status: 409 });
          for (const log of existing.slice(desired)) run("DELETE FROM session_logs WHERE id = ?", log.id);
        }
        // `addedN` counts the sessions this request ACTUALLY inserts — today's
        // count plus any newly-recorded backdated/makeup dates. It is what the
        // reactivation message reports, and — critically — it is 0 on a pure
        // no-op/retry, so repeating the same save can neither re-trigger the
        // automatic reactivation nor bump the «آخر حصة أُضيفت» stamp.
        let addedN = 0;
        for (let i = existing.length; i < desired; i++) { addLog(row.id, tid, req.today, "teacher"); addedN++; }
        // Explicit (backdated/makeup) dates are idempotent: a date already logged by
        // the teacher is never duplicated, so a retry / repeated save cannot add the
        // same makeup session twice (CLIENT_02 duplicate-request requirement).
        for (const d of dates) {
          if (d === req.today) continue;
          const already = one("SELECT COUNT(*) AS n FROM session_logs WHERE student_id = ? AND date = ? AND source = 'teacher'", row.id, d).n;
          if (!already) { addLog(row.id, tid, d, "teacher"); addedN++; }
        }
        // The recovered frontend keeps the accountant counter in lock-step with the
        // session log: every added session does `unpaid += 1`, every removed session
        // does `unpaid -= 1` (app.js: adjustStudentTodayLocal / addStudentSessionOnDateLocal).
        // The save therefore moves `unpaid` by the net change in this student's logged
        // sessions. Counting the delta keeps the update idempotent: re-saving the same
        // sheet (delta 0) never double-charges.
        const logsAfter = one("SELECT COUNT(*) AS n FROM session_logs WHERE student_id = ?", row.id).n;
        const delta = logsAfter - logsBefore;
        if (delta !== 0) {
          run("UPDATE students SET unpaid = ?, updated_at = ? WHERE id = ?",
            (Number(row.unpaid) || 0) + delta, nowIso(), row.id);
        }

        // CLIENT_04 — «آخر حصة» must be the latest ACTUAL recorded session for the
        // student, never the day the teacher happened to save the sheet. The log is
        // recomputed after every change (add OR removal) instead of blindly stamping
        // `today`: a backdated make-up session must not make the statement claim a
        // session today, and undoing today's session must clear the date again.
        const maxLogDate = one("SELECT MAX(date) AS m FROM session_logs WHERE student_id = ?", row.id).m || null;
        if (maxLogDate) {
          if (maxLogDate !== row.last_session_date) run("UPDATE students SET last_session_date = ? WHERE id = ?", maxLogDate, row.id);
        } else if (logsBefore > 0 && row.last_session_date) {
          // every recorded session was removed → there is no latest session date
          run("UPDATE students SET last_session_date = NULL WHERE id = ?", row.id);
        }

        if (addedN > 0) {
          // Auto-reactivation of a temporarily stopped student, recorded as an
          // audit flag so it appears on the admin «التنبيهات» board. Only a
          // TEMPORARY stop («متوقف مؤقتاً»/«مجمّد») is auto-revived: a full
          // permanent stop is rejected above, and a transferred/archived student
          // can never be revived from a teacher's sheet. The previous suspension
          // wording is preserved in `prev_stopped_note` (and in the alert itself)
          // so the historical reason is never lost; the reactivation event is
          // recorded in the audit trail. Re-running the same save is a no-op
          // (`addedN === 0`) and the status is already «نشط», so this is idempotent.
          if (getStopKind(row) === "temp" && row.subscription_status && row.subscription_status !== "نشط") {
            const prevNote = String(row.note || "").trim();
            const prevStatus = String(row.subscription_status || "");
            run("UPDATE students SET subscription_status = 'نشط', prev_stopped_note = ?, updated_at = ? WHERE id = ?",
              prevNote || prevStatus, nowIso(), row.id);
            reactivated.push({ studentId: row.id, studentName: row.name, fromStatus: prevStatus });
            const role = req.teacher.gender === "female" ? "المعلمة" : "المعلم";
            const addedTxt = addedN === 1 ? `بإضافة حصة واحدة (+${AR_DIG("1")})` : `بإضافة ${AR_DIG(String(addedN))} حصص (+${AR_DIG(String(addedN))})`;
            addAuditFlag(tid, "reactivated", row.name,
              "🔔 ملاحظة مهمة: استئناف حصص لطالب كان «متوقف مؤقتاً»",
              `الطالب «${row.name}» كان مسجّلاً بحالة «متوقف مؤقتاً»، وقام ${role} «${req.teacher.name}» ${addedTxt} — تم تحويل الطالب تلقائياً إلى «نشط». يُرجى مراجعة ${role} للتأكد من استمرار الطالب بحالة نشط${prevNote ? ` · الملاحظة السابقة: «${prevNote}»` : ""}`,
              row.id);
            audit({ actorType: "teacher", actorId: tid, action: "student_auto_reactivated", entity: "student", entityId: row.id, detail: { fromStatus: prevStatus, addedSessions: addedN }, ip: req.ctx.ip });
          }
          const lastAt = nowIso();
          run("UPDATE students SET last_session_added_at = ?, last_session_added_at_amman = ? WHERE id = ?", lastAt, ammanStampNow(), row.id);
        }
      }
    }
  });

  const fresh = one("SELECT * FROM teachers WHERE id = ?", tid);
  notifyChange();
  ok(res, {
    teacher: S.serializeTeacherFull(fresh, { today: req.today, weekStart: req.weekStart }),
    today: req.today, todayLabel: req.todayLabel, savedAt: ammanStampNow(), reactivated, stopRejected,
  });
});

router.post("/api/teacher/student/add", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const b = req.body || {};
  if (!hasTwoWords(b.name)) return fail(res, 400, "يرجى كتابة اسم الطالب من مقطعين على الأقل (الاسم + العائلة)");
  // CLIENT_06: the teacher picks a lesson type/duration; the applicable rate is
  // RESOLVED by the server from the maintained catalogue. The teacher can never
  // submit a compensation value — any `customRate` in the payload is ignored, and
  // an inactive configuration cannot be assigned.
  const sessionType = String(b.sessionType || "قرآن ٣٠ دقيقة");
  if (!isAssignableSessionType(sessionType)) return fail(res, 400, "نوع الحصة غير متاح أو غير مُفعّل", "lesson_type_unassignable");
  tx(() => {
    const cnt = one("SELECT COUNT(*) AS n FROM students WHERE teacher_id = ?", req.teacher.id).n;
    insertStudent({ teacherId: req.teacher.id, name: String(b.name).trim(), schedule: b.schedule, sessionType,
      subscriptionStatus: b.subscriptionStatus, paid: b.paid, unpaid: b.unpaid, note: b.note, sortOrder: cnt });
    run("UPDATE teachers SET last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?", nowIso(), ammanStampNow(), nowIso(), req.teacher.id);
  });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/student/edit", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const b = req.body || {};
  const row = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(b.id || ""), req.teacher.id);
  if (!row) return fail(res, 404, "الطالب غير موجود");
  if (!hasTwoWords(b.name)) return fail(res, 400, "يرجى كتابة اسم الطالب من مقطعين على الأقل");
  const oldPaid = Number(row.paid) || 0, oldUnpaid = Number(row.unpaid) || 0;
  const newPaid = Number(b.paid) || 0, newUnpaid = Number(b.unpaid) || 0;
  // CLIENT_06: a changed lesson type must be an active catalogue entry; an
  // unchanged value is always allowed (editing other fields never breaks history).
  const nextType = String(b.sessionType || row.session_type);
  if (nextType !== String(row.session_type) && !isAssignableSessionType(nextType)) {
    return fail(res, 400, "نوع الحصة غير متاح أو غير مُفعّل", "lesson_type_unassignable");
  }
  tx(() => {
    run(`UPDATE students SET name=?, schedule=?, session_type=?, paid=?, unpaid=?, note=?, subscription_status=?, updated_at=? WHERE id=?`,
      String(b.name).trim(), String(b.schedule || row.schedule), nextType,
      newPaid, newUnpaid, String(b.note || ""), String(b.subscriptionStatus || row.subscription_status), nowIso(), row.id);
    // Supervisor audit trail: a teacher shrinking «غير المحاسب عليها» (or inflating
    // «المحاسب عليها») without admin involvement is flagged for review.
    if (newUnpaid < oldUnpaid) {
      addAuditFlag(req.teacher.id, "tamper", row.name,
        "🚨 تقليص/حذف حصص غير محاسب عليها بدون محاسبة الإدارة",
        `تم إنقاص غير المحاسب عليها للطالب «${row.name}» من ${oldUnpaid} إلى ${newUnpaid} حصة بدون تفريغ من الإدارة`, row.id);
    }
    if (newPaid > oldPaid) {
      addAuditFlag(req.teacher.id, "tamper", row.name,
        "🚨 زيادة الحصص المحاسب عليها يدوياً بدون الإدارة",
        `تم تعديل المحاسب عليها للطالب «${row.name}» من ${oldPaid} إلى ${newPaid} حصة يدوياً`, row.id);
    }
    run("UPDATE teachers SET last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?", nowIso(), ammanStampNow(), nowIso(), req.teacher.id);
  });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/student/delete", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const id = String(req.body?.id || "");
  const row = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", id, req.teacher.id);
  if (!row) return fail(res, 404, "الطالب غير موجود");
  tx(() => {
    snapshotToTrash("student", `${row.name} — ${req.teacher.name}`, { student: row, teacherId: req.teacher.id, byWho: req.teacher.name });
    run("UPDATE students SET archived = 1, archived_at = ? WHERE id = ?", nowIso(), id);
    run("UPDATE teachers SET last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?", nowIso(), ammanStampNow(), nowIso(), req.teacher.id);
  });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/student/hifz", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const r = applyHifz(req.teacher.id, req.body || {}, req.body?.studentId);
  if (r.error) return fail(res, 404, r.error);
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/student/prepay", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const { studentId, sessions } = req.body || {};
  const row = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(studentId || ""), req.teacher.id);
  if (!row) return fail(res, 404, "الطالب غير موجود");
  const n = Math.max(0, parseInt(sessions, 10) || 0);
  if (!n) return fail(res, 400, "يرجى إدخال عدد حصص صحيح");
  const newUnpaid = (Number(row.unpaid) || 0) - n;
  tx(() => {
    run("UPDATE students SET unpaid = ?, updated_at = ? WHERE id = ?", newUnpaid, nowIso(), row.id);
    run("UPDATE teachers SET last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?", nowIso(), ammanStampNow(), nowIso(), req.teacher.id);
  });
  ok(res, { unpaid: newUnpaid, teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/session-card", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const b = req.body || {};
  const action = String(b.action || "save");
  if (action === "delete") {
    const row = one("SELECT * FROM session_cards WHERE id = ? AND teacher_id = ?", String(b.cardId || ""), req.teacher.id);
    if (!row) return fail(res, 404, "البطاقة غير موجودة");
    tx(() => run("DELETE FROM session_cards WHERE id = ?", row.id));
    return ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
  }
  const studentId = String(b.studentId || b.id || "");
  const student = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", studentId, req.teacher.id);
  if (!student) return fail(res, 404, "الطالب غير موجود");
  const card = upsertSessionCard(req.teacher, student, b, req.today);
  ok(res, { card, teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/teacher/settle", requireTeacher, requireTeacherPinUnlocked, (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!items.length) return fail(res, 400, "اضغط العدد الجاهز أو اكتب عدد الحصص أولاً");
  const result = tx(() => settleTeacher(req.teacher, items, req.today, { expected: req.body.expectedSettlementCount }));
  ok(res, {
    movedTotal: result.movedTotal, removedStopped: result.removedStopped,
    teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", req.teacher.id), { today: req.today, weekStart: req.weekStart }),
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADMIN AUTH
// ═══════════════════════════════════════════════════════════════════════════

router.get("/api/admin-auth/check", (req, res) => {
  ok(res, { siteOk: isValidAdminSiteToken(req.ctx.adminSiteHeader) || isValidAdminSiteToken(req.ctx.siteToken) });
});

router.post("/api/admin-auth/login", (req, res) => {
  if (!(isValidAdminSiteToken(req.ctx.adminSiteHeader) || isValidAdminSiteToken(req.ctx.siteToken))) {
    return fail(res, 403, "رابط الإدارة غير صالح أو غير مصرّح به.", "admin_site_forbidden");
  }
  const r = adminLogin({ username: req.body?.username, password: req.body?.password, pin: req.body?.pin, ip: req.ctx.ip, userAgent: req.ctx.userAgent });
  if (!r.ok) return fail(res, 401, r.error, "admin_login_failed");
  ok(res, { sessionToken: r.sessionToken, admin: r.admin });
});

router.post("/api/admin-auth/logout", requireAdmin, (req, res) => {
  revokeAdminSession(req.ctx.adminSessionToken);
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "admin_logout", ip: req.ctx.ip });
  ok(res);
});

// ═══════════════════════════════════════════════════════════════════════════
// ADMIN — reads
// ═══════════════════════════════════════════════════════════════════════════

function teacherSummaries({ today, weekStart }) {
  // The original dashboard orders teachers by most-recent activity
  // (lastVisitedAt DESC). Verified against the captured production
  // GET /api/admin/overview — see docs/07_ADMIN_PORTAL_AUDIT.md.
  const teachers = all("SELECT * FROM teachers WHERE archived = 0 ORDER BY last_visited_at DESC, sort_order ASC");
  const rows = [];
  for (const t of teachers) {
    const stus = S.loadStudents(t.id, { today, weekStart });
    let todaySessions = 0, weekSessions = 0, monthSessions = 0, totalPaid = 0, totalUnpaid = 0, totalSessions = 0, subAlerts = 0, dueCount = 0;
    const monthKey = String(today).slice(0, 7);
    for (const s of stus) {
      todaySessions += s.todayCount; weekSessions += s.weekCount;
      totalPaid += s.paid; totalUnpaid += s.unpaid; totalSessions += s.total;
      monthSessions += (s.log || []).filter((d) => d.slice(0, 7) === monthKey).length;
      if (s.subscriptionStatus !== "نشط") subAlerts++;
      if (s.unpaid > 0) dueCount++;
    }
    const stCount = one("SELECT COUNT(*) AS n FROM settlements WHERE teacher_id = ?", t.id).n;
    const kpi = S.computeKpi(t, stus, { today, settlements: S.loadSettlements(t.id) });
    run("UPDATE teachers SET kpi_json = ? WHERE id = ?", toJson(kpi), t.id);
    rows.push(S.serializeTeacherSummary({
      ...t, student_count: stus.length, today_sessions: todaySessions, week_sessions: weekSessions,
      month_sessions: monthSessions, total_paid: totalPaid, total_unpaid: totalUnpaid, total_sessions: totalSessions,
      sub_alerts: subAlerts, due_count: dueCount, kpi_json: toJson(kpi),
    }, { today, weekStart, settlementStats: { count: stCount } }));
  }
  return rows;
}

function buildSummary(rows, today) {
  const monthKey = String(today).slice(0, 7);
  const male = rows.filter((t) => t.gender === "male");
  const female = rows.filter((t) => t.gender === "female");
  // The monthly-payroll figures the original reported EXCLUDE the special-prepay
  // teacher's transfers and any zero-session placeholder settlements.
  // (Verified exactly against GET /api/admin/overview in production.)
  const settled = all("SELECT * FROM settlements WHERE date LIKE ?", `${monthKey}-%`)
    .filter((s) => s.kind !== "special-prepay" && (Number(s.settled_sessions) || 0) > 0);
  const intakeReady = rows.filter((t) => t.intake?.ready);
  const rated = rows.filter((t) => t.kpi && !t.kpi.isNew && typeof t.kpi.score === "number");
  const dates = settled.map((s) => s.date).sort();
  return {
    todaySessions: rows.reduce((n, t) => n + (t.todaySessions || 0), 0),
    activeTeachersToday: rows.filter((t) => (t.todaySessions || 0) > 0).length,
    weekSessions: rows.reduce((n, t) => n + (t.weekSessions || 0), 0),
    totalUnpaid: rows.reduce((n, t) => n + (t.totalUnpaid || 0), 0),
    totalPaid: rows.reduce((n, t) => n + (t.totalPaid || 0), 0),
    totalTeachers: rows.length, maleTeachers: male.length, femaleTeachers: female.length,
    totalStudents: rows.reduce((n, t) => n + (t.studentCount || 0), 0),
    transfersCount: one("SELECT COUNT(*) AS n FROM transfers").n,
    monthlyPaidMonth: monthKey,
    monthlyPaidCount: settled.length,
    monthlyPaidSessions: settled.reduce((n, s) => n + (Number(s.settled_sessions) || 0), 0),
    monthlyPaidJod: Math.round(settled.reduce((n, s) => n + (Number(s.total_jod) || 0), 0) * 100) / 100,
    monthlyPaidFrom: dates[0] || "",
    monthlyPaidTo: dates[dates.length - 1] || "",
    intakeReadyTeachers: intakeReady.length,
    intakeTotalSlots: intakeReady.reduce((n, t) => n + (t.intake.slots || 0), 0),
    intakeMaleReady: intakeReady.filter((t) => t.gender === "male").length,
    intakeFemaleReady: intakeReady.filter((t) => t.gender === "female").length,
    kpiRatedCount: rated.length,
    kpiTopCount: rated.filter((t) => (t.kpi.stars || 0) >= 4).length,
    kpiAvgScore: rated.length ? Math.round(rated.reduce((n, t) => n + (t.kpi.score || 0), 0) / rated.length) : 0,
  };
}

router.get("/api/admin/overview", requireAdmin, (req, res) => {
  const rows = teacherSummaries({ today: req.today, weekStart: req.weekStart });
  const transfers = all("SELECT * FROM transfers ORDER BY created_at DESC LIMIT 200").map(serializeTransfer);
  ok(res, {
    today: req.today, todayLabel: req.todayLabel, weekStart: req.weekStart,
    schedules: SCHEDULES, payoutWindows: computePayoutWindows(req.today),
    // CLIENT_05 — the flexible-accounting config the admin portal must be able to
    // see and the frontend must resolve from the SERVER-owned policy (never from
    // the teacher's name). Additive: the frontend falls back to its recovered
    // defaults when this field is absent, so nothing existing changes.
    exceptions: exceptionsPayload(),
    // CLIENT_06 — the maintained lesson catalogue (type × duration × compensation).
    // Trusted configuration resolved from `settings`, exposed so the admin portal
    // manages it and the whole app resolves rates from the SERVER, never from a
    // name-and-duration heuristic duplicated across files. Additive.
    lessonCatalog: getLessonCatalog(),
    lessonKinds: LESSON_KINDS,
    summary: buildSummary(rows, req.today),
    teachers: rows.map(S.publicTeacherRow), transfers,
  });
});

// ── CLIENT_06 lesson catalogue management (admin only) ───────────────────────
// Validate one incoming catalogue entry. Returns { error } or the clean entry.
function cleanLessonEntry(b) {
  const name = String(b?.name || "").trim();
  if (name.length < 2) return { error: "يرجى كتابة اسم نوع الحصة" };
  const durationMin = Number.parseInt(b?.durationMin, 10);
  if (!Number.isFinite(durationMin) || durationMin < 1 || durationMin > 600) return { error: "المدّة غير صحيحة (١–٦٠٠ دقيقة)" };
  const rate = Number(b?.rate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1000) return { error: "قيمة الأجر غير صحيحة" };
  // Exact 2-dp minor-unit precision — never a float artefact.
  const rateClean = Math.round(rate * 100) / 100;
  const kind = LESSON_KINDS.includes(String(b?.kind)) ? String(b.kind) : "custom";
  const currency = String(b?.currency || "JOD").trim().slice(0, 8) || "JOD";
  const active = b?.active === undefined ? true : Boolean(b.active);
  const effectiveFrom = b?.effectiveFrom ? String(b.effectiveFrom).slice(0, 10) : null;
  return { entry: { name, durationMin, rate: rateClean, kind, currency, active, effectiveFrom } };
}

router.get("/api/admin/lesson-catalog", requireAdmin, (_req, res) => {
  ok(res, { catalog: getLessonCatalog(), kinds: LESSON_KINDS });
});

router.post("/api/admin/lesson-catalog/upsert", requireAdmin, (req, res) => {
  const b = req.body || {};
  const { entry, error } = cleanLessonEntry(b);
  if (error) return fail(res, 400, error);
  const catalog = getLessonCatalog().map((e) => ({ ...e }));
  const id = String(b.id || "").trim();
  const existing = id ? catalog.find((e) => e.id === id) : catalog.find((e) => String(e.name).trim() === entry.name);
  if (existing) {
    // Editing PRESERVES the stable id (history/other records may reference it) and
    // never deletes: deactivation is expressed through `active`.
    Object.assign(existing, entry);
  } else {
    if (catalog.some((e) => String(e.name).trim() === entry.name)) return fail(res, 400, "اسم نوع الحصة مستخدم بالفعل");
    catalog.push({ id: makeId("lt", 4), ...entry, system: false });
  }
  try {
    tx(() => {
      run(`INSERT INTO settings (key, value_json, updated_at) VALUES (?,?,?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        "lesson_catalog", toJson(catalog), nowIso());
      audit({ actorType: "admin", actorId: req.admin?.id || null, action: existing ? "lesson_catalog_update" : "lesson_catalog_add", entity: "settings", entityId: "lesson_catalog", detail: entry });
    });
  } catch (err) {
    return fail(res, 500, "تعذّر حفظ نوع الحصة");
  }
  notifyChange();
  ok(res, { catalog: getLessonCatalog(), updated: existing ? existing.id : catalog[catalog.length - 1].id });
});

// ═══════════════════════════════════════════════════════════════════════════
// CLIENT_07 — OWNER SELF-SERVICE PLATFORM SETTINGS (admin only)
// ═══════════════════════════════════════════════════════════════════════════

// Public, non-sensitive branding (name / colours / logo / font) — consumed by
// both portals and the PWA so a saved appearance is applied without a reload of
// the static shell. Contains no secrets and no internal ids.
router.get("/api/public/config", (_req, res) => {
  ok(res, { public: publicConfig() });
});

// The full admin settings payload: current config + defaults + the FIXED
// component catalogues (widgets / menu tabs / fonts / templates) + history.
router.get("/api/admin/settings", requireAdmin, (_req, res) => {
  const payload = settingsPayload();
  payload.lessons = { catalog: getLessonCatalog(), kinds: LESSON_KINDS };
  payload.exceptions = exceptionsPayload();
  ok(res, payload);
});

// Save one category. Validation + write + history + audit are atomic.
// The financially-sensitive category requires an explicit `confirm: true`.
router.post("/api/admin/settings/save", requireAdmin, (req, res) => {
  const b = req.body || {};
  const category = String(b.category || "");
  if (["finance", "certificates"].includes(category) && b.confirm !== true) {
    return fail(res, 400, "هذا التغيير يؤثر على المحاسبة/الشهادات — يرجى تأكيد التغيير صراحةً", "confirm_required");
  }
  try {
    const out = applyCategory(category, b.values, { actorId: req.admin?.adminId || req.admin?.id || null, ip: req.ip || null });
    notifyChange();
    ok(res, { config: out.config, version: out.version, warnings: out.warnings, public: publicConfig() });
  } catch (err) {
    return fail(res, err.status || 400, err.message || "تعذّر حفظ الإعدادات", "invalid_settings");
  }
});

router.post("/api/admin/settings/reset", requireAdmin, (req, res) => {
  const category = String(req.body?.category || "");
  try {
    const out = resetCategory(category, { actorId: req.admin?.adminId || req.admin?.id || null, ip: req.ip || null });
    notifyChange();
    ok(res, { config: out.config, version: out.version, public: publicConfig() });
  } catch (err) {
    return fail(res, err.status || 400, err.message || "تعذّر استرجاع الافتراضي", "invalid_settings");
  }
});

router.post("/api/admin/settings/restore", requireAdmin, (req, res) => {
  const version = Number(req.body?.version);
  try {
    const out = restoreVersion(version, { actorId: req.admin?.adminId || req.admin?.id || null, ip: req.ip || null });
    notifyChange();
    ok(res, { config: out.config, version: out.version, public: publicConfig() });
  } catch (err) {
    return fail(res, err.status || 400, err.message || "تعذّر استرجاع النسخة", "invalid_settings");
  }
});

router.get("/api/admin/settings/export", requireAdmin, (_req, res) => {
  res.setHeader("Content-Disposition", `attachment; filename="iqra-settings-v${currentConfig().schemaVersion}.json"`);
  res.type("application/json").send(JSON.stringify({ exportedAt: nowIso(), ...currentConfig() }, null, 2));
});

router.post("/api/admin/settings/import", requireAdmin, (req, res) => {
  try {
    const out = importConfig(req.body?.config ?? req.body, { actorId: req.admin?.adminId || req.admin?.id || null, ip: req.ip || null });
    notifyChange();
    ok(res, { config: out.config, version: out.version, public: publicConfig() });
  } catch (err) {
    return fail(res, err.status || 400, err.message || "ملف الإعدادات غير صالح", "invalid_settings");
  }
});

// Validate an uploaded branding image WITHOUT applying it (preview-first flow).
// Returns the stored asset URL + the config field it belongs to.
router.post("/api/admin/settings/asset", requireAdmin, (req, res) => {
  const kind = String(req.body?.kind || "");
  if (!["logo", "cert-background", "signature"].includes(kind)) return fail(res, 400, "نوع الملف غير مدعوم");
  const raw = String(req.body?.dataUrl || "");
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(raw);
  if (!m) return fail(res, 400, "صيغة الصورة غير مدعومة (PNG أو JPEG أو WEBP فقط)");
  const buf = decodeBase64Strict(m[2], 1_500_000);
  if (!buf) return fail(res, 400, "حجم الصورة كبير جداً (الحد ١.٥ ميجابايت) أو الترميز غير صالح");
  const sniffed = sniffImageMime(buf.subarray(0, 4));
  if (!sniffed || sniffed !== m[1]) return fail(res, 400, "محتوى الملف لا يطابق صيغته المعلنة");
  const dim = imageDimensions(buf);
  if (!dim || dim.width < 16 || dim.height < 16) return fail(res, 400, "أبعاد الصورة غير صالحة");
  if (dim.width > 5000 || dim.height > 5000) return fail(res, 400, "أبعاد الصورة كبيرة جداً (الحد ٥٠٠٠ بكسل)");
  const ext = IMAGE_EXT_BY_MIME[sniffed] || "png";
  const name = `${kind}-${makeId("b", 4)}.${ext}`;
  try {
    fs.writeFileSync(path.join(BRANDING_DIR, name), buf);
  } catch {
    return fail(res, 500, "تعذّر حفظ الملف");
  }
  audit({ actorType: "admin", actorId: req.admin?.adminId || req.admin?.id || null, action: "settings_asset_upload", entity: "ui_config", entityId: kind, detail: { name, bytes: buf.length, width: dim.width, height: dim.height }, ip: req.ip || null });
  ok(res, { asset: name, url: `/api/branding/${name}`, width: dim.width, height: dim.height, bytes: buf.length });
});

// Serve a stored branding asset (public). Strict filename allow-list + an
// in-directory check make path traversal impossible; the served type follows the
// real sniffed bytes with `nosniff` already set globally.
router.get("/api/branding/:name", (req, res) => {
  const name = String(req.params.name || "");
  if (!/^[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(name)) return fail(res, 404, "الملف غير موجود");
  const disk = path.join(BRANDING_DIR, name);
  if (path.dirname(disk) !== BRANDING_DIR || !fs.existsSync(disk)) return fail(res, 404, "الملف غير موجود");
  let mime = "application/octet-stream";
  try { mime = sniffImageMime(fs.readFileSync(disk).subarray(0, 4)) || mime; } catch { /* keep default */ }
  res.setHeader("Cache-Control", "public, max-age=300");
  res.type(mime).send(fs.readFileSync(disk));
});

router.get("/api/admin/teacher", requireAdmin, (req, res) => {
  const t = one("SELECT * FROM teachers WHERE id = ?", String(req.query.id || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  ok(res, { teacher: S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }) });
});

router.get("/api/admin/hifz-board", requireAdmin, (req, res) => {
  // «لوحة شرف المميزين وإنجاز الطلاب». An item is listed when the student has
  // ANY achievement signal (أجزاء / سور / أخلاق / تقرير للأهل / موضع حالي /
  // شهادة) AND has at least one accounted session — both rules were derived from
  // the captured production response (recovery/har-private/admin-api-full.json):
  //   * every captured item has totalSessions = paid + unpaid > 0;
  //   * 16 stored hifz rows with totalSessions = 0 are absent from production.
  const rows = all(`SELECT h.*, s.name AS student_name, s.paid, s.unpaid, t.name AS teacher_name, t.gender
                      FROM student_hifz h
                      JOIN students s ON s.id = h.student_id
                      JOIN teachers t ON t.id = h.teacher_id
                     WHERE s.archived = 0`);
  const items = rows.map((h) => {
    const completedJuz = parseJson(h.completed_juz_json, []);
    const traits = parseJson(h.traits_json, []);
    const milestones = parseJson(h.milestones_json, []);
    const completedSurahs = parseJson(h.completed_surahs_json, {});
    const certs = one("SELECT COUNT(*) AS n FROM certificates WHERE student_id = ?", h.student_id).n;
    const totalSessions = (Number(h.paid) || 0) + (Number(h.unpaid) || 0);
    return {
      certsCount: certs, reportCount: Number(h.report_count) || 0, lastReportSentAt: h.last_report_sent_at || "",
      key: `${h.teacher_id}:${h.student_id}`, teacherId: h.teacher_id, teacherName: h.teacher_name, gender: h.gender,
      studentId: h.student_id, studentName: h.student_name, track: h.track || "", currentSpot: h.current_spot || "",
      completedJuz, juzCount: completedJuz.length, completedSurahs,
      surahCount: Object.values(completedSurahs).reduce((a, arr) => a + (Array.isArray(arr) ? arr.length : 0), 0),
      traits, traitsCount: traits.length, totalSessions,
      latestMilestone: milestones.length ? milestones[milestones.length - 1] : null,
      notes: h.notes || "", updatedAt: h.updated_at || "",
    };
  }).filter((it) => it.totalSessions > 0
    && (it.juzCount || it.surahCount || it.traitsCount || it.reportCount || it.currentSpot.trim() || it.certsCount));

  const updates = all("SELECT * FROM audit_log WHERE action = 'hifz_update' ORDER BY at DESC LIMIT 200")
    .map((u) => parseJson(u.detail_json, {}));

  // Ordering inferred from the captured board: juzCount DESC, then traitsCount DESC
  // (the first three — the 🥇🥈🥉 — match production exactly).
  items.sort((a, b) => b.juzCount - a.juzCount || b.traitsCount - a.traitsCount);
  ok(res, { items, total: items.length, updates });
});

router.get("/api/admin/alerts", requireAdmin, (req, res) => {
  // «التنبيهات الذكية والرقابة». Three sources, matching the original:
  //  (1) persisted per-teacher audit flags (reactivation / tamper motions);
  //  (2) live-computed weekly «extra» alerts per student:
  //        A) more sessions this week than the student's weekly programme, or
  //        B) 2+ sessions logged for the same student on a single day.
  //      (A takes precedence over B for the same student.)
  //  (3) the SAME live rule set the original API attached to each student object
  //      — inactive (≥7 days with no session and no note) and slow (below the
  //      14-day programme) — plus (2). See server/alerts.js for the recovered
  //      rules, verified byte-for-byte on the migrated dataset.
  // Resolutions live in alert_resolutions (the client also keeps a short-lived
  // localStorage guard). Labels/details are verbatim from the production board.
  const resolved = new Set(all("SELECT alert_key FROM alert_resolutions").map((r) => r.alert_key));
  const items = [];

  const flagRows = all(`SELECT f.*, t.name AS teacher_name, t.gender, t.phone
                          FROM audit_flags f JOIN teachers t ON t.id = f.teacher_id
                         ORDER BY f.at DESC, f.sort_order DESC`);
  for (const f of flagRows) {
    const key = `flag:${f.id}`;
    if (resolved.has(key) || resolved.has(f.id)) continue;
    items.push({
      alertKey: key, key, id: f.id, kind: f.kind || "note",
      teacherId: f.teacher_id, teacherName: f.teacher_name, gender: f.gender, phone: f.phone || "",
      flagId: f.id, studentId: f.student_id || "", studentName: f.student_name || "",
      label: f.label || "", detail: f.detail || "", atAmman: f.at_amman || "", at: f.at || "",
    });
  }

  // (3) live-computed student warnings: the SAME rule set the original API
  //     attached to each student (inactive · slow · weekly extra), plus the
  //     board-only «two sessions on one day» extra variation. See server/alerts.js
  //     for the recovered rule and its production verification.
  for (const t of all("SELECT id,name,gender,phone FROM teachers WHERE archived = 0")) {
    for (const s of all("SELECT * FROM students WHERE teacher_id = ? AND archived = 0", t.id)) {
      const log = all("SELECT date FROM session_logs WHERE student_id = ? ORDER BY date ASC", s.id).map((r) => r.date);
      const quota = getWeeklyScheduleQuota(s.schedule);
      const week = log.filter((d) => d >= req.weekStart && d <= req.today).length;

      const push = (kind, key, label, detail, updatedAt) => {
        if (resolved.has(key)) return;
        items.push({
          alertKey: key, kind, teacherId: t.id, teacherName: t.name, gender: t.gender,
          studentId: s.id, studentName: s.name, schedule: s.schedule,
          paid: Number(s.paid) || 0, unpaid: Number(s.unpaid) || 0, label, detail, updatedAt,
        });
      };

      const alerts = studentAlerts(
        // «آخر حصة» is derived from the log (production behaviour; see serializers.js).
        { schedule: s.schedule, note: s.note, status: s.status, stopKind: getStopKind(s),
          lastSessionDate: log.length ? log[log.length - 1] : null },
        { today: req.today, weekStart: req.weekStart, log },
      );
      for (const a of alerts) {
        // inactive/slow key off the week; the weekly extra keys off the day it fired.
        const stamp = a.kind === "extra" ? req.today : req.weekStart;
        push(a.kind, `${t.id}:${s.id}:${a.kind}:${stamp}:${a.label}`, a.label, a.detail, req.today);
      }
      // Same-day duplicate — only when the weekly excess did NOT already fire.
      if (week <= quota) {
        const same = sameDayExtraAlert(log, { today: req.today, weekStart: req.weekStart });
        if (same) push("extra", `${t.id}:${s.id}:extra:${same.date}:${same.label}`, same.label, same.detail, same.date);
      }
    }
  }
  ok(res, { items, total: items.length });
});

router.get("/api/admin/trash", requireAdmin, (req, res) => {
  const items = all("SELECT * FROM trash WHERE restored_at IS NULL AND purged_at IS NULL ORDER BY at DESC")
    .map((r) => ({ id: r.id, kind: r.kind, label: r.label, byWho: r.by_who, at: r.at, atAmman: r.at_amman }));
  ok(res, { items });
});

router.get("/api/admin/student-index-all", requireAdmin, (_req, res) => {
  // The production index covers EVERY teacher and student the DB knows about —
  // including archived/soft-deleted ones and teachers with zero students — which
  // is why its map is larger than the active roster (captured: 191 teachers /
  // 1574 students vs the 186/1530 active export). We therefore do NOT filter on
  // `archived`, nor skip empty teachers.
  const teachers = all("SELECT id, name, gender, phone FROM teachers ORDER BY sort_order ASC, created_at ASC");
  const map = {};
  for (const t of teachers) {
    const stus = all("SELECT * FROM students WHERE teacher_id = ? ORDER BY sort_order ASC, created_at ASC", t.id);
    map[t.id] = {
      n: t.name, g: t.gender, ph: t.phone || "",
      st: stus.map((s) => [s.id, s.name, s.schedule, Number(s.total_paid ?? 0) || (Number(s.paid) || 0),
        Number(s.unpaid) || 0, s.subscription_status || "نشط", s.note || "", s.status || "active", s.zeroed_stopped_at || "", s.archived || 0]),
    };
  }
  ok(res, { map });
});

router.get("/api/admin/student-search", requireAdmin, (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return ok(res, { hits: [], results: [], totalMatched: 0 });
  const rows = all(`SELECT s.*, t.name AS teacher_name, t.gender AS teacher_gender, t.id AS tid
                      FROM students s JOIN teachers t ON t.id = s.teacher_id
                     WHERE s.archived = 0 AND s.name LIKE ? LIMIT 60`, `%${q}%`);
  const hits = rows.map((r) => ({
    studentId: r.id, studentName: r.name, teacherId: r.tid, teacherName: r.teacher_name,
    teacherGender: r.teacher_gender, schedule: r.schedule, paid: Number(r.paid) || 0,
    unpaid: Number(r.unpaid) || 0, total: (Number(r.paid) || 0) + (Number(r.unpaid) || 0),
    subscriptionStatus: r.subscription_status, note: r.note || "",
  }));
  // `hits` is the documented (captured) shape; `results`/`totalMatched` are the
  // names the recovered frontend actually reads in the quick student-lookup modal.
  return ok(res, { hits, results: hits, totalMatched: hits.length });
});

router.get("/api/admin/activity-detail", requireAdmin, (req, res) => {
  const scope = String(req.query.scope || "today");
  const since = scope === "week" ? req.weekStart : req.today;
  const items = all(`SELECT l.date, l.created_at_amman, l.teacher_id, l.student_id, t.name AS teacher_name, t.gender, s.name AS student_name
                      FROM session_logs l JOIN teachers t ON l.teacher_id = t.id JOIN students s ON s.id = l.student_id
                     WHERE l.date >= ? ORDER BY l.date DESC, l.id DESC LIMIT 500`, since)
    .map((r) => ({ date: r.date, atAmman: r.created_at_amman, teacherId: r.teacher_id, teacherName: r.teacher_name, gender: r.gender, studentId: r.student_id, studentName: r.student_name }));

  // The recovered «متابعة النشاط» modal reads a richer payload than the original
  // capture exposed (detailed / starStudents / inactiveTeachers + counts). Emitting
  // it keeps the modal's lists populated instead of silently empty.
  const summaryRows = teacherSummaries({ today: req.today, weekStart: req.weekStart });
  const detailed = [], starStudents = [], inactiveTeachers = [];
  let totalTodaySessions = 0, activeTodayCount = 0, activeWeekCount = 0;
  for (const row of summaryRows) {
    const todayS = Number(row.todaySessions) || 0;
    const weekS = Number(row.weekSessions) || 0;
    totalTodaySessions += todayS;
    if (todayS > 0) activeTodayCount++;
    if (weekS > 0) activeWeekCount++;
    const relevant = scope === "week" ? weekS > 0 : todayS > 0;
    if (relevant) {
      const stus = S.loadStudents(row.id, { today: req.today, weekStart: req.weekStart });
      const studentsList = stus
        .map((s) => ({ name: s.name, todayCount: s.todayCount, weekCount: s.weekCount, isStar: s.weekCount >= 3 }))
        .filter((s) => (scope === "week" ? s.weekCount > 0 : s.todayCount > 0));
      detailed.push({
        id: row.id, name: row.name, gender: row.gender, phone: row.phone || "",
        todaySessions: todayS, weekSessions: weekS, isStarTeacher: weekS >= 5, students: studentsList,
      });
      for (const s of studentsList) if (s.weekCount >= 3) starStudents.push({ name: s.name, teacherName: row.name, weekCount: s.weekCount });
    }
    if (weekS === 0) {
      inactiveTeachers.push({
        id: row.id, name: row.name, gender: row.gender, phone: row.phone || "",
        studentCount: row.studentCount || 0, lastSavedAtAmman: row.lastSavedAtAmman || "",
      });
    }
  }
  inactiveTeachers.sort((a, b) => b.studentCount - a.studentCount);
  starStudents.sort((a, b) => b.weekCount - a.weekCount);
  detailed.sort((a, b) => (scope === "week" ? b.weekSessions - a.weekSessions : b.todaySessions - a.todaySessions));

  ok(res, {
    scope, since, today: req.today, weekStart: req.weekStart, items,
    totalTodaySessions, activeTodayCount, activeWeekCount, inactiveWeekCount: inactiveTeachers.length,
    detailed, starStudents: starStudents.slice(0, 200), inactiveTeachers,
  });
});

router.get("/api/admin/dashboard-stats", requireAdmin, (req, res) => {
  const stats = buildDashboardStats({ today: req.today, weekStart: req.weekStart });
  stats.todayLabel = req.todayLabel;
  stats.version = currentVersion();
  ok(res, stats);
});

router.get("/api/admin/dashboard-detail", requireAdmin, (req, res) => {
  const metric = String(req.query.metric || "");
  ok(res, buildDashboardDetail(metric, { q: req.query.q }, { today: req.today, weekStart: req.weekStart }));
});

router.get("/api/admin/live-version", requireAdmin, (_req, res) => ok(res, { version: currentVersion() }));

// Server-Sent Events: one long-lived connection per admin tab; the browser
// receives a change ping the moment any dashboard-relevant record moves.
router.get("/api/admin/events", requireAdmin, (req, res) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const sessionValid = () => Boolean(getAdminSession(req.ctx.adminSessionToken));
  const send = (fp) => { try {
    if (!sessionValid()) return res.end();
    res.write(`event: change\ndata: ${JSON.stringify({ version: fp || currentVersion() })}\n\n`);
  } catch { /* client gone */ } };
  send(currentVersion());
  const off = subscribe(send);
  const beat = setInterval(() => { try { if (!sessionValid()) return res.end(); res.write(`: keep-alive\n\n`); } catch { /* ignore */ } }, 20000);
  if (beat.unref) beat.unref();
  res.on("close", () => { clearInterval(beat); off(); });
});

router.get("/api/admin/export-backup", requireAdmin, (req, res) => {
  const page = Math.max(0, parseInt(req.query.page, 10) || 0);
  const limit = 40;
  const rows = all("SELECT * FROM teachers ORDER BY created_at ASC LIMIT ? OFFSET ?", limit, page * limit);
  const total = one("SELECT COUNT(*) AS n FROM teachers").n;
  const teachers = rows.map((t) => S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }));
  ok(res, { today: req.today, page, teachers, hasMore: (page + 1) * limit < total, total });
});

router.get("/api/admin/download-backup", requireAdmin, (req, res) => {
  // Emits the EXACT aggregate shape the original service produced (verified against
  // the captured production /api/admin/download-backup — see
  // recovery/har-private/live-sync-capture.json): one flat teacher object per
  // record, embedding students / settlements / auditFlags / intake, so the file can
  // be re-imported losslessly (scripts/import-backup.mjs). The single builder is
  // shared with the CLI export script so the two can never drift.
  const payload = buildBackupPayload({ today: req.today, weekStart: req.weekStart });
  res.setHeader("Content-Disposition", `attachment; filename="Iqra-Academy-Backup-${req.today}.json"`);
  res.json({ ok: true, ...payload });
});

// ═══════════════════════════════════════════════════════════════════════════
// ADMIN — writes
// ═══════════════════════════════════════════════════════════════════════════

router.post("/api/admin/teacher/upsert", requireAdmin, (req, res) => {
  const b = req.body || {};
  const name = String(b.name || "").trim();
  if (!hasTwoWords(name)) return fail(res, 400, "يرجى كتابة اسم المعلم أو المعلمة الكامل (مقطعين على الأقل)");
  const id = String(b.id || "");
  let tid = id;
  tx(() => {
    if (id && one("SELECT id FROM teachers WHERE id = ?", id)) {
      run(`UPDATE teachers SET name=?, gender=?, phone=?, cliq=?, general_note=?, updated_at=?, last_updated_at=?, last_updated_at_amman=? WHERE id=?`,
        name, b.gender === "female" ? "female" : "male", String(b.phone || ""), String(b.cliq || ""),
        String(b.generalNote || ""), nowIso(), nowIso(), ammanStampNow(), id);
    } else {
      tid = makeId("t", 6);
      run(`INSERT INTO teachers (id,name,gender,phone,cliq,access_token,general_note,last_saved_by,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,'admin',?,?)`,
        tid, name, b.gender === "female" ? "female" : "male", String(b.phone || ""), String(b.cliq || ""),
        makeId("iq", 8), String(b.generalNote || ""), nowIso(), nowIso());
    }
    if (b.pin !== undefined && b.pin !== null && String(b.pin).trim() !== "") {
      setTeacherPin(one("SELECT * FROM teachers WHERE id = ?", tid), String(b.pin).trim());
    }
  });
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: id ? "teacher_update" : "teacher_create", entity: "teacher", entityId: tid, ip: req.ctx.ip });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", tid), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/teacher/delete", requireAdmin, (req, res) => {
  const t = one("SELECT * FROM teachers WHERE id = ?", String(req.body?.id || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  tx(() => {
    snapshotToTrash("teacher", t.name, { teacher: t, byWho: req.admin.display_name });
    run("UPDATE teachers SET archived = 1, archived_at = ? WHERE id = ?", nowIso(), t.id);
  });
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "teacher_delete", entity: "teacher", entityId: t.id, ip: req.ctx.ip });
  ok(res);
});

router.post("/api/admin/teacher/reset-pin", requireAdmin, (req, res) => {
  const t = one("SELECT * FROM teachers WHERE id = ?", String(req.body?.id || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  const pin = String(req.body?.pin || "").trim();
  tx(() => {
    if (pin) setTeacherPin(t, pin);
    else run("UPDATE teachers SET pin_hash=NULL, pin_salt=NULL, pin_enc=NULL, pin_is_set=0, pin_locked=0, updated_at=? WHERE id=?", nowIso(), t.id);
  });
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "teacher_reset_pin", entity: "teacher", entityId: t.id, ip: req.ctx.ip });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", t.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/teacher/intake", requireAdmin, (req, res) => {
  const b = req.body || {};
  const t = one("SELECT * FROM teachers WHERE id = ?", String(b.teacherId || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  const cur = S.serializeIntake(t);
  let next;
  if (b.action === "decrement") {
    // The ORIGINAL admin control «✅ تم تحويل طالب (-1 مقعد)». Capacity is
    // MANUALLY maintained: nothing auto-decrements when a student is assigned
    // (verified — student upsert/transfer/stop never touch intake_json). Taking
    // one student spends one seat; at zero the teacher is no longer «ready».
    const slots = Math.max(0, Math.min(30, (Number(cur.slots) || 0) - 1));   // never negative
    next = { ...cur, ready: slots > 0, slots, updatedAt: nowIso(), updatedAtAmman: ammanStampNow() };
  } else {
    // Explicit set (used by the admin API test-suite): mirrors the teacher route
    // but preserves the current days/times when the caller omits them.
    next = normIntake({
      ready: b.ready, slots: b.slots, ageMin: b.ageMin, ageMax: b.ageMax, note: b.note,
      days: b.days === undefined ? cur.days : b.days,
      times: b.times === undefined ? cur.times : b.times,
    });
  }
  tx(() => run("UPDATE teachers SET intake_json = ?, last_updated_at = ?, last_updated_at_amman = ?, updated_at = ? WHERE id = ?",
    toJson(next), nowIso(), ammanStampNow(), nowIso(), t.id));
  notifyChange();
  ok(res, { intake: next, teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", t.id), { today: req.today, weekStart: req.weekStart }) });
});

// CLIENT_03: the two administration lists (المعلمون / المعلمات المستعدون لاستقبال
// الطلاب). Ready teachers only — a teacher with missing availability is never
// listed as ready. Lightweight so the admin list can stay live while open.
router.get("/api/admin/intake-list", requireAdmin, (req, res) => {
  const rows = all("SELECT * FROM teachers WHERE archived = 0");
  const counts = new Map(all("SELECT teacher_id, COUNT(*) c FROM students WHERE archived = 0 GROUP BY teacher_id").map((r) => [r.teacher_id, r.c]));
  const items = rows
    .map((t) => ({
      id: t.id, name: t.name, gender: t.gender, phone: t.phone || "",
      studentCount: Number(counts.get(t.id) || 0),
      intake: S.serializeIntake(t),
    }))
    .filter((x) => x.intake.ready && x.intake.slots > 0);
  items.sort((a, b) => (Date.parse(b.intake.updatedAt || "") || 0) - (Date.parse(a.intake.updatedAt || "") || 0));
  const byGender = (g) => items.filter((x) => (g === "female" ? x.gender === "female" : x.gender === "male"));
  ok(res, {
    version: currentVersion(),
    items,
    counts: {
      all: items.length,
      male: byGender("male").length,
      female: byGender("female").length,
      totalSlots: items.reduce((n, x) => n + (Number(x.intake.slots) || 0), 0),
    },
  });
});

router.post("/api/admin/student/upsert", requireAdmin, (req, res) => {
  const { teacherId, student } = req.body || {};
  const t = one("SELECT * FROM teachers WHERE id = ?", String(teacherId || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  const s = student || {};
  // CLIENT_04: a student name is required and must be a sane, non-empty string —
  // the statement's pencil editor must never blank a name or create a nameless
  // record. Rejects empty/whitespace-only and absurdly long names; every other
  // field keeps its previous coercion so existing flows are unchanged.
  const cleanName = String(s.name == null ? "" : s.name).replace(/\s+/g, " ").trim();
  if (!cleanName) return fail(res, 400, "اسم الطالب مطلوب ولا يمكن أن يكون فارغاً", "student_name_required");
  if (cleanName.length > 120) return fail(res, 400, "اسم الطالب طويل جداً", "student_name_too_long");
  // CLIENT_05: the student-specific pricing exception (`custom_rate` /
  // `custom_cycle`) is edited from the admin student row (app.js sends
  // `customRate` / `customCycle`) and is the top precedence input of
  // `getSessionRate` / `defaultCycleSessions`. Coerce with the EXACT frontend
  // rules so the stored value always matches the chip the admin sees:
  //   customRate  → null unless Number(x) > 0 (rounded to 2 minor units)
  //   customCycle → null unless Number(x) >= 1 (integer)
  const customRate = (() => { const cr = Number(s.customRate); return Number.isFinite(cr) && cr > 0 ? Math.round(cr * 100) / 100 : null; })();
  const customCycle = (() => { const cc = Number(s.customCycle); return Number.isFinite(cc) && cc >= 1 ? Math.floor(cc) : null; })();
  const existingRow = s.id ? one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(s.id), t.id) : null;
  // CLIENT_06: a NEW/changed lesson type must be an ACTIVE catalogue entry (or the
  // legacy custom-price marker). An inactive configuration can never be assigned
  // to a new student; an unchanged existing value is always allowed so editing a
  // student's other fields never breaks a historical type.
  if (s.id && (!existingRow || existingRow.archived || existingRow.status === "transferred"))
    return fail(res, 409, "السجل غير متاح، حدّث الكشف");
  if (existingRow && s.expectedBalance &&
      (s.expectedBalance.paid !== existingRow.paid || s.expectedBalance.unpaid !== existingRow.unpaid))
    return fail(res, 409, "تغيّر رصيد الطالب، حدّث الكشف قبل الحفظ");
  const nextType = String(s.sessionType || existingRow?.session_type || "قرآن ٣٠ دقيقة");
  if (!(existingRow && String(existingRow.session_type) === nextType) && !isAssignableSessionType(nextType)) {
    return fail(res, 400, "نوع الحصة غير متاح أو غير مُفعّل — اختر نوعاً معتمداً", "lesson_type_unassignable");
  }
  if (existingRow) {
    run(`UPDATE students SET name=?, schedule=?, session_type=?, custom_rate=?, custom_cycle=?, subscription_status=?, paid=?, unpaid=?, note=?, updated_at=? WHERE id=?`,
      cleanName, String(s.schedule ?? existingRow.schedule), nextType,
      s.customRate === undefined ? existingRow.custom_rate : customRate,
      s.customCycle === undefined ? existingRow.custom_cycle : customCycle,
      String(s.subscriptionStatus ?? existingRow.subscription_status),
      Number(s.paid ?? existingRow.paid), Number(s.unpaid ?? existingRow.unpaid),
      String(s.note ?? existingRow.note), nowIso(), s.id);
  } else {
    const cnt = one("SELECT COUNT(*) AS n FROM students WHERE teacher_id = ?", t.id).n;
    insertStudent({ teacherId: t.id, name: cleanName, schedule: s.schedule, sessionType: s.sessionType,
      subscriptionStatus: s.subscriptionStatus, paid: s.paid, unpaid: s.unpaid, note: s.note, sortOrder: cnt,
      customRate, customCycle });
  }
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "student_upsert", entity: "student", entityId: String(s.id || ""), ip: req.ctx.ip });
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", t.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/student/delete", requireAdmin, (req, res) => {
  const { teacherId, studentId, id } = req.body || {};
  const sid = String(studentId || id || "");
  const row = one("SELECT * FROM students WHERE id = ?", sid);
  if (!row) return fail(res, 404, "الطالب غير موجود");
  tx(() => {
    snapshotToTrash("student", row.name, { student: row, teacherId: row.teacher_id, byWho: req.admin.display_name });
    run("UPDATE students SET archived = 1, archived_at = ? WHERE id = ?", nowIso(), sid);
  });
  const t = one("SELECT * FROM teachers WHERE id = ?", String(teacherId || row.teacher_id));
  ok(res, { teacher: S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/student/hifz", requireAdmin, (req, res) => {
  const b = req.body || {};
  const t = one("SELECT * FROM teachers WHERE id = ?", String(b.teacherId || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  const r = applyHifz(t.id, b, b.studentId);
  if (r.error) return fail(res, 404, r.error);
  ok(res, { teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", t.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/student/prepay", requireAdmin, (req, res) => {
  const { teacherId, studentId, sessions } = req.body || {};
  const row = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(studentId || ""), String(teacherId || ""));
  if (!row) return fail(res, 404, "الطالب غير موجود");
  const n = Math.max(0, parseInt(sessions, 10) || 0);
  if (!n) return fail(res, 400, "يرجى إدخال عدد حصص صحيح");
  const newUnpaid = (Number(row.unpaid) || 0) - n;
  run("UPDATE students SET unpaid = ?, updated_at = ? WHERE id = ?", newUnpaid, nowIso(), row.id);
  const t = one("SELECT * FROM teachers WHERE id = ?", row.teacher_id);
  ok(res, { unpaid: newUnpaid, teacher: S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }) });
});

// ═══════════════════════════════════════════════════════════════════════════
// CERTIFICATE ISSUANCE — LOCAL, ADMIN-AUTHORISED (PROPOSED REPLACEMENT)
// ═══════════════════════════════════════════════════════════════════════════
// The original app never issued certificates: issuance happened outside the app,
// performed by the academy principal, and the in-app pane was read-only. That
// external path is not reproducible (its input workflow was never observable), so
// the owner authorised this LOCAL, admin-controlled issuance as an explicit
// REPLACEMENT. It contacts no external/AI/paid service: the artwork is the
// academy's own (app/public/cert-template), rendered by the locally installed
// headless Chromium with the locally vendored Amiri font.
router.get("/api/admin/certificate/issuance", requireAdmin, async (_req, res) => {
  const layout = fs.existsSync(LAYOUT_PATH) ? JSON.parse(fs.readFileSync(LAYOUT_PATH, "utf8")) : null;
  const cfg = currentConfig().certificates || {};
  const templates = [];
  for (const t of CERT_TEMPLATES) {
    const c = cfg[t.id] || {};
    templates.push({
      id: t.id, gender: t.gender, labelAr: c.labelAr || t.labelAr, accent: c.accent || t.accent, original: t.original,
      headerText: c.headerText || "", signatureText: c.signatureText || "",
      backgroundAsset: c.backgroundAsset || "", backgroundUrl: c.backgroundAsset ? `/api/branding/${c.backgroundAsset}` : "",
      available: await rendererReady(t.id),
    });
  }
  ok(res, {
    available: Boolean(layout) && (await rendererReady()),
    base: layout ? layout.base : null,
    template: "app/public/cert-template/plate.png",
    templates,
    renderer: "local headless Chromium (Playwright, devDependency) + vendored Amiri font",
    externalService: false,
    note: "إصدار محلي معتمد من الإدارة — بديل موثَّق لمسار الإصدار الأصلي (خارجي).",
  });
});

// CLIENT_07 — render a SAMPLE certificate with the current template branding so
// the owner can preview before issuing. Read-only; creates no certificate row.
router.get("/api/admin/settings/cert-preview", requireAdmin, async (req, res) => {
  const tplId = String(req.query.template || "female");
  const tpl = resolveTemplate(tplId);
  try {
    if (!(await rendererReady(tpl.id))) return fail(res, 503, "مُصيِّر الشهادات غير متوفر على هذا الخادم", "renderer_unavailable");
    const branding = certificateBranding(tpl.id);
    const { png } = await renderCertificate({
      studentName: "طالبة نموذجية", achievement: "إتمام حفظ الجزء الثلاثين بإتقان", teacherName: "المعلمة النموذجية",
      studentGender: tpl.gender, teacherGender: tpl.gender, certTemplate: tpl.id,
    }, null, { template: tpl.id, branding });
    res.setHeader("Cache-Control", "no-store");
    res.type("image/png").send(png);
  } catch (err) {
    return fail(res, 500, `تعذّر توليد المعاينة: ${err.message}`);
  }
});

router.post("/api/admin/student/certificate/issue", requireAdmin, async (req, res) => {
  const b = req.body || {};
  const studentId = String(b.studentId || "");
  const student = one("SELECT * FROM students WHERE id = ?", studentId);
  if (!student) return fail(res, 404, "الطالب غير موجود");
  if (b.teacherId && String(b.teacherId) !== student.teacher_id) return fail(res, 400, "بيانات الطالب والمعلم غير متطابقة");

  const teacher = one("SELECT * FROM teachers WHERE id = ?", student.teacher_id);
  if (!teacher) return fail(res, 404, "المعلم غير موجود");

  // ── Duplicate-issuance prevention (CERT_02) ───────────────────────────────
  // A retry of the SAME issuance request (page reload, network retry, double
  // submit) carries the same `requestId` and returns the already-issued record
  // instead of creating a second certificate.
  const requestId = String(b.requestId || "").trim().slice(0, 80);
  const previous = () => requestId && one(
    "SELECT * FROM certificates WHERE student_id = ? AND json_extract(meta_json, '$.requestId') = ? LIMIT 1",
    student.id, requestId);
  const replay = prior => ok(res, {
    certId: prior.id, imageUrl: prior.image_url, pdfUrl: prior.pdf_url || "", deduped: true,
    width: null, height: null,
    teacher: S.serializeTeacherFull(teacher, { today: req.today, weekStart: req.weekStart }),
  });
  const prior = previous();
  if (prior) return replay(prior);

  // ── Auto-composed text from the administered Juz (no manual design) ───────
  const juzText = b.juz !== undefined && b.juz !== null && String(b.juz).trim() !== "" ? juzCertificateText(b.juz) : null;
  if (b.juz !== undefined && b.juz !== null && String(b.juz).trim() !== "" && !juzText) return fail(res, 400, "رقم الجزء غير صحيح (١–٣٠)");

  const title = String(b.title || "").trim() || (juzText ? juzText.title : "");
  const achievement = String(b.achievement || "").trim() || (juzText ? juzText.achievement : "");
  const date = String(b.date || "").trim() || req.today;
  if (!title) return fail(res, 400, "يرجى إدخال عنوان الشهادة أو تحديد الجزء");
  if (!achievement) return fail(res, 400, "يرجى إدخال وصف الإنجاز أو تحديد الجزء");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, "صيغة التاريخ غير صحيحة (YYYY-MM-DD)");

  const teacherName = String(b.teacherName || "").trim() || String(teacher.name || "").trim();
  if (!teacherName) return fail(res, 400, "اسم المعلم غير متوفر");
  // The student's gender decides "للطالبة/للطالب"; the original rule was never
  // observable, so it is an explicit admin choice defaulting to the teacher's
  // gender (which agrees with the student in all 17 recovered certificates).
  const studentGender = b.studentGender === "male" || b.studentGender === "female"
    ? b.studentGender
    : (student.name && /(ة|ه)$/.test(String(student.name).trim()) ? "female" : teacher.gender === "female" ? "female" : "male");
  const teacherGender = teacher.gender === "female" ? "female" : "male";
  // Template selection: explicit id ("male"/"female") else the student's gender.
  const template = resolveTemplate(b.certTemplate || b.template || studentGender);

  try {
    if (!(await rendererReady(template.id))) return fail(res, 503, "مُصيِّر الشهادات غير متوفر على هذا الخادم", "renderer_unavailable");
    // CLIENT_07 — apply the owner-configured template branding (accent colour,
    // optional header/signature wording, optional approved background). Only the
    // NEW certificate is affected; already-issued certificates are stored images.
    const branding = certificateBranding(template.id);
    const { png, pdf, width, height, templateId } = await renderCertificate({
      studentName: student.name, achievement, teacherName, studentGender, teacherGender,
      certTemplate: template.id,
    }, null, { template: template.id, branding });

    // Rendering yields to other requests. Recheck before synchronous publication.
    const winner = previous();
    if (winner) return replay(winner);
    if (!one("SELECT id FROM students WHERE id=? AND teacher_id=? AND archived=0", student.id, teacher.id))
      return fail(res, 409, "تغيّر سجل الطالب أثناء إصدار الشهادة");
    const id = makeId("crt");
    const imagePath = path.join(CERT_IMAGE_DIR, `${id}.png`);
    const created = [];
    let pdfUrl;
    try {
      tx(() => {

        const iso = nowIso();
        // image: written into the certificate image store served by GET /api/cert/:id
        fs.writeFileSync(imagePath, png, { flag: "wx" });
        created.push(imagePath);
        // pdf: stored through the existing hosted-files mechanism (same as /api/cert-pdf)
        const f = storeFile("cert", `certificate-${id}.pdf`, "application/pdf", pdf);
        created.push(path.join(UPLOAD_DIR, `${f.id}__${f.filename}`));
        pdfUrl = `/files/${f.id}/${encodeURIComponent(f.filename)}`;

        run(`INSERT INTO certificates (id,student_id,teacher_id,title,image_url,pdf_url,pdf_dl_url,meta_json,issued_at,created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
          id, student.id, student.teacher_id, title, `/api/cert/${id}`, pdfUrl, `${pdfUrl}?dl=1`,
          toJson({
            achievement, date, note: String(b.note || "").trim(),
            // Record exactly what was drawn so an issued certificate is independently
            // reproducible and verifiable (see recovery/scripts/certificate-issuance-verification.mjs).
            studentName: student.name, teacherName, studentGender, teacherGender,
            juz: juzText ? juzText.juz : null, templateId, requestId: requestId || undefined,
            issuedBy: "admin", issuedLocally: true, width, height,
            // CLIENT_07 — the branding applied to THIS certificate (audit of appearance).
            branding: branding && Object.keys(branding).length
              ? { accent: branding.accent || null, headerText: branding.headerText || null, signatureText: branding.signatureText || null, background: branding.platePath ? path.basename(branding.platePath) : null }
              : null,
          }),
          iso, iso);
        audit({ actorType: "admin", actorId: req.admin.admin_id, action: "certificate_issue", entity: "student", entityId: student.id, detail: { certId: id, title, templateId }, ip: req.ctx.ip });
      });
    } catch (error) {
      for (const file of created) fs.rmSync(file, { force: true });
      throw error;
    }
    notifyChange();

    const fresh = one("SELECT * FROM teachers WHERE id = ?", student.teacher_id);
    ok(res, {
      certId: id,
      imageUrl: `/api/cert/${id}`, pdfUrl,
      templateId,
      width, height,
      pdfBytes: pdf.length,
      teacher: S.serializeTeacherFull(fresh, { today: req.today, weekStart: req.weekStart }),
    });
  } catch (err) {
    return fail(res, 500, "تعذّر توليد الشهادة محلياً");
  }
});

router.post("/api/admin/student/certificate/delete", requireAdmin, (req, res) => {
  const { teacherId, studentId, certId } = req.body || {};
  const cert = one("SELECT * FROM certificates WHERE id = ?", String(certId || ""));
  if (!cert) return fail(res, 404, "الشهادة غير موجودة");
  // Locally issued certificates clean up after themselves (generated image + PDF).
  // Recovered historical certificates are left untouched: their images are
  // authenticated assets that must stay byte-identical.
  let meta = {};
  try { meta = JSON.parse(cert.meta_json || "{}"); } catch {}
  if (meta.issuedLocally) {
    try { const img = resolveCertImage(cert.id); if (img) fs.rmSync(img.disk, { force: true }); } catch {}
    if (cert.pdf_url) {
      const fid = String(cert.pdf_url).split("/")[2] || "";
      const hf = one("SELECT * FROM hosted_files WHERE id = ?", fid);
      if (hf) { try { fs.rmSync(path.join(UPLOAD_DIR, path.basename(hf.storage_path)), { force: true }); } catch {} run("DELETE FROM hosted_files WHERE id = ?", fid); }
    }
  }
  run("DELETE FROM certificates WHERE id = ?", cert.id);
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "certificate_delete", entity: "student", entityId: String(studentId || cert.student_id), detail: { certId: cert.id }, ip: req.ctx.ip });
  const t = one("SELECT * FROM teachers WHERE id = ?", String(teacherId || cert.teacher_id));
  ok(res, { teacher: S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/student/transfer", requireAdmin, (req, res) => {
  const b = req.body || {};
  const from = one("SELECT * FROM teachers WHERE id = ?", String(b.fromTeacherId || ""));
  const to = one("SELECT * FROM teachers WHERE id = ?", String(b.toTeacherId || ""));
  const stu = one("SELECT * FROM students WHERE id = ?", String(b.studentId || ""));
  if (!from || !to || !stu) return fail(res, 404, "بيانات النقل غير مكتملة");

  if (from.id === to.id || stu.teacher_id !== from.id || stu.status === "transferred" || stu.archived || to.archived)
    return fail(res, 409, "بيانات النقل تغيّرت، حدّث الكشف");
  const transfer = tx(() => {
    const cnt = one("SELECT COUNT(*) AS n FROM students WHERE teacher_id = ?", to.id).n;
    const newId = makeId("s", 6) + "_" + cnt;
    const carry = Boolean(b.carryAccount);
    run(`INSERT INTO students (id,teacher_id,name,schedule,session_type,custom_rate,custom_cycle,paid,unpaid,status,
          subscription_status,note,parent_phone,sort_order,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      newId, to.id, stu.name, stu.schedule, stu.session_type, stu.custom_rate, stu.custom_cycle,
      carry ? (Number(stu.paid) || 0) : 0, carry ? (Number(stu.unpaid) || 0) : 0, "active", "نشط",
      `منقول من ${from.name}`, stu.parent_phone, cnt, nowIso(), nowIso());
    const h = one("SELECT * FROM student_hifz WHERE student_id = ?", stu.id);
    if (h) {
      run(`INSERT INTO student_hifz (student_id,teacher_id,track,current_spot,completed_juz_json,completed_surahs_json,
            traits_json,milestones_json,notes,updated_at,last_report_sent_at,report_count)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        newId, to.id, h.track, h.current_spot, h.completed_juz_json, h.completed_surahs_json, h.traits_json, h.milestones_json,
        h.notes, h.updated_at, h.last_report_sent_at, h.report_count);
    }
    run("UPDATE students SET status = 'transferred', subscription_status = 'منقول', note = ?, updated_at = ? WHERE id = ?",
      `متوقف — منقول إلى ${to.name}`, nowIso(), stu.id);

    // An explicitly carried account must not remain payable on both sheets.
    if (carry) run("UPDATE students SET paid=0, unpaid=0 WHERE id=?", stu.id);
    const id = makeId("tr", 5);
    run(`INSERT INTO transfers (id,date,time,created_at,student_name,schedule,from_teacher_id,from_teacher_name,old_student_id,
          to_teacher_id,to_teacher_name,new_student_id,owed_unpaid_to_old,keep_old_record,carry_account,financial_note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, req.today, ammanStampNow(), nowIso(), stu.name, stu.schedule, from.id, from.name, stu.id, to.id, to.name, newId,
      carry ? 0 : Number(stu.unpaid) || 0, b.keepOldRecord === false ? 0 : 1, carry ? 1 : 0, String(b.financialNote || ""));
    return one("SELECT * FROM transfers WHERE id = ?", id);
  });

  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "student_transfer", entity: "student", entityId: stu.id, ip: req.ctx.ip });
  ok(res, { transfer: serializeTransfer(transfer) });
});

router.post("/api/admin/teacher/settle", requireAdmin, (req, res) => {
  const b = req.body || {};
  const t = one("SELECT * FROM teachers WHERE id = ?", String(b.teacherId || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  const items = (Array.isArray(b.settlements) ? b.settlements : []).map((x) => ({ id: x.studentId || x.id, name: x.name, sessions: x.payCount ?? x.sessions }));
  // "تصفير كامل غير المحاسب" (settleAll:true) is a BULK action the recovered
  // original UI posts WITHOUT per-student lines (orig app.js:12345): it must
  // settle every student that still carries an outstanding balance. Explicit
  // `settlements` (the primary auto-settle modal) always take precedence.
  const resolved = items.length
    ? items
    : (b.settleAll
      ? all("SELECT * FROM students WHERE teacher_id = ? AND archived = 0 AND unpaid > 0 ORDER BY sort_order ASC, created_at ASC", t.id)
        .map((r) => ({ id: r.id, name: r.name, sessions: Number(r.unpaid) || 0 }))
      : []);
  const result = tx(() => settleTeacher(t, resolved, req.today, { expected: b.expectedSettlementCount, deductionJd: b.deductionJd, deductionNote: b.deductionNote, note: b.note, byAdmin: req.admin.display_name }));
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "teacher_settle", entity: "teacher", entityId: t.id, detail: { settledTotal: result.movedTotal }, ip: req.ctx.ip });
  ok(res, { settledTotal: result.movedTotal, settledSessions: result.movedTotal, teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", t.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/special-prepay/settle", requireAdmin, (req, res) => {
  const b = req.body || {};
  const t = one("SELECT * FROM teachers WHERE id = ?", String(b.teacherId || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  if (!isSpecialPrepayTeacher(t)) return fail(res, 400, "الدفع المسبق غير مفعل لهذا المعلم");
  const input = b.settlements ?? b.items;
  if (!Array.isArray(input) || !input.length) return fail(res, 400, "اختر بنود الدفعة");
  const items = input.map(x => ({ id: x?.studentId || x?.id, sessions: x?.payCount ?? x?.sessions }));
  // CLIENT_05 D2: the stored kind MUST be the historical hyphen form
  // ("special-prepay") — the same string the owner's own export carries, that
  // `buildSummary` excludes from the ordinary monthly payroll, and that the
  // statement renderer keys on (`st.kind === "special-prepay"`). The previous
  // underscore form ("special_prepay") silently leaked a newly issued advance
  // into the monthly payroll total AND made the statement fail to render it.
  const result = tx(() => settleTeacher(t, items, req.today, { kind: "special-prepay", expected: b.expectedSettlementCount, deductionJd: b.deductionJd, deductionNote: b.deductionNote, note: b.note || "حوالة مسبقة", byAdmin: req.admin.display_name }));
  const settlement = S.loadSettlements(t.id).find(s => s.id === result.id);
  if (!settlement) return fail(res, 409, "لم تسجّل دفعة، حدّث الكشف");
  ok(res, { settlement, settledTotal: result.movedTotal, teacher: S.serializeTeacherFull(one("SELECT * FROM teachers WHERE id = ?", t.id), { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/session-card", requireAdmin, (req, res) => {
  const b = req.body || {};
  const t = one("SELECT * FROM teachers WHERE id = ?", String(b.teacherId || ""));
  if (!t) return fail(res, 404, "المعلم غير موجود");
  if (String(b.action || "") === "delete") {
    run("DELETE FROM session_cards WHERE id = ? AND teacher_id = ?", String(b.cardId || ""), t.id);
    return ok(res, { teacher: S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }) });
  }
  const student = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(b.studentId || ""), t.id);
  if (!student) return fail(res, 404, "الطالب غير موجود");
  const card = upsertSessionCard(t, student, b, req.today);
  ok(res, { card, teacher: S.serializeTeacherFull(t, { today: req.today, weekStart: req.weekStart }) });
});

router.post("/api/admin/receipt/create", requireAdmin, (req, res) => {
  const b = req.body || {};
  const payload = {
    kind: "official_receipt", teacherName: b.teacherName || "", gender: b.gender || "male",
    date: b.date || req.today, settledSessions: Number(b.settledSessions) || 0,
    grossJod: Number(b.grossJod) || 0, deductionJd: Number(b.deductionJd) || 0,
    deductionNote: b.deductionNote || "", totalJod: Number(b.totalJod) || 0,
    cliq: b.cliq || "", items: Array.isArray(b.items) ? b.items : [], issuedAt: ammanStampNow(),
  };
  const id = makeId("rcpt", 5);
  run("INSERT INTO snapshots (id,payload_json,created_at,created_by,revoked) VALUES (?,?,?,?,0)", id, toJson(payload), nowIso(), req.admin.display_name);
  ok(res, { id, url: `/?snap=${id}`, receiptUrl: `/?snap=${id}` });
});

router.post("/api/admin/trash/restore", requireAdmin, (req, res) => {
  const row = one("SELECT * FROM trash WHERE id = ? AND restored_at IS NULL", String(req.body?.id || ""));
  if (!row) return fail(res, 404, "العنصر غير موجود");
  const payload = parseJson(row.payload_json, {});
  tx(() => {
    if (row.kind === "student" && payload.student) {
      run("UPDATE students SET archived = 0, archived_at = NULL WHERE id = ?", payload.student.id);
    } else if (row.kind === "teacher" && payload.teacher) {
      run("UPDATE teachers SET archived = 0, archived_at = NULL WHERE id = ?", payload.teacher.id);
    }
    run("UPDATE trash SET restored_at = ? WHERE id = ?", nowIso(), row.id);
  });
  audit({ actorType: "admin", actorId: req.admin.admin_id, action: "trash_restore", entity: row.kind, entityId: row.id, ip: req.ctx.ip });
  ok(res);
});

/**
 * Resolve one board item. The board item's `alertKey` is period-scoped — it embeds
 * the week (inactive/slow) or the offending day (extra) — so a resolution hides
 * exactly the occurrence the admin acknowledged: it survives a refresh (no
 * duplicate on re-submit), yet a genuinely NEW violation produces a new key and
 * therefore a new alert. Persisted events (reactivated/tamper) resolve by their
 * stable `flag:<flagId>` key. The frontend ALSO keeps a 30-minute client guard
 * (`iqra_resolved_alerts_v116`, recovered from the original).
 */
function resolveAlertKey(b) {
  const kind = String(b.kind || "");
  const flagId = String(b.flagId || b.fid || "");
  if (b.alertKey || b.akey || b.key) return String(b.alertKey || b.akey || b.key);
  if ((kind === "reactivated" || kind === "tamper") && flagId) return `flag:${flagId}`;
  return `${kind}:${b.tid || b.teacherId || ""}:${flagId}:${b.sid || b.studentId || ""}`;
}

router.post("/api/admin/alert/resolve", requireAdmin, (req, res) => {
  const b = req.body || {};
  const key = resolveAlertKey(b);
  run(`INSERT INTO alert_resolutions (id,alert_key,kind,teacher_id,flag_id,student_id,resolved_at,resolved_by)
       VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(alert_key) DO UPDATE SET resolved_at = excluded.resolved_at`,
    makeId("ar", 4), key, String(b.kind || ""), String(b.tid || b.teacherId || ""), String(b.fid || b.flagId || ""), String(b.sid || b.studentId || ""), nowIso(), req.admin.display_name);
  ok(res, { key });
});

router.post("/api/admin/alerts/resolve-all", requireAdmin, (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  tx(() => {
    for (const it of items) {
      const key = resolveAlertKey(it);
      run(`INSERT INTO alert_resolutions (id,alert_key,kind,teacher_id,flag_id,student_id,resolved_at,resolved_by)
           VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(alert_key) DO UPDATE SET resolved_at = excluded.resolved_at`,
        makeId("ar", 4), key, String(it.kind || ""), String(it.teacherId || ""), String(it.flagId || ""), String(it.studentId || ""), nowIso(), req.admin.display_name);
    }
  });
  ok(res, { resolved: items.length });
});

// ═══════════════════════════════════════════════════════════════════════════
// Internal helpers
// ═══════════════════════════════════════════════════════════════════════════

function addLog(studentId, teacherId, date, source) {
  run(`INSERT INTO session_logs (student_id,teacher_id,date,created_at,created_at_amman,source)
       VALUES (?,?,?,?,?,?)`,
    studentId, teacherId, date, nowIso(), ammanStampNow(), source);
}

/**
 * Persists an audit flag — the record the admin «التنبيهات الذكية والرقابة» board
 * surfaces (until an admin marks it resolved). Wording matches the original
 * backend exactly (verified against the production export).
 */
function addAuditFlag(teacherId, kind, studentName, label, detail, studentId = null) {
  const maxSort = one("SELECT COALESCE(MAX(sort_order),0) AS n FROM audit_flags WHERE teacher_id = ?", teacherId).n;
  run(`INSERT INTO audit_flags (id,teacher_id,kind,student_id,student_name,label,detail,at,at_amman,sort_order)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    makeId("af", 6) + "_" + Date.now().toString(36), teacherId, kind, studentId, studentName,
    label, detail, nowIso(), ammanStampNow(), (Number(maxSort) || 0) + 1);
}

function insertStudent({ teacherId, name, schedule, sessionType, subscriptionStatus, paid, unpaid, note, sortOrder, customRate = null, customCycle = null }) {
  const cnt = one("SELECT COUNT(*) AS n FROM students WHERE teacher_id = ?", teacherId).n;
  const id = makeId("s", 6) + "_" + (sortOrder ?? cnt);
  // CLIENT_06 defence-in-depth: never persist a lesson type that is not an active
  // configuration. Callers validate and surface a clear error first; this guard
  // guarantees a tampered payload can never inject an unassignable type.
  const st = isAssignableSessionType(sessionType) ? String(sessionType) : "قرآن ٣٠ دقيقة";
  run(`INSERT INTO students (id,teacher_id,name,schedule,session_type,custom_rate,custom_cycle,paid,unpaid,status,subscription_status,note,sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,'active',?,?,?,?,?)`,
    id, teacherId, name, String(schedule || "حصتان/أسبوع"), st,
    customRate, customCycle,
    Number(paid) || 0, Number(unpaid) || 0, String(subscriptionStatus || "نشط"), String(note || ""), sortOrder ?? cnt, nowIso(), nowIso());
  run(`INSERT INTO student_hifz (student_id,teacher_id,track,current_spot,completed_juz_json,completed_surahs_json,traits_json,milestones_json,notes,updated_at)
       VALUES (?,?,'حفظ القرآن الكريم','','[]','{}','[]','[]','',?)`, id, teacherId, nowIso());
  return id;
}

function applyHifz(teacherId, b, studentId) {
  const student = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(studentId || b.studentId || ""), teacherId);
  if (!student) return { error: "الطالب غير موجود" };
  const existing = one("SELECT * FROM student_hifz WHERE student_id = ?", student.id);
  const prevMilestones = existing ? parseJson(existing.milestones_json, []) : [];
  const milestones = [...prevMilestones];
  if (b.newMilestone) milestones.push({ date: nowIso().slice(0, 10), label: String(b.newMilestone), teacher: "" });
  const reportCount = (Number(existing?.report_count) || 0) + (b.reportAction ? 1 : 0);
  const payload = {
    track: String(b.track ?? existing?.track ?? "حفظ القرآن الكريم"),
    currentSpot: String(b.currentSpot ?? existing?.current_spot ?? ""),
    completedJuz: Array.isArray(b.completedJuz) ? b.completedJuz.map(Number) : parseJson(existing?.completed_juz_json, []),
    completedSurahs: (b.completedSurahs && typeof b.completedSurahs === "object") ? b.completedSurahs : parseJson(existing?.completed_surahs_json, {}),
    traits: Array.isArray(b.traits) ? b.traits : parseJson(existing?.traits_json, []),
    notes: String(b.notes ?? existing?.notes ?? ""),
    milestones,
    reportCount,
    lastReportSentAt: b.reportAction ? ammanStampNow() : (existing?.last_report_sent_at || ""),
  };
  run(`UPDATE student_hifz SET track=?, current_spot=?, completed_juz_json=?, completed_surahs_json=?, traits_json=?,
        milestones_json=?, notes=?, updated_at=?, last_report_sent_at=?, report_count=? WHERE student_id=?`,
    payload.track, payload.currentSpot, toJson(payload.completedJuz), toJson(payload.completedSurahs), toJson(payload.traits),
    toJson(payload.milestones), payload.notes, nowIso(), payload.lastReportSentAt, payload.reportCount, student.id);
  audit({ actorType: "system", action: "hifz_update", entity: "student", entityId: student.id,
    detail: { studentId: student.id, studentName: student.name, teacherId, addedJuz: payload.completedJuz.length, addedTraits: payload.traits.length, newMilestone: b.newMilestone || "", notes: payload.notes, summary: `تحديث إنجاز: ${payload.completedJuz.length} جزء · ${payload.traits.length} صفة`, date: nowIso().slice(0, 10), atAmman: ammanStampNow() } });
  return { ok: true };
}

function upsertSessionCard(teacher, student, b, today) {
  const id = String(b.cardId || b.id || "").startsWith("sc_") ? String(b.cardId || b.id) : makeId("sc", 5);
  const exists = one("SELECT id,teacher_id,student_id FROM session_cards WHERE id = ?", id);
  if (exists && (exists.teacher_id !== teacher.id || exists.student_id !== student.id))
    throw Object.assign(new Error("البطاقة لا تخص هذا الطالب"), { status: 403 });
  const fields = [
    student.id, teacher.id, String(b.date || today), nowIso(), ammanStampNow(), teacher.name,
    String(b.rating || ""), toJson(b.achievements || []), toJson(b.reviewAchievements || []),
    toJson(b.newHifzAchievements || []), toJson(b.homeworkItems || []), String(b.homeworkText || ""), String(b.notes || ""),
    toJson(b.activities || []), toJson(b.tajweedTopics || []),
  ];
  if (exists) {
    run(`UPDATE session_cards SET student_id=?, teacher_id=?, date=?, created_at=?, created_at_amman=?, teacher_name=?,
          rating=?, achievements_json=?, review_achievements_json=?, new_hifz_json=?, homework_items_json=?, homework_text=?, notes=?,
          activities_json=?, tajweed_json=?
         WHERE id=?`, ...fields, id);
  } else {
    run(`INSERT INTO session_cards (student_id,teacher_id,date,created_at,created_at_amman,teacher_name,rating,
          achievements_json,review_achievements_json,new_hifz_json,homework_items_json,homework_text,notes,
          activities_json,tajweed_json,id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ...fields, id);
  }
  return S.serializeSessionCard(one("SELECT * FROM session_cards WHERE id = ?", id));
}

function snapshotToTrash(kind, label, payload) {
  run("INSERT INTO trash (id,kind,label,payload_json,by_who,at,at_amman) VALUES (?,?,?,?,?,?,?)",
    makeId("trash", 5), kind, label, toJson(payload), payload.byWho || "", nowIso(), ammanStampNow());
}

/**
 * Capture the teacher's AUTHENTIC pre-settlement student rows.
 *
 * The original stored, inside the settlement, the full pre-accounting roster at
 * the instant of settling (verified: for all 23 settlements carrying a
 * `preSnapshot`, its length equals the teacher's student count, and its entry
 * shape is {id,name,schedule,sessionType,subscriptionStatus,status,note,paid,
 * unpaid,total}). This is genuine history captured at the moment of the event —
 * NOT a later reconstruction — so it is preferred over the arithmetic
 * reconstruction the frontend falls back to for older settlements.
 */
function capturePreSnapshot(teacherId) {
  return all(
    "SELECT * FROM students WHERE teacher_id = ? AND archived = 0 ORDER BY sort_order ASC, created_at ASC",
    teacherId,
  ).map((r) => {
    const paid = Number(r.paid) || 0;
    const unpaid = Number(r.unpaid) || 0;
    return {
      id: r.id, name: r.name, schedule: r.schedule, sessionType: r.session_type,
      subscriptionStatus: r.subscription_status, status: r.status, note: r.note || "",
      customRate: r.custom_rate, customCycle: r.custom_cycle,
      lastSessionDate: r.last_session_date,
      paid, unpaid, total: paid + unpaid,
    };
  });
}

function settleTeacher(teacher, items, today, opts = {}) {
  // Compare the sheet revision inside the same transaction as the payment.
  const advance = opts.kind === "special-prepay";
  if (opts.expected !== undefined && opts.expected !== one("SELECT COUNT(*) n FROM settlements WHERE teacher_id = ?", teacher.id).n)
    throw Object.assign(new Error("تغيّر الكشف، حدّث البيانات قبل إعادة التسوية"), { status: 409 });
  const dedJd = Number(opts.deductionJd ?? 0);
  if (!Number.isFinite(dedJd) || Math.round(dedJd * 100) / 100 !== dedJd || dedJd < 0 || (advance && dedJd !== 0))
    throw Object.assign(new Error("قيمة الخصم غير صالحة"), { status: 400 });
  const seen = new Set();
  // Capture the authentic pre-state BEFORE any student row is mutated.
  const preSnapshot = capturePreSnapshot(teacher.id);
  const removedStopped = [];
  let movedTotal = 0, gross = 0;
  const lines = [];
  let order = 0;
  for (const it of items) {
    const row = one("SELECT * FROM students WHERE id = ? AND teacher_id = ?", String(it.id || ""), teacher.id);
    if (!row || row.archived || (advance && row.status === "transferred"))
      throw Object.assign(new Error("تغيّرت قائمة الطلاب، حدّث الكشف"), { status: 409 });
    const req = Number(it.sessions ?? it.payCount);
    if (seen.has(row.id) || !Number.isSafeInteger(req) || req < 0 || (advance && req > 500))
      throw Object.assign(new Error("بند تسوية غير صالح أو مكرر"), { status: 400 });
    seen.add(row.id);
    if (!req) continue;
    const unpaid = Number(row.unpaid) || 0;
    // A credit beyond the outstanding amount requires a versioned sheet.
    if (advance && req > unpaid && opts.expected === undefined)
      throw Object.assign(new Error("حدّث الكشف قبل إضافة رصيد مسبق"), { status: 409 });
    const take = advance ? req : Math.min(req, unpaid);
    // A student with nothing left to settle must not produce a line item. The
    // original's own reconciled records contain ZERO zero-session / zero-JOD
    // settlement lines (0 of 620 items), so emitting a take === 0 row would be a
    // shape production never has. Skip it — totals are unaffected (take is 0).
    if (take <= 0) continue;
    const rate = getSessionRate(row.session_type, { customRate: row.custom_rate }, teacher);
    if (!Number.isFinite(rate) || rate <= 0 || !Number.isSafeInteger(Math.round(take * rate * 100)))
      throw Object.assign(new Error("سعر الحصة غير صالح"), { status: 400 });
    const jd = Math.round(take * rate * 100) / 100;
    // Settlement moves sessions from „غير محاسب" (unpaid) to „محاسب" (paid):
    // paid += take AND unpaid -= take. Verified 81/81 against the owner's own
    // settlements that carry a preSnapshot (paid rises by exactly the settled
    // session count); the teacher sheet also reconstructs the pre-accounting view
    // as `paid - add` / `unpaid + add` (app.js:1606-1607), which only round-trips
    // when paid is incremented here.
    run("UPDATE students SET unpaid = ?, paid = ?, updated_at = ? WHERE id = ?", unpaid - take, (Number(row.paid) || 0) + take, nowIso(), row.id);
    movedTotal += take; gross += jd;
    lines.push({ studentId: row.id, name: row.name, schedule: row.schedule, sessions: take, rate, jd, sortOrder: order++ });
    if ((Number(row.unpaid) || 0) - take <= 0 && isStoppedStu(row)) {
      run("UPDATE students SET archived = 1, archived_at = ?, zeroed_stopped_at = ? WHERE id = ?", nowIso(), nowIso(), row.id);
      removedStopped.push(row.name);
    }
  }
  if (!lines.length) return { movedTotal: 0, removedStopped: [] };

  if (dedJd > Math.round(gross * 100) / 100)
    throw Object.assign(new Error("الخصم يتجاوز الإجمالي"), { status: 400 });
  const netJd = Math.max(0, Math.round((gross - dedJd) * 100) / 100);
  const sid = makeId("settle", 5);
  run(`INSERT INTO settlements (id,teacher_id,kind,date,time,settled_sessions,gross_jod,deduction_jd,deduction_note,
        total_jod,cliq,removed_stopped_json,pre_snapshot_json,note,created_at,created_at_amman)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    sid, teacher.id, opts.kind || "standard", today, ammanStampNow().split(" · ").pop(), movedTotal, Math.round(gross * 100) / 100,
    dedJd, String(opts.deductionNote || ""), netJd, teacher.cliq || "", toJson(removedStopped),
    preSnapshot.length ? toJson(preSnapshot) : null,
    String(opts.note || ""), nowIso(), ammanStampNow());
  for (const l of lines) {
    run(`INSERT INTO settlement_items (settlement_id,student_id,name,schedule,sessions,rate,jd,sort_order) VALUES (?,?,?,?,?,?,?,?)`,
      sid, l.studentId, l.name, l.schedule, l.sessions, l.rate, l.jd, l.sortOrder);
  }
  const monthKey = String(today).slice(0, 7);
  run(`UPDATE teachers SET payout_ready = 0, payout_ready_at = NULL, payout_ready_at_amman = NULL, payout_ready_snapshot = NULL,
        last_paid_date = ?, last_paid_month = ?, last_paid_sessions = CASE WHEN last_paid_month = ? THEN last_paid_sessions ELSE 0 END + ?,
        last_paid_jod = ROUND(CASE WHEN last_paid_month = ? THEN last_paid_jod ELSE 0 END + ?, 2),
        updated_at = ? WHERE id = ?`, today, monthKey, monthKey, movedTotal, monthKey, netJd, nowIso(), teacher.id);
  return { id: sid, movedTotal, removedStopped };
}

function serializeTransfer(r) {
  return {
    id: r.id, date: r.date, time: r.time, createdAt: r.created_at, studentName: r.student_name, schedule: r.schedule,
    fromTeacherId: r.from_teacher_id, fromTeacherName: r.from_teacher_name, oldStudentId: r.old_student_id,
    toTeacherId: r.to_teacher_id, toTeacherName: r.to_teacher_name, newStudentId: r.new_student_id,
    owedUnpaidToOld: Number(r.owed_unpaid_to_old) || 0, keepOldRecord: !!r.keep_old_record,
    carryAccount: !!r.carry_account, financialNote: r.financial_note || "",
  };
}
