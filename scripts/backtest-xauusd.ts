import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { analyzeCandles, type CandleAnalysis, type OhlcCandle } from "../candleIntelligence";

type Bar = OhlcCandle & { time: number };
type Side = "BUY" | "SELL";
type Segment = "train" | "holdout";
type Config = { lookback: number; horizon: number; minConfidence: number; maxBuyRsi: number; minSellRsi: number };
type Trade = { segment: Segment; side: Side; entryTime: string; entry: number; exitTime: string; exit: number; netPnl: number };
type SideStats = { trades: number; wins: number; losses: number; winRatePct: number | null; netPnlUsdPerOz: number; profitFactor: number | null };

function parseCsv(file: string): Bar[] {
  const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim();
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error(`No candle rows in ${file}`);
  const delimiter = lines[0].includes(";") ? ";" : ",";
  const headers = lines[0].toLowerCase().split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ""));
  const col = (...names: string[]) => headers.findIndex((h) => names.includes(h));
  const ti = col("timestamp", "time", "date", "datetime", "ts");
  const oi = col("open", "o"), hi = col("high", "h"), li = col("low", "l"), ci = col("close", "c");
  if ([ti, oi, hi, li, ci].some((i) => i < 0)) throw new Error(`Unsupported CSV columns in ${file}: ${headers.join(",")}`);
  const result: Bar[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ""));
    const rawTime = cells[ti];
    const numericTime = Number(rawTime);
    const time = rawTime && Number.isFinite(numericTime)
      ? (numericTime > 10_000_000_000 ? numericTime : numericTime * 1000)
      : Date.parse(rawTime);
    const bar = { time, open: Number(cells[oi]), high: Number(cells[hi]), low: Number(cells[li]), close: Number(cells[ci]) };
    if (Number.isFinite(bar.time) && Number.isFinite(bar.open) && Number.isFinite(bar.high) &&
        Number.isFinite(bar.low) && Number.isFinite(bar.close) && bar.low > 0 &&
        bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close)) result.push(bar);
  }
  return result.sort((a, b) => a.time - b.time);
}

function rate(wins: number, total: number): number | null {
  return total ? Number((wins / total * 100).toFixed(2)) : null;
}

function buildAnalysisCache(bars: Bar[], lookbacks: number[]): Map<number, Array<CandleAnalysis | undefined>> {
  const cache = new Map<number, Array<CandleAnalysis | undefined>>();
  for (const lookback of lookbacks) {
    const analyses = new Array<CandleAnalysis | undefined>(bars.length);
    for (let i = lookback; i < bars.length; i++) {
      const history = bars.slice(i - lookback, i).map(({ open, high, low, close, time }) => ({ open, high, low, close, time }));
      analyses[i] = analyzeCandles(history);
    }
    cache.set(lookback, analyses);
  }
  return cache;
}

function simulate(
  bars: Bar[], askByTime: Map<number, Bar>, analysisCache: Map<number, Array<CandleAnalysis | undefined>>, start: number, end: number,
  config: Config, segment: Segment, slippagePerSide: number, commission: number,
): Trade[] {
  const trades: Trade[] = [];
  let nextAllowedIndex = Math.max(start, config.lookback);
  for (let i = nextAllowedIndex; i + config.horizon < end; i++) {
    if (i < nextAllowedIndex) continue;
    const analysis = analysisCache.get(config.lookback)?.[i];
    if (!analysis) continue;
    const side: Side | null = analysis.bias === "BUY" || analysis.bias === "SELL" ? analysis.bias : null;
    if (!side || analysis.confidenceScore < config.minConfidence || analysis.rsi14 === null) continue;
    if (side === "BUY" && analysis.rsi14 > config.maxBuyRsi) continue;
    if (side === "SELL" && analysis.rsi14 < config.minSellRsi) continue;

    const entryBar = bars[i];
    const exitBar = bars[i + config.horizon];
    const entryAsk = askByTime.get(entryBar.time);
    const exitAsk = askByTime.get(exitBar.time);
    if (!entryAsk || !exitAsk) continue;
    const rawPnl = side === "BUY"
      ? exitBar.close - entryAsk.open
      : entryBar.open - exitAsk.close;
    const netPnl = rawPnl - 2 * slippagePerSide - commission;
    trades.push({
      segment, side, entryTime: new Date(entryBar.time).toISOString(),
      entry: side === "BUY" ? entryAsk.open : entryBar.open,
      exitTime: new Date(exitBar.time).toISOString(),
      exit: side === "BUY" ? exitBar.close : exitAsk.close,
      netPnl: Number(netPnl.toFixed(3)),
    });
    nextAllowedIndex = i + config.horizon + 1;
  }
  return trades;
}

function summarize(trades: Trade[]): Record<Side, SideStats> {
  return Object.fromEntries((["BUY", "SELL"] as const).map((side) => {
    const selected = trades.filter((t) => t.side === side);
    const wins = selected.filter((t) => t.netPnl > 0);
    const losses = selected.filter((t) => t.netPnl <= 0);
    const grossWin = wins.reduce((sum, t) => sum + t.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.netPnl, 0));
    return [side, {
      trades: selected.length, wins: wins.length, losses: losses.length,
      winRatePct: rate(wins.length, selected.length),
      netPnlUsdPerOz: Number(selected.reduce((sum, t) => sum + t.netPnl, 0).toFixed(3)),
      profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(3)) : grossWin > 0 ? null : 0,
    }];
  })) as Record<Side, SideStats>;
}

