/**
 * CLIENT_07 — Owner self-service platform configuration.
 *
 * The academy owner asked for independence after delivery: routine visual,
 * organisational, content and configurable *business* settings must be editable
 * from a clear administration interface — without a developer, and without ever
 * exposing an unrestricted website-builder, SQL console or source editor.
 *
 * Design (reuses the EXISTING generic `settings` key/value store — no new
 * configuration table, no change to any operational or financial table):
 *
 *   • settings.ui_config          → the validated current configuration object.
 *   • settings.ui_config_history  → a capped, append-only version list used for
 *                                   "restore a previous configuration".
 *   • audit_log                   → the authoritative who/what/when trail for
 *                                   every configuration change (no secrets).
 *
 * Every category is schema-driven and validated server-side: the browser can
 * only ever send a *known* field with a *valid* value taken from a fixed set of
 * stable ids (widgets / menu tabs / templates / fonts). Unknown widgets, unknown
 * menu ids, off-list fonts, malformed colours, out-of-range numbers and oversized
 * text are rejected at the API boundary. Configuration is applied atomically.
 *
 * IMPORTANT: nothing here can touch operational or financial history. Restoring
 * a configuration never rolls back students, sessions, settlements, certificates
 * or parent cards — those live in their own tables and are never read/written
 * here. The lesson catalogue + financial exceptions stay owned by CLIENT_05/06
 * (`logic.js` / `lesson_catalog`); this module only *links* to them.
 */
import { getSetting, setSetting, tx, nowIso, toJson, audit } from "./db.js";
import { KPI_WEIGHTS, KPI_WEIGHTS_VER } from "./kpi.js";

export const UI_CONFIG_KEY = "ui_config";
export const UI_HISTORY_KEY = "ui_config_history";
export const UI_CONFIG_SCHEMA_VERSION = 1;
const HISTORY_MAX = 40;

// ── Fixed, predefined component catalogues (stable ids — never free-form) ────

/**
 * The dashboard widgets the owner may reorder / hide. Each id maps to a real
 * widget already rendered in the admin dashboard (`renderDashPanel`); hiding one
 * only removes its *tile* — the underlying statistics API and the trusted data
 * source stay live, so no business function is disabled.
 */
export const DASHBOARD_WIDGETS = [
  { id: "sessions-recorded-today", label: "حصص مُسجّلة اليوم (وقت التسجيل)", metric: "sessions-recorded-today", essential: false },
  { id: "sessions-today", label: "حصص اليوم (تاريخ وقوع الحصة)", metric: "sessions-today", essential: false },
  { id: "teachers-recording-today", label: "معلمون سجّلوا اليوم", metric: "teachers-recording-today", essential: false },
  { id: "teachers-occurring-today", label: "معلمون عندهم حصص اليوم", metric: "teachers-occurring-today", essential: false },
  { id: "sessions-week", label: "حصص الأسبوع", metric: "sessions-week", essential: false },
  { id: "sessions-month", label: "حصص الشهر", metric: "sessions-month", essential: false },
  { id: "ranking-top-male", label: "أعلى معلم هذا الشهر", metric: "rankings-month", essential: false },
  { id: "ranking-top-female", label: "أعلى معلمة هذا الشهر", metric: "rankings-month", essential: false },
  { id: "outstanding-month", label: "غير محاسَب هذا الشهر", metric: "outstanding-month", essential: true },
  { id: "outstanding-total", label: "إجمالي غير المحاسَب", metric: "outstanding", essential: true },
];
export const DASHBOARD_WIDGET_IDS = DASHBOARD_WIDGETS.map((w) => w.id);

/**
 * The admin navigation tabs the owner may reorder / hide. This is NAVIGATION
 * configuration only — the server enforces every permission independently, so
 * hiding a tab never grants access and never disables a security check. Tabs
 * marked `essential` (the financial/payroll statement surface and the alerts
 * board) cannot be hidden, so a critical area can never be lost by accident.
 */
export const MENU_TABS = [
  { id: "director", label: "جدولي (المدير)", essential: false },
  { id: "male", label: "المعلمون", essential: false },
  { id: "female", label: "المعلمات", essential: false },
  { id: "payroll", label: "المحاسبة الشهرية", essential: true },
  { id: "activity", label: "الإحصائيات والالتزام", essential: false },
  { id: "transfers", label: "التنقلات", essential: false },
  { id: "hifz", label: "الإنجاز والمميزون", essential: false },
  { id: "alerts", label: "التنبيهات", essential: true },
];
export const MENU_TAB_IDS = MENU_TABS.map((t) => t.id);

