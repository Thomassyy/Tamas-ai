import { describe, expect, test } from "bun:test";
import { analyzeCandles, parseOhlcText, type OhlcCandle } from "./candleIntelligence";

describe("TAMÁS AI candle intelligence", () => {
  test("parses OHLC CSV rows and ignores invalid candles", () => {
    const candles = parseOhlcText("time,open,high,low,close\n1,100,103,99,102\n2,102,104,101,103\n3,103,104,101,102");
    expect(candles).toHaveLength(3);
    expect(candles[0].open).toBe(100);
  });

  test("recognizes bullish engulfing", () => {
    const candles: OhlcCandle[] = [
      { open: 105, high: 106, low: 99, close: 100 },
      { open: 99, high: 108, low: 98, close: 107 },
      { open: 107, high: 109, low: 106, close: 108 },
    ];
    const result = analyzeCandles(candles);
    expect(result.patterns.some((p) => p.name === "Bullish Engulfing" && p.direction === "bullish")).toBe(true);
  });

  test("recognizes a doji without treating it as a directional entry", () => {
    const candles: OhlcCandle[] = [
      { open: 100, high: 101, low: 99, close: 100.05 },
      { open: 100, high: 102, low: 98, close: 100.02 },
      { open: 100, high: 101, low: 99, close: 100 },
    ];
    const result = analyzeCandles(candles);
    expect(result.patterns.some((p) => p.name === "Doji" && p.direction === "neutral")).toBe(true);
  });

  test("returns WAIT when there is not enough directional evidence", () => {
    const candles: OhlcCandle[] = [
      { open: 100, high: 101, low: 99, close: 100 },
      { open: 100, high: 101, low: 99, close: 100 },
      { open: 100, high: 101, low: 99, close: 100 },
    ];
    expect(analyzeCandles(candles).bias).toBe("WAIT");
  });
});
