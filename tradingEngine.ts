import {
  IMMUTABLE_MAX_DAILY_LOSS,
  IMMUTABLE_MAX_RISK_PER_TRADE,
  IMMUTABLE_MAX_TOTAL_OPEN_RISK,
  IMMUTABLE_MIN_RISK_REWARD,
  type BacktestResult,
  type StrategyParams,
  type TradeDirection,
  type TradeStats,
  type XauTrade,
} from "../types/trading";

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function calculatePlannedRiskReward(
  direction: TradeDirection,
  entry: number,
  stopLoss: number,
  takeProfit: number
): number {
  const slDist = direction === "BUY" ? entry - stopLoss : stopLoss - entry;
  const tpDist = direction === "BUY" ? takeProfit - entry : entry - takeProfit;
  if (slDist <= 0 || tpDist <= 0) return 0;
  return Number((tpDist / slDist).toFixed(2));
}

export function computeAutoTakeProfit(
  direction: TradeDirection,
  entry: number,
  stopLoss: number,
  ratio = IMMUTABLE_MIN_RISK_REWARD
): number {
  const safeRatio = Math.max(ratio, IMMUTABLE_MIN_RISK_REWARD);
  const slDist = direction === "BUY" ? entry - stopLoss : stopLoss - entry;
  if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || slDist <= 0) {
    return 0;
  }
  const tp = direction === "BUY" ? entry + slDist * safeRatio : entry - slDist * safeRatio;
  return Number(tp.toFixed(2));
}

