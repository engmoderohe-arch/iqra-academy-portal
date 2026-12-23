/**
 * Minimal structured logger — zero dependencies.
 *
 * Behaviour:
 *   • LOG_JSON=1 (or NODE_ENV=production with LOG_JSON unset) → one JSON object
 *     per line on stdout, so a process supervisor / log shipper can parse it:
 *         {"t":"2026-…","level":"info","msg":"listening","port":3000}
 *   • otherwise → the same information as a readable single line.
 *
 * Safety: this logger NEVER emits secrets. Callers pass only non-sensitive meta
 * (paths, ports, status codes, durations). Request logging deliberately records
 * the URL PATH only (never the query string, which can carry ?t=/?admin= tokens).
 */
const JSON_MODE = process.env.LOG_JSON === "1"
  || (process.env.LOG_JSON !== "0" && process.env.NODE_ENV === "production");

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const ORDER = Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, v]));
let minLevel = ORDER[process.env.LOG_LEVEL] || LEVELS.info;

function emit(level, msg, meta) {
  if (LEVELS[level] < minLevel) return;
  const t = new Date().toISOString();
  if (JSON_MODE) {
    const line = { t, level, msg, ...(meta && Object.keys(meta).length ? meta : {}) };
    process.stdout.write(JSON.stringify(line) + "\n");
  } else {
    const extra = meta && Object.keys(meta).length ? " " + JSON.stringify(meta) : "";
    process.stdout.write(`[${t}] ${level.toUpperCase()} ${msg}${extra}\n`);
  }
}

export const log = {
  debug: (msg, meta) => emit("debug", msg, meta),
  info: (msg, meta) => emit("info", msg, meta),
  warn: (msg, meta) => emit("warn", msg, meta),
  error: (msg, meta) => emit("error", msg, meta),
  setLevel: (name) => { minLevel = LEVELS[name] || minLevel; },
  jsonMode: () => JSON_MODE,
};

/**
 * Express middleware: one structured line per request with method, path (no
 * query), status and duration. Never logs headers, bodies or tokens.
 */
export function requestLogger() {
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      // req.path is stripped inside mounted routers, so use the raw URL split at "?".
      const route = String(req.originalUrl || req.url || "").split("?")[0]
        .replace(/^\/files\/[^/]+(?:\/.*)?$/, "/files/<redacted>");
      log.info("request", { method: req.method, path: route, status: res.statusCode, ms: Math.round(ms * 10) / 10 });
    });
    next();
  };
}
