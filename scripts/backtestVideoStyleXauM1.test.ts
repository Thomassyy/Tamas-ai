import { describe, expect, test } from "bun:test";
import {
  analyzeVideoStyleSignal,
  runVideoStyleBacktest,
  DEFAULT_BACKTEST_CONFIG,
  type XauCandle,
} from "./backtestVideoStyleXauM1";

function candles(n=500):XauCandle[]{
  return Array.from({length:n},(_,i)=>{
    const close=2600+i*0.03+Math.sin(i/5)*0.4;
    return {time:1700000000+i*60,open:close-0.05,high:close+0.2,low:close-0.2,close,spread:0.25};
  });
}
describe("video-style XAUUSD paper engine",()=>{
  test("does not produce a signal without enough candles",()=>{
    expect(analyzeVideoStyleSignal(candles(30))).toBeNull();
  });
  test("validates chronological OHLC data",()=>{
    const c=candles(); c[300].time=c[299].time;
    expect(()=>runVideoStyleBacktest(c)).toThrow("Hibás vagy nem növekvő OHLC adatsor.");
  });
  test("returns separate BUY and SELL statistics and explicit assumptions",()=>{
    const r=runVideoStyleBacktest(candles());
    expect(r.buy).toHaveProperty("winRate");
    expect(r.sell).toHaveProperty("profitFactor");
    expect(r.assumptions.length).toBeGreaterThan(3);
  });
  test("rejects negative execution costs",()=>{
    expect(()=>runVideoStyleBacktest(candles(),{...DEFAULT_BACKTEST_CONFIG,slippagePrice:-1}))
      .toThrow("Érvénytelen backtest konfiguráció.");
  });
});
