/**
 * LOCAL CERTIFICATE RENDERER — academy-owned template, no external service.
 *
 * ⚠️ PROPOSED REPLACEMENT, NOT RECOVERED ORIGINAL BEHAVIOUR.
 * The original application never issued certificates in-app: issuance was done
 * outside the app by the academy principal (الأستاذ مصطفى), and the in-app
 * certificates pane was strictly read-only (its empty state says the certificates
 * are "issued by" him). That external issuance path cannot be reproduced because
 * its input workflow was never observable. The owner has authorised this local,
 * admin-controlled generator as an explicit replacement. See
 * docs/FINAL_EXTERNAL_INDEPENDENCE_AND_CERTIFICATE_ISSUANCE_AR.md.
 *
 * The design plate (`app/public/cert-template/plate.png`, 3200×2262) is derived
 * by `recovery/scripts/build-cert-plate.mjs` from the academy's OWN issued
 * certificates: every static element (watercolour paper, burgundy frame, header
 * calligraphy, blessings, academy seal, medallion, "إدارة الأكاديمية / آلاء
 * الشعيبي" and the authorised signature) is kept pixel-verbatim; only the
 * per-student text boxes are cleared and re-rendered here. Nothing is redrawn or
 * redesigned, and no external/paid/AI service is contacted.
 *
 * Rendering runs in the locally installed headless Chromium (Playwright, an
 * already-present devDependency) with the locally vendored Amiri font inlined
 * into the page — the whole pipeline is offline.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TEMPLATE_DIR = path.join(ROOT, "app", "public", "cert-template");
export const PLATE_PATH = path.join(TEMPLATE_DIR, "plate.png");
export const LAYOUT_PATH = path.join(TEMPLATE_DIR, "layout.json");
const FONT_DIR = path.join(ROOT, "app", "public", "fonts");

/**
 * CERT_02 — the academy template registry. Two authorised master templates are
 * selectable by the admin (female / male): same academy-owned design plate and
 * geometry, distinct accent colour + gender wording per template. A template is
 * defined by a layout file, so the owner can drop in an approved male artwork by
 * replacing `plate.png` / `layout-male.json` without a code change.
 *
 * ⚠️ The FEMALE accent (`#A02D5F`) is the recovered original. The MALE accent
 * (`#1C3F6E`) is a PROPOSED value pending the owner's approval of the academy's
 * approved male palette — it is never presented as verified original behaviour.
 */
export const CERT_TEMPLATES = [
  { id: "female", gender: "female", labelAr: "قالب الطالبات", layout: "layout.json", accent: "#A02D5F", original: true },
  { id: "male", gender: "male", labelAr: "قالب الطلاب", layout: "layout-male.json", accent: "#1C3F6E", original: false },
];
export function resolveTemplate(idOrGender) {
  const key = String(idOrGender || "").toLowerCase();
  return CERT_TEMPLATES.find((t) => t.id === key || t.gender === key) || CERT_TEMPLATES[0];
}
const layoutPathFor = (tpl) => path.join(TEMPLATE_DIR, tpl.layout);

// Amiri 700 — the naskh face the academy's certificates use. SIL OFL.
const FONT_FILES = [
  "amiri-v30-J7acnpd8CGxBHp2VkaY6zp5yGw.woff2", // arabic
  "amiri-v30-J7acnpd8CGxBHp2VkaYxzp5yGw.woff2", // latin-ext
  "amiri-v30-J7acnpd8CGxBHp2VkaY_zp4.woff2", // latin
];

const CHROMIUM_ARGS = [
  "--force-color-profile=srgb",
  "--font-render-hinting=none",
  "--disable-lcd-text",
  "--hide-scrollbars",
  "--disable-dev-shm-usage",
  "--no-sandbox",
];

/**
 * Arabic ordinal names for Juz 1..30 — used to auto-compose a certificate's
 * title/achievement from the administered Juz number (so the admin never designs
 * each certificate by hand). Wording follows the academy's own issued certificates.
 */
const JUZ_ORDINALS = {
  1: "الأول", 2: "الثاني", 3: "الثالث", 4: "الرابع", 5: "الخامس", 6: "السادس", 7: "السابع", 8: "الثامن", 9: "التاسع", 10: "العاشر",
  11: "الحادي عشر", 12: "الثاني عشر", 13: "الثالث عشر", 14: "الرابع عشر", 15: "الخامس عشر", 16: "السادس عشر", 17: "السابع عشر", 18: "الثامن عشر", 19: "التاسع عشر", 20: "العشرين",
  21: "الحادي والعشرين", 22: "الثاني والعشرين", 23: "الثالث والعشرين", 24: "الرابع والعشرين", 25: "الخامس والعشرين", 26: "السادس والعشرين", 27: "السابع والعشرين", 28: "الثامن والعشرين", 29: "التاسع والعشرين", 30: "الثلاثين",
};
const JUZ_NAMES = { 29: "جزء تبارك", 30: "جزء عمّ" };

