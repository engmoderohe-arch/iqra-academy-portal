/**
 * IQRA Educational Academy — attendance & sessions portal.
 * Independent reconstruction of the original Tab.bot site.
 *
 * Entry point: serves the (recovered) frontend and the re-implemented API.
 * Zero native dependencies — SQLite comes from Node's built-in node:sqlite.
 */
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { migrate, DB_PATH, db, one } from "./db.js";
import { attachContext, adminSiteToken } from "./auth.js";
import { router } from "./routes.js";
import { log, requestLogger } from "./log.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = process.env.PUBLIC_DIR
  ? path.resolve(process.env.PUBLIC_DIR)
  : path.resolve(__dirname, "..", "public");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

// ── Secure configuration validation ─────────────────────────────────────────
// In production a missing/weak/placeholder security secret is a HARD FAILURE:
// the process refuses to start rather than silently booting an insecure deploy.
// Outside production it only warns (the app may boot with an empty environment
// and generate a secret). Failures list exact operator remediation.
export function validateConfig(env = process.env) {
  const problems = [];
  const isProd = env.NODE_ENV === "production";
  const secret = String(env.SESSION_SECRET || "");
  const token = String(env.ADMIN_SITE_TOKEN || "");
  const placeholder = (v) => /change[_-]?me|placeholder|example|secret[_-]?here|xxx+/i.test(v);

  if (secret && secret.length < 32) problems.push("SESSION_SECRET is shorter than 32 chars — generate with: openssl rand -base64 48");
  if (secret && placeholder(secret)) problems.push("SESSION_SECRET looks like a placeholder");
  if (!secret && isProd) problems.push("SESSION_SECRET is unset — generate with: openssl rand -base64 48");

  if (token && token.length < 16) problems.push("ADMIN_SITE_TOKEN is shorter than 16 chars — use a random adm_… value (openssl rand -hex 16)");
  if (token && placeholder(token)) problems.push("ADMIN_SITE_TOKEN looks like a placeholder");
  if (!token && isProd) problems.push("ADMIN_SITE_TOKEN is unset — the admin console stays unreachable until set");

  for (const p of problems) (isProd ? log.error("[config] " + p) : log.warn("[config] " + p));
  return problems;
}

const app = express();
app.disable("x-powered-by");
// Trust proxy is OFF by default: an untrusted X-Forwarded-For must never be able
// to influence identity or rate-limit keys. Set TRUST_PROXY=<hop count> when
// running behind a known reverse proxy (e.g. Hostinger/nginx) to use req.ip.
const TRUST_PROXY = process.env.TRUST_PROXY !== undefined ? Number(process.env.TRUST_PROXY) : 0;
app.set("trust proxy", TRUST_PROXY || false);

