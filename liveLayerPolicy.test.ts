import { describe, expect, it } from "bun:test";
import { evaluateLiveXauLayer, selectLiveLayerPositions, type LiveLayerPosition } from "./liveLayerPolicy";

const buy = (entryPrice: number, riskPercent = 1): LiveLayerPosition =>
  ({ direction: "BUY", entryPrice, riskPercent });
const sell = (entryPrice: number, riskPercent = 1): LiveLayerPosition =>
  ({ direction: "SELL", entryPrice, riskPercent });

describe("live XAUUSD ATR layer gate (pure; no MT5 orders)", () => {
  it("allows the first layer when account risk has room", () => {
    const result = evaluateLiveXauLayer({
      direction: "BUY", price: 2500, atr: 5, managedPositions: [], accountOpenRiskPercent: 0,
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("FIRST_LAYER");
    expect(result.layerNumber).toBe(1);
  });

  it("blocks an additional layer before one full ATR", () => {
    const result = evaluateLiveXauLayer({
      direction: "BUY", price: 2504.99, atr: 5, managedPositions: [buy(2500)], accountOpenRiskPercent: 1,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("WAIT_FOR_ONE_ATR");
  });

  it("allows a BUY layer at exactly one ATR above the highest entry", () => {
    const result = evaluateLiveXauLayer({
      direction: "BUY", price: 2510, atr: 5, managedPositions: [buy(2500), buy(2505)], accountOpenRiskPercent: 2,
    });
    expect(result.allowed).toBe(true);
    expect(result.layerNumber).toBe(3);
    expect(result.referencePrice).toBe(2505);
  });

  it("uses the highest BUY entry as the ladder anchor", () => {
    const result = evaluateLiveXauLayer({
      direction: "BUY", price: 2510, atr: 5, managedPositions: [buy(2500), buy(2506)], accountOpenRiskPercent: 2,
    });
    expect(result.allowed).toBe(false);
    expect(result.referencePrice).toBe(2506);
    expect(result.favorableMove).toBe(4);
  });

  it("uses the lowest SELL entry as the ladder anchor", () => {
    const result = evaluateLiveXauLayer({
      direction: "SELL", price: 2489, atr: 5, managedPositions: [sell(2500), sell(2495)], accountOpenRiskPercent: 2,
    });
    expect(result.allowed).toBe(true);
    expect(result.referencePrice).toBe(2495);
    expect(result.layerNumber).toBe(3);
  });

  it("blocks a signal opposite to existing layers", () => {
    const result = evaluateLiveXauLayer({
      direction: "SELL", price: 2490, atr: 5, managedPositions: [buy(2500)], accountOpenRiskPercent: 1,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("DIRECTION_CONFLICT");
  });

  it("blocks a sixth managed position", () => {
    const result = evaluateLiveXauLayer({
      direction: "BUY", price: 2530, atr: 5,
      managedPositions: [buy(2500), buy(2505), buy(2510), buy(2515), buy(2520)],
      accountOpenRiskPercent: 4,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("MAX_POSITIONS");
  });

  it("blocks a new layer that would exceed five percent account-wide risk", () => {
    const result = evaluateLiveXauLayer({
      direction: "BUY", price: 2510, atr: 5, managedPositions: [buy(2500)], accountOpenRiskPercent: 4.01,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("MAX_TOTAL_ACCOUNT_RISK");
  });

  it("blocks invalid ATR, risk snapshots, and position data", () => {
    expect(evaluateLiveXauLayer({
      direction: "BUY", price: 2500, atr: 0, managedPositions: [], accountOpenRiskPercent: 0,
    }).allowed).toBe(false);
    expect(evaluateLiveXauLayer({
      direction: "BUY", price: 2500, atr: 5, managedPositions: [], accountOpenRiskPercent: Number.NaN,
    }).allowed).toBe(false);
    expect(evaluateLiveXauLayer({
      direction: "BUY", price: 2500, atr: 5, managedPositions: [buy(2500, Number.NaN)], accountOpenRiskPercent: 1,
    }).reason).toBe("INVALID_OPEN_POSITION");
  });

  it("allows a layer only while the account-wide risk budget remains available", () => {
    const result = evaluateLiveXauLayer({
      direction: "SELL", price: 2490, atr: 5, managedPositions: [sell(2500)], accountOpenRiskPercent: 3.99,
    });
    expect(result.allowed).toBe(true);
  });
});


describe("independent live BUY/SELL hedge baskets", () => {
  it("keeps opposite-side positions out of the same-side layer ladder", () => {
    const positions = [buy(2500), sell(2501), buy(2505), sell(2498)];
    const buyBasket = selectLiveLayerPositions(positions, "BUY");
    const sellBasket = selectLiveLayerPositions(positions, "SELL");
    expect(buyBasket.map(p => p.entryPrice)).toEqual([2500, 2505]);
    expect(sellBasket.map(p => p.entryPrice)).toEqual([2501, 2498]);
  });

  it("does not mutate the combined position list when selecting a hedge side", () => {
    const positions = [buy(2500), sell(2501)];
    expect(selectLiveLayerPositions(positions, "BUY")).toHaveLength(1);
    expect(positions).toHaveLength(2);
  });
});
