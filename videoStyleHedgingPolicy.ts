export type HedgeDirection = "BUY" | "SELL";
export type EntryKind = "MARKET" | "BUY_STOP" | "SELL_STOP";
export type BasketMode = "FIXED" | "RATCHET";

export type ManagedLayer = {
  id: string;
  direction: HedgeDirection;
  entryPrice: number;
  stopLoss: number;
  riskPercent: number;
  signalId: string;
  netPnl: number;
};

export type VideoStyleConfig = {
  maxPositions: number;
  maxRiskPerLayerPercent: number;
  maxTotalOpenRiskPercent: number;
  maxDailyLossPercent: number;
  layerStepAtr: number;
  maxAdverseAtrForLayering: number;
  basketMode: BasketMode;
  basketTargetMoney: number;
  ratchetArmMoney: number;
  ratchetGivebackMoney: number;
};

export type LayerDecision = {
  allowed: boolean;
  reason: string;
  direction: HedgeDirection;
  layerNumber: number;
  projectedOpenRiskPercent: number;
  entryKind: EntryKind;
};

const deny = (
  direction: HedgeDirection,
  reason: string,
  layerNumber = 0,
  projectedOpenRiskPercent = 0,
  entryKind: EntryKind = "MARKET",
): LayerDecision => ({
  allowed: false, reason, direction, layerNumber, projectedOpenRiskPercent, entryKind,
});

export function validateVideoStyleConfig(config: VideoStyleConfig): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(config.maxPositions) || config.maxPositions < 1 || config.maxPositions > 20) errors.push("maxPositions must be 1..20");
  if (!Number.isFinite(config.maxRiskPerLayerPercent) || config.maxRiskPerLayerPercent <= 0 || config.maxRiskPerLayerPercent > 1) errors.push("maxRiskPerLayerPercent must be >0 and <=1");
  if (!Number.isFinite(config.maxTotalOpenRiskPercent) || config.maxTotalOpenRiskPercent <= 0 || config.maxTotalOpenRiskPercent > 5) errors.push("maxTotalOpenRiskPercent must be >0 and <=5");
  if (!Number.isFinite(config.maxDailyLossPercent) || config.maxDailyLossPercent <= 0 || config.maxDailyLossPercent > 5) errors.push("maxDailyLossPercent must be >0 and <=5");
  if (!Number.isFinite(config.layerStepAtr) || config.layerStepAtr <= 0) errors.push("layerStepAtr must be positive");
  if (!Number.isFinite(config.maxAdverseAtrForLayering) || config.maxAdverseAtrForLayering <= 0) errors.push("maxAdverseAtrForLayering must be positive");
  if (!["FIXED", "RATCHET"].includes(config.basketMode)) errors.push("basketMode must be FIXED or RATCHET");
  if (!Number.isFinite(config.basketTargetMoney) || config.basketTargetMoney <= 0) errors.push("basketTargetMoney must be positive");
  if (!Number.isFinite(config.ratchetArmMoney) || config.ratchetArmMoney <= 0) errors.push("ratchetArmMoney must be positive");
  if (!Number.isFinite(config.ratchetGivebackMoney) || config.ratchetGivebackMoney <= 0) errors.push("ratchetGivebackMoney must be positive");
  if (config.maxRiskPerLayerPercent > config.maxTotalOpenRiskPercent) errors.push("per-layer risk cannot exceed total open risk");
  return errors;
}

/**
 * Paper/research gate for the video-inspired multi-layer hedging concept.
 * BUY and SELL baskets are tracked independently; opposite-side hedges are allowed.
 * This module makes decisions only and cannot place, modify, or close MT5 orders.
 */
