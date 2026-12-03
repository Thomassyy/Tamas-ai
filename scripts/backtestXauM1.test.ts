import { describe, expect, test } from "bun:test";
import { runBacktest } from "./backtestXauM1";

describe("XAUUSD M1 historical backtester", () => {
  test("rejects datasets shorter than 100 candles", () => {
    const candles = Array.from({ length: 99 }, (_, i) => ({
      time: 1_700_000_000 + i * 60, open: 2000, high: 2001, low: 1999, close: 2000
    }));
    expect(() => runBacktest(candles)).toThrow("At least 100 valid candles are required.");
  });

  test("handles flat data without inventing entries or wins", () => {
    const candles = Array.from({ length: 120 }, (_, i) => ({
      time: 1_700_000_000 + i * 60, open: 2000, high: 2000, low: 2000, close: 2000
    }));
    const result = runBacktest(candles);
    expect(result.totalCandles).toBe(120);
    expect(result.all.trades).toBe(0);
    expect(result.all.wins).toBe(0);
    expect(result.all.losses).toBe(0);
    expect(result.buy.trades).toBe(0);
    expect(result.sell.trades).toBe(0);
  });

  test("reports missing one-minute bars instead of silently filling them", () => {
    const candles = Array.from({ length: 120 }, (_, i) => ({
      time: 1_700_000_000 + i * 60 + (i >= 60 ? 120 : 0),
      open: 2000, high: 2001, low: 1999, close: 2000
    }));
    expect(runBacktest(candles).dataGaps).toBe(1);
  });
});