// Only fonts actually vendored/loaded by the portal are offered, so a chosen
// heading font is guaranteed to render (no silent fallback, no external fetch).
export const SUPPORTED_FONTS = [
  { id: "Tajawal", label: "طجوال (الافتراضي)" },
  { id: "Amiri", label: "أميري (خط النسخ)" },
];

export const CERT_TEMPLATE_IDS = ["female", "male"];
export const CERT_BACKGROUND_MAX = 1; // one approved background per template

export const SETTINGS_CATEGORIES = [
  { id: "branding", label: "الهوية والمظهر", icon: "🎨" },
  { id: "dashboard", label: "الصفحة الرئيسية", icon: "🧩" },
  { id: "menu", label: "القوائم والأقسام", icon: "🧭" },
  { id: "lessons", label: "إعدادات الحصص", icon: "📚" },
  { id: "finance", label: "المحاسبة والمستحقات", icon: "💳" },
  { id: "certificates", label: "الشهادات", icon: "🏅" },
  { id: "parentCard", label: "بطاقة الأهل والإنجازات", icon: "👨‍👩‍👧" },
  { id: "kpi", label: "التقييم والتنبيهات", icon: "⭐" },
  { id: "data", label: "إدارة البيانات", icon: "🗄️" },
];

// ── Defaults (the client-approved appearance — changing nothing keeps today's UI)

const DEFAULT_ACH_CATEGORIES = [
  "حفظ جديد متقن",
  "مراجعة وتثبيت",
  "تجويد وأحكام",
  "تميّز في التلاوة",
  "التزام وانتظام",
  "مشاركة وتشجيع",
];
const DEFAULT_ENCOURAGEMENT = [
  "بارك الله فيك وفتح عليك 🌿",
  "أداء متميّز يستحق الثناء 🌟",
  "واصل هذا الإبداع 🌱",
  "ما شاء الله، تقدّم رائع 💚",
];
const DEFAULT_NOTE_TEMPLATES = [
  "يرجى متابعة المراجعة اليومية في البيت.",
  "الطالب يحتاج إلى تثبيت المحفوظ الجديد أكثر.",
  "تحسّن ملحوظ — استمروا بالتشجيع.",
];
const DEFAULT_PRAYER_TEXT = "اللهم بارك في هذا الجهد واجعله في ميزان حسناتكم.";

export function defaultUiConfig() {
  return {
    schemaVersion: UI_CONFIG_SCHEMA_VERSION,
    branding: {
      academyName: "أكاديمية اقرأ التعليمية",
      shortName: "أكاديمية اقرأ",
      logoAsset: "",
      primaryColor: "#0D4A3A",
      secondaryColor: "#C89B3C",
      accentColor: "#0D4A3A",
      headingFont: "Tajawal",
      welcomeText: "",
    },
    dashboard: {
      order: [...DASHBOARD_WIDGET_IDS],
      hidden: [],
    },
    menu: {
      order: [...MENU_TAB_IDS],
      hidden: [],
    },
    // lessons/finance read-through: the authoritative values live in the CLIENT_05/06
    // keys (lesson_catalog / special_prepay_rate) and are surfaced — never duplicated.
    finance: {
      payoutWindowDays: { male: [27, 28, 29], female: [13, 14, 15] },
      specialPrepayRate: 2,
    },
    certificates: {
      female: { labelAr: "قالب الطالبات", accent: "#A02D5F", headerText: "", signatureText: "", backgroundAsset: "" },
      male: { labelAr: "قالب الطلاب", accent: "#1C3F6E", headerText: "", signatureText: "", backgroundAsset: "" },
    },
    parentCard: {
      achievementCategories: [...DEFAULT_ACH_CATEGORIES],
      encouragementMessages: [...DEFAULT_ENCOURAGEMENT],
      noteTemplates: [...DEFAULT_NOTE_TEMPLATES],
      prayerText: DEFAULT_PRAYER_TEXT,
      showSections: { quran: true, tajweed: true, activities: true, homework: true, notes: true, prayer: true },
    },
    kpi: {
      // The KPI scoring weights are the UNRESOLVED D3 model — shown read-only and
      // versioned (weightsVer). Never editable, never presented as recovered.
      weights: { ...KPI_WEIGHTS },
      weightsVer: KPI_WEIGHTS_VER,
      reminderActiveDays: 2,
      reminderInactiveDays: 7,
      notificationVisibility: "admin", // admin | admin_teacher
    },
  };
}

