import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";

type Bar = { time: number; open: number; high: number; low: number; close: number };
type Side = "BUY" | "SELL";
type Segment = "train" | "holdout";
type Config = { touchAtr: number; minBodyAtr: number; minTrendGapAtr: number; minCloseLocation: number; stopAtr: number; rewardRisk: number; maxHold: number; minRsiBuy: number; maxRsiBuy: number; minRsiSell: number; maxRsiSell: number };
type Trade = { segment: Segment; side: Side; entryTime: string; entry: number; exitTime: string; exit: number; netPnl: number; exitReason: "stop" | "target" | "time" };
type Stats = { trades: number; wins: number; losses: number; winRatePct: number | null; netPnlUsdPerOz: number; profitFactor: number | null; expectancyUsdPerOz: number | null };

function parseCsv(file: string): Bar[] {
  const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim();
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error(`No candle rows in ${file}`);
  const delimiter = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].toLowerCase().split(delimiter).map(v => v.trim().replace(/^"|"$/g, ""));
  const col = (...names: string[]) => headers.findIndex(h => names.includes(h));
  const ti = col("timestamp", "time", "date", "datetime", "ts");
  const oi = col("open", "o"), hi = col("high", "h"), li = col("low", "l"), ci = col("close", "c");
  if ([ti, oi, hi, li, ci].some(i => i < 0)) throw new Error(`Unsupported CSV columns in ${file}: ${headers.join(",")}`);
  const result: Bar[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(delimiter).map(v => v.trim().replace(/^"|"$/g, ""));
    const rawTime = cells[ti], numericTime = Number(rawTime);
    const time = rawTime && Number.isFinite(numericTime) ? (numericTime > 10_000_000_000 ? numericTime : numericTime * 1000) : Date.parse(rawTime);
    const bar = { time, open: Number(cells[oi]), high: Number(cells[hi]), low: Number(cells[li]), close: Number(cells[ci]) };
    if (Number.isFinite(bar.time) && Number.isFinite(bar.open) && Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close) && bar.low > 0 && bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close)) result.push(bar);
  }
  return result.sort((a, b) => a.time - b.time);
}
function emaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null);
  if (values.length < period) return out;
  const alpha = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = value;
  for (let i = period; i < values.length; i++) { value = values[i] * alpha + value * (1 - alpha); out[i] = value; }
  return out;
}
function indicators(bars: Bar[]) {
  const closes = bars.map(b => b.close);
  const e20 = emaSeries(closes, 20), e50 = emaSeries(closes, 50), e200 = emaSeries(closes, 200);
  const atr: Array<number | null> = Array(bars.length).fill(null);
  const rsi: Array<number | null> = Array(bars.length).fill(null);
  for (let i = 1; i < bars.length; i++) {
    const start = Math.max(1, i - 13);
    let sum = 0, count = 0;
    for (let j = start; j <= i; j++) { const b = bars[j], p = bars[j - 1]; sum += Math.max(b.high - b.low, Math.abs(b.high - p.close), Math.abs(b.low - p.close)); count++; }
    if (count === 14) atr[i] = sum / count;
    if (i >= 14) {
      let gains = 0, losses = 0;
      for (let j = i - 13; j <= i; j++) { const d = closes[j] - closes[j - 1]; if (d > 0) gains += d; else losses -= d; }
      rsi[i] = losses === 0 ? (gains === 0 ? 50 : 100) : 100 - 100 / (1 + gains / losses);
    }
  }
  return { e20, e50, e200, atr, rsi };
}
function summarize(trades: Trade[]): Record<Side, Stats> {
  return Object.fromEntries((["BUY", "SELL"] as const).map(side => {
    const selected = trades.filter(t => t.side === side), wins = selected.filter(t => t.netPnl > 0), losses = selected.filter(t => t.netPnl <= 0);
    const grossWin = wins.reduce((s, t) => s + t.netPnl, 0), grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
    const net = selected.reduce((s, t) => s + t.netPnl, 0);
    return [side, { trades: selected.length, wins: wins.length, losses: losses.length, winRatePct: selected.length ? Number((wins.length / selected.length * 100).toFixed(2)) : null, netPnlUsdPerOz: Number(net.toFixed(3)), profitFactor: grossLoss ? Number((grossWin / grossLoss).toFixed(3)) : grossWin ? null : 0, expectancyUsdPerOz: selected.length ? Number((net / selected.length).toFixed(4)) : null }];
  })) as Record<Side, Stats>;
}
function simulate(bars: Bar[], asks: Map<number, Bar>, ind: ReturnType<typeof indicators>, start: number, end: number, cfg: Config, segment: Segment, slip: number, commission: number): Trade[] {
  const trades: Trade[] = [];
  let next = Math.max(start, 200);
  for (let i = next; i < end - 1; i++) {
    const signal = i - 1, b = bars[signal], prev = bars[signal - 1], a = ind.atr[signal], r = ind.rsi[signal];
    const fast = ind.e20[signal], mid = ind.e50[signal], slow = ind.e200[signal], priorFast = ind.e20[signal - 1];
    if (a === null || r === null || fast === null || mid === null || slow === null || priorFast === null || a <= 0) continue;
    const body = Math.abs(b.close - b.open);
    const buyTrend = fast > mid && mid > slow && mid > (ind.e50[signal - 5] ?? mid);
    const sellTrend = fast < mid && mid < slow && mid < (ind.e50[signal - 5] ?? mid);
    const trendGapAtr = Math.abs(fast - mid) / a;
    const closeLocation = (b.close - b.low) / Math.max(b.high - b.low, Number.EPSILON);
    const qualityFilter = trendGapAtr >= cfg.minTrendGapAtr;
    const buyPullback = qualityFilter && closeLocation >= cfg.minCloseLocation && b.low <= fast + a * cfg.touchAtr && b.close > fast && b.close > b.open && b.close > prev.close && body >= a * cfg.minBodyAtr;
    const sellPullback = qualityFilter && closeLocation <= (1 - cfg.minCloseLocation) && b.high >= fast - a * cfg.touchAtr && b.close < fast && b.close < b.open && b.close < prev.close && body >= a * cfg.minBodyAtr;
    const side: Side | null = buyTrend && buyPullback && r >= cfg.minRsiBuy && r <= cfg.maxRsiBuy ? "BUY" :
      sellTrend && sellPullback && r >= cfg.minRsiSell && r <= cfg.maxRsiSell ? "SELL" : null;
    if (!side) continue;
    const entryBar = bars[i], entryAsk = asks.get(entryBar.time);
    if (!entryAsk) continue;
    const entry = side === "BUY" ? entryAsk.open : entryBar.open;
    const risk = a * cfg.stopAtr, reward = risk * cfg.rewardRisk;
    const stop = side === "BUY" ? entry - risk : entry + risk;
    const target = side === "BUY" ? entry + reward : entry - reward;
    let exitIndex = Math.min(end - 1, i + cfg.maxHold), exitPrice = side === "BUY" ? bars[exitIndex].close : (asks.get(bars[exitIndex].time)?.close ?? bars[exitIndex].close);
    let exitReason: Trade["exitReason"] = "time";
    for (let j = i + 1; j <= exitIndex; j++) {
      const q = bars[j], ask = asks.get(q.time);
      if (!ask) continue;
      if (side === "BUY") {
        const hitStop = q.low <= stop, hitTarget = q.high >= target;
        if (hitStop || hitTarget) { exitIndex = j; exitPrice = hitStop ? stop : target; exitReason = hitStop ? "stop" : "target"; break; }
      } else {
        const hitStop = ask.high >= stop, hitTarget = ask.low <= target;
        if (hitStop || hitTarget) { exitIndex = j; exitPrice = hitStop ? stop : target; exitReason = hitStop ? "stop" : "target"; break; }
      }
    }
    const exitAsk = asks.get(bars[exitIndex].time);
    if (!exitAsk) continue;
    if (exitReason === "time") exitPrice = side === "BUY" ? bars[exitIndex].close : exitAsk.close;
    const raw = side === "BUY" ? exitPrice - entry : entry - exitPrice;
    const net = raw - 2 * slip - commission;
    trades.push({ segment, side, entryTime: new Date(entryBar.time).toISOString(), entry: Number(entry.toFixed(3)), exitTime: new Date(bars[exitIndex].time).toISOString(), exit: Number(exitPrice.toFixed(3)), netPnl: Number(net.toFixed(3)), exitReason });
    next = exitIndex + 1;
    i = exitIndex;
  }
  return trades;
}
function main() {
  const bidPath = process.argv[2] ?? process.env.XAUUSD_BID_CSV, askPath = process.argv[3] ?? process.env.XAUUSD_ASK_CSV;
  if (!bidPath || !askPath) throw new Error("Usage: bun scripts/backtest-xauusd.ts <bid.csv> <ask.csv>");
  const bid = parseCsv(resolve(bidPath)), ask = parseCsv(resolve(askPath)), askByTime = new Map(ask.map(b => [b.time, b]));
  const aligned = bid.filter(b => askByTime.has(b.time));
  if (aligned.length < 5000) throw new Error(`Too few aligned M1 candles: ${aligned.length}`);
  const slip = Number(process.env.XAUUSD_SLIPPAGE_PER_SIDE ?? 0.05), commission = Number(process.env.XAUUSD_COMMISSION_PER_TRADE ?? 0);
  const split = Math.floor(aligned.length * 0.7), ind = indicators(aligned);
  const configs: Config[] = [];
  for (const touchAtr of [0.1, 0.25]) for (const minBodyAtr of [0.1, 0.2]) for (const minTrendGapAtr of [0, 0.1, 0.2]) for (const minCloseLocation of [0.55, 0.65, 0.75]) for (const stopAtr of [1, 1.5, 2]) for (const rewardRisk of [0.3, 0.45, 0.6, 0.9]) {
    configs.push({ touchAtr, minBodyAtr, minTrendGapAtr, minCloseLocation, stopAtr, rewardRisk, maxHold: 15, minRsiBuy: 45, maxRsiBuy: 70, minRsiSell: 30, maxRsiSell: 55 });
  }
  const candidates = configs.map(config => {
    const trades = simulate(aligned, askByTime, ind, 200, split, config, "train", slip, commission), stats = summarize(trades);
    const enough = stats.BUY.trades >= 20 && stats.SELL.trades >= 20;
    const minWin = Math.min(stats.BUY.winRatePct ?? 0, stats.SELL.winRatePct ?? 0);
    const minPf = Math.min(stats.BUY.profitFactor ?? 0, stats.SELL.profitFactor ?? 0);
    const score = enough ? minWin + Math.min(minPf, 3) * 5 + Math.min(stats.BUY.expectancyUsdPerOz ?? -10, stats.SELL.expectancyUsdPerOz ?? -10) * 2 : -1;
    return { config, stats, score, trades };
  }).sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const chosen = best && best.score >= 0 ? best : candidates.sort((a, b) => Math.min(a.stats.BUY.trades, a.stats.SELL.trades) - Math.min(b.stats.BUY.trades, b.stats.SELL.trades)).at(-1)!;
  const holdoutTrades = simulate(aligned, askByTime, ind, split, aligned.length, chosen.config, "holdout", slip, commission);
  const holdout = summarize(holdoutTrades), train = chosen.stats;
  const targetMet = (["BUY", "SELL"] as const).every(side => holdout[side].trades >= 20 && (holdout[side].winRatePct ?? 0) >= 75 && holdout[side].netPnlUsdPerOz > 0 && (holdout[side].profitFactor ?? 0) > 1);
  const report = {
    instrument: "XAUUSD", timeframe: "M1", sourceFiles: [basename(bidPath), basename(askPath)], candles: aligned.length,
    split: { trainCandles: split, holdoutCandles: aligned.length - split },
    strategy: "EMA20/50/200 aligned trend + EMA20 pullback rejection + RSI + ATR-normalized trend separation + directional candle close-location filters; ATR stop/target; maximum 15 M1 bars",
    optimization: { method: "Quality-filter and risk/reward grid selected on training segment only; score balances weaker-side win rate, profit factor, and expectancy", candidatesTested: configs.length, selectedConfig: chosen.config, topCandidates: candidates.slice(0, 10).map(({ config, stats, score }) => ({ config, stats, score })) },
    assumptions: { spreadIncludedFromBidAsk: true, slippagePerSideUsd: slip, commissionUsdPerTrade: commission, overlappingPositions: false, signalAt: "completed candle close; entry at next candle open", intrabarAmbiguity: "Entry candle excluded from stop/target checks because OHLC cannot establish whether the touch occurred before or after entry; if stop and target are both touched later in one candle, stop is assumed first (conservative)", exit: "ATR stop/target or maximum holding period" },
    train, holdout, targetMet, trainTrades: chosen.trades, holdoutTrades,
    warning: "Research backtest only. Dukascopy feed differs from broker execution. Costs are assumptions. Intrabar order is approximated conservatively. No guarantee of future performance."
  };
  mkdirSync("backtest-results", { recursive: true });
  writeFileSync("backtest-results/xauusd-m1-report.json", JSON.stringify(report, null, 2));
  writeFileSync("backtest-results/xauusd-m1-trades.csv", ["segment,side,entryTime,entry,exitTime,exit,netPnl,exitReason", ...[...chosen.trades, ...holdoutTrades].map(t => [t.segment,t.side,t.entryTime,t.entry,t.exitTime,t.exit,t.netPnl,t.exitReason].join(","))].join("\n"));
  console.log(JSON.stringify({ candles: aligned.length, strategy: report.strategy, optimization: report.optimization, assumptions: report.assumptions, train, holdout, targetMet }, null, 2));
}
main();
