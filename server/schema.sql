-- ============================================================================
-- IQRA Educational Academy — Attendance & Sessions Portal
-- Database schema (SQLite via Node's built-in node:sqlite — zero native deps)
--
-- Design notes:
--  * The original hosted service (Tab.bot) exposed a document/aggregate store:
--    one "teacher" aggregate embedding students, hifz, session cards, logs and
--    settlements. This schema NORMALISES that aggregate so runtime data can be
--    integrity-checked, while the API layer reassembles the exact original JSON
--    shapes so the recovered frontend works byte-identically.
--  * All dates are stored as ISO-8601 'YYYY-MM-DD'. Timestamps are ISO-8601 UTC
--    strings, and the "…Amman" columns store the pre-formatted Asia/Amman label
--    exactly as the original API returned it (Arabic-Indic digits, Amman clock).
-- ============================================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ── Migration bookkeeping ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL,
  applied_at  TEXT    NOT NULL
);

-- ── Generic key/value settings (site token, contacts, feature switches) ─────
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- ── Administration accounts (username + password + extra PIN) ───────────────
CREATE TABLE IF NOT EXISTS admin_users (
  id              TEXT PRIMARY KEY,
  username        TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,          -- scrypt
  password_salt   TEXT NOT NULL,
  pin_hash        TEXT NOT NULL,          -- scrypt (the 3rd factor)
  pin_salt        TEXT NOT NULL,
  display_name    TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'admin',   -- admin | superadmin
  active          INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- ── Admin login sessions (X-Admin-Session header) ───────────────────────────
CREATE TABLE IF NOT EXISTS admin_sessions (
  token       TEXT PRIMARY KEY,
  admin_id    TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked     INTEGER NOT NULL DEFAULT 0,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);

-- ── Teachers (male & female) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS teachers (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  gender                TEXT NOT NULL CHECK (gender IN ('male','female')),
  phone                 TEXT NOT NULL DEFAULT '',
  cliq                  TEXT NOT NULL DEFAULT '',
  access_token          TEXT NOT NULL UNIQUE,     -- the ?t= private link token
  pin_hash              TEXT,                     -- scrypt; NULL until the teacher sets one
  pin_salt              TEXT,
  -- The original admin UI displays each teacher's PIN (see app.js:10683
  -- `.admin-pin-chip`). To preserve that user-facing behaviour WITHOUT storing
  -- plaintext, the PIN is kept AES-256-GCM encrypted and decrypted only for the
  -- authenticated admin response. Verification still uses the scrypt hash above.
  pin_enc               TEXT,
  pin_is_set            INTEGER NOT NULL DEFAULT 0,
  pin_locked            INTEGER NOT NULL DEFAULT 0,
  pin_failed_attempts   INTEGER NOT NULL DEFAULT 0,
  general_note          TEXT NOT NULL DEFAULT '',
  -- JSON blob the original stored when an admin "resolved" a teacher's general
  -- note (e.g. {"date","deductionJd","text"}); present in the export for 1 teacher.
  general_note_resolved TEXT,
  -- The most recent payroll notice shown to the teacher (JSON); 105 in the export.
  last_settlement_notice TEXT,
  payout_ready          INTEGER NOT NULL DEFAULT 0,
  payout_ready_at       TEXT,
  payout_ready_at_amman TEXT,
  payout_ready_snapshot TEXT,                     -- JSON array
  intake_json           TEXT,                     -- JSON object (normalised client shape)
  last_visited_at       TEXT,
  last_visited_at_amman TEXT,
  last_updated_at       TEXT,
  last_updated_at_amman TEXT,
  last_saved_at_amman   TEXT,
  last_saved_by         TEXT,
  last_paid_date        TEXT,
  last_paid_month       TEXT,
  last_paid_sessions    INTEGER NOT NULL DEFAULT 0,
  last_paid_jod         REAL NOT NULL DEFAULT 0,
  kpi_json              TEXT,
  zeroed_stopped_at     TEXT,
  archived              INTEGER NOT NULL DEFAULT 0,
  archived_at           TEXT,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_teachers_gender ON teachers(gender);
CREATE INDEX IF NOT EXISTS idx_teachers_phone  ON teachers(phone);
CREATE INDEX IF NOT EXISTS idx_teachers_token  ON teachers(access_token);
CREATE INDEX IF NOT EXISTS idx_teachers_archived ON teachers(archived);

-- ── Students (belong to exactly one teacher) ────────────────────────────────
CREATE TABLE IF NOT EXISTS students (
  id                       TEXT PRIMARY KEY,
  teacher_id               TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  name                     TEXT NOT NULL,
  schedule                 TEXT NOT NULL DEFAULT '',      -- SCHEDULES enum
  session_type             TEXT NOT NULL DEFAULT 'قرآن ٣٠ دقيقة',
  custom_rate              REAL,
  custom_cycle             INTEGER,
  paid                     REAL NOT NULL DEFAULT 0,
  unpaid                   REAL NOT NULL DEFAULT 0,
  status                   TEXT NOT NULL DEFAULT 'active', -- active | transferred | stopped
  subscription_status      TEXT NOT NULL DEFAULT 'نشط',    -- SUB_STATUSES enum
  note                     TEXT NOT NULL DEFAULT '',
  parent_phone             TEXT NOT NULL DEFAULT '',
  last_session_date        TEXT,
  last_session_added_at    TEXT,
  last_session_added_at_amman TEXT,
  -- Explicit "stopped" flag stored separately from `status`/`subscription_status`
  -- in the original aggregate (present on 10 students in the export).
  is_stopped               INTEGER NOT NULL DEFAULT 0,
  -- The student's previous stop note, preserved across reactivation (8 in export).
  prev_stopped_note        TEXT NOT NULL DEFAULT '',
  zeroed_stopped_at        TEXT,
  archived                 INTEGER NOT NULL DEFAULT 0,
  archived_at              TEXT,
  sort_order               INTEGER NOT NULL DEFAULT 0,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_students_teacher ON students(teacher_id);
CREATE INDEX IF NOT EXISTS idx_students_status  ON students(status);

-- ── Hifz (Quran memorisation) tracking — 1:1 with a student/teacher pair ────
CREATE TABLE IF NOT EXISTS student_hifz (
  student_id              TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  teacher_id              TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  track                   TEXT NOT NULL DEFAULT '',
  current_spot            TEXT NOT NULL DEFAULT '',
  completed_juz_json      TEXT NOT NULL DEFAULT '[]',
  completed_surahs_json   TEXT NOT NULL DEFAULT '{}',
  traits_json             TEXT NOT NULL DEFAULT '[]',
  milestones_json         TEXT NOT NULL DEFAULT '[]',
  notes                   TEXT NOT NULL DEFAULT '',
  updated_at              TEXT,
  last_report_sent_at     TEXT,
  report_count            INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_hifz_teacher ON student_hifz(teacher_id);

-- ── Session attendance log (one row per counted session on a date) ──────────
-- A student may legitimately have more than one session on the same day, so
-- (student_id, date) is deliberately NOT unique; the row count is the truth.
CREATE TABLE IF NOT EXISTS session_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  teacher_id    TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  date          TEXT NOT NULL,                 -- YYYY-MM-DD (Amman calendar day)
  created_at    TEXT NOT NULL,
  created_at_amman TEXT,
  source        TEXT NOT NULL DEFAULT 'teacher'
);
CREATE INDEX IF NOT EXISTS idx_logs_student_date ON session_logs(student_id, date);
CREATE INDEX IF NOT EXISTS idx_logs_teacher_date ON session_logs(teacher_id, date);

-- ── Session cards (per-session achievements / homework record) ──────────────
CREATE TABLE IF NOT EXISTS session_cards (
  id                        TEXT PRIMARY KEY,
  student_id                TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  teacher_id                TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  date                      TEXT NOT NULL,
  created_at                TEXT,
  created_at_amman          TEXT,
  teacher_name              TEXT,
  rating                    TEXT,
  achievements_json         TEXT NOT NULL DEFAULT '[]',
  review_achievements_json  TEXT NOT NULL DEFAULT '[]',
  new_hifz_json             TEXT NOT NULL DEFAULT '[]',
  homework_items_json       TEXT NOT NULL DEFAULT '[]',
  homework_text             TEXT NOT NULL DEFAULT '',
  notes                     TEXT NOT NULL DEFAULT '',
  activities_json           TEXT NOT NULL DEFAULT '[]',
  tajweed_json              TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_scards_student ON session_cards(student_id, date);

-- ── Certificates (images / PDFs issued to students) ─────────────────────────
CREATE TABLE IF NOT EXISTS certificates (
  id            TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  teacher_id    TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  title         TEXT NOT NULL DEFAULT '',
  image_url     TEXT NOT NULL DEFAULT '',
  pdf_url       TEXT,
  pdf_dl_url    TEXT,
  meta_json     TEXT NOT NULL DEFAULT '{}',
  issued_at     TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_certs_student ON certificates(student_id);

-- ── Payroll settlements ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS settlements (
  id                TEXT PRIMARY KEY,
  teacher_id        TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL DEFAULT 'standard', -- standard | special_prepay | director
  date              TEXT NOT NULL,
  time              TEXT NOT NULL DEFAULT '',
  settled_sessions  INTEGER NOT NULL DEFAULT 0,
  gross_jod         REAL NOT NULL DEFAULT 0,
  deduction_jd      REAL NOT NULL DEFAULT 0,
  deduction_note    TEXT NOT NULL DEFAULT '',
  total_jod         REAL NOT NULL DEFAULT 0,
  cliq              TEXT NOT NULL DEFAULT '',
  removed_stopped_json TEXT NOT NULL DEFAULT '[]',
  -- The ORIGINAL stored, for a minority of settlements, the exact pre-accounting
  -- student rows as a `preSnapshot` array inside the settlement itself (23/108 in
  -- the official export). That is IMMUTABLE HISTORY: preserved verbatim here so a
  -- backup → restore round-trip cannot silently drop it. NULL means the original
  -- stored no snapshot for this settlement (the frontend then reconstructs the
  -- pre-accounting sheet arithmetically, and must NOT present it as stored data).
  pre_snapshot_json TEXT,
  note              TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL,
  created_at_amman  TEXT
);
CREATE INDEX IF NOT EXISTS idx_settle_teacher ON settlements(teacher_id, date);

CREATE TABLE IF NOT EXISTS settlement_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_id TEXT NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
  student_id    TEXT,
  name          TEXT NOT NULL DEFAULT '',
  schedule      TEXT NOT NULL DEFAULT '',
  sessions      INTEGER NOT NULL DEFAULT 0,
  rate          REAL NOT NULL DEFAULT 0,
  jd            REAL NOT NULL DEFAULT 0,
  sort_order    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_settle_items ON settlement_items(settlement_id);

-- ── Student transfers between teachers ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS transfers (
  id                    TEXT PRIMARY KEY,
  date                  TEXT NOT NULL,
  time                  TEXT NOT NULL DEFAULT '',
  created_at            TEXT NOT NULL,
  student_name          TEXT NOT NULL DEFAULT '',
  schedule              TEXT NOT NULL DEFAULT '',
  from_teacher_id       TEXT,
  from_teacher_name     TEXT,
  old_student_id        TEXT,
  to_teacher_id         TEXT,
  to_teacher_name       TEXT,
  new_student_id        TEXT,
  owed_unpaid_to_old    REAL NOT NULL DEFAULT 0,
  keep_old_record       INTEGER NOT NULL DEFAULT 0,
  carry_account         INTEGER NOT NULL DEFAULT 0,
  financial_note        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_transfers_date ON transfers(date);

-- ── Soft-delete recycle bin (90-day retention) ──────────────────────────────
CREATE TABLE IF NOT EXISTS trash (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,          -- teacher | student | certificate | session_card
  label         TEXT NOT NULL DEFAULT '',
  payload_json  TEXT NOT NULL,          -- full snapshot needed to restore
  by_who        TEXT NOT NULL DEFAULT '',
  at            TEXT NOT NULL,
  at_amman      TEXT,
  restored_at   TEXT,
  purged_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_trash_kind ON trash(kind);

-- ── Teacher audit flags (the source of the admin «التنبيهات» board) ─────────
-- The original kept an array on each teacher (t.auditFlags) with one entry per
-- automatic audit event (reactivated / tamper / extra / note / inactive / slow).
-- Fields mirror that array exactly (id, kind, studentName, label, detail, at…).
CREATE TABLE IF NOT EXISTS audit_flags (
  id           TEXT PRIMARY KEY,
  teacher_id   TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL DEFAULT '',
  student_id   TEXT,
  student_name TEXT NOT NULL DEFAULT '',
  label        TEXT NOT NULL DEFAULT '',
  detail       TEXT NOT NULL DEFAULT '',
  at           TEXT NOT NULL DEFAULT '',
  at_amman     TEXT NOT NULL DEFAULT '',
  sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_auditflags_teacher ON audit_flags(teacher_id);

-- ── Alert resolutions (anonymised: only the resolution is persisted) ────────
CREATE TABLE IF NOT EXISTS alert_resolutions (
  id           TEXT PRIMARY KEY,
  alert_key    TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL DEFAULT '',
  teacher_id   TEXT,
  flag_id      TEXT,
  student_id   TEXT,
  resolved_at  TEXT NOT NULL,
  resolved_by  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_alertres_teacher ON alert_resolutions(teacher_id);

-- ── Public shareable statement snapshots (?snap=<id>) ───────────────────────
CREATE TABLE IF NOT EXISTS snapshots (
  id            TEXT PRIMARY KEY,
  payload_json  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  expires_at    TEXT,
  created_by    TEXT NOT NULL DEFAULT '',
  revoked       INTEGER NOT NULL DEFAULT 0
);

-- ── Hosted generated files (report/certificate PDFs) ────────────────────────
CREATE TABLE IF NOT EXISTS hosted_files (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,            -- report | cert
  filename     TEXT NOT NULL,
  mime_type    TEXT NOT NULL,
  bytes        INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

-- ── Admin PWA/branding version counter (drives /api/version auto-update) ───
CREATE TABLE IF NOT EXISTS app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ── Audit log (no secrets, no raw passwords) ────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  actor_type  TEXT NOT NULL,            -- admin | teacher | public | system
  actor_id    TEXT,
  action      TEXT NOT NULL,
  entity      TEXT,
  entity_id   TEXT,
  detail_json TEXT,
  ip          TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);
