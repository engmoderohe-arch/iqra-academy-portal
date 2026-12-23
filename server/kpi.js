/**
 * Teacher KPI — pluggable calculation strategies (deviation D3).
 *
 * The original score was produced by the hosted (Tab.bot) backend whose source
 * is not recoverable. The production API, however, returned each teacher's full
 * breakdown, so the DEFAULT strategy below was CALIBRATED against that ground
 * truth (186 teachers) — see recovery/scripts/calibrate-kpi*.mjs and
 * docs/PHASE05_KPI_INVESTIGATION_AR.md. The star thresholds and labels are exact.
 *
 * D3 is formally UNRESOLVED: no evidence-based closed form reproduced every
 * teacher's breakdown exactly, and an approximate match is NOT accepted as proof.
 * To keep the project honest and future-proof, the (unresolved) calculation is
 * ISOLATED here behind a strategy registry:
 *
 *   • "calibrated-162"   — the shipped default (verified against production
 *                          breakdowns, best measured agreement).
 *   • "evidence-published" — the strongest candidate derived ONLY from the
 *                          published criteria text (Phase 05). It is UNVERIFIED
 *                          and therefore DISABLED BY DEFAULT: it activates only
 *                          when both KPI_STRATEGY selects it AND KPI_UNVERIFIED_ACK=1
 *                          is set for explicit testing. Otherwise the default is used.
 *
 * Nothing here changes the default API contract: the default output shape is
 * byte-identical to before (no extra keys). The `strategy` field is added to the
 * payload ONLY when a non-default strategy is active.
 */
import { shiftIsoDate, getWeeklyScheduleQuota } from "./logic.js";

export const KPI_WEIGHTS = { logging: 20, schedule: 20, achievements: 50, settlement: 10 };
export const KPI_WEIGHTS_VER = 162;
export const KPI_STARS = [
  { min: 90, stars: 5, label: "متميز جداً" },
  { min: 76, stars: 4, label: "متميز" },
  { min: 60, stars: 3, label: "جيد جداً" },
  { min: 42, stars: 2, label: "بحاجة لمتابعة" },
  { min: 0, stars: 1, label: "منخفض" },
];
export const KPI_STRATEGY_DEFAULT = "calibrated-162";

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * Strategy registry. `verified: true` means it may be selected freely; an
 * unverified strategy additionally requires KPI_UNVERIFIED_ACK=1.
 * Each `components(features)` returns the four breakdown parts.
 */
export const KPI_STRATEGIES = {
  // Shipped default — calibrated against the production breakdowns.
  "calibrated-162": {
    verified: true,
    label: "معايرة مقابل تفصيلات الإنتاج (افتراضي)",
    measured: "logging MAE 0.52 · schedule MAE 3.25 · achievements MAE 3.77",
    components: (f) => ({
      logging: Math.round(20 * clamp01(0.65 + 0.30 * f.cov14 + 0.15 * f.monthRatio)),
      schedule: Math.round(20 * clamp01(0.20 + 0.70 * f.sr + 0.10 * f.monthRatio)),
      achievements: Math.round(45 * clamp01(0.90 * f.traitsCov + 1.00 * f.milestoneCov)),
      settlement: f.settledThisMonth ? 10 : 8,
    }),
  },

  // Strongest evidence-based candidate from the PUBLISHED criteria text only.
  // UNVERIFIED — opt-in for testing. Measured agreement (Phase 05, 184 teachers):
  // settlement 97.8% exact, achievements 90.2%, logging 53.3%, schedule 29.9%
  // (composite 21.7% exact). Not proven equivalent to the original.
  "evidence-published": {
    verified: false,
    label: "مرشّح مبنيّ على المعايير المنشورة (غير مُتحقَّق — للاختبار الصريح فقط)",
    measured: "settlement 97.8% · achievements 90.2% · logging 53.3% · schedule 29.9% (exact)",
    components: (f) => ({
      logging: Math.round(12 + 8 * clamp01(f.cov14)),
      schedule: Math.round(20 * clamp01(f.monthSessions / (f.quota || 1))),
      achievements: Math.round(45 * clamp01(f.updFrac)),
      settlement: f.settledThisMonth ? 10 : 8,
    }),
  },

  // Recovered from INDEPENDENT cross-checking of the ORIGINAL server breakdowns
  // (184 teachers, weightsVer 162) against the synchronised capture — Phase 06
  // (docs/FINAL_D3_INDEPENDENT_RECOVERY_AR.md). >= the previous candidates on every
  // component, and strictly better on achievements. STILL UNVERIFIED — no 100% closed
  // form was found, so this stays disabled unless explicitly acknowledged.
  // Measured with the SHIPPED code path (recovery/scripts/phase06-d3-evaluate.mjs):
  //   • settlement   98.4% exact — 10 if a settlement is recorded this month else 8
  //   • achievements 89.7% exact (MAE 0.478) — min(45, ceil(45·updatedThisMonth/active));
  //                   the "documented 30 + monthly update 15" text collapses, in the
  //                   ORIGINAL output, to a single monthly-update ratio. Using the
  //                   original's OWN activeStudents as the denominator lifts it to
  //                   95.7% — the remaining gap is the "active student" definition,
  //                   which is the core unresolved sub-question of D3.
  //   • logging      53.3% exact — 12 + 8·coverage(last ≥2 weeks)   [plateaus ~56%]
  //   • schedule     29.9% exact — 20·clamp(monthSessions/quota)    [WEAK — the
  //                   per-week / makeup rule needs the original backend or owner spec]
  // Activates only when KPI_STRATEGY selects it AND KPI_UNVERIFIED_ACK=1.
  "recovered-evidence-v1": {
    verified: false,
    label: "مُستردّ من تفصيلات الإنتاج عبر أدلة مستقلة (غير مُتحقَّق — للاختبار الصريح فقط)",
    measured: "settlement 98.4% · achievements 89.7% · logging 53.3% · schedule 29.9% (exact)",
    components: (f) => ({
      logging: Math.min(20, Math.max(0, Math.round(12 + 8 * clamp01(f.cov14)))),
      schedule: Math.max(0, Math.min(20, Math.round(20 * clamp01(f.sr)))),
      achievements: Math.min(45, Math.ceil(45 * clamp01(f.updFrac))),
      settlement: f.settledThisMonth ? 10 : 8,
    }),
  },
};

