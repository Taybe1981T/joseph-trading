/**
 * Dynamic Trailing Stop — per-category FIXED USD values, editable from
 * Settings → Trailing Stop. The old balance rule is kept only as a fallback
 * for callers that do not pass a resolved category config.
 *
 * Each category (forex / crypto / stocks / metals) has two editable numbers:
 *   • activationUSD — unrealised profit (USD) required before the stop moves
 *   • stepUSD       — profit (USD) locked on each completed activation window
 *
 * CRITICAL: the stop is NEVER parked at the entry price. Activation is always
 * floored by one full step, so an active result locks at least one full step
 * of profit.
 *
 * Fallback / default values mirror the former balance rule calibrated at the
 * standard $10,000 account (45 / 23):
 *   $1,000  -> activation  5 / step  5
 *   $2,000  -> activation  7 / step  7
 *   $10,000 -> activation 45 / step 23
 *
 * The old lot-based scaling (k = qty / baseUnit) is intentionally removed: it
 * made the same account get wildly different trailing values across categories
 * (crypto 0.1-lot vs metals 0.01-lot) and closed trades early.
 */

/**
 * Trailing Stop master switch (Settings → Trailing Stop).
 *
 * Read fresh from `strategy_settings` on every tick so toggling it applies to
 * live positions with no reload. This switch is AUTHORITATIVE: the developer
 * "Fixed Trading Values" system may fix qty/SL/TP, but it must never keep
 * trailing alive after the owner switched it OFF. A missing/legacy value means
 * enabled, matching the historical default.
 */
export function isTrailingStopEnabled(): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem('strategy_settings') || '{}');
    if (!raw || typeof raw !== 'object') return true;
    return (raw as any).trailingEnabled !== false;
  } catch {
    return true;
  }
}

export interface TrailingParams {
  qty: number;                    // kept for compatibility, no longer scales
  openPnlUSD: number;             // current unrealised profit in USD
  balance: number;                // fallback scaling when no category values are passed
  /** Fixed per-category activation in USD (Settings → Trailing Stop). */
  activationUSD?: number;
  /** Fixed per-category step in USD (Settings → Trailing Stop). */
  stepUSD?: number;
  baseActivationUSD?: number;     // deprecated / ignored
  baseStepUSD?: number;           // deprecated / ignored
  activationLotStep?: number;     // deprecated / ignored
  stepLotStep?: number;           // deprecated / ignored
  baseUnit?: number;              // deprecated / ignored
}

export type TrailingCategoryKey = 'forex' | 'crypto' | 'stocks' | 'metals';

export interface TrailingCategoryRow {
  key: TrailingCategoryKey;
  suffix: 'Forex' | 'Crypto' | 'Stocks' | 'Metals';
  ar: string;
  en: string;
}

export const TRAILING_CATEGORY_ROWS: readonly TrailingCategoryRow[] = [
  { key: 'forex', suffix: 'Forex', ar: 'الفوركس', en: 'Forex' },
  { key: 'crypto', suffix: 'Crypto', ar: 'العملات الرقمية', en: 'Crypto' },
  { key: 'stocks', suffix: 'Stocks', ar: 'الأسهم', en: 'Stocks' },
  { key: 'metals', suffix: 'Metals', ar: 'المعادن', en: 'Metals' },
];

/** Defaults match the former balance rule at the standard $10,000 account. */
export const DEFAULT_TRAILING_ACTIVATION_USD = 45;
export const DEFAULT_TRAILING_STEP_USD = 23;

/** Maps any category label / TradeNow category to the four settings rows. */
export function normalizeTrailingCategory(category?: string | null): TrailingCategoryKey {
  const c = String(category || '').trim().toLowerCase();
  if (c.includes('crypto')) return 'crypto';
  if (c.includes('metal')) return 'metals';
  if (c.includes('stock')) return 'stocks';
  if (c.includes('forex') || c === 'fx') return 'forex';
  return 'forex';
}

export interface ResolvedTrailingSettings {
  enabled: boolean;
  category: TrailingCategoryKey;
  activationUSD: number;
  stepUSD: number;
}

/**
 * Reads the live Settings → Trailing Stop values for a trade's category.
 * Missing / legacy values fall back to the $10,000-equivalent defaults (45/23),
 * so existing saved settings keep a sane, non-tight trailing until edited.
 */
export function resolveTrailingValues(category?: string | null): ResolvedTrailingSettings {
  const key = normalizeTrailingCategory(category);
  const suffix = TRAILING_CATEGORY_ROWS.find((row) => row.key === key)?.suffix || 'Forex';
  let raw: any = {};
  try {
    raw = JSON.parse(localStorage.getItem('strategy_settings') || '{}') || {};
  } catch { /* corrupt settings → defaults */ }
  const activation = Number(raw?.[`trailingActivation${suffix}USD`]);
  const step = Number(raw?.[`trailingStep${suffix}USD`]);
  return {
    enabled: raw?.trailingEnabled !== false,
    category: key,
    activationUSD: Number.isFinite(activation) && activation >= 0
      ? activation
      : DEFAULT_TRAILING_ACTIVATION_USD,
    stepUSD: Number.isFinite(step) && step > 0
      ? step
      : DEFAULT_TRAILING_STEP_USD,
  };
}

export interface TrailingResult {
  active: boolean;    // has the trailing stop activated yet?
  offsetUSD: number;  // profit offset from entry to place the stop at (>= stepUSD when active)
  activationUSD: number; // effective activation = never below one full step
  stepUSD: number;
  k: number;          // now the balance multiplier (1 at $1,000, 10 at $10,000)
}

/** Base values at a $1,000 balance. The raw activation 0 is floored by one step. */
export const TRAILING_BASE_ACTIVATION_USD = 0;
export const TRAILING_BASE_STEP_USD = 5;
/** Increments for every additional $1,000 of balance. */
export const TRAILING_ACTIVATION_PER_1K_USD = 5;
export const TRAILING_STEP_PER_1K_USD = 2;

export function calcTrailingStop({
  openPnlUSD,
  balance,
  activationUSD: fixedActivationUSD,
  stepUSD: fixedStepUSD,
}: TrailingParams): TrailingResult {
  const b = Number.isFinite(balance) && balance > 0 ? balance : 1000;
  const k = Math.max(1, Math.floor(b / 1000));
  const extra = k - 1;

  // Per-category fixed USD values win when provided; otherwise the legacy
  // balance rule remains as a fallback for older callers.
  const stepUSD = Number.isFinite(fixedStepUSD) && (fixedStepUSD as number) > 0
    ? (fixedStepUSD as number)
    : Math.max(0.01, TRAILING_BASE_STEP_USD + TRAILING_STEP_PER_1K_USD * extra);
  const rawActivationUSD = Number.isFinite(fixedActivationUSD) && (fixedActivationUSD as number) >= 0
    ? (fixedActivationUSD as number)
    : Math.max(0, TRAILING_BASE_ACTIVATION_USD + TRAILING_ACTIVATION_PER_1K_USD * extra);

  // Never arm on a trivial profit and never park the stop at entry: at least
  // one full step of profit is required, and that step is locked immediately.
  const activationUSD = Math.max(rawActivationUSD, stepUSD);

  if (!(openPnlUSD >= activationUSD)) {
    return { active: false, offsetUSD: 0, activationUSD, stepUSD, k };
  }

  const windows = Math.floor(openPnlUSD / activationUSD);
  const offsetUSD = windows * stepUSD;

  return { active: true, offsetUSD, activationUSD, stepUSD, k };
}
