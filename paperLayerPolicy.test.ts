import { describe, expect, test } from "bun:test";
import { evaluatePaperLayerEntry, selectPaperEntryDirection, type PaperLayerPosition } from "./paperLayerPolicy";

const buy = (entryPrice: number, riskPercent = 1): PaperLayerPosition =>
  ({ direction: "BUY", entryPrice, riskPercent });
const sell = (entryPrice: number, riskPercent = 1): PaperLayerPosition =>
  ({ direction: "SELL", entryPrice, riskPercent });

const base = {
  direction: "BUY" as const,
  price: 2001,
  atr: 1,
  openPositions: [] as PaperLayerPosition[],
  maxPositions: 5,
  maxTotalRiskPercent: 5,
  riskPerTradePercent: 1,
};

describe("XAUUSD ATR paper-layer policy", () => {
  test("allows the first paper layer", () => {
    expect(evaluatePaperLayerEntry(base).reason).toBe("FIRST_LAYER");
    expect(evaluatePaperLayerEntry(base).allowed).toBe(true);
  });

  test("blocks an additional layer before one full ATR", () => {
    const result = evaluatePaperLayerEntry({ ...base, price: 2000.99, openPositions: [buy(2000)] });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("WAIT_FOR_ONE_ATR");
  });

  test("allows a BUY layer at exactly one ATR above the furthest entry", () => {
    const result = evaluatePaperLayerEntry({ ...base, price: 2001, openPositions: [buy(2000)] });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("ONE_ATR_STEP_CONFIRMED");
  });

  test("uses the highest BUY entry as the next layer anchor", () => {
    const result = evaluatePaperLayerEntry({
      ...base, price: 2002, atr: 1,
      openPositions: [buy(1999), buy(2001)],
    });
    expect(result.allowed).toBe(true);
    expect(result.referencePrice).toBe(2001);
    expect(result.favorableMove).toBe(1);
  });

  test("uses the lowest SELL entry as the next layer anchor", () => {
    const result = evaluatePaperLayerEntry({
      ...base, direction: "SELL", price: 1999, atr: 1,
      openPositions: [sell(2001), sell(2000)],
    });
    expect(result.allowed).toBe(true);
    expect(result.referencePrice).toBe(2000);
    expect(result.favorableMove).toBe(1);
  });

  test("blocks a signal opposite to existing layers", () => {
    const result = evaluatePaperLayerEntry({ ...base, direction: "SELL", openPositions: [buy(2000)] });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("DIRECTION_CONFLICT");
  });

  test("blocks a sixth open position", () => {
    const result = evaluatePaperLayerEntry({
      ...base, openPositions: [buy(1996), buy(1997), buy(1998), buy(1999), buy(2000)],
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("MAX_POSITIONS");
  });

  test("blocks a layer that would exceed five percent aggregate risk", () => {
    const result = evaluatePaperLayerEntry({
      ...base, openPositions: [buy(1997, 1), buy(1998, 1), buy(1999, 1), buy(2000, 1.01)],
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("MAX_TOTAL_RISK");
  });

  test("blocks invalid ATR and invalid position snapshots", () => {
    expect(evaluatePaperLayerEntry({ ...base, atr: 0 }).reason).toBe("INVALID_INPUT");
    expect(evaluatePaperLayerEntry({ ...base, openPositions: [buy(Number.NaN)] }).reason)
      .toBe("INVALID_OPEN_POSITION");
  });

  test("blocks when a fifth position already exists even if risk has spare capacity", () => {
    const result = evaluatePaperLayerEntry({
      ...base, openPositions: [buy(1996, 0.5), buy(1997, 0.5), buy(1998, 0.5), buy(1999, 0.5), buy(2000, 0.5)],
    });
    expect(result.reason).toBe("MAX_POSITIONS");
  });
});


describe("paper-only direction experiment", () => {
  test("keeps BUY entries", () => {
    expect(selectPaperEntryDirection("BUY")).toBe("BUY");
  });
  test("allows SELL entries to be evaluated by the v4 filters", () => {
    expect(selectPaperEntryDirection("SELL")).toBe("SELL");
  });
  test("rejects unknown directions", () => {
    expect(selectPaperEntryDirection("HOLD")).toBeNull();
  });
  test("keeps no-signal as no entry", () => {
    expect(selectPaperEntryDirection(null)).toBeNull();
  });
});
