/**
 * Unit tests for production configuration validation.
 *
 * Production startup MUST reject missing / weak / placeholder security secrets;
 * non-production may boot with an empty environment (warnings only).
 * Self-contained: scratch DB dir + SKIP_AUTOSTART before importing the server.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "iqra-cfg-"));
process.env.DATA_DIR = TMP;
process.env.DB_PATH = path.join(TMP, "cfg.db");
process.env.SKIP_AUTOSTART = "1";

const { validateConfig } = await import("../../server/index.js");

const strongSecret = crypto.randomBytes(48).toString("base64url");
const strongToken = "adm_" + crypto.randomBytes(16).toString("hex");

test("production rejects a completely empty configuration", () => {
  const p = validateConfig({ NODE_ENV: "production" });
  assert.ok(p.length >= 2);
});

test("production rejects a placeholder session secret", () => {
  const p = validateConfig({ NODE_ENV: "production", SESSION_SECRET: "CHANGE_ME_session_secret", ADMIN_SITE_TOKEN: strongToken });
  assert.ok(p.some((x) => /placeholder/i.test(x)));
});

test("production rejects a short session secret", () => {
  const p = validateConfig({ NODE_ENV: "production", SESSION_SECRET: "short", ADMIN_SITE_TOKEN: strongToken });
  assert.ok(p.some((x) => /shorter than 32/i.test(x)));
});

test("production rejects a short admin site token", () => {
  const p = validateConfig({ NODE_ENV: "production", SESSION_SECRET: strongSecret, ADMIN_SITE_TOKEN: "adm_short" });
  assert.ok(p.some((x) => /ADMIN_SITE_TOKEN is shorter/i.test(x)));
});

test("production ACCEPTS a strong configuration", () => {
  const p = validateConfig({ NODE_ENV: "production", SESSION_SECRET: strongSecret, ADMIN_SITE_TOKEN: strongToken });
  assert.equal(p.length, 0);
});

test("non-production boots with an empty environment (warnings only, no problems returned)", () => {
  const p = validateConfig({ NODE_ENV: "development" });
  assert.equal(p.length, 0);
});
