export type XauLayerDirection = "BUY" | "SELL";

export type LiveLayerPosition = {
  direction: XauLayerDirection;
  entryPrice: number;
  riskPercent: number;
};

export type LiveLayerDecision = {
  allowed: boolean;
  reason: string;
  layerNumber: number;
  favorableMove: number;
  referencePrice: number | null;
};

/**
 * Pure decision policy shared by the live XAUUSD engine's pre-trade gate.
 * It never sends orders. Account-wide open risk must include positions and
 * pending orders from every symbol, as supplied by the authenticated Bridge.
 */
export function evaluateLiveXauLayer(input: {
  direction: XauLayerDirection;
  price: number;
  atr: number;
  managedPositions: LiveLayerPosition[];
  accountOpenRiskPercent: number;
  maxPositions?: number;
  maxTotalRiskPercent?: number;
  riskPerTradePercent?: number;
}): LiveLayerDecision {
  const maxPositions = input?.maxPositions ?? 5;
  const maxTotalRiskPercent = input?.maxTotalRiskPercent ?? 5;
  const riskPerTradePercent = input?.riskPerTradePercent ?? 1;
  const deny = (reason: string, layerNumber = 0, favorableMove = 0, referencePrice: number | null = null): LiveLayerDecision =>
    ({ allowed: false, reason, layerNumber, favorableMove, referencePrice });

  if (!input || !["BUY", "SELL"].includes(input.direction) ||
      !Number.isFinite(input.price) || input.price <= 0 ||
      !Number.isFinite(input.atr) || input.atr <= 0 ||
      !Array.isArray(input.managedPositions) ||
      !Number.isFinite(input.accountOpenRiskPercent) || input.accountOpenRiskPercent < 0 ||
      !Number.isInteger(maxPositions) || maxPositions < 1 ||
      !Number.isFinite(maxTotalRiskPercent) || maxTotalRiskPercent <= 0 ||
      !Number.isFinite(riskPerTradePercent) || riskPerTradePercent <= 0) {
    return deny("INVALID_INPUT");
  }

  if (input.managedPositions.some(position =>
    !position || !["BUY", "SELL"].includes(position.direction) ||
    !Number.isFinite(position.entryPrice) || position.entryPrice <= 0 ||
    !Number.isFinite(position.riskPercent) || position.riskPercent <= 0
  )) return deny("INVALID_OPEN_POSITION");

  if (input.managedPositions.length >= maxPositions) return deny("MAX_POSITIONS");

  const projectedRisk = input.accountOpenRiskPercent + riskPerTradePercent;
  if (!Number.isFinite(projectedRisk) || projectedRisk > maxTotalRiskPercent + 1e-9) {
    return deny("MAX_TOTAL_ACCOUNT_RISK");
  }

  if (input.managedPositions.some(position => position.direction !== input.direction)) {
    return deny("DIRECTION_CONFLICT");
  }

  if (input.managedPositions.length === 0) {
    return { allowed: true, reason: "FIRST_LAYER", layerNumber: 1, favorableMove: 0, referencePrice: null };
  }

  const entries = input.managedPositions.map(position => position.entryPrice);
  const referencePrice = input.direction === "BUY" ? Math.max(...entries) : Math.min(...entries);
  const favorableMove = input.direction === "BUY"
    ? input.price - referencePrice
    : referencePrice - input.price;

  if (favorableMove + 1e-9 < input.atr) {
    return deny("WAIT_FOR_ONE_ATR", input.managedPositions.length + 1, favorableMove, referencePrice);
  }

  return {
    allowed: true,
    reason: "ONE_ATR_STEP_CONFIRMED",
    layerNumber: input.managedPositions.length + 1,
    favorableMove,
    referencePrice,
  };
}


/** Select only the requested side so BUY and SELL hedges can be managed independently. */
export function selectLiveLayerPositions(
  positions: LiveLayerPosition[],
  direction: XauLayerDirection,
): LiveLayerPosition[] {
  if (!Array.isArray(positions) || !["BUY", "SELL"].includes(direction)) return [];
  return positions.filter(position => position.direction === direction);
}
