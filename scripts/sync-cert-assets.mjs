/**
 * Sync certificate IMAGE assets into an environment's cert-images directory.
 *
 * Certificate images are NOT part of the JSON backup — the original renders and
 * serves them server-side. They are recovered once (read-only, authorized) into a
 * canonical PRIVATE store, and every environment is populated from it so that a
 * certificate never again migrates with metadata but no image.
 *
 *   node scripts/sync-cert-assets.mjs [--source DIR] [--data DIR] [--all] [--quiet]
 *
 *   --source  directory holding <id>.<png|jpg|webp> (default:
 *             recovery/data-private/cert-images, or env CERT_SOURCE_DIR)
 *   --data    target DATA_DIR (default: env DATA_DIR, else app/data)
 *   --all     copy every file in the source, not only ids present in the DB
 *
 * The canonical store's manifest.json (when present) is used to verify sha256.
 * Never writes outside <DATA_DIR>/cert-images.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(APP, "..");

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const ALL = args.includes("--all");
const QUIET = args.includes("--quiet");

const SOURCE = path.resolve(opt("--source", process.env.CERT_SOURCE_DIR || path.join(ROOT, "recovery", "data-private", "cert-images")));
const DATA = path.resolve(opt("--data", process.env.DATA_DIR || path.join(APP, "data")));
const DEST = path.join(DATA, "cert-images");

const IMG_EXT = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

if (!fs.existsSync(SOURCE)) {
  console.error("✗ مصدر صور الشهادات غير موجود:", SOURCE);
  process.exit(1);
}

// ── ids requested ────────────────────────────────────────────────────────────
const dbFile = path.join(DATA, "iqra.db");
let wanted = null; // null = every source file
if (!ALL && fs.existsSync(dbFile)) {
  try {
    const d = new DatabaseSync(dbFile, { readOnly: true });
    wanted = new Set(d.prepare("SELECT id FROM certificates").all().map((r) => r.id));
    d.close();
  } catch { wanted = null; }
}

// ── source inventory ─────────────────────────────────────────────────────────
const manifest = (() => {
  const p = path.join(SOURCE, "manifest.json");
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
})();
const manifestByIsha = new Map();
if (manifest?.manifest) for (const m of manifest.manifest) if (m?.sha256) manifestByIsha.set(m.id, m);

const sourceFiles = fs.readdirSync(SOURCE).filter((f) => IMG_EXT.has(path.extname(f).toLowerCase()));
const idOf = (f) => path.basename(f, path.extname(f));

// remove a stale same-id asset with a different extension (avoid ambiguity)
function clearId(id) {
  if (!fs.existsSync(DEST)) return;
  for (const f of fs.readdirSync(DEST)) {
    if (idOf(f) === id && IMG_EXT.has(path.extname(f).toLowerCase())) fs.rmSync(path.join(DEST, f), { force: true });
  }
}

if (!fs.existsSync(DEST)) fs.mkdirSync(DEST, { recursive: true });

const stats = { copied: 0, verified: 0, missing: [], mismatch: [], hashOk: 0, hashBad: 0, total: 0 };
const wantedList = wanted ? new Set([...sourceFiles.map(idOf).filter((id) => wanted.has(id))]) : new Set(sourceFiles.map(idOf));
stats.total = wantedList.size;

// ids in the DB with no source file → genuinely missing (broken)
if (wanted && !ALL) for (const id of wanted) {
  if (!sourceFiles.some((f) => idOf(f) === id)) stats.missing.push(id);
}

for (const f of sourceFiles) {
  const id = idOf(f);
  if (wanted && !wanted.has(id)) continue;
  const buf = fs.readFileSync(path.join(SOURCE, f));
  clearId(id);
  fs.copyFileSync(path.join(SOURCE, f), path.join(DEST, f));
  stats.copied++;
  const h = sha(buf);
  const mm = manifestByIsha.get(id);
  if (mm) { if (mm.sha256 === h) stats.hashOk++; else stats.hashBad++; if (mm.sha256 !== h) stats.mismatch.push(id); }
}

stats.verified = stats.copied;
if (!QUIET) {
  console.log("─".repeat(60));
  console.log("مزامنة صور الشهادات");
  console.log(`  المصدر: ${path.relative(ROOT, SOURCE)}`);
  console.log(`  الهدف:  ${path.relative(ROOT, DEST)}`);
  console.log(`  نُسخت: ${stats.copied}  ·  تجزئة مطابقة: ${stats.hashOk}${stats.hashBad ? `  ·  مخالفة: ${stats.hashBad}` : ""}`);
  if (stats.missing.length) console.log(`  ✗ شهادات بلا صورة مصدر: ${stats.missing.length} → ${stats.missing.join(", ")}`);
  console.log("─".repeat(60));
}

if (stats.hashBad > 0 || stats.missing.length > 0) process.exit(1);
