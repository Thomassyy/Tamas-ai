import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { analyzeCandles, type OhlcCandle } from "../candleIntelligence";

type Bar = OhlcCandle & { time: number };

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

function main() {
  const bidPath = process.argv[2] ?? process.env.XAUUSD_BID_CSV;
  const askPath = process.argv[3] ?? process.env.XAUUSD_ASK_CSV;
  if (!bidPath || !askPath) {
    throw new Error("Usage: bun scripts/backtest-xauusd.ts <bid.csv> <ask.csv>");
  }
  const bid = parseCsv(resolve(bidPath));
  const ask = parseCsv(resolve(askPath));
  const askByTime = new Map(ask.map((bar) => [bar.time, bar]));
  const aligned = bid.filter((bar) => askByTime.has(bar.time));
  if (aligned.length < 500) throw new Error(`Too few aligned M1 candles: ${aligned.length}`);

  const horizon = Number(process.env.XAUUSD_HOLD_MINUTES ?? 5);
  const lookback = Number(process.env.XAUUSD_LOOKBACK ?? 60);
  const slippagePerSide = Number(process.env.XAUUSD_SLIPPAGE_PER_SIDE ?? 0.05);
  const commission = Number(process.env.XAUUSD_COMMISSION_PER_TRADE ?? 0);
  if (!Number.isInteger(horizon) || horizon < 1 || !Number.isInteger(lookback) || lookback < 50) {
    throw new Error("Hold minutes must be >=1 and lookback must be >=50.");
  }

  const split = Math.floor(aligned.length * 0.7);
  const buckets = {
    train: { BUY: { wins: 0, losses: 0, net: 0 }, SELL: { wins: 0, losses: 0, net: 0 } },
    holdout: { BUY: { wins: 0, losses: 0, net: 0 }, SELL: { wins: 0, losses: 0, net: 0 } },
  };
  const trades: Array<Record<string, string | number>> = [];
  let nextAllowedIndex = lookback;

  for (let i = lookback; i + horizon < aligned.length; i++) {
    if (i < nextAllowedIndex) continue;
    const history = aligned.slice(i - lookback, i).map(({ open, high, low, close, time }) => ({ open, high, low, close, time }));
    const signal = analyzeCandles(history).bias;
    if (signal === "WAIT") continue;

    const entryBar = aligned[i];
    const exitBar = aligned[i + horizon];
    const entryAsk = askByTime.get(entryBar.time)!;
    const exitAsk = askByTime.get(exitBar.time)!;
    const rawPnl = signal === "BUY"
      ? exitBar.close - entryAsk.open
      : entryBar.open - exitAsk.close;
    const netPnl = rawPnl - 2 * slippagePerSide - commission;
    const segment = i < split ? "train" : "holdout";
    const side = signal;
    const bucket = buckets[segment][side];
    if (netPnl > 0) bucket.wins++;
    else bucket.losses++;
    bucket.net += netPnl;
    trades.push({
      segment, side, entryTime: new Date(entryBar.time).toISOString(),
      entry: side === "BUY" ? entryAsk.open : entryBar.open,
      exitTime: new Date(exitBar.time).toISOString(),
      exit: side === "BUY" ? exitBar.close : exitAsk.close,
      netPnl: Number(netPnl.toFixed(3)),
    });
    nextAllowedIndex = i + horizon + 1;
  }

  const summarize = (segment: "train" | "holdout") => {
    const sides = buckets[segment];
    return Object.fromEntries((["BUY", "SELL"] as const).map((side) => {
      const b = sides[side];
      const total = b.wins + b.losses;
      return [side, { trades: total, wins: b.wins, losses: b.losses, winRatePct: rate(b.wins, total), netPnlUsdPerOz: Number(b.net.toFixed(3)) }];
    }));
  };
  const report = {
    instrument: "XAUUSD", timeframe: "M1", sourceFiles: [basename(bidPath), basename(askPath)],
    candles: aligned.length, split: { trainCandles: split, holdoutCandles: aligned.length - split },
    assumptions: { lookbackMinutes: lookback, holdingMinutes: horizon, spreadIncluded: true, slippagePerSideUsd: slippagePerSide, commissionUsdPerTrade: commission, overlappingPositions: false, signalEvaluatedAt: "previous candle close; entry at next candle open" },
    train: summarize("train"), holdout: summarize("holdout"),
    targetMet: (["BUY", "SELL"] as const).every((side) => {
      const v = summarize("holdout")[side] as { trades: number; winRatePct: number | null };
      return v.trades >= 20 && v.winRatePct !== null && v.winRatePct >= 75;
    }),
    trades,
    warning: "Research backtest only. Dukascopy bid/ask is not the user's broker feed; slippage and commissions are assumptions. No guarantee of future performance.",
  };
  mkdirSync("backtest-results", { recursive: true });
  writeFileSync("backtest-results/xauusd-m1-report.json", JSON.stringify(report, null, 2));
  writeFileSync("backtest-results/xauusd-m1-trades.csv", [
    Object.keys(trades[0] ?? { segment: "", side: "", entryTime: "", entry: "", exitTime: "", exit: "", netPnl: "" }).join(","),
    ...trades.map((t) => Object.values(t).join(",")),
  ].join("\n"));
  console.log(JSON.stringify({ candles: report.candles, assumptions: report.assumptions, train: report.train, holdout: report.holdout, targetMet: report.targetMet }, null, 2));
}

main();
