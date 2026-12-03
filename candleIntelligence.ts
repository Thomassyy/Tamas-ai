export interface OhlcCandle {
  time?: string | number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface CandlePattern {
  name: string;
  direction: "bullish" | "bearish" | "neutral";
  index: number;
  description: string;
  strength: "weak" | "moderate" | "strong";
}

export interface CandleAnalysis {
  candleCount: number;
  latestClose: number;
  atr14: number;
  rsi14: number | null;
  ema20: number | null;
  ema50: number | null;
  trend: "bullish" | "bearish" | "sideways" | "insufficient_data";
  patterns: CandlePattern[];
  bias: "BUY" | "SELL" | "WAIT";
  confidenceScore: number;
  warnings: string[];
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function validCandle(c: OhlcCandle): boolean {
  return finite(c.open) && finite(c.high) && finite(c.low) && finite(c.close) &&
    c.low > 0 && c.high >= Math.max(c.open, c.close) &&
    c.low <= Math.min(c.open, c.close);
}

function body(c: OhlcCandle): number { return Math.abs(c.close - c.open); }
function range(c: OhlcCandle): number { return c.high - c.low; }
function upperWick(c: OhlcCandle): number { return c.high - Math.max(c.open, c.close); }
function lowerWick(c: OhlcCandle): number { return Math.min(c.open, c.close) - c.low; }
function bullish(c: OhlcCandle): boolean { return c.close > c.open; }
function bearish(c: OhlcCandle): boolean { return c.close < c.open; }

function ema(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const alpha = 2 / (period + 1);
  let result = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const value of values.slice(period)) result = value * alpha + result * (1 - alpha);
  return result;
}

function calculateRsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const delta = values[i] - values[i - 1];
    if (delta > 0) gains += delta;
    else losses -= delta;
  }
  if (losses === 0) return gains === 0 ? 50 : 100;
  const rs = (gains / period) / (losses / period);
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function calculateAtr(candles: OhlcCandle[], period = 14): number {
  const start = Math.max(1, candles.length - period);
  const trs: number[] = [];
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close)));
  }
  return trs.length ? Number((trs.reduce((a, b) => a + b, 0) / trs.length).toFixed(3)) : 0;
}

function trendOf(closes: number[], e20: number | null, e50: number | null): CandleAnalysis["trend"] {
  if (closes.length < 20) return "insufficient_data";
  const recent = closes.slice(-10);
  const rising = recent[recent.length - 1] > recent[0];
  if (e20 !== null && e50 !== null && e20 > e50 && rising) return "bullish";
  if (e20 !== null && e50 !== null && e20 < e50 && !rising) return "bearish";
  const delta = recent[recent.length - 1] - recent[0];
  const base = Math.max(Math.abs(recent[0]), 1);
  return Math.abs(delta / base) < 0.0005 ? "sideways" : rising ? "bullish" : "bearish";
}

/** Parse JSON candle arrays or CSV with open/high/low/close headers. */
export function parseOhlcText(input: string): OhlcCandle[] {
  const text = input.trim();
  if (!text) return [];
  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.candles) ? parsed.candles : [];
      return rows.map((row: Record<string, unknown>) => ({
        time: typeof row.time === "string" || typeof row.time === "number" ? row.time : undefined,
        open: Number(row.open ?? row.Open ?? row.o),
        high: Number(row.high ?? row.High ?? row.h),
        low: Number(row.low ?? row.Low ?? row.l),
        close: Number(row.close ?? row.Close ?? row.c),
        volume: row.volume === undefined ? undefined : Number(row.volume),
      })).filter(validCandle);
    } catch { return []; }
  }

  const rows = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (rows.length < 2) return [];
  const delimiter = rows[0].includes(";") ? ";" : ",";
  const headers = rows[0].toLowerCase().split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ""));
  const find = (...names: string[]) => headers.findIndex((h) => names.includes(h));
  const oi = find("open", "o"), hi = find("high", "h"), li = find("low", "l"), ci = find("close", "c");
  const ti = find("time", "timestamp", "date", "datetime");
  const vi = find("volume", "vol", "tick_volume");
  if ([oi, hi, li, ci].some((i) => i < 0)) return [];
  return rows.slice(1).map((line) => {
    const cols = line.split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ""));
    return {
      time: ti >= 0 ? cols[ti] : undefined,
      open: Number(cols[oi]), high: Number(cols[hi]), low: Number(cols[li]), close: Number(cols[ci]),
      volume: vi >= 0 ? Number(cols[vi]) : undefined,
    };
  }).filter(validCandle);
}

