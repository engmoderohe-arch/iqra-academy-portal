/**
 * Safe online database backup: uses SQLite's own backup-compatible checkpoint
 * (`VACUUM INTO`) so the copy is consistent even while the app is running.
 *
 * The DB alone is NOT a complete backup: certificate images and uploaded files
 * live on disk (`<DATA_DIR>/cert-images`, `<DATA_DIR>/uploads`). This script
 * therefore also bundles those asset directories next to the DB copy and records
 * their per-file sha256 in the meta file, so a restore can prove the files are
 * intact (see scripts/restore.mjs --assets).
 *
 * Usage: node scripts/backup.mjs [out-dir] [--no-assets]
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { db, DB_PATH, DATA_DIR } from "../server/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

const args = process.argv.slice(2);
const skipAssets = args.includes("--no-assets");
const outDir = args.find((a) => !a.startsWith("--")) || path.join(DATA_DIR, "backups");
fs.mkdirSync(outDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = path.join(outDir, `iqra-${stamp}.db`);

db.prepare("VACUUM INTO ?").run(target);

const size = fs.statSync(target).size;

// ── asset bundle (certificate images + uploads), verified file-by-file ───────
const ASSET_DIRS = ["cert-images", "uploads", "branding"];
const assetBundle = skipAssets ? null : path.join(outDir, `iqra-assets-${stamp}`);
const assets = [];
if (assetBundle) {
  fs.mkdirSync(assetBundle, { recursive: true });
  for (const dirName of ASSET_DIRS) {
    const srcDir = path.join(DATA_DIR, dirName);
    if (!fs.existsSync(srcDir)) continue;
    for (const f of fs.readdirSync(srcDir)) {
      const from = path.join(srcDir, f);
      if (!fs.statSync(from).isFile()) continue;
      const to = path.join(assetBundle, dirName, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      const buf = fs.readFileSync(to);
      assets.push({ dir: dirName, file: f, bytes: buf.length, sha256: sha256(buf) });
    }
  }
}

fs.writeFileSync(
  path.join(outDir, `iqra-${stamp}.meta.json`),
  JSON.stringify(
    {
      source: DB_PATH,
      target,
      createdAt: new Date().toISOString(),
      bytes: size,
      sha256: sha256(fs.readFileSync(target)),
      projectRoot: ROOT,
      assetBundle,
      assets,
      assetFiles: assets.length,
    },
    null,
    2,
  ),
  "utf8",
);

console.log("─".repeat(60));
console.log("✓ نسخة احتياطية آمنة (VACUUM INTO):", target, `(${(size / 1024).toFixed(1)} KB)`);
if (assetBundle) console.log(`✓ أصول الشهادات والمرفقات: ${assets.length} ملف → ${assetBundle}`);
else console.log("… تم تخطّي أصول الشهادات (--no-assets)");
console.log("─".repeat(60));