export function evaluateVideoStyleLayer(input: {
  direction: HedgeDirection;
  entryKind: EntryKind;
  marketPrice: number;
  pendingPrice?: number;
  atr: number;
  dailyLossPercent: number;
  signalId: string;
  newRiskPercent: number;
  positions: ManagedLayer[];
  config: VideoStyleConfig;
}): LayerDecision {
  const { direction, entryKind, marketPrice, atr, dailyLossPercent, signalId, newRiskPercent, positions, config } = input;
  const configErrors = validateVideoStyleConfig(config);
  if (configErrors.length) return deny(direction, "INVALID_CONFIG");
  if (!["BUY", "SELL"].includes(direction) || !["MARKET", "BUY_STOP", "SELL_STOP"].includes(entryKind) ||
      !Number.isFinite(marketPrice) || marketPrice <= 0 || !Number.isFinite(atr) || atr <= 0 ||
      !Number.isFinite(dailyLossPercent) || dailyLossPercent < 0 ||
      !Number.isFinite(newRiskPercent) || newRiskPercent <= 0 ||
      !Array.isArray(positions) || !signalId.trim()) return deny(direction, "INVALID_INPUT");
  if (positions.some(p => !p || !p.id || !["BUY", "SELL"].includes(p.direction) ||
      !Number.isFinite(p.entryPrice) || p.entryPrice <= 0 ||
      !Number.isFinite(p.stopLoss) || p.stopLoss <= 0 ||
      !Number.isFinite(p.riskPercent) || p.riskPercent <= 0 ||
      !p.signalId || !Number.isFinite(p.netPnl))) return deny(direction, "INVALID_POSITION");
  if (dailyLossPercent >= config.maxDailyLossPercent) return deny(direction, "DAILY_LOSS_LIMIT");
  if (positions.length >= config.maxPositions) return deny(direction, "MAX_POSITIONS");
  if (positions.some(p => p.signalId === signalId)) return deny(direction, "DUPLICATE_SIGNAL");
  if (newRiskPercent > config.maxRiskPerLayerPercent) return deny(direction, "LAYER_RISK_LIMIT");
  const projectedRisk = positions.reduce((sum, p) => sum + p.riskPercent, 0) + newRiskPercent;
  if (projectedRisk > config.maxTotalOpenRiskPercent + 1e-9) return deny(direction, "TOTAL_OPEN_RISK_LIMIT", 0, projectedRisk);
  if (direction === "BUY" && positions.some(p => p.direction === "BUY" && p.entryPrice - marketPrice > atr * config.maxAdverseAtrForLayering)) {
    return deny(direction, "BUY_LAYER_GUARD", 0, projectedRisk, entryKind);
  }
  if (direction === "SELL" && positions.some(p => p.direction === "SELL" && marketPrice - p.entryPrice > atr * config.maxAdverseAtrForLayering)) {
    return deny(direction, "SELL_LAYER_GUARD", 0, projectedRisk, entryKind);
  }
  if (entryKind === "BUY_STOP" && (direction !== "BUY" || !Number.isFinite(input.pendingPrice) || (input.pendingPrice as number) <= marketPrice)) return deny(direction, "INVALID_BUY_STOP", 0, projectedRisk, entryKind);
  if (entryKind === "SELL_STOP" && (direction !== "SELL" || !Number.isFinite(input.pendingPrice) || (input.pendingPrice as number) >= marketPrice)) return deny(direction, "INVALID_SELL_STOP", 0, projectedRisk, entryKind);
  const sameSide = positions.filter(p => p.direction === direction);
  if (sameSide.length > 0) {
    const anchor = direction === "BUY" ? Math.max(...sameSide.map(p => p.entryPrice)) : Math.min(...sameSide.map(p => p.entryPrice));
    const favorableMove = direction === "BUY" ? marketPrice - anchor : anchor - marketPrice;
    if (favorableMove + 1e-9 < atr * config.layerStepAtr) return deny(direction, "WAIT_FOR_LAYER_STEP", sameSide.length + 1, projectedRisk, entryKind);
  }
  return {
    allowed: true,
    reason: sameSide.length > 0 ? "HEDGE_LAYER_ALLOWED" : positions.some(p => p.direction !== direction) ? "OPPOSITE_HEDGE_ALLOWED" : "FIRST_LAYER_ALLOWED",
    direction,
    layerNumber: sameSide.length + 1,
    projectedOpenRiskPercent: Number(projectedRisk.toFixed(4)),
    entryKind,
  };
}

export type BasketDecision = {
  closeBasket: boolean;
  reason: "FIXED_TARGET" | "RATCHET_PROTECT" | "HOLD" | "EMPTY_BASKET";
  basketPnl: number;
  ratchetFloor: number | null;
};

export function evaluateBasketExit(input: {
  positions: ManagedLayer[];
  mode: BasketMode;
  basketTargetMoney: number;
  ratchetArmMoney: number;
  ratchetGivebackMoney: number;
  peakBasketPnl: number;
}): BasketDecision {
  const basketPnl = input.positions.reduce((sum, p) => sum + p.netPnl, 0);
  const base = { basketPnl: Number(basketPnl.toFixed(2)), ratchetFloor: null as number | null };
  if (!input.positions.length) return { ...base, closeBasket: false, reason: "EMPTY_BASKET" };
  if (![basketPnl, input.basketTargetMoney, input.ratchetArmMoney, input.ratchetGivebackMoney, input.peakBasketPnl].every(Number.isFinite) ||
      input.basketTargetMoney <= 0 || input.ratchetArmMoney <= 0 || input.ratchetGivebackMoney <= 0) {
    return { ...base, closeBasket: false, reason: "HOLD" };
  }
  if (input.mode === "FIXED") {
    const close = basketPnl >= input.basketTargetMoney;
    return { ...base, closeBasket: close, reason: close ? "FIXED_TARGET" : "HOLD" };
  }
  if (input.mode === "RATCHET" && input.peakBasketPnl >= input.ratchetArmMoney) {
    const floor = input.peakBasketPnl - input.ratchetGivebackMoney;
    const close = basketPnl <= floor;
    return { ...base, closeBasket: close, reason: close ? "RATCHET_PROTECT" : "HOLD", ratchetFloor: Number(floor.toFixed(2)) };
  }
  return { ...base, closeBasket: false, reason: "HOLD" };
}