export function calculateTradeStats(trades: XauTrade[]): TradeStats {
  const sorted = [...trades].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt - b.createdAt;
  });

  const todayDate = getTodayIsoDate();
  let winCount = 0;
  let lossCount = 0;
  let breakevenCount = 0;
  let netPnlAmount = 0;
  let netPnlPercent = 0;
  let grossProfit = 0;
  let grossLossAbs = 0;
  let rrSum = 0;
  let rrCount = 0;

  let cumulative = 0;
  let peak = 0;
  let maxDrawdownPercent = 0;
  let todayPnlPercent = 0;

  const mistakeMap = new Map<string, { count: number; totalLossPercent: number }>();
  const equityCurve: { index: number; label: string; cumulativePercent: number }[] = [
    { index: 0, label: "Kezdet", cumulativePercent: 0 },
  ];

  sorted.forEach((t, idx) => {
    netPnlAmount += t.pnlAmount;
    netPnlPercent += t.pnlPercent;

    if (t.pnlPercent > 0.001) {
      winCount += 1;
      grossProfit += t.pnlPercent;
    } else if (t.pnlPercent < -0.001) {
      lossCount += 1;
      grossLossAbs += Math.abs(t.pnlPercent);
    } else {
      breakevenCount += 1;
    }

    if (t.takeProfit > 0) {
      const rr = calculatePlannedRiskReward(t.direction, t.entryPrice, t.stopLoss, t.takeProfit);
      if (rr > 0) {
        rrSum += rr;
        rrCount += 1;
      }
    }

    cumulative = Number((cumulative + t.pnlPercent).toFixed(2));
    if (cumulative > peak) peak = cumulative;
    const dd = Number((peak - cumulative).toFixed(2));
    if (dd > maxDrawdownPercent) maxDrawdownPercent = dd;

    equityCurve.push({
      index: idx + 1,
      label: t.date.slice(5),
      cumulativePercent: cumulative,
    });

    if (t.date === todayDate) {
      todayPnlPercent = Number((todayPnlPercent + t.pnlPercent).toFixed(2));
    }

    for (const tag of t.mistakeTags) {
      const existing = mistakeMap.get(tag) ?? { count: 0, totalLossPercent: 0 };
      existing.count += 1;
      if (t.pnlPercent < 0) {
        existing.totalLossPercent = Number(
          (existing.totalLossPercent + Math.abs(t.pnlPercent)).toFixed(2)
        );
      }
      mistakeMap.set(tag, existing);
    }
  });

  const totalTrades = sorted.length;
  const decided = winCount + lossCount;
  const winRate = decided > 0 ? Number(((winCount / decided) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLossAbs > 0
      ? Number((grossProfit / grossLossAbs).toFixed(2))
      : grossProfit > 0
      ? 99
      : 0;
  const avgRiskReward = rrCount > 0 ? Number((rrSum / rrCount).toFixed(2)) : 0;
  const todayLossPercent = todayPnlPercent < 0 ? Math.abs(todayPnlPercent) : 0;
  const dailyLimitReached = todayLossPercent >= IMMUTABLE_MAX_DAILY_LOSS;

  const recurringMistakes = Array.from(mistakeMap.entries())
    .map(([tag, info]) => ({ tag, count: info.count, totalLossPercent: info.totalLossPercent }))
    .sort((a, b) => b.count - a.count);

  return {
    totalTrades,
    winCount,
    lossCount,
    breakevenCount,
    winRate,
    netPnlAmount: Number(netPnlAmount.toFixed(2)),
    netPnlPercent: Number(netPnlPercent.toFixed(2)),
    profitFactor,
    avgRiskReward,
    maxDrawdownPercent,
    todayDate,
    todayPnlPercent,
    todayLossPercent,
    dailyLimitReached,
    recurringMistakes,
    equityCurve,
  };
}

export function runStrategyBacktest(trades: XauTrade[], params: StrategyParams): BacktestResult {
  const sorted = [...trades].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.createdAt - b.createdAt;
  });

  // Enforce hard 5% single-position & total open risk cap and min 1:2 R:R regardless of input
  const safeRiskCap = Math.min(
    Math.max(params.riskPerTradePercent, 0.25),
    IMMUTABLE_MAX_RISK_PER_TRADE
  );
  const safeMinRiskReward = Math.max(params.minRiskReward, IMMUTABLE_MIN_RISK_REWARD);

  let origCum = 0;
  let simCum = 0;
  let origPeak = 0;
  let simPeak = 0;
  let origMaxDd = 0;
  let simMaxDd = 0;

  let origWins = 0;
  let origDecided = 0;
  let simWins = 0;
  let simDecided = 0;

  let simulatedTradesCount = 0;
  let filteredOutCount = 0;
  let blockedByDailyLimitCount = 0;
  let blockedByDuplicateSignalCount = 0;

  const dailySimulatedLoss = new Map<string, number>();
  const seenSignalsByDaySession = new Set<string>();
  const sessionConcurrentRisk = new Map<string, number>();

  const simulatedCurve: { index: number; label: string; original: number; simulated: number }[] = [
    { index: 0, label: "Kezdet", original: 0, simulated: 0 },
  ];

  sorted.forEach((t, idx) => {
    origCum = Number((origCum + t.pnlPercent).toFixed(2));
    if (origCum > origPeak) origPeak = origCum;
    origMaxDd = Math.max(origMaxDd, Number((origPeak - origCum).toFixed(2)));
    if (t.pnlPercent > 0.001) {
      origWins += 1;
      origDecided += 1;
    } else if (t.pnlPercent < -0.001) {
      origDecided += 1;
    }

    const rr =
      t.takeProfit > 0
        ? calculatePlannedRiskReward(t.direction, t.entryPrice, t.stopLoss, t.takeProfit)
        : 1;

    const sessionAllowed = params.allowedSessions.includes(t.session);
    const rrAllowed = rr >= safeMinRiskReward;
    const mistakeAllowed = !params.excludeMistakeTrades || t.mistakeTags.length === 0;

    const signalKey = t.signalId
      ? `${t.date}_${t.signalId.trim().toLowerCase()}`
      : `${t.date}_${t.session}_${t.direction}_${Math.round(t.entryPrice)}`;
    const isDuplicateSignal =
      params.preventDuplicateSignals && seenSignalsByDaySession.has(signalKey);

    const clusterKey = `${t.date}_${t.session}_${t.direction}`;
    const clusterRiskUsed = sessionConcurrentRisk.get(clusterKey) ?? 0;

    const currentDailyLoss = dailySimulatedLoss.get(t.date) ?? 0;
    const dailyCircuitOpen = currentDailyLoss < IMMUTABLE_MAX_DAILY_LOSS;

    if (isDuplicateSignal) {
      blockedByDuplicateSignalCount += 1;
    } else if (!sessionAllowed || !rrAllowed || !mistakeAllowed) {
      filteredOutCount += 1;
    } else if (!dailyCircuitOpen) {
      blockedByDailyLimitCount += 1;
    } else {
      // No max position count limit! Multiple positions allowed if total correlated/open risk <= 5%
      const remainingRiskBudget = params.monitorCorrelatedExposure
        ? Math.max(0, IMMUTABLE_MAX_TOTAL_OPEN_RISK - clusterRiskUsed)
        : IMMUTABLE_MAX_TOTAL_OPEN_RISK;

      const effectiveRisk = Math.min(safeRiskCap, remainingRiskBudget);

      if (effectiveRisk <= 0) {
        filteredOutCount += 1;
      } else {
        seenSignalsByDaySession.add(signalKey);
        sessionConcurrentRisk.set(clusterKey, Number((clusterRiskUsed + effectiveRisk).toFixed(2)));
        simulatedTradesCount += 1;

        const baseRisk = t.riskPercent > 0 ? t.riskPercent : 1;
        const scale = effectiveRisk / baseRisk;
        let simPnl = Number((t.pnlPercent * scale).toFixed(2));

        // Hard cap single-day loss at immutable 20%
        if (simPnl < 0 && currentDailyLoss + Math.abs(simPnl) > IMMUTABLE_MAX_DAILY_LOSS) {
          simPnl = Number((-(IMMUTABLE_MAX_DAILY_LOSS - currentDailyLoss)).toFixed(2));
        }

        if (simPnl < 0) {
          dailySimulatedLoss.set(
            t.date,
            Number((currentDailyLoss + Math.abs(simPnl)).toFixed(2))
          );
        }

        simCum = Number((simCum + simPnl).toFixed(2));
        if (simCum > simPeak) simPeak = simCum;
        simMaxDd = Math.max(simMaxDd, Number((simPeak - simCum).toFixed(2)));

        if (simPnl > 0.001) {
          simWins += 1;
          simDecided += 1;
        } else if (simPnl < -0.001) {
          simDecided += 1;
        }
      }
    }

    simulatedCurve.push({
      index: idx + 1,
      label: t.date.slice(5),
      original: origCum,
      simulated: simCum,
    });
  });

  return {
    originalTradesCount: sorted.length,
    simulatedTradesCount,
    filteredOutCount,
    blockedByDailyLimitCount,
    blockedByDuplicateSignalCount,
    originalNetPercent: origCum,
    simulatedNetPercent: simCum,
    originalWinRate: origDecided > 0 ? Number(((origWins / origDecided) * 100).toFixed(1)) : 0,
    simulatedWinRate: simDecided > 0 ? Number(((simWins / simDecided) * 100).toFixed(1)) : 0,
    originalMaxDrawdown: origMaxDd,
    simulatedMaxDrawdown: simMaxDd,
    simulatedCurve,
  };
}