/** Auto-composed certificate text for a Juz number (1..30), or null when invalid. */
export function juzCertificateText(juz) {
  const j = Number(juz);
  if (!Number.isInteger(j) || j < 1 || j > 30) return null;
  const ord = JUZ_ORDINALS[j];
  const name = JUZ_NAMES[j];
  const suffix = name ? ` (${name})` : "";
  return {
    juz: j,
    title: `شهادة إتمام حفظ الجزء ${ord}${suffix}`,
    achievement: `إتمام حفظ الجزء ${ord}${suffix} من القرآن الكريم بإتقان وتميّز`,
  };
}

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const resourceCache = new Map();
function resources(tpl = CERT_TEMPLATES[0]) {
  const key = tpl.id || "female";
  if (resourceCache.has(key)) return resourceCache.get(key);
  const layout = JSON.parse(fs.readFileSync(layoutPathFor(tpl), "utf8"));
  const plateB64 = fs.readFileSync(PLATE_PATH).toString("base64");
  const faces = FONT_FILES.map((f) =>
    `@font-face{font-family:'Amiri';font-style:normal;font-weight:700;font-display:block;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(FONT_DIR, f)).toString("base64")}) format('woff2');}`).join("\n");
  const r = { layout, plateB64, faces };
  resourceCache.set(key, r);
  return r;
}

/**
 * Builds the certificate HTML from the plate + the per-student text fields.
 * Text is drawn as SVG `<text>` with `text-anchor:middle` and
 * `dominant-baseline:middle`: the ink is centred on the calibrated anchor, so a
 * longer/shorter value (e.g. a long achievement) stays optically centred instead
 * of drifting, and an auto-shrink never shifts the line off its band.
 */
