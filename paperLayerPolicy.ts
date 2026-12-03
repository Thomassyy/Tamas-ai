export type XauDirection = "BUY" | "SELL";

export type PaperLayerPosition = {
  direction: XauDirection;
  entryPrice: number;
  riskPercent: number;
};

export type PaperLayerDecision = {
  allowed: boolean;
  reason: string;
  favorableMove: number;
  referencePrice: number | null;
};

export function evaluatePaperLayerEntry(input: {
  direction: XauDirection;
  price: number;
  atr: number;
  openPositions: PaperLayerPosition[];
  maxPositions: number;
  maxTotalRiskPercent: number;
  riskPerTradePercent: number;
}): PaperLayerDecision {
  const deny = (reason: string, favorableMove = 0, referencePrice: number | null = null): PaperLayerDecision =>
    ({ allowed: false, reason, favorableMove, referencePrice });

  if (!input || !["BUY", "SELL"].includes(input.direction) ||
      !Number.isFinite(input.price) || input.price <= 0 ||
      !Number.isFinite(input.atr) || input.atr <= 0 ||
      !Array.isArray(input.openPositions) ||
      !Number.isInteger(input.maxPositions) || input.maxPositions < 1 ||
      !Number.isFinite(input.maxTotalRiskPercent) || input.maxTotalRiskPercent <= 0 ||
      !Number.isFinite(input.riskPerTradePercent) || input.riskPerTradePercent <= 0) {
    return deny("INVALID_INPUT");
  }

  if (input.openPositions.some(position =>
    !position || !["BUY", "SELL"].includes(position.direction) ||
    !Number.isFinite(position.entryPrice) || position.entryPrice <= 0 ||
    !Number.isFinite(position.riskPercent) || position.riskPercent <= 0
  )) return deny("INVALID_OPEN_POSITION");

  if (input.openPositions.length >= input.maxPositions) return deny("MAX_POSITIONS");
  const openRisk = input.openPositions.reduce((sum, position) => sum + position.riskPercent, 0);
  if (!Number.isFinite(openRisk) || openRisk + input.riskPerTradePercent > input.maxTotalRiskPercent + 1e-9) {
    return deny("MAX_TOTAL_RISK");
  }

  if (input.openPositions.length === 0) {
    return { allowed: true, reason: "FIRST_LAYER", favorableMove: 0, referencePrice: null };
  }

  if (input.openPositions.some(position => position.direction !== input.direction)) {
    return deny("DIRECTION_CONFLICT");
  }

  // Use the furthest existing entry as the anchor so every additional layer
  // must extend the ladder by a full ATR in the favorable direction.
  const entries = input.openPositions.map(position => position.entryPrice);
  const referencePrice = input.direction === "BUY" ? Math.max(...entries) : Math.min(...entries);
  const favorableMove = input.direction === "BUY"
    ? input.price - referencePrice
    : referencePrice - input.price;

  if (favorableMove + 1e-9 < input.atr) {
    return deny("WAIT_FOR_ONE_ATR", favorableMove, referencePrice);
  }

  return { allowed: true, reason: "ONE_ATR_STEP_CONFIRMED", favorableMove, referencePrice };
}

/** Paper-only direction selector. BUY and SELL are evaluated independently by the v4 quality filters. */
export function selectPaperEntryDirection(direction: string | null | undefined): XauDirection | null {
  return direction === "BUY" || direction === "SELL" ? direction : null;
}