// Large limit: the client uploads generated PDFs as base64.
app.use(express.json({ limit: process.env.JSON_LIMIT || "12mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

// ── Simple in-memory rate limiter for auth endpoints ────────────────────────
const buckets = new Map();
// Spoof-resistant client key: the OS socket address unless a proxy hop count has
// been explicitly trusted, in which case Express' hop-counted req.ip is used.
function clientKey(req) {
  const ip = TRUST_PROXY ? req.ip : (req.socket?.remoteAddress || "unknown");
  // Use the ORIGINAL url, not `req.path`: inside `app.use("/api/x", mw)` Express
  // strips the mount path, so `req.path` would collapse every route-level limiter
  // into a single shared bucket.
  const route = String(req.originalUrl || req.path || "").split("?")[0];
  return `${ip}:${route}`;
}
function rateLimit({ windowMs = 60_000, max = 30 } = {}) {
  return (req, res, next) => {
    const key = clientKey(req);
    const now = Date.now();
    const b = buckets.get(key) || { count: 0, reset: now + windowMs };
    if (now > b.reset) { b.count = 0; b.reset = now + windowMs; }
    b.count++;
    buckets.set(key, b);
    if (b.count > max) return res.status(429).json({ ok: false, code: "rate_limited", error: "محاولات كثيرة — يرجى المحاولة بعد قليل" });
    next();
  };
}

// ── Security headers ────────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (process.env.FORCE_HTTPS === "1") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

// ── Write-safety: only allow JSON bodies on API routes ──────────────────────
app.use("/api", (req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const ct = String(req.get("content-type") || "");
    if (req.body === undefined) req.body = {};
    if (ct && !ct.includes("application/json") && !ct.includes("urlencoded")) {
      return res.status(415).json({ ok: false, error: "نوع المحتوى غير مدعوم" });
    }
  }
  next();
});

app.use(attachContext);
app.use(requestLogger());
app.use(rateLimit({ windowMs: 60_000, max: Number(process.env.RATE_MAX || 600) }));
app.use("/api/public/login", rateLimit({ windowMs: 60_000, max: 20 }));
app.use("/api/public/register", rateLimit({ windowMs: 60_000, max: 20 }));
app.use("/api/admin-auth/login", rateLimit({ windowMs: 60_000, max: 10 }));
app.use("/api/teacher/verify-pin", rateLimit({ windowMs: 60_000, max: 20 }));
// Hosted-file writes + snapshot minting each allocate disk, so they get a
// stricter per-route bucket on top of the global limiter. Overridable for the
// isolated verification harnesses.
const HOSTED_WRITE_RATE_MAX = Number(process.env.HOSTED_WRITE_RATE_MAX || 60);
app.use("/api/report-pdf", rateLimit({ windowMs: 60_000, max: HOSTED_WRITE_RATE_MAX }));
app.use("/api/cert-pdf", rateLimit({ windowMs: 60_000, max: HOSTED_WRITE_RATE_MAX }));
app.use("/api/snapshot/create", rateLimit({ windowMs: 60_000, max: HOSTED_WRITE_RATE_MAX }));

app.use(router);

// ── Operational health probe (parity with the original /api/health) ─────────
// The response SHAPE is byte-compatible with the original ({"ok":true,"time":…})
// on success; on a database failure it degrades to 503 {"ok":false,…} so a
// process supervisor / probe can distinguish a live-but-broken instance.
app.get("/api/health", (_req, res) => {
  let dbOk = true;
  try { one("SELECT 1 AS ok"); } catch { dbOk = false; }
  if (!dbOk) return res.status(503).json({ ok: false, time: new Date().toISOString() });
  res.json({ ok: true, time: new Date().toISOString() });
});

// ── Readiness probe (additive; not part of the original surface) ────────────
// Verifies the process can serve traffic AND reach the database. Used by the
// local process manager and the deployment checklist.
app.get("/api/ready", (_req, res) => {
  try {
    const r = one("SELECT COUNT(*) AS n FROM teachers");
    res.json({ ok: true, ready: true, teachers: Number(r?.n) || 0, time: new Date().toISOString() });
  } catch (e) {
    res.status(503).json({ ok: false, ready: false, error: "database unavailable" });
  }
});

// ── API 404 (keeps the SPA from swallowing unknown API paths) ───────────────
app.use("/api", (_req, res) => res.status(404).json({ ok: false, code: "not_found", error: "المسار غير موجود" }));

// ── Static frontend ─────────────────────────────────────────────────────────
// `index: false` keeps express.static from serving the shell itself, so the
// font-link rewrite below runs for every HTML entry point.
app.use(express.static(PUBLIC_DIR, {
  index: false,
  etag: true,
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
  setHeaders(res, filePath) {
    if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  },
}));

// ── SPA shell ───────────────────────────────────────────────────────────────
// The on-disk index.html is kept BYTE-IDENTICAL to the recovered original (so the
// asset-hash gate passes and the pristine copy is verifiable). Only at serve time
// we swap the original external Google-Fonts <link>s for the locally vendored
// /fonts.css, which makes the running app fully self-contained (zero external
// requests). The transform is a fixed, auditable text substitution.
const SHELL_PATH = path.join(PUBLIC_DIR, "index.html");
function shellHtml() {
  let html = fs.readFileSync(SHELL_PATH, "utf8");
  html = html
    .replace(/\s*<link rel="preconnect"[^>]*>/g, "")
    .replace(/\s*<link[^>]*fonts\.googleapis\.com[^>]*>/g, "");
  if (!html.includes("/fonts.css")) html = html.replace("</head>", '  <link rel="stylesheet" href="/fonts.css" />\n</head>');
  return html;
}
function serveShell(_req, res) {
  if (!fs.existsSync(SHELL_PATH)) return res.status(500).send("index.html غير موجود");
  res.setHeader("Cache-Control", "no-cache");
  res.type("html").send(shellHtml());
}
app.get("/", serveShell);
app.get("/index.html", serveShell);

// ── SPA fallback: every non-API GET returns the shell ───────────────────────
app.get("*", serveShell);

// ── Error handler (never leaks internals) ───────────────────────────────────
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) log.error("request error", { message: err.message, status });
  res.status(status).json({ ok: false, error: status >= 500 ? "حدث خطأ غير متوقع" : err.message });
});