// ── Colour / contrast helpers ────────────────────────────────────────────────

const HEX = /^#[0-9a-fA-F]{6}$/;
function hexToRgb(hex) {
  const h = String(hex).replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const toHex = (rgb) => "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const mix = (hex, target, ratio) => {
  const a = hexToRgb(hex), b = hexToRgb(target);
  return toHex(a.map((v, i) => v + (b[i] - v) * ratio));
};
const darken = (hex, r) => mix(hex, "#000000", r);
const lighten = (hex, r) => mix(hex, "#FFFFFF", r);

function relLum(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const l1 = relLum(a), l2 = relLum(b);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** The CSS-variable ramp the client swaps in to re-theme the supported surfaces. */
export function brandCssVars(branding) {
  const p = branding.primaryColor, s = branding.secondaryColor, a = branding.accentColor;
  return {
    "--emerald-950": darken(p, 0.55),
    "--emerald-900": darken(p, 0.36),
    "--emerald-800": p,
    "--emerald-700": lighten(p, 0.12),
    "--emerald-600": lighten(p, 0.26),
    "--emerald-100": mix(p, "#FFFFFF", 0.88),
    "--emerald-50": mix(p, "#FFFFFF", 0.94),
    "--gold-700": darken(s, 0.30),
    "--gold-600": darken(s, 0.14),
    "--gold-500": s,
    "--gold-200": mix(s, "#FFFFFF", 0.62),
    "--gold-100": mix(s, "#FFFFFF", 0.86),
    "--brand-accent": a,
  };
}

// ── Validation ───────────────────────────────────────────────────────────────

const cleanText = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);
const asStringList = (v, { maxItems, maxLen }) => {
  if (!Array.isArray(v)) return null;
  const out = [];
  const seen = new Set();
  for (const raw of v) {
    const s = cleanText(raw, maxLen);
    if (!s) continue;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  if (!out.length || out.length > maxItems) return null;
  return out;
};
const asIdPermutation = (v, allowed) => {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const raw of v) { const id = String(raw || ""); if (allowed.includes(id) && !out.includes(id)) out.push(id); }
  for (const id of allowed) if (!out.includes(id)) out.push(id); // append any omitted → full permutation
  return out;
};

/**
 * Validate ONE category's incoming values against the current configuration.
 * @returns {{ ok: true, clean, warnings } | { ok: false, error }}
 */