/** Which strategy is active, honouring the unverified-ack gate. */
export function resolveKpiStrategy() {
  const want = String(process.env.KPI_STRATEGY || "").trim();
  if (!want || want === KPI_STRATEGY_DEFAULT) return KPI_STRATEGY_DEFAULT;
  const s = KPI_STRATEGIES[want];
  if (!s) return KPI_STRATEGY_DEFAULT;
  if (s.verified) return want;
  if (String(process.env.KPI_UNVERIFIED_ACK || "") === "1") return want;
  // Unverified strategy requested without explicit acknowledgement → stay safe.
  console.warn(`[kpi] strategy "${want}" is UNVERIFIED and not acknowledged (set KPI_UNVERIFIED_ACK=1 to enable for testing); falling back to ${KPI_STRATEGY_DEFAULT}`);
  return KPI_STRATEGY_DEFAULT;
}

/** Extract the KPI features from already-serialized students + settlements. */
export function kpiFeatures(students, { today, settlements = [] }) {
  const monthKey = String(today).slice(0, 7);
  const active = (students || []).filter((s) => s.stopKind !== "full" && s.status !== "transferred");
  const n = active.length;
  const from14 = shiftIsoDate(today, -13);
  const cov14 = n ? active.filter((s) => (s.log || []).some((d) => d >= from14 && d <= today)).length / n : 0;
  const monthSessions = active.reduce((a, s) => a + (s.log || []).filter((d) => String(d).slice(0, 7) === monthKey).length, 0);
  const quota = active.reduce((a, s) => a + getWeeklyScheduleQuota(s.schedule), 0) || 1;
  const monthRatio = clamp01(monthSessions / (quota * 4));
  const sr = monthSessions / quota;
  const traitsCov = n ? active.filter((s) => (s.hifz?.traits || []).length > 0).length / n : 0;
  const milestoneCov = n ? active.filter((s) => (s.hifz?.milestones || []).length > 0).length / n : 0;
  const updatedThisMonth = active.filter((s) => String(s.hifz?.updatedAt || "").slice(0, 7) === monthKey).length;
  const updFrac = n ? updatedThisMonth / n : 0;
  const settledThisMonth = (settlements || []).some((x) => String(x.date).slice(0, 7) === monthKey);
  return { monthKey, active, n, cov14, monthSessions, quota, monthRatio, sr, traitsCov, milestoneCov, updatedThisMonth, updFrac, settledThisMonth };
}

/**
 * Compute the teacher KPI with the active strategy. Default output shape is
 * unchanged; `strategy` is only surfaced for a non-default selection.
 */
export function computeKpi(teacher, students, { today, settlements = [] }) {
  const strategyId = resolveKpiStrategy();
  const f = kpiFeatures(students, { today, settlements });
  const strategy = KPI_STRATEGIES[strategyId];

  const base = {
    monthKey: f.monthKey,
    cycleLabel: "معاينة الشهر الحالي · التقييم الرسمي يبدأ الشهر المقبل",
    cycleNote: "يبدأ التقييم الرسمي الشهر المقبل",
    activeStudents: f.n,
    weights: KPI_WEIGHTS,
    weightsVer: KPI_WEIGHTS_VER,
  };
  const meta = strategyId === KPI_STRATEGY_DEFAULT ? {} : { strategy: strategyId, strategyVerified: strategy.verified };

  if (!f.n) {
    return { score: null, stars: 0, isNew: true, label: "جديد", tier: "new", ...base, ...meta, breakdown: { logging: 0, schedule: 0, achievements: 0, settlement: 0 } };
  }

  const breakdown = strategy.components(f);
  const score = breakdown.logging + breakdown.schedule + breakdown.achievements + breakdown.settlement;
  const band = KPI_STARS.find((b) => score >= b.min);
  return { score, stars: band.stars, isNew: false, label: band.label, tier: String(band.stars), ...base, ...meta, breakdown };
}
