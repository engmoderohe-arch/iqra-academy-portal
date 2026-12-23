/**
 * Authentication, authorisation and session handling.
 *
 * Three factors for the administration portal (username + password + extra PIN)
 * exactly as the original did, but hardened:
 *   * scrypt password/PIN hashing with per-record random salt (the original stored
 *     plaintext PINs in the backup export — those are migrated to hashes and the
 *     plaintext is discarded).
 *   * Server-side, revocable admin sessions with expiry.
 *   * Stateless, signed teacher PIN tokens (HMAC-SHA256, short TTL).
 *   * Brute-force throttling with lockout.
 */
import crypto from "node:crypto";
import { one, all, run, nowIso, makeId, getSetting, setSetting, audit } from "./db.js";

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

// ── Secret ──────────────────────────────────────────────────────────────────
// Generated once into the DB when absent; overridable via env for multi-instance
// deployments. Never logged and never committed.
function signingSecret() {
  let s = process.env.SESSION_SECRET;
  if (!s) {
    s = getSetting("session_secret", null);
    if (!s) {
      s = crypto.randomBytes(48).toString("base64url");
      run(
        `INSERT INTO settings (key, value_json, updated_at) VALUES ('session_secret', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        JSON.stringify(s), nowIso(),
      );
    }
  }
  return s;
}

// ── Hashing ─────────────────────────────────────────────────────────────────
export function hashSecret(secret, salt = crypto.randomBytes(16).toString("base64url")) {
  const hash = crypto.scryptSync(String(secret), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }).toString("base64url");
  return { hash, salt };
}

export function verifySecret(secret, hash, salt) {
  if (!hash || !salt) return false;
  const { hash: candidate } = hashSecret(secret, salt);
  const a = Buffer.from(candidate);
  const b = Buffer.from(hash);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function constantTimeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ""));
  const bb = Buffer.from(String(b ?? ""));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ── Signed tokens ───────────────────────────────────────────────────────────
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", signingSecret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function unsign(token) {
  const [body, mac] = String(token || "").split(".");
  if (!body || !mac) return null;
  const expected = crypto.createHmac("sha256", signingSecret()).update(body).digest("base64url");
  if (!constantTimeEqual(mac, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Teacher PIN token — proves the PIN was entered on this device. TTL 30 days. */
export const makePinToken = (teacherId, ttlMs = 30 * 24 * 3600 * 1000) =>
  sign({ k: "pin", tid: teacherId, exp: Date.now() + ttlMs });

export const isPinTokenValidFor = (token, teacherId) => {
  const p = unsign(token);
  return Boolean(p && p.k === "pin" && p.tid === teacherId);
};

// ── Admin site access token (?admin=adm_…) ──────────────────────────────────
// The original shipped a fixed token in the entry URL. Here the token is NOT
// hard-coded: it comes from ADMIN_SITE_TOKEN, else the persisted setting, else a
// fresh random value is generated once and stored. To keep the original admin
// link working, set ADMIN_SITE_TOKEN=adm_… in the environment.
export function adminSiteToken() {
  const fromEnv = process.env.ADMIN_SITE_TOKEN;
  if (fromEnv) return String(fromEnv).trim();
  const existing = getSetting("admin_site_token", null);
  if (existing) return String(existing);
  const generated = `adm_${crypto.randomBytes(10).toString("hex")}`;
  setSetting("admin_site_token", generated);
  return generated;
}

export function isValidAdminSiteToken(token) {
  return Boolean(token) && constantTimeEqual(String(token).trim(), adminSiteToken());
}

// ── Certificate access keys ─────────────────────────────────────────────────
// The original app served certificate images at an unauthenticated, enumerable
// `/api/cert/:id`. Here the same URL is scoped with an unguessable, revocable key
// derived from the server secret, so legitimate preview/download/sharing still
// works (the app appends the key to `imageUrl`) while blind enumeration does not.
// Rotating SESSION_SECRET (or the persisted `session_secret` setting) instantly
// revokes every previously issued key.
export function certAccessKey(certId) {
  return crypto.createHmac("sha256", signingSecret())
    .update(`cert:${String(certId)}`).digest("base64url").slice(0, 32);
}

export function isValidCertAccessKey(certId, key) {
  return Boolean(key) && constantTimeEqual(String(key), certAccessKey(certId));
}

// ── Admin sessions ──────────────────────────────────────────────────────────
export const ADMIN_SESSION_TTL_MS = 12 * 3600 * 1000; // 12 hours

export function createAdminSession(adminId, { ip, userAgent } = {}) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  run(
    `INSERT INTO admin_sessions (token, admin_id, created_at, expires_at, revoked, ip, user_agent)
     VALUES (?,?,?,?,0,?,?)`,
    token, adminId, new Date(now).toISOString(), new Date(now + ADMIN_SESSION_TTL_MS).toISOString(), ip ?? null, userAgent ?? null,
  );
  return token;
}

export function getAdminSession(token) {
  if (!token) return null;
  const row = one(
    `SELECT s.token, s.admin_id, s.expires_at, s.revoked, u.username, u.display_name, u.role, u.active
       FROM admin_sessions s JOIN admin_users u ON u.id = s.admin_id
      WHERE s.token = ?`,
    token,
  );
  if (!row) return null;
  if (row.revoked || !row.active) return null;
  if (Date.parse(row.expires_at) < Date.now()) return null;
  return row;
}

export function revokeAdminSession(token) {
  if (!token) return;
  run("UPDATE admin_sessions SET revoked = 1 WHERE token = ?", token);
}

// ── Admin login with lockout ────────────────────────────────────────────────
const MAX_FAILED = Number(process.env.ADMIN_MAX_FAILED || 5);
const LOCK_MS = Number(process.env.ADMIN_LOCK_MS || 15 * 60 * 1000);

export function adminLogin({ username, password, pin, ip, userAgent }) {
  const user = one("SELECT * FROM admin_users WHERE username = ? AND active = 1", String(username || "").trim());
  const generic = { ok: false, error: "بيانات الدخول غير صحيحة" };

  if (!user) {
    // Equalise timing so a missing user is indistinguishable from a wrong password.
    hashSecret(String(password || "") + String(pin || ""), "AAAAAAAAAAAAAAAAAAAAAA");
    audit({ actorType: "public", action: "admin_login_failed", detail: { username: String(username || "").slice(0, 40) }, ip });
    return generic;
  }
  if (user.locked_until && Date.parse(user.locked_until) > Date.now()) {
    audit({ actorType: "public", action: "admin_login_locked", entity: "admin_user", entityId: user.id, ip });
    return { ok: false, error: "تم قفل الدخول مؤقتاً بعد عدة محاولات خاطئة — حاول لاحقاً" };
  }

  const okUser = verifySecret(password, user.password_hash, user.password_salt);
  const okPin = verifySecret(pin, user.pin_hash, user.pin_salt);

  if (!okUser || !okPin) {
    const failed = (user.failed_attempts || 0) + 1;
    const lockUntil = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS).toISOString() : null;
    run("UPDATE admin_users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?", failed, lockUntil, nowIso(), user.id);
    audit({ actorType: "public", action: "admin_login_failed", entity: "admin_user", entityId: user.id, detail: { failed }, ip });
    return generic;
  }

  run("UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?", nowIso(), user.id);
  const token = createAdminSession(user.id, { ip, userAgent });
  audit({ actorType: "admin", actorId: user.id, action: "admin_login_success", ip });
  return {
    ok: true,
    sessionToken: token,
    admin: { id: user.id, username: user.username, displayName: user.display_name, role: user.role },
  };
}

// ── Reversible field encryption (for values the admin UI must display) ──────
// AES-256-GCM with a key derived from the signing secret. Used ONLY for the
// teacher PIN so the admin chip keeps working without plaintext at rest.
function fieldKey() {
  return crypto.createHash("sha256").update("field:" + signingSecret()).digest();
}

export function encryptField(plain) {
  if (plain === null || plain === undefined || plain === "") return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", fieldKey(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${enc.toString("base64url")}.${c.getAuthTag().toString("base64url")}`;
}

export function decryptField(value) {
  if (!value) return "";
  const parts = String(value).split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return "";
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", fieldKey(), Buffer.from(parts[1], "base64url"));
    d.setAuthTag(Buffer.from(parts[3], "base64url"));
    return Buffer.concat([d.update(Buffer.from(parts[2], "base64url")), d.final()]).toString("utf8");
  } catch {
    return "";
  }
}

// ── Teacher PIN handling ────────────────────────────────────────────────────
export function setTeacherPin(teacher, pin, { keepEncrypted = null } = {}) {
  const { hash, salt } = hashSecret(pin);
  const enc = keepEncrypted !== null ? keepEncrypted : encryptField(pin);
  run(
    "UPDATE teachers SET pin_hash = ?, pin_salt = ?, pin_enc = ?, pin_is_set = 1, pin_failed_attempts = 0, pin_locked = 0, updated_at = ? WHERE id = ?",
    hash, salt, enc, nowIso(), teacher.id,
  );
}

export function teacherPinOk(teacher, pin) {
  if (!teacher.pin_is_set) return true;
  return verifySecret(pin, teacher.pin_hash, teacher.pin_salt);
}

// ── Teacher PIN brute-force lockout ─────────────────────────────────────────
// The columns (pin_failed_attempts / pin_locked) existed but were never used, so
// a 4–6 digit PIN could be brute-forced without any throttling. After
// PIN_MAX_ATTEMPTS consecutive failures the PIN is locked until an admin reset.
const PIN_MAX_ATTEMPTS = Number(process.env.PIN_MAX_ATTEMPTS || 5);

export function teacherPinLocked(teacher) {
  return Boolean(teacher && teacher.pin_locked);
}

/** Records a failed attempt; returns true when this attempt triggers the lock. */
export function recordTeacherPinFailure(teacher) {
  const attempts = (Number(teacher.pin_failed_attempts) || 0) + 1;
  const locked = attempts >= PIN_MAX_ATTEMPTS;
  run("UPDATE teachers SET pin_failed_attempts = ?, pin_locked = ?, updated_at = ? WHERE id = ?",
    attempts, locked ? 1 : 0, nowIso(), teacher.id);
  if (locked) audit({ actorType: "teacher", actorId: teacher.id, action: "pin_locked", entity: "teacher", entityId: teacher.id, detail: { attempts } });
  return locked;
}

export function clearTeacherPinFailures(teacher) {
  if (Number(teacher.pin_failed_attempts) || teacher.pin_locked) {
    run("UPDATE teachers SET pin_failed_attempts = 0, pin_locked = 0, updated_at = ? WHERE id = ?", nowIso(), teacher.id);
  }
}

/** Canonical phone tail (last 9 digits) so +962/00/0 prefixes all match. */
export function phoneTail(raw) {
  let d = String(raw || "").replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  return d.slice(-9);
}

/**
 * Look up a teacher by phone (used by public login/registration).
 *
 * Matching is on the canonical 9-digit tail with EQUALITY — never a substring
 * `LIKE`. A substring match let a 1–2 digit probe ("1") return a valid teacher
 * token to an unauthenticated caller.
 */
export function findTeacherByPhone(phone) {
  const tail = phoneTail(phone);
  if (tail.length < 4) return null; // implausibly short — refuse rather than guess
  const rows = all("SELECT * FROM teachers ORDER BY (archived IS NULL), archived ASC");
  return rows.find((t) => phoneTail(t.phone) === tail) || null;
}

// ── Express middleware ──────────────────────────────────────────────────────

/** Resolves ?admin= site token → req.adminSiteToken. Does not require login. */
export function attachContext(req, _res, next) {
  const q = req.query || {};
  req.ctx = {
    siteToken: String(q.admin || "").trim(),
    teacherToken: String(q.t || "").trim(),
    snapshotId: String(q.snap || "").trim(),
    join: String(q.join || "").trim().toLowerCase(),
    adminSessionToken: String(req.get("X-Admin-Session") || "").trim(),
    adminSiteHeader: String(req.get("X-Admin-Token") || "").trim(),
    teacherHeader: String(req.get("X-Teacher-Token") || "").trim(),
    pinToken: String(req.get("X-Teacher-Pin-Token") || "").trim(),
    ip: (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim() || null,
    userAgent: String(req.get("user-agent") || "").slice(0, 200),
  };
  next();
}

/** Requires a valid admin site token AND a valid admin login session. */
export function requireAdmin(req, res, next) {
  const siteOk = isValidAdminSiteToken(req.ctx.adminSiteHeader) || isValidAdminSiteToken(req.ctx.siteToken);
  if (!siteOk) {
    return res.status(403).json({ ok: false, code: "admin_site_forbidden", error: "رابط الإدارة غير صالح أو غير مصرّح به." });
  }
  const session = getAdminSession(req.ctx.adminSessionToken);
  if (!session) {
    return res.status(401).json({ ok: false, code: "admin_login_required", error: "يرجى تسجيل الدخول بحساب الإدارة أولاً" });
  }
  req.admin = session;
  next();
}

/** Resolves the teacher from X-Teacher-Token (or ?t=). */
export function requireTeacher(req, res, next) {
  const token = req.ctx.teacherHeader || req.ctx.teacherToken;
  const teacher = token ? one("SELECT * FROM teachers WHERE access_token = ?", token) : null;
  if (!teacher) {
    return res.status(403).json({ ok: false, code: "invalid_teacher_token", error: "الرابط غير صالح أو تم تحديثه — يرجى التواصل مع إدارة الأكاديمية." });
  }
  req.teacher = teacher;
  req.pinUnlocked = !teacher.pin_is_set || isPinTokenValidFor(req.ctx.pinToken, teacher.id);
  next();
}

/**
 * Requires EITHER a valid teacher token (sets req.teacher) OR a valid admin
 * login session (sets req.admin). Used by /api/cert-pdf and
 * /api/snapshot/create, whose only legitimate clients are the authenticated
 * admin panel and the teacher portal. Anonymous callers are refused, so
 * arbitrary file creation / snapshot minting is no longer possible.
 */
export function requireTeacherOrAdmin(req, res, next) {
  const token = req.ctx.teacherHeader || req.ctx.teacherToken;
  const teacher = token ? one("SELECT * FROM teachers WHERE access_token = ?", token) : null;
  if (teacher) { req.teacher = teacher; return next(); }
  const siteOk = isValidAdminSiteToken(req.ctx.adminSiteHeader) || isValidAdminSiteToken(req.ctx.siteToken);
  if (siteOk) {
    const session = getAdminSession(req.ctx.adminSessionToken);
    if (session) { req.admin = session; return next(); }
    return res.status(401).json({ ok: false, code: "admin_login_required", error: "يرجى تسجيل الدخول بحساب الإدارة أولاً" });
  }
  return res.status(403).json({ ok: false, code: "auth_required", error: "هذا الإجراء يتطلب تسجيل دخول المعلّم أو الإدارة." });
}

/**
 * Guard for POST /api/report-pdf. Accepts a teacher token OR an admin session
 * OR — because the public share view (`/?snap=<id>`) has a legitimate "download
 * / share PDF" button — a currently-valid, non-revoked, non-expired snapshot id
 * supplied as `snapId` in the JSON body (or, for same-origin reads, `?snap=`).
 * The snapshot is the bearer capability: knowing an unrevoked, unexpired link
 * is exactly the authority the share flow grants, and nothing more.
 */
export function requireHostedReportWriter(req, res, next) {
  const token = req.ctx.teacherHeader || req.ctx.teacherToken;
  const teacher = token ? one("SELECT * FROM teachers WHERE access_token = ?", token) : null;
  if (teacher) { req.teacher = teacher; return next(); }
  const siteOk = isValidAdminSiteToken(req.ctx.adminSiteHeader) || isValidAdminSiteToken(req.ctx.siteToken);
  if (siteOk) {
    const session = getAdminSession(req.ctx.adminSessionToken);
    if (session) { req.admin = session; return next(); }
    return res.status(401).json({ ok: false, code: "admin_login_required", error: "يرجى تسجيل الدخول بحساب الإدارة أولاً" });
  }
  const snapId = String((req.body && req.body.snapId) || req.ctx.snapshotId || "").trim();
  if (snapId) {
    const row = one("SELECT id, revoked, expires_at FROM snapshots WHERE id = ? AND revoked = 0", snapId);
    if (row && !(row.expires_at && Date.parse(row.expires_at) < Date.now())) {
      req.snapshot = row;
      return next();
    }
  }
  return res.status(403).json({ ok: false, code: "auth_required", error: "هذا الإجراء يتطلب تسجيل دخول المعلّم أو الإدارة." });
}

/** Returns 200 + pinLocked (the frontend renders its own PIN gate) when a PIN is set and no valid PIN token is present. */
export function requireTeacherPinUnlocked(req, res, next) {
  if (req.pinUnlocked) return next();
  return res.status(200).json({
    ok: true,
    pinLocked: true,
    today: req.today,
    todayLabel: req.todayLabel,
    weekStart: req.weekStart,
    teacher: { id: req.teacher.id, name: req.teacher.name, gender: req.teacher.gender, hasPin: true, pinLocked: true },
  });
}

export { makeId, nowIso };