export function validateCategory(category, values, current) {
  const v = values && typeof values === "object" ? values : {};
  const warnings = [];
  const base = defaultUiConfig();

  if (category === "branding") {
    const academyName = cleanText(v.academyName, 80) || current.branding.academyName;
    const shortName = cleanText(v.shortName, 40) || current.branding.shortName;
    if (academyName.length < 2) return { ok: false, error: "اسم الأكاديمية قصير جداً" };
    const colors = {};
    for (const key of ["primaryColor", "secondaryColor", "accentColor"]) {
      const c = String(v[key] || current.branding[key] || "").trim().toUpperCase();
      if (!HEX.test(c)) return { ok: false, error: "قيمة اللون غير صحيحة (يجب أن تكون بصيغة #RRGGBB)" };
      colors[key] = c;
    }
    // Readability: white text is drawn over the primary surface (the header / primary
    // buttons). Reject a primary that makes white illegible, warn when marginal.
    const whiteContrast = contrastRatio(colors.primaryColor, "#FFFFFF");
    if (whiteContrast < 3.0) return { ok: false, error: `اللون الأساسي فاتح جداً — النص الأبيض عليه غير مقروء (تباين ${whiteContrast}:1، المطلوب ٣:١ على الأقل). اختر لوناً أغمق.` };
    if (whiteContrast < 4.5) warnings.push(`اللون الأساسي تباينه ${whiteContrast}:1 — مقروء لكن يُفضّل لون أغمق لمطابقة معايير الوصول (٤.٥:١).`);
    const headingFont = SUPPORTED_FONTS.some((f) => f.id === String(v.headingFont)) ? String(v.headingFont) : current.branding.headingFont;
    const logoAsset = cleanText(v.logoAsset, 120);
    if (logoAsset && !/^[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(logoAsset)) return { ok: false, error: "ملف الشعار غير صالح" };
    const welcomeText = cleanText(v.welcomeText, 160);
    return {
      ok: true,
      warnings,
      clean: { ...current.branding, academyName, shortName, ...colors, headingFont, logoAsset, welcomeText },
    };
  }

  if (category === "dashboard") {
    const order = asIdPermutation(v.order, DASHBOARD_WIDGET_IDS);
    if (!order) return { ok: false, error: "ترتيب عناصر اللوحة غير صالح" };
    let hidden = Array.isArray(v.hidden) ? v.hidden.map(String).filter((id) => DASHBOARD_WIDGET_IDS.includes(id)) : [];
    // Essential (financial) widgets can never be hidden — safety rail.
    const essential = DASHBOARD_WIDGETS.filter((w) => w.essential).map((w) => w.id);
    hidden = hidden.filter((id) => !essential.includes(id));
    return { ok: true, warnings, clean: { order, hidden: [...new Set(hidden)] } };
  }

  if (category === "menu") {
    const order = asIdPermutation(v.order, MENU_TAB_IDS);
    if (!order) return { ok: false, error: "ترتيب القوائم غير صالح" };
    const essential = MENU_TABS.filter((t) => t.essential).map((t) => t.id);
    const hidden = (Array.isArray(v.hidden) ? v.hidden.map(String).filter((id) => MENU_TAB_IDS.includes(id)) : [])
      .filter((id) => !essential.includes(id));
    if ((Array.isArray(v.hidden) ? v.hidden : []).some((id) => essential.includes(String(id)))) {
      warnings.push("لا يمكن إخفاء «المحاسبة الشهرية» أو «التنبيهات» — قسمان حاسمان للإدارة يبقيان ظاهرين دائماً.");
    }
    return { ok: true, warnings, clean: { order, hidden: [...new Set(hidden)] } };
  }

  if (category === "certificates") {
    const clean = {};
    for (const id of CERT_TEMPLATE_IDS) {
      const cur = current.certificates[id] || base.certificates[id];
      const t = v[id] && typeof v[id] === "object" ? v[id] : {};
      const labelAr = cleanText(t.labelAr ?? cur.labelAr, 60) || cur.labelAr;
      const accent = String(t.accent ?? cur.accent).trim().toUpperCase();
      if (!HEX.test(accent)) return { ok: false, error: `لون قالب ${id === "male" ? "الطلاب" : "الطالبات"} غير صحيح` };
      const headerText = cleanText(t.headerText ?? cur.headerText, 120);
      const signatureText = cleanText(t.signatureText ?? cur.signatureText, 80);
      const backgroundAsset = cleanText(t.backgroundAsset ?? cur.backgroundAsset, 120);
      if (backgroundAsset && !/^[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(backgroundAsset)) return { ok: false, error: "ملف خلفية الشهادة غير صالح" };
      clean[id] = { labelAr, accent, headerText, signatureText, backgroundAsset };
    }
    return { ok: true, warnings, clean };
  }

  if (category === "parentCard") {
    const achievementCategories = asStringList(v.achievementCategories ?? current.parentCard.achievementCategories, { maxItems: 30, maxLen: 60 });
    if (!achievementCategories) return { ok: false, error: "قائمة فئات الإنجاز يجب أن تحوي بين ١ و٣٠ عنصراً (كل عنصر ≤ ٦٠ حرفاً)" };
    const encouragementMessages = asStringList(v.encouragementMessages ?? current.parentCard.encouragementMessages, { maxItems: 30, maxLen: 120 });
    if (!encouragementMessages) return { ok: false, error: "قائمة عبارات التشجيع غير صالحة" };
    const noteTemplates = asStringList(v.noteTemplates ?? current.parentCard.noteTemplates, { maxItems: 30, maxLen: 160 });
    if (!noteTemplates) return { ok: false, error: "قائمة الملاحظات الجاهزة غير صالحة" };
    const prayerText = cleanText(v.prayerText ?? current.parentCard.prayerText, 200);
    const curShown = current.parentCard.showSections || base.parentCard.showSections;
    const showSections = {};
    for (const k of Object.keys(base.parentCard.showSections)) showSections[k] = v.showSections?.[k] === undefined ? curShown[k] !== false : Boolean(v.showSections[k]);
    return { ok: true, warnings, clean: { achievementCategories, encouragementMessages, noteTemplates, prayerText, showSections } };
  }

  if (category === "kpi") {
    const intIn = (val, lo, hi, dflt) => { const n = Number.parseInt(val, 10); return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt; };
    if (v.weights !== undefined) {
      return { ok: false, error: "أوزان تقييم الأداء (KPI) غير قابلة للتعديل — النموذج الأصلي غير مُستردّ بالكامل وغير مُفعَّل." };
    }
    const reminderActiveDays = intIn(v.reminderActiveDays, 0, 30, current.kpi.reminderActiveDays);
    const reminderInactiveDays = intIn(v.reminderInactiveDays, 1, 90, current.kpi.reminderInactiveDays);
    if (reminderInactiveDays <= reminderActiveDays) return { ok: false, error: "حدّ «غير النشط» يجب أن يكون أكبر من حدّ «النشط»" };
    const vis = ["admin", "admin_teacher"].includes(String(v.notificationVisibility)) ? String(v.notificationVisibility) : current.kpi.notificationVisibility;
    return { ok: true, warnings, clean: { weights: { ...KPI_WEIGHTS }, weightsVer: KPI_WEIGHTS_VER, reminderActiveDays, reminderInactiveDays, notificationVisibility: vis } };
  }

  if (category === "lessons") {
    // The lesson catalogue + financial exceptions are owned by CLIENT_05/06 and
    // edited through their own validated endpoint. They are surfaced here (read-
    // through) but deliberately NOT duplicated into ui_config.
    return { ok: false, error: "أنواع الحصص والأسعار تُدار من نافذة «أنواع الحصص والأسعار» المخصّصة (بلا تكرار للإعدادات)" };
  }

  if (category === "data") {
    return { ok: false, error: "عمليات إدارة البيانات (نسخ/استعادة/تصدير الإعدادات) تُنفَّذ مباشرة من أزرارها المخصّصة" };
  }

  if (category === "finance") {
    const windowDays = (arr, dflt) => {
      if (!Array.isArray(arr)) return dflt;
      const out = [...new Set(arr.map((x) => Number.parseInt(x, 10)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 31))].sort((a, b) => a - b);
      return out.length ? out : dflt;
    };
    const payoutWindowDays = {
      male: windowDays(v.payoutWindowDays?.male, current.finance.payoutWindowDays.male),
      female: windowDays(v.payoutWindowDays?.female, current.finance.payoutWindowDays.female),
    };
    const rate = Number(v.specialPrepayRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1000) return { ok: false, error: "أجر الدفع المسبق الخاص غير صحيح" };
    const specialPrepayRate = Math.round(rate * 100) / 100;
    return {
      ok: true,
      warnings: ["تغيير سياسة المحاسبة يؤثر على الكشوف الجديدة فقط — الكشوف المكتملة والمُعتمدة تاريخياً لا تتغيّر."],
      clean: { payoutWindowDays, specialPrepayRate },
    };
  }

  return { ok: false, error: "قسم الإعدادات غير معروف" };
}

// ── Read / normalise ─────────────────────────────────────────────────────────

/** Coerce any stored/imported object into a fully-populated, safe config. */
export function normalizeConfig(raw) {
  const base = defaultUiConfig();
  const src = raw && typeof raw === "object" ? raw : {};
  const out = JSON.parse(JSON.stringify(base));
  for (const cat of Object.keys(base)) {
    if (cat === "schemaVersion") continue;
    const v = src[cat];
    if (v && typeof v === "object") out[cat] = { ...out[cat], ...v };
  }
  // Re-validate the structural categories so an imported file can never inject
  // an unknown widget/tab or a de-synchronised order.
  out.dashboard.order = asIdPermutation(out.dashboard.order, DASHBOARD_WIDGET_IDS);
  out.dashboard.hidden = (Array.isArray(out.dashboard.hidden) ? out.dashboard.hidden : []).filter((id) => DASHBOARD_WIDGET_IDS.includes(id) && !DASHBOARD_WIDGETS.find((w) => w.id === id)?.essential);
  out.menu.order = asIdPermutation(out.menu.order, MENU_TAB_IDS);
  out.menu.hidden = (Array.isArray(out.menu.hidden) ? out.menu.hidden : []).filter((id) => MENU_TAB_IDS.includes(id) && !MENU_TABS.find((t) => t.id === id)?.essential);
  out.kpi.weights = { ...KPI_WEIGHTS };
  out.kpi.weightsVer = KPI_WEIGHTS_VER;
  out.schemaVersion = UI_CONFIG_SCHEMA_VERSION;
  return out;
}

export function getUiConfig() {
  return normalizeConfig(getSetting(UI_CONFIG_KEY, null));
}

export function getConfigHistory() {
  const h = getSetting(UI_HISTORY_KEY, []);
  return Array.isArray(h) ? h : [];
}

function pushHistory(entry) {
  const h = getConfigHistory();
  h.push(entry);
  while (h.length > HISTORY_MAX) h.shift();
  setSetting(UI_HISTORY_KEY, h);
}

let cache = null;
function invalidate() { cache = null; }
/** In-process cached read used by the request path (bypassable). */
export function currentConfig() {
  if (!cache) cache = getUiConfig();
  return cache;
}

// ── Mutations (atomic; always audited; always versioned) ─────────────────────

export function applyCategory(category, values, { actorId = null, actor = "admin", ip = null } = {}) {
  if (!SETTINGS_CATEGORIES.some((c) => c.id === category)) {
    const e = new Error("قسم الإعدادات غير معروف"); e.status = 400; throw e;
  }
  const before = getUiConfig();
  const { ok, error, clean, warnings } = validateCategory(category, values, before);
  if (!ok) { const e = new Error(error); e.status = 400; throw e; }
  const after = { ...before, [category]: clean };
  after.schemaVersion = UI_CONFIG_SCHEMA_VERSION;
  const history = getConfigHistory();
  const version = (history.length ? history[history.length - 1].v : 0) + 1;
  const at = nowIso();
  tx(() => {
    setSetting(UI_CONFIG_KEY, after);
    pushHistory({ v: version, at, by: actorId || actor, category, action: "save", before: before[category], after: clean });
    audit({ actorType: "admin", actorId, action: `settings_${category}_save`, entity: "ui_config", entityId: category, detail: { version, warnings: warnings?.length || 0 }, ip });
  });
  invalidate();
  return { config: getUiConfig(), version, warnings: warnings || [] };
}

export function resetCategory(category, { actorId = null, ip = null } = {}) {
  const before = getUiConfig();
  const base = defaultUiConfig();
  if (category === "all" || !category) {
    return resetAll({ actorId, ip });
  }
  if (!SETTINGS_CATEGORIES.some((c) => c.id === category)) { const e = new Error("قسم الإعدادات غير معروف"); e.status = 400; throw e; }
  const after = { ...before, [category]: base[category] };
  const history = getConfigHistory();
  const version = (history.length ? history[history.length - 1].v : 0) + 1;
  const at = nowIso();
  tx(() => {
    setSetting(UI_CONFIG_KEY, after);
    pushHistory({ v: version, at, by: actorId || "admin", category, action: "reset", before: before[category], after: base[category] });
    audit({ actorType: "admin", actorId, action: `settings_${category}_reset`, entity: "ui_config", entityId: category, detail: { version }, ip });
  });
  invalidate();
  return { config: getUiConfig(), version };
}

export function resetAll({ actorId = null, ip = null } = {}) {
  const before = getUiConfig();
  const base = defaultUiConfig();
  const history = getConfigHistory();
  const version = (history.length ? history[history.length - 1].v : 0) + 1;
  tx(() => {
    setSetting(UI_CONFIG_KEY, base);
    pushHistory({ v: version, at: nowIso(), by: actorId || "admin", category: "all", action: "reset", before, after: base });
    audit({ actorType: "admin", actorId, action: "settings_all_reset", entity: "ui_config", entityId: "all", detail: { version }, ip });
  });
  invalidate();
  return { config: getUiConfig(), version };
}

/**
 * Restore the *configuration* as it stood immediately BEFORE a recorded version.
 * Only `ui_config` is written — operational/financial tables are never touched.
 */
export function restoreVersion(target, { actorId = null, ip = null } = {}) {
  const history = getConfigHistory();
  const entry = history.find((h) => Number(h.v) === Number(target));
  if (!entry) { const e = new Error("لم يتم العثور على نسخة الإعدادات المطلوبة"); e.status = 404; throw e; }
  const before = getUiConfig();
  const snapshot = entry.before;
  const after = normalizeConfig({ ...before, [entry.category]: snapshot });
  const version = (history.length ? history[history.length - 1].v : 0) + 1;
  tx(() => {
    setSetting(UI_CONFIG_KEY, after);
    pushHistory({ v: version, at: nowIso(), by: actorId || "admin", category: entry.category, action: "restore", before: before[entry.category], after: snapshot, restoredFrom: entry.v });
    audit({ actorType: "admin", actorId, action: "settings_restore", entity: "ui_config", entityId: entry.category, detail: { fromVersion: entry.v, version }, ip });
  });
  invalidate();
  return { config: getUiConfig(), version };
}

export function importConfig(raw, { actorId = null, ip = null } = {}) {
  const incoming = raw && typeof raw === "object" ? raw : null;
  if (!incoming) { const e = new Error("ملف الإعدادات غير صالح"); e.status = 400; throw e; }
  const ver = Number(incoming.schemaVersion || 0);
  if (ver && ver > UI_CONFIG_SCHEMA_VERSION) {
    const e = new Error(`إصدار الملف (${ver}) أحدث من الإصدار المدعوم (${UI_CONFIG_SCHEMA_VERSION})`); e.status = 400; throw e;
  }
  const before = getUiConfig();
  const after = normalizeConfig(incoming);
  const history = getConfigHistory();
  const version = (history.length ? history[history.length - 1].v : 0) + 1;
  tx(() => {
    setSetting(UI_CONFIG_KEY, after);
    pushHistory({ v: version, at: nowIso(), by: actorId || "admin", category: "all", action: "import", before, after });
    audit({ actorType: "admin", actorId, action: "settings_import", entity: "ui_config", entityId: "all", detail: { version, sourceVersion: ver || null }, ip });
  });
  invalidate();
  return { config: getUiConfig(), version };
}

/** Public-safe branding subset (no secrets, no internal ids). */
export function publicConfig() {
  const c = getUiConfig();
  const def = defaultUiConfig();
  // The parent-card content options are owner-authored, non-sensitive content that
  // the TEACHER portal needs in order to render the parent card. They are exposed
  // publicly ONLY once the owner has actually customised them, so the
  // client-approved default session card is unchanged until a change is saved.
  const parentCardCustom = JSON.stringify(c.parentCard) !== JSON.stringify(def.parentCard);
  return {
    schemaVersion: c.schemaVersion,
    branding: {
      academyName: c.branding.academyName,
      shortName: c.branding.shortName,
      logoAsset: c.branding.logoAsset,
      logoUrl: c.branding.logoAsset ? `/api/branding/${c.branding.logoAsset}` : "/logo-clean.png",
      primaryColor: c.branding.primaryColor,
      secondaryColor: c.branding.secondaryColor,
      accentColor: c.branding.accentColor,
      headingFont: c.branding.headingFont,
      welcomeText: c.branding.welcomeText,
      cssVars: brandCssVars(c.branding),
    },
    parentCard: parentCardCustom ? {
      achievementCategories: c.parentCard.achievementCategories,
      encouragementMessages: c.parentCard.encouragementMessages,
      noteTemplates: c.parentCard.noteTemplates,
      prayerText: c.parentCard.prayerText,
      showSections: c.parentCard.showSections,
    } : null,
  };
}

/** Full admin payload: current config + defaults + the fixed catalogues. */
export function settingsPayload() {
  const config = getUiConfig();
  return {
    config,
    defaults: defaultUiConfig(),
    schemaVersion: UI_CONFIG_SCHEMA_VERSION,
    categories: SETTINGS_CATEGORIES,
    widgets: DASHBOARD_WIDGETS,
    menuTabs: MENU_TABS,
    fonts: SUPPORTED_FONTS,
    certTemplates: CERT_TEMPLATE_IDS,
    kpiMeta: { weights: { ...KPI_WEIGHTS }, weightsVer: KPI_WEIGHTS_VER, editable: false },
    public: publicConfig(),
    version: (getConfigHistory().slice(-1)[0]?.v) || 0,
    history: getConfigHistory().map((h) => ({ v: h.v, at: h.at, by: h.by, category: h.category, action: h.action })),
  };
}
