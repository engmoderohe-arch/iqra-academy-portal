/**
 * Database access layer — SQLite via Node's built-in `node:sqlite`.
 *
 * Zero native dependencies: works on any Node >= 22.5 host (including shared
 * Node hosting such as Hostinger) without a compiler toolchain.
 */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, "..", "data");

export const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, "iqra.db");

const SCHEMA_PATH = path.join(__dirname, "schema.sql");

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");

/** Apply the base schema idempotently (all statements use IF NOT EXISTS). */
export function migrate() {
  const sql = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(sql);
  ensureColumns();
  const row = db.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get();
  if (!row || row.n === 0) {
    db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)").run(
      1, "001_init", new Date().toISOString(),
    );
  }
  return { path: DB_PATH, migrated: true };
}

/**
 * Additive migrations: `CREATE TABLE IF NOT EXISTS` never alters an existing
 * table, so columns introduced after a DB was first created are added here. Each
 * entry is applied only when the column is genuinely missing, making this safe to
 * run on every boot and on a fresh install alike.
 */
const ADDITIVE_COLUMNS = {
  teachers: {
    general_note_resolved: "TEXT",
    last_settlement_notice: "TEXT",
  },
  students: {
    is_stopped: "INTEGER NOT NULL DEFAULT 0",
    prev_stopped_note: "TEXT NOT NULL DEFAULT ''",
  },
  settlements: {
    pre_snapshot_json: "TEXT",
  },
  session_cards: {
    activities_json: "TEXT NOT NULL DEFAULT '[]'",
    tajweed_json: "TEXT NOT NULL DEFAULT '[]'",
  },
};

function ensureColumns() {
  for (const [table, cols] of Object.entries(ADDITIVE_COLUMNS)) {
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [col, def] of Object.entries(cols)) {
      if (!existing.has(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  }
}

// ── Small helpers ───────────────────────────────────────────────────────────

export const nowIso = () => new Date().toISOString();

/** Run a function inside a transaction. */
export function tx(fn) {
  db.exec("BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch { /* ignore */ }
    throw err;
  }
}

export const one = (sql, ...params) => db.prepare(sql).get(...params) ?? null;
export const all = (sql, ...params) => db.prepare(sql).all(...params);
export const run = (sql, ...params) => db.prepare(sql).run(...params);

export function parseJson(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

export const toJson = (value) => JSON.stringify(value ?? null);

/** Settings helpers (key/value JSON store). */
export function getSetting(key, fallback = null) {
  const row = one("SELECT value_json FROM settings WHERE key = ?", key);
  return row ? parseJson(row.value_json, fallback) : fallback;
}
export function setSetting(key, value) {
  run(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?,?,?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    key, toJson(value), nowIso(),
  );
}

/** Deterministic, URL-safe id generator (matches the original id style). */
export function makeId(prefix, bytes = 5) {
  const hex = crypto.randomBytes(bytes).toString("hex");
  return `${prefix}_${hex}`;
}

export function audit({ actorType, actorId = null, action, entity = null, entityId = null, detail = null, ip = null }) {
  run(
    `INSERT INTO audit_log (at, actor_type, actor_id, action, entity, entity_id, detail_json, ip)
     VALUES (?,?,?,?,?,?,?,?)`,
    nowIso(), actorType, actorId, action, entity, entityId, detail ? toJson(detail) : null, ip,
  );
}
