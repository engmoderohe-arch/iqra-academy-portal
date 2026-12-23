/**
 * CLIENT_02 — live change notifications for the admin dashboard.
 *
 * A single unref'd server-side watcher polls a cheap DB fingerprint every couple
 * of seconds and emits a `change` event whenever any figure the dashboard relies
 * on moves (session logs, settlements, roster). Connected admin tabs receive it
 * over Server-Sent Events, so a teacher registering a session updates the admin
 * statistics without a manual refresh — and without polling from the browser.
 *
 * The fingerprint is a hash of a few COUNT/MAX values, so the watch costs one
 * indexed aggregate query and never trusts a denormalised counter.
 */
import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import { one } from "./db.js";
import { todayIso } from "./logic.js";

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function dataFingerprint() {
  const r = one(`SELECT
      (SELECT COUNT(*) FROM session_logs) AS logs,
      (SELECT COALESCE(MAX(id),0) FROM session_logs) AS maxLog,
      (SELECT COUNT(*) FROM settlements) AS settlements,
      (SELECT COUNT(*) FROM settlement_items) AS items,
      (SELECT COUNT(*) FROM students) AS students,
      (SELECT COUNT(*) FROM teachers) AS teachers,
      (SELECT COALESCE(MAX(last_updated_at),'') FROM teachers) AS teacherTouch,
      (SELECT COALESCE(SUM(LENGTH(COALESCE(intake_json,''))),0) FROM teachers) AS intakeLen,
      (SELECT COALESCE(MAX(updated_at),'') FROM students) AS studentTouch,
      (SELECT COALESCE(MAX(updated_at),'') FROM teachers) AS rosterTouch,
      (SELECT COUNT(*) FROM audit_flags) AS flags,
      (SELECT COUNT(*) FROM alert_resolutions) AS resolutions,
      (SELECT COUNT(*) FROM certificates) AS certificates,
      (SELECT COUNT(*) FROM transfers) AS transfers,
      (SELECT COALESCE(MAX(updated_at),'') FROM student_hifz) AS hifzTouch`);
  const s = JSON.stringify([todayIso(), r]);
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
}

let current = null;
let watcher = null;
let fingerprint = null;
const bootId = crypto.randomBytes(8).toString("hex");
let revision = 0;

function publish(fp) {
  fingerprint = fp;
  current = `${bootId}-${++revision}-${fp}`;
  bus.emit("change", current);
}

/** Idempotent: starts the shared watcher once per process. */
export function startWatcher(intervalMs = 2000) {
  if (watcher) return;
  try { publish(dataFingerprint()); } catch { current = null; }
  watcher = setInterval(() => {
    try {
      const fp = dataFingerprint();
      if (fp !== fingerprint) publish(fp);
    } catch { /* DB busy — try again on the next tick */ }
  }, intervalMs);
  if (watcher.unref) watcher.unref();
}

export function currentVersion() {
  if (current == null) { try { publish(dataFingerprint()); } catch { /* noop */ } }
  return current;
}

/** Broadcast immediately after a write, so the change is seen without waiting. */
export function notifyChange() {
  try { publish(dataFingerprint()); } catch { /* noop */ }
}

export function subscribe(fn) {
  bus.on("change", fn);
  return () => bus.off("change", fn);
}
