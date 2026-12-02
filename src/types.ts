export enum MarketType {
  FOREX = "forex",
  CRYPTO = "crypto",
  STOCKS = "stocks",
  METALS = "metals",
}

export enum TradingStyle {
  SCALPING = "scalping",
  DAY_TRADING = "day_trading",
  SWING_TRADING = "swing_trading",
}

export enum SignalType {
  STRONG_BUY = "strong_buy",
  BUY = "buy",
  NEUTRAL = "neutral",
  SELL = "sell",
  STRONG_SELL = "strong_sell",
  NO_ENTRY = "no_entry",
}

export interface AnalysisResult {
  id?: string;
  symbol: string;
  type: MarketType;
  timeframe: string;
  signal: SignalType;
  confidence: number; // New field for percentage
  summary: string;
  detailedReasons?: { check: string; value: string; status: string; impact: string; source?: string }[];
  newsSources?: string[];
  technicalScore: number;
  sentimentScore: number;
  historicalMatch?: string;
  trendMaturity?: 'infancy' | 'youth' | 'mature' | 'aging' | 'unknown';
  trendAge?: number; // Number of candles
  /** Candles that moved WITH the trend BEFORE the last pullback (real number,
   *  as computed by calculateTechnicalMetrics — not the micro-signal label). */
  prePullbackAge?: number;
  microTF?: string;
  microSignal?: 'pullback' | 'aligned' | 'unknown';
  microTrend?: string;
  timestamp: string;
  userId: string;
  stopLoss?: number;
  takeProfit?: number;
  primaryMetCount?: number;
  direction?: string;
  entryPrice?: number;
  entryMode?: 'market' | 'pullback';
  // Pullback-READY gate (backward confirmation): in 'pullback' entry mode the
  // signal is only surfaced to the box once the retrace has actually completed.
  pullbackReadyForEntry?: boolean;
  isSideways?: boolean;
  sidewaysDirection?: 'uptrend' | 'downtrend' | 'sideways';
  adx?: number;
  adxDirection?: string;
  maAlignment?: string;
  volumeQuality?: number;
  volumeQualityThreshold?: number;
  volumeQualityMaxThreshold?: number;
  volumeAbsorbed?: boolean;
  // ── Retrace (pullback) final-confirmation filter output ──
  retraceFilterEnabled?: boolean;
  retraceMode?: RetraceMode;
  retraceTimeframe?: string;
  retraceCandlesRequired?: number;
  retraceCandlesFound?: number;
  retraceConfirmed?: boolean;
  /** True when the first candle(s) after a completed retrace run closed WITH
   *  the trade direction — shown as a green "good signal" note. Diagnostic
   *  only: it never blocks a signal. */
  retraceAligned?: boolean;
}

export interface UserPreference {
  userId: string;
  watchlist: string[];
  theme: 'light' | 'dark';
}

/** Retrace counting mode. 'consecutive' is the existing/default rule;
 *  'windowed' allows one short bounce between opposite candles. */
export type RetraceMode = 'consecutive' | 'windowed';

