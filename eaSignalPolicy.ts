export type EaSignalCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export type EaSignalPayload = {
  symbol: "XAUUSD";
  timeframe: "M1";
  candidateDirection: "BUY" | "SELL";
  barTime: number;
  localProbability: number;
  indicators: {
    lastClose: number;
    ema20: number;
    ema50: number;
    rsi14: number;
    atr14: number;
  };
  candles: EaSignalCandle[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Strict, side-effect-free validation for the local EA -> Gemini signal request. */
export function parseEaSignalPayload(value: unknown): EaSignalPayload | null {
  if (!isRecord(value)) return null;
  if (value.symbol !== "XAUUSD" || value.timeframe !== "M1") return null;
  if (value.candidateDirection !== "BUY" && value.candidateDirection !== "SELL") return null;
  if (!Number.isSafeInteger(value.barTime) || Number(value.barTime) <= 0) return null;
  if (typeof value.localProbability !== "number" ||
      !Number.isFinite(value.localProbability) ||
      value.localProbability < 0 || value.localProbability > 1) return null;

  if (!isRecord(value.indicators)) return null;
  const indicators = value.indicators;
  if (!finitePositive(indicators.lastClose) ||
      !finitePositive(indicators.ema20) ||
      !finitePositive(indicators.ema50) ||
      !finitePositive(indicators.atr14) ||
      typeof indicators.rsi14 !== "number" ||
      !Number.isFinite(indicators.rsi14) ||
      indicators.rsi14 < 0 || indicators.rsi14 > 100) return null;

  if (!Array.isArray(value.candles) || value.candles.length < 51 || value.candles.length > 60) return null;
  const candles: EaSignalCandle[] = [];
  let previousTime = 0;
  for (const raw of value.candles) {
    if (!isRecord(raw) || !Number.isSafeInteger(raw.time) || Number(raw.time) <= previousTime) return null;
    const { time, open, high, low, close } = raw;
    if (!finitePositive(open) || !finitePositive(high) ||
        !finitePositive(low) || !finitePositive(close)) return null;
    if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) return null;
    candles.push({ time: Number(time), open, high, low, close });
    previousTime = Number(time);
  }
  if (candles[candles.length - 1].time !== value.barTime) return null;

  return {
    symbol: "XAUUSD",
    timeframe: "M1",
    candidateDirection: value.candidateDirection,
    barTime: Number(value.barTime),
    localProbability: value.localProbability,
    indicators: {
      lastClose: indicators.lastClose,
      ema20: indicators.ema20,
      ema50: indicators.ema50,
      rsi14: indicators.rsi14,
      atr14: indicators.atr14,
    },
    candles,
  };
}
