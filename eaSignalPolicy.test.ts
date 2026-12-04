import { describe, expect, it } from "bun:test";
import { parseEaSignalPayload, type EaSignalPayload } from "./eaSignalPolicy";

function validPayload(): EaSignalPayload {
  const start = 1_800_000_000;
  const candles = Array.from({ length: 60 }, (_, index) => {
    const close = 3700 + index * 0.1;
    return {
      time: start + index * 60,
      open: close - 0.05,
      high: close + 0.10,
      low: close - 0.10,
      close,
    };
  });
  return {
    symbol: "XAUUSD",
    timeframe: "M1",
    candidateDirection: "BUY",
    barTime: candles[candles.length - 1].time,
    localProbability: 0.63,
    indicators: { lastClose: 3705.9, ema20: 3704.8, ema50: 3703.1, rsi14: 61.2, atr14: 1.4 },
    candles,
  };
}

describe("parseEaSignalPayload", () => {
  it("accepts a complete ordered closed-M1-candle candidate", () => {
    expect(parseEaSignalPayload(validPayload())).not.toBeNull();
  });

  it("rejects symbols and timeframes other than XAUUSD M1", () => {
    expect(parseEaSignalPayload({ ...validPayload(), symbol: "EURUSD" })).toBeNull();
    expect(parseEaSignalPayload({ ...validPayload(), timeframe: "M5" })).toBeNull();
  });

  it("rejects unsupported directions and invalid probability", () => {
    expect(parseEaSignalPayload({ ...validPayload(), candidateDirection: "HOLD" })).toBeNull();
    expect(parseEaSignalPayload({ ...validPayload(), localProbability: 1.5 })).toBeNull();
  });

  it("rejects incomplete or oversized candle windows", () => {
    const payload = validPayload();
    expect(parseEaSignalPayload({ ...payload, candles: payload.candles.slice(0, 50) })).toBeNull();
    expect(parseEaSignalPayload({ ...payload, candles: [...payload.candles, ...payload.candles.slice(-1)] })).toBeNull();
  });

  it("rejects candles with invalid OHLC geometry", () => {
    const payload = validPayload();
    const candles = [...payload.candles];
    candles[10] = { ...candles[10], high: candles[10].open - 1 };
    expect(parseEaSignalPayload({ ...payload, candles })).toBeNull();
  });

  it("rejects unsorted candle timestamps and a mismatched signal bar", () => {
    const payload = validPayload();
    const candles = [...payload.candles];
    candles[10] = { ...candles[10], time: candles[9].time };
    expect(parseEaSignalPayload({ ...payload, candles })).toBeNull();
    expect(parseEaSignalPayload({ ...payload, barTime: payload.barTime - 60 })).toBeNull();
  });

  it("rejects invalid indicators", () => {
    const payload = validPayload();
    expect(parseEaSignalPayload({
      ...payload,
      indicators: { ...payload.indicators, rsi14: 101 },
    })).toBeNull();
  });
});