export function analyzeCandles(input: OhlcCandle[]): CandleAnalysis {
  const candles = input.filter(validCandle).slice(-5000);
  const warnings: string[] = [];
  if (candles.length < 20) warnings.push("Legalább 20 érvényes gyertya szükséges a trend megbízhatóbb becsléséhez.");
  if (candles.length < 3) warnings.push("Legalább 3 gyertya szükséges az alakzatfelismeréshez.");
  const closes = candles.map((c) => c.close);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const rsi = calculateRsi(closes);
  const trend = trendOf(closes, e20, e50);
  const patterns: CandlePattern[] = [];
  const add = (name: string, direction: CandlePattern["direction"], index: number, description: string, strength: CandlePattern["strength"] = "moderate") =>
    patterns.push({ name, direction, index, description, strength });

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i], r = Math.max(range(c), 1e-9), b = body(c);
    const prev = candles[i - 1], prev2 = candles[i - 2];
    const smallBody = b / r <= 0.1;
    if (smallBody) {
      add("Doji", "neutral", i, "Kicsi test: bizonytalanság, önmagában nem belépési jel.", "weak");
      if (lowerWick(c) / r >= 0.65 && upperWick(c) / r <= 0.1) add("Dragonfly Doji", "bullish", i, "Hosszú alsó kanóc, a mélyebb árakat visszavették.", "moderate");
      if (upperWick(c) / r >= 0.65 && lowerWick(c) / r <= 0.1) add("Gravestone Doji", "bearish", i, "Hosszú felső kanóc, a magasabb árakat elutasították.", "moderate");
    }
    if (b / r >= 0.7 && upperWick(c) / r <= 0.08 && lowerWick(c) / r <= 0.08) {
      add(bullish(c) ? "Bullish Marubozu" : "Bearish Marubozu", bullish(c) ? "bullish" : "bearish", i, "Nagy test, minimális kanóc: erős gyertyán belüli iránydominancia.", "strong");
    }
    if (lowerWick(c) >= b * 2 && upperWick(c) <= b * 0.6 && b / r <= 0.35) {
      add("Hammer / Hanging Man alakzat", "neutral", i, "Kalapács-szerű forma; a trend és az előzmény dönti el, hogy fordulós vagy folytató jellegű.", "moderate");
    }
    if (upperWick(c) >= b * 2 && lowerWick(c) <= b * 0.6 && b / r <= 0.35) {
      add("Inverted Hammer / Shooting Star alakzat", "neutral", i, "Fordított kalapács-szerű forma; megerősítés nélkül nem irányjelzés.", "moderate");
    }
    if (prev) {
      if (bullish(c) && bearish(prev) && c.open <= prev.close && c.close >= prev.open) add("Bullish Engulfing", "bullish", i, "A zöld gyertya teste elnyeli az előző piros testet.", "strong");
      if (bearish(c) && bullish(prev) && c.open >= prev.close && c.close <= prev.open) add("Bearish Engulfing", "bearish", i, "A piros gyertya teste elnyeli az előző zöld testet.", "strong");
      if (range(c) < range(prev) * 0.65 && c.high < prev.high && c.low > prev.low) add("Inside Bar", "neutral", i, "Szűkülés és kitörésre váró helyzet; az irányt a kitörés adja.", "moderate");
      if (c.high > prev.high && c.low < prev.low) add("Outside Bar", bullish(c) ? "bullish" : bearish(c) ? "bearish" : "neutral", i, "Az előző gyertya teljes tartományát lefedő gyertya.", "moderate");
      if (bearish(prev) && bullish(c) && c.open < prev.low + range(prev) * 0.25 && c.close > prev.open - body(prev) * 0.5) add("Piercing Line", "bullish", i, "Bullish visszafordulási minta; korábbi eső trendben erősebb.", "strong");
      if (bullish(prev) && bearish(c) && c.open > prev.high - range(prev) * 0.25 && c.close < prev.open + body(prev) * 0.5) add("Dark Cloud Cover", "bearish", i, "Bearish visszafordulási minta; korábbi emelkedő trendben erősebb.", "strong");
      if (body(c) < body(prev) * 0.55 && Math.max(c.open, c.close) < Math.max(prev.open, prev.close) && Math.min(c.open, c.close) > Math.min(prev.open, prev.close)) add(bearish(prev) ? "Bullish Harami jelölt" : "Bearish Harami jelölt", "neutral", i, "Kis test az előző test belsejében; megerősítő gyertya szükséges.", "weak");
      if (Math.abs(c.high - prev.high) <= r * 0.08) add("Tweezer Top jelölt", "bearish", i, "Két egymáshoz közeli lokális csúcs.", "weak");
      if (Math.abs(c.low - prev.low) <= r * 0.08) add("Tweezer Bottom jelölt", "bullish", i, "Két egymáshoz közeli lokális mélypont.", "weak");
    }
    if (prev && prev2) {
      if (bearish(prev2) && body(prev) / Math.max(range(prev), 1e-9) < 0.25 && bullish(c) && c.close > (prev2.open + prev2.close) / 2) add("Morning Star jelölt", "bullish", i, "Háromgyertyás bullish fordulós szerkezet.", "strong");
      if (bullish(prev2) && body(prev) / Math.max(range(prev), 1e-9) < 0.25 && bearish(c) && c.close < (prev2.open + prev2.close) / 2) add("Evening Star jelölt", "bearish", i, "Háromgyertyás bearish fordulós szerkezet.", "strong");
      if (bullish(candles[i - 2]) && bullish(prev) && bullish(c) && candles[i - 2].close < prev.close && prev.close < c.close) add("Three White Soldiers jelölt", "bullish", i, "Három egymást követő magasabb zárású emelkedő gyertya.", "strong");
      if (bearish(candles[i - 2]) && bearish(prev) && bearish(c) && candles[i - 2].close > prev.close && prev.close > c.close) add("Three Black Crows jelölt", "bearish", i, "Három egymást követő alacsonyabb zárású eső gyertya.", "strong");
    }
  }

  const latest = candles[candles.length - 1];
  const recent = patterns.filter((p) => p.index >= Math.max(0, candles.length - 3));
  let score = 0;
  for (const p of recent) score += (p.direction === "bullish" ? 1 : p.direction === "bearish" ? -1 : 0) * (p.strength === "strong" ? 2 : p.strength === "moderate" ? 1 : 0.4);
  if (trend === "bullish") score += 1;
  if (trend === "bearish") score -= 1;
  if (rsi !== null && rsi >= 70) score -= 0.5;
  if (rsi !== null && rsi <= 30) score += 0.5;
  const bias = score >= 2 ? "BUY" : score <= -2 ? "SELL" : "WAIT";
  const confidenceScore = Math.min(95, Math.round(Math.abs(score) * 15 + Math.min(candles.length, 100) / 10));
  if (candles.length < 50) warnings.push("50-nél kevesebb gyertya: az EMA50 és a piaci környezet becslése korlátozott.");
  if (recent.length === 0) warnings.push("A legutóbbi 3 gyertyán nem találtam felsorolt klasszikus alakzatot.");
  warnings.push("A felismerés szabályalapú és közelítő; a confidenceScore nem statisztikai nyerési valószínűség.");
  return {
    candleCount: candles.length,
    latestClose: latest?.close ?? 0,
    atr14: calculateAtr(candles),
    rsi14: rsi,
    ema20: e20,
    ema50: e50,
    trend,
    patterns: recent,
    bias,
    confidenceScore,
    warnings,
  };
}
