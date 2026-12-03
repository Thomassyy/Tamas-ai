import { describe, expect, it } from "bun:test";
import { evaluateBasketExit, evaluateVideoStyleLayer, validateVideoStyleConfig, type ManagedLayer, type VideoStyleConfig } from "./videoStyleHedgingPolicy";

const config: VideoStyleConfig = {
  maxPositions: 5, maxRiskPerLayerPercent: 1, maxTotalOpenRiskPercent: 5,
  maxDailyLossPercent: 5, layerStepAtr: 1, maxAdverseAtrForLayering: 2,
  basketMode: "FIXED", basketTargetMoney: 3, ratchetArmMoney: 2,
  ratchetGivebackMoney: 1,
};
const buy = (entryPrice: number, signalId = "b1"): ManagedLayer => ({
  id: signalId, direction: "BUY", entryPrice, stopLoss: entryPrice - 5,
  riskPercent: 1, signalId, netPnl: 0,
});
const sell = (entryPrice: number, signalId = "s1"): ManagedLayer => ({
  id: signalId, direction: "SELL", entryPrice, stopLoss: entryPrice + 5,
  riskPercent: 1, signalId, netPnl: 0,
});
const input = (overrides: Partial<Parameters<typeof evaluateVideoStyleLayer>[0]> = {}) => ({
  direction: "BUY" as const, entryKind: "MARKET" as const, marketPrice: 2000,
  atr: 1, dailyLossPercent: 0, signalId: "new", newRiskPercent: 1,
  positions: [] as ManagedLayer[], config, ...overrides,
});

describe("video-inspired hedging paper policy", () => {
  it("allows the first BUY layer", () => expect(evaluateVideoStyleLayer(input()).reason).toBe("FIRST_LAYER_ALLOWED"));
  it("allows an opposite-side SELL hedge while BUY is open", () => {
    const result = evaluateVideoStyleLayer(input({ direction: "SELL", signalId: "s2", positions: [buy(2000)] }));
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("OPPOSITE_HEDGE_ALLOWED");
  });
  it("allows a new same-side layer after the configured ATR step", () => {
    const result = evaluateVideoStyleLayer(input({ marketPrice: 2001, positions: [buy(2000)] }));
    expect(result.allowed).toBe(true);
    expect(result.layerNumber).toBe(2);
  });
  it("blocks same-side layering before the ATR step", () => {
    expect(evaluateVideoStyleLayer(input({ marketPrice: 2000.99, positions: [buy(2000)] })).reason).toBe("WAIT_FOR_LAYER_STEP");
  });
  it("blocks duplicate signals", () => {
    expect(evaluateVideoStyleLayer(input({ positions: [buy(2000, "new")] })).reason).toBe("DUPLICATE_SIGNAL");
  });
  it("blocks new entries at the daily loss limit", () => {
    expect(evaluateVideoStyleLayer(input({ dailyLossPercent: 5 })).reason).toBe("DAILY_LOSS_LIMIT");
  });
  it("blocks layers exceeding aggregate account risk even when position slots remain", () => {
    const positions = [buy(1995), sell(2005), buy(1996), sell(2004)].map(p => ({ ...p, riskPercent: 1.1 }));
    const result = evaluateVideoStyleLayer(input({ positions }));
    expect(result.reason).toBe("TOTAL_OPEN_RISK_LIMIT");
    expect(result.projectedOpenRiskPercent).toBeCloseTo(5.4);
  });
  it("blocks an adverse BUY layer by the layer guard", () => {
    expect(evaluateVideoStyleLayer(input({ marketPrice: 1997, positions: [buy(2000)] })).reason).toBe("BUY_LAYER_GUARD");
  });
  it("validates the stop-pending direction and price", () => {
    expect(evaluateVideoStyleLayer(input({ entryKind: "BUY_STOP", pendingPrice: 2001 })).allowed).toBe(true);
    expect(evaluateVideoStyleLayer(input({ entryKind: "BUY_STOP", pendingPrice: 1999 })).reason).toBe("INVALID_BUY_STOP");
  });
  it("uses fixed basket target", () => {
    const result = evaluateBasketExit({ positions: [{ ...buy(2000), netPnl: 3.2 }], mode: "FIXED", basketTargetMoney: 3, ratchetArmMoney: 2, ratchetGivebackMoney: 1, peakBasketPnl: 3.2 });
    expect(result.closeBasket).toBe(true);
    expect(result.reason).toBe("FIXED_TARGET");
  });
  it("ratchets the basket profit and closes after configured giveback", () => {
    const result = evaluateBasketExit({ positions: [{ ...buy(2000), netPnl: 2.4 }], mode: "RATCHET", basketTargetMoney: 3, ratchetArmMoney: 2, ratchetGivebackMoney: 1, peakBasketPnl: 3.5 });
    expect(result.closeBasket).toBe(true);
    expect(result.ratchetFloor).toBe(2.5);
    expect(result.reason).toBe("RATCHET_PROTECT");
  });
  it("does not claim to close an empty basket", () => {
    expect(evaluateBasketExit({ positions: [], mode: "FIXED", basketTargetMoney: 3, ratchetArmMoney: 2, ratchetGivebackMoney: 1, peakBasketPnl: 0 }).reason).toBe("EMPTY_BASKET");
  });
  it("rejects unsafe configuration values", () => {
    expect(validateVideoStyleConfig({ ...config, maxTotalOpenRiskPercent: 9 }).length).toBeGreaterThan(0);
  });
});