function main() {
  const bidPath = process.argv[2] ?? process.env.XAUUSD_BID_CSV;
  const askPath = process.argv[3] ?? process.env.XAUUSD_ASK_CSV;
  if (!bidPath || !askPath) throw new Error("Usage: bun scripts/backtest-xauusd.ts <bid.csv> <ask.csv>");
  const bid = parseCsv(resolve(bidPath));
  const ask = parseCsv(resolve(askPath));
  const askByTime = new Map(ask.map((bar) => [bar.time, bar]));
  const aligned = bid.filter((bar) => askByTime.has(bar.time));
  if (aligned.length < 500) throw new Error(`Too few aligned M1 candles: ${aligned.length}`);

  const slippagePerSide = Number(process.env.XAUUSD_SLIPPAGE_PER_SIDE ?? 0.05);
  const commission = Number(process.env.XAUUSD_COMMISSION_PER_TRADE ?? 0);
  const split = Math.floor(aligned.length * 0.7);
  const configs: Config[] = [];
  for (const lookback of [60, 100, 150]) {
    for (const horizon of [3, 5, 10]) {
      for (const minConfidence of [25, 40, 55]) {
        for (const [maxBuyRsi, minSellRsi] of [[68, 32], [72, 28]] as const) {
          configs.push({ lookback, horizon, minConfidence, maxBuyRsi, minSellRsi });
        }
      }
    }
  }

  const analysisCache = buildAnalysisCache(aligned, [60, 100, 150]);
  const candidates = configs.map((config) => {
    const trades = simulate(aligned, askByTime, analysisCache, config.lookback, split, config, "train", slippagePerSide, commission);
    const stats = summarize(trades);
    const enough = stats.BUY.trades >= 20 && stats.SELL.trades >= 20;
    const bothProfitable = stats.BUY.netPnlUsdPerOz > 0 && stats.SELL.netPnlUsdPerOz > 0;
    const score = enough && bothProfitable && stats.BUY.winRatePct !== null && stats.SELL.winRatePct !== null
      ? Math.min(stats.BUY.winRatePct, stats.SELL.winRatePct)
      : -1;
    return { config, stats, score, trades };
  }).sort((a, b) => b.score - a.score);

  const best = candidates[0];
  if (!best || best.score < 0) {
    throw new Error("No train-only candidate produced at least 20 trades per side with positive net P/L. Do not deploy; inspect the full candidate report.");
  }

  const holdoutTrades = simulate(aligned, askByTime, analysisCache, split, aligned.length, best.config, "holdout", slippagePerSide, commission);
  const holdout = summarize(holdoutTrades);
  const train = best.stats;
  const targetMet = (["BUY", "SELL"] as const).every((side) =>
    holdout[side].trades >= 20 && holdout[side].winRatePct !== null &&
    holdout[side].winRatePct >= 75 && holdout[side].netPnlUsdPerOz > 0 &&
    holdout[side].profitFactor !== null && holdout[side].profitFactor > 1
  );

  const report = {
    instrument: "XAUUSD", timeframe: "M1", sourceFiles: [basename(bidPath), basename(askPath)],
    candles: aligned.length, split: { trainCandles: split, holdoutCandles: aligned.length - split },
    optimization: { method: "Grid search on training segment only; maximize the weaker side's win rate with >=20 trades and positive net P/L on both sides", candidatesTested: configs.length, selectedConfig: best.config, topCandidates: candidates.slice(0, 10).map(({ config, stats, score }) => ({ config, stats, score })) },
    assumptions: { spreadIncluded: true, slippagePerSideUsd: slippagePerSide, commissionUsdPerTrade: commission, overlappingPositions: false, signalEvaluatedAt: "previous candle close; entry at next candle open", exit: "fixed holding period; no stop-loss or take-profit model" },
    train, holdout, targetMet,
    trainTrades: best.trades, holdoutTrades,
    warning: "Research backtest only. Dukascopy feed differs from broker execution. Slippage/commission are assumptions. Fixed-time exit is not a full execution model. No guarantee of future performance.",
  };
  mkdirSync("backtest-results", { recursive: true });
  writeFileSync("backtest-results/xauusd-m1-report.json", JSON.stringify(report, null, 2));
  writeFileSync("backtest-results/xauusd-m1-trades.csv", [
    "segment,side,entryTime,entry,exitTime,exit,netPnl",
    ...[...best.trades, ...holdoutTrades].map((t) => [t.segment, t.side, t.entryTime, t.entry, t.exitTime, t.exit, t.netPnl].join(",")),
  ].join("\n"));
  console.log(JSON.stringify({ candles: aligned.length, optimization: report.optimization, assumptions: report.assumptions, train, holdout, targetMet }, null, 2));
}

main();