export interface StrategySettings {
  momentumThreshold: number;
  supplyDemandStrength: number;
  useHigherTimeframe: boolean;
  useVolumeAnalysis: boolean;
  useNewsGuard: boolean;
  useIndicators: boolean;
  minConfidence: number;
  minStrongConfidence: number;
  minTrendAge: number;
  minInfantAge: number;
  minMatureAge: number;
  maxMatureAge: number;
  minPrePullbackAge: number;
  maxPrePullbackAge: number;
  primaryBBWeight: number;
  primarySDWeight: number;
  primaryAgeWeight: number;
  primaryPrePullbackAgeWeight: number;
  primaryNewsWeight: number;
  supportRSIWeight: number;
  supportEMAWeight: number;
  supportDirWeight: number;
  supportVolWeight: number;
  supportMicroBBWeight: number;
  supportMicroAlignWeight: number;
  baseConfidence: number;
  strongThreshold: number;
  buyThreshold: number;
  minStrongSupport: number;
  minPullbackCandles: number;
  pullbackVolConfirm: boolean;
  pullbackCandleConfirm: boolean;
  maxPrimaryWeight?: number;
  maxSupportingWeight?: number;
  microTimeframe?: string;
  useFilterSideways?: boolean;
  useCandleMatch?: boolean;
  candleDirectionFilter?: boolean;
  candleMatchDailyEnabled?: boolean;
  candleMatchWeeklyEnabled?: boolean;
  candleMatchMonthlyEnabled?: boolean;
  candleMatchDailyThreshold?: number;
  candleMatchWeeklyThreshold?: number;
  candleMatchMonthlyThreshold?: number;
  useVolumeGuard?: boolean;
  volumeGuardThreshold?: number;
  volumeGuardMaxThreshold?: number;
  // ── Pullback-entry system (minimize post-entry reversal) ──
  entryMode?: 'market' | 'pullback';   // 'pullback' enters below/above price instead of chasing
  stopAtrMultiplier?: number;          // ATR multiple for the stop-loss (default 3)
  minPullbackAtr?: number;             // pullback-zone depth in ATR (default 0.5)
  pullbackRsiConfirm?: boolean;        // deepen the zone to 1 ATR when RSI is stretched
  // ── Retrace (pullback) final-confirmation filter ──
  // After ALL other entry conditions are met, the engine counts the last
  // consecutive candles that move AGAINST the intended trade direction on a
  // chosen timeframe (doji candles are ignored, never counted). When the
  // category is enabled and the required count is found, the signal is
  // promoted to STRONG; when it is missing, the signal is hidden (neutral).
  // Each category has its own switch / count / timeframe and all are OFF by
  // default.
  retraceFilterEnabledForex?: boolean;
  retraceFilterEnabledCrypto?: boolean;
  retraceFilterEnabledStocks?: boolean;
  retraceFilterEnabledMetals?: boolean;
  retraceCandlesForex?: number;        // required opposite candles (default 3)
  retraceCandlesCrypto?: number;
  retraceCandlesStocks?: number;
  retraceCandlesMetals?: number;
  retraceTimeframeForex?: string;      // timeframe used for the retrace count (default '1d')
  retraceTimeframeCrypto?: string;
  retraceTimeframeStocks?: string;
  retraceTimeframeMetals?: string;
  // Legacy Strict-mode keys are kept only for old saved settings. The option is
  // hidden from the UI and resolveRetraceConfig always treats it as OFF, so
  // only doji is transparent. Do not expose these keys again without approval.
  retraceStrictModeForex?: boolean;
  retraceStrictModeCrypto?: boolean;
  retraceStrictModeStocks?: boolean;
  retraceStrictModeMetals?: boolean;
  // Mode switch for each category. 'consecutive' (default) = the existing rule:
  // only unbroken opposite candles count. 'windowed' = one small with-trade
  // bounce may sit between opposite candles as long as the next opposite
  // candle closes beyond it; two with-trade candles invalidate the run and
  // no older candles are used. Missing/invalid values resolve to 'consecutive'.
  retraceModeForex?: RetraceMode;
  retraceModeCrypto?: RetraceMode;
  retraceModeStocks?: RetraceMode;
  retraceModeMetals?: RetraceMode;
  // ── Golden confidence window (surface only the best-timed entries) ──
  goldenRangeEnabled?: boolean;        // when true, only signals inside [goldenConfMin..goldenConfMax] are shown
  goldenConfMin?: number;              // legacy global fallback (default 70) — below → neutral
  goldenConfMax?: number;              // legacy global fallback (default 85) — above → neutral (chasing risk)
  // Per-category golden windows. These take precedence over the global fields
  // above, so every market can be tuned independently (FX defaults to 60/88).
  goldenConfMinForex?: number;
  goldenConfMaxForex?: number;
  goldenConfMinCrypto?: number;
  goldenConfMaxCrypto?: number;
  goldenConfMinStocks?: number;
  goldenConfMaxStocks?: number;
  goldenConfMinMetals?: number;
  goldenConfMaxMetals?: number;
  // ── Trailing stop ──
  trailingEnabled?: boolean;           // master on/off for the trailing stop (default true)
  // Per-category fixed USD values (Settings → Trailing Stop). Activation is the
  // unrealised profit required before the stop moves; step is the profit locked
  // on every completed window. Balance no longer scales these once set.
  trailingActivationForexUSD?: number;
  trailingStepForexUSD?: number;
  trailingActivationCryptoUSD?: number;
  trailingStepCryptoUSD?: number;
  trailingActivationStocksUSD?: number;
  trailingStepStocksUSD?: number;
  trailingActivationMetalsUSD?: number;
  trailingStepMetalsUSD?: number;
  // Legacy fields, kept for backward compatibility.
  trailingBaseActivationUSD?: number;  // legacy field, kept for backward compatibility
  trailingBaseStepUSD?: number;        // legacy field, kept for backward compatibility
  trailingActivationLotStep?: number;  // legacy field, kept for backward compatibility
  trailingStepLotStep?: number;        // legacy field, kept for backward compatibility
}

export interface AutoAnalysisSettings {
  isEnabled: boolean;
  interval: number; // in minutes
  timeframe: string;
  category: string;
  tradingStyle: TradingStyle;
  volume: number; // 0 to 1
  showAllSignals: boolean;
  lastFinishedAt?: number;
  successSound?: string;
  failSound?: string;
  completionSound?: string;
  forceRestart?: boolean;
}