// ── Boot ────────────────────────────────────────────────────────────────────
let server = null;
function shutdown(signal) {
  log.info("shutting down", { signal });
  // Close the DB (checkpoints + removes the WAL) as the final act.
  const done = () => { try { db.close(); } catch {} process.exit(0); };
  // Release the certificate renderer's headless Chromium, if it was ever started.
  import("./certificate.js").then((m) => m.closeRenderer?.()).catch(() => {}).finally(() => {
    if (server) {
      server.close(done);
      // Drop idle keep-alive sockets so close() completes promptly instead of
      // lingering until the safety timeout (which would leave a stale WAL).
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    } else done();
  });
  // Safety net: never hang forever on a stuck connection.
  setTimeout(done, 5000).unref();
}

if (process.env.SKIP_AUTOSTART !== "1") {
  const problems = validateConfig();
  if (process.env.NODE_ENV === "production" && problems.length) {
    log.error("refusing to start: insecure production configuration", { problems: problems.length });
    process.exit(1);
  }
  const info = migrate();
  server = app.listen(PORT, HOST, () => {
    const bound = server.address();
    const shownPort = bound && typeof bound === "object" ? bound.port : PORT;
    log.info("listening", { url: `http://${HOST}:${shownPort}`, db: info.path ?? DB_PATH, static: PUBLIC_DIR, pid: process.pid });
    console.log("─".repeat(64));
    console.log("  أكاديمية اقرأ — بوابة الدوام والحصص");
    console.log("  IQRA Academy portal (independent build)");
    console.log("─".repeat(64));
    console.log(`  Listening     http://${HOST}:${shownPort}`);
    console.log(`  Database      ${info.path ?? DB_PATH}`);
    console.log(`  Static files  ${PUBLIC_DIR}`);
    console.log(`  Teacher entry /?t=<token>`);
    console.log(`  Join          /?join=male  /?join=female`);
    // Never write the admin gate token to a log/stdout on a production host.
    if (process.env.NODE_ENV === "production") {
      console.log("  Admin entry   /?admin=<ADMIN_SITE_TOKEN — hidden in production>");
    } else {
      console.log(`  Admin entry   /?admin=${adminSiteToken()}`);
    }
    console.log("─".repeat(64));
  });
  server.on("error", (err) => { log.error("listen failed", { code: err.code, message: err.message }); process.exit(1); });
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("uncaughtException", (err) => { log.error("uncaughtException", { message: String(err?.message || err) }); shutdown("uncaughtException"); });
  process.on("unhandledRejection", (err) => { log.error("unhandledRejection", { message: String(err?.message || err) }); });
}

export default app;