export function buildCertHtml(values, layoutOverride = null, { plate = true, template = null, branding = null } = {}) {
  const tpl = resolveTemplate(template || values.certTemplate || values.studentGender);
  const resource = resources(tpl);
  const layout = layoutOverride || resource.layout;
  const W = layout.base.width, H = layout.base.height;

  // CLIENT_07 — optional owner branding overlay (applied to NEW certificates only).
  // An empty/absent overlay leaves the rendering byte-identical to before.
  const accent = branding && branding.accent ? branding.accent : null;
  const fields = {};
  for (const [key, f] of Object.entries(layout.fields)) {
    fields[key] = accent && (key === "name" || key === "teacherLabel") ? { ...f, color: accent } : f;
  }
  const plateB64 = branding && branding.platePath
    ? fs.readFileSync(branding.platePath).toString("base64")
    : resource.plateB64;

  const studentWord = values.studentGender === "male" ? "للطالب" : "للطالبة";
  const teacherWord = values.teacherGender === "male" ? "المعلم" : "المعلمة";
  const text = {
    genderSentence: `تبارك أكاديمية اقرأ التعليمية ${studentWord}`,
    name: values.studentName || "",
    achievement: values.achievement || "",
    teacherLabel: teacherWord,
    teacherName: values.teacherName || "",
  };

  const fieldHtml = Object.entries(fields).map(([key, f]) => {
    const max = f.maxWidth ? ` data-max="${f.maxWidth}"` : "";
    return `<text class="f" data-field="${key}"${max} x="${f.x}" y="${f.y}" font-size="${f.fontSize}" fill="${f.color}">${esc(text[key])}</text>`;
  }).join("\n");
  // Optional owner wording — header band (top) + signature band (bottom). Only
  // drawn when the owner set them, so the default plate is untouched.
  const extraHtml = [];
  if (branding && branding.headerText) {
    extraHtml.push(`<text class="f" data-field="headerText" data-max="${Math.round(W * 0.7)}" x="${Math.round(W / 2)}" y="${branding.headerY || 560}" font-size="${branding.headerSize || 70}" fill="${accent || "#2D3237"}">${esc(branding.headerText)}</text>`);
  }
  if (branding && branding.signatureText) {
    extraHtml.push(`<text class="f" data-field="signatureText" data-max="900" x="507" y="${branding.signatureY || 2135}" font-size="${branding.signatureSize || 44}" fill="${accent || "#2D3237"}">${esc(branding.signatureText)}</text>`);
  }

  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>
${resource.faces}
html,body{margin:0;padding:0;width:${W}px;height:${H}px;overflow:hidden;background:#fff;}
.plate{position:absolute;inset:0;width:${W}px;height:${H}px;background-image:url(data:image/png;base64,${plateB64});background-size:${W}px ${H}px;background-repeat:no-repeat;}
svg{position:absolute;inset:0;}
.f{font-family:'Amiri',serif;font-weight:700;text-anchor:middle;dominant-baseline:middle;direction:rtl;}
</style></head><body>${plate ? '<div class="plate"></div>' : ""}
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
${fieldHtml}
${extraHtml.join("\n")}
</svg>
</body></html>`;
}

/**
 * Deterministic shrink-to-fit: a value longer than its field allows is scaled
 * down (never up) so it cannot overflow the certificate frame. Must run AFTER
 * the Amiri font has loaded, otherwise the measured advance width is wrong.
 */
export const FIT_TEXT_JS = `() => {
  for (const el of document.querySelectorAll("text.f")) {
    const max = Number(el.dataset.max || 0);
    if (!max) continue;
    const w = el.getComputedTextLength();
    if (w > max) el.setAttribute("font-size", String(Number(el.getAttribute("font-size")) * max / w));
  }
}`;

let browserPromise = null;
async function getBrowser() {
  if (!browserPromise) {
    const { chromium } = await import("playwright");
    browserPromise = chromium.launch({ headless: true, args: CHROMIUM_ARGS });
  }
  return browserPromise;
}

export async function closeRenderer() {
  if (!browserPromise) return;
  try { (await browserPromise).close(); } catch {}
  browserPromise = null;
}

/** Renders the page once and returns both the lossless PNG and a high-quality JPEG. */
async function renderPage(html, { width, height }, { fit = true } = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  try {
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    if (fit) await page.evaluate(FIT_TEXT_JS);
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height } });
    const jpeg = await page.screenshot({ type: "jpeg", quality: 92, clip: { x: 0, y: 0, width, height } });
    return { png, jpeg };
  } finally {
    await page.close();
  }
}

/**
 * Minimal single-page A4-landscape PDF embedding a JPEG full-bleed — byte-for-byte
 * the same structure the app's own client-side `buildPdfFromJpegs` produces, so
 * an issued certificate's PDF is identical in geometry to the on-demand one.
 */
export function pdfFromJpeg(jpegBytes, widthPx, heightPx, landscape = true) {
  const chunks = []; let offset = 0;
  const enc = new TextEncoder();
  const pushStr = (s) => { const b = enc.encode(s); chunks.push(b); offset += b.length; };
  const pushBytes = (b) => { chunks.push(b); offset += b.length; };
  const W = landscape ? 841.89 : 595.28, H = landscape ? 595.28 : 841.89;

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");
  const offsets = [];
  offsets[1] = offset; pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  offsets[2] = offset; pushStr("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  offsets[3] = offset; pushStr(`3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`);
  offsets[4] = offset;
  pushStr(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
  pushBytes(jpegBytes); pushStr("\nendstream\nendobj\n");
  const stream = enc.encode(`q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ\n`);
  offsets[5] = offset; pushStr(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n`); pushBytes(stream); pushStr("endstream\nendobj\n");

  const xref = offset;
  pushStr(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) pushStr(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);

  const out = Buffer.alloc(offset);
  let pos = 0;
  for (const ch of chunks) { Buffer.from(ch).copy(out, pos); pos += ch.length; }
  return out;
}

/**
 * Renders one certificate.
 * @returns {Promise<{png:Buffer, jpeg:Buffer, pdf:Buffer, width:number, height:number}>}
 */
export async function renderCertificate(values, layoutOverride = null, opts = {}) {
  const tpl = resolveTemplate(opts.template || values.certTemplate || values.studentGender);
  const layout = layoutOverride || resources(tpl).layout;
  const { width, height } = layout.base;
  const { png, jpeg } = await renderPage(buildCertHtml(values, layout, { template: tpl, branding: opts.branding || null }), { width, height });
  const pdf = pdfFromJpeg(jpeg, width, height, width >= height);
  return { png, jpeg, pdf, width, height, templateId: tpl.id };
}

/** True when the local renderer can run (plate + layout + Chromium present). */
export async function rendererReady(templateId) {
  const tpl = resolveTemplate(templateId);
  if (!fs.existsSync(PLATE_PATH) || !fs.existsSync(layoutPathFor(tpl))) return false;
  try { await getBrowser(); return true; } catch { return false; }
}
