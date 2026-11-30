import { useCallback, useEffect, useMemo, useState } from "react";

type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tick_volume?: number;
};

type Analysis = {
  candles: Candle[];
  ema20: number;
  ema50: number;
  rsi14: number;
  atr14: number;
  signal: "BUY" | "SELL" | "WAIT";
  reason: string;
};

function numeric(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeCandles(payload: unknown): Candle[] {
  const root = payload as Record<string, unknown> | unknown[];
  let rows: unknown[] = [];
  if (Array.isArray(root)) rows = root;
  else if (root && typeof root === "object") {
    const obj = root as Record<string, unknown>;
    for (const key of ["candles", "rates", "data", "items"]) {
      if (Array.isArray(obj[key])) {
        rows = obj[key] as unknown[];
        break;
      }
    }
  }

  return rows.flatMap((row): Candle[] => {
    const item = row as Record<string, unknown>;
    const rawTime = item.time ?? item.timestamp ?? item.date;
    const time = typeof rawTime === "string" && !/^\\d+(\\.\\d+)?$/.test(rawTime)
      ? (Number.isFinite(Date.parse(rawTime)) ? Date.parse(rawTime) / 1000 : null)
      : numeric(rawTime);
    const open = numeric(item.open ?? item.Open);
    const high = numeric(item.high ?? item.High);
    const low = numeric(item.low ?? item.Low);
    const close = numeric(item.close ?? item.Close);
    if (time === null || open === null || high === null || low === null || close === null) return [];
    return [{
      time,
      open,
      high,
      low,
      close,
      tick_volume: numeric(item.tick_volume ?? item.volume) ?? undefined,
    }];
  }).sort((a, b) => a.time - b.time);
}

function ema(values: number[], period: number): number {
  const k = 2 / (period + 1);
  let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (let i = period; i < values.length; i++) result = values[i] * k + result * (1 - k);
  return result;
}

function rsi(values: number[], period = 14): number {
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    if (change >= 0) gains += change;
    else losses -= change;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(0, change)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -change)) / period;
  }
  if (avgGain === 0 && avgLoss === 0) return 50;
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atr(candles: Candle[], period = 14): number {
  const ranges = candles.slice(1).map((c, i) => Math.max(
    c.high - c.low,
    Math.abs(c.high - candles[i].close),
    Math.abs(c.low - candles[i].close)
  ));
  if (ranges.length < period) return 0;
  return ranges.slice(-period).reduce((sum, value) => sum + value, 0) / period;
}

function analyze(candles: Candle[]): Analysis | null {
  if (candles.length < 51) return null;
  const closes = candles.map((c) => c.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const rsi14 = rsi(closes);
  const atr14 = atr(candles);
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  let signal: Analysis["signal"] = "WAIT";
  let reason = "Nincs egyértelmű trend + momentum megerősítés; várakozás.";
  if (last.close > ema20 && ema20 > ema50 && rsi14 >= 50 && rsi14 <= 70 && last.close > previous.high) {
    signal = "BUY";
    reason = "Emelkedő EMA-sorrend, pozitív RSI és az előző lezárt gyertya maximumának áttörése.";
  } else if (last.close < ema20 && ema20 < ema50 && rsi14 <= 50 && rsi14 >= 30 && last.close < previous.low) {
    signal = "SELL";
    reason = "Csökkenő EMA-sorrend, negatív RSI és az előző lezárt gyertya minimumának letörése.";
  }
  return { candles, ema20, ema50, rsi14, atr14, signal, reason };
}

function fmt(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(2) : "—";
}

export function XauM1Analyzer() {
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [symbolSpec, setSymbolSpec] = useState<{ tick_size: number; tick_value_loss: number; volume_min: number; volume_max: number; volume_step: number } | null>(null);
  const [riskPercent, setRiskPercent] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [candleResponse, accountResponse, specResponse] = await Promise.all([
        fetch("/api/trading/mt5/candles/XAUUSD/M1?count=120", { cache: "no-store" }),
        fetch("/api/trading/mt5/account", { cache: "no-store" }),
        fetch("/api/trading/mt5/symbol-spec/XAUUSD", { cache: "no-store" }),
      ]);
      const candlePayload = await candleResponse.json().catch(() => ({}));
      if (!candleResponse.ok) {
        throw new Error((candlePayload as { error?: string }).error || `M1 gyertya lekérési hiba (HTTP ${candleResponse.status}).`);
      }
      const candles = normalizeCandles(candlePayload);
      if (candles.length < 51) {
        throw new Error(`Kevés lezárt M1 gyertya érkezett (${candles.length}/51). Ellenőrizd, hogy az MT5-ben az XAUUSD szimbólum elérhető-e.`);
      }
      const result = analyze(candles);
      if (!result) throw new Error("Nem sikerült kiszámítani az indikátorokat.");
      setAnalysis(result);

      if (accountResponse.ok) {
        const accountPayload = await accountResponse.json().catch(() => ({})) as {
          account?: { balance?: number };
        };
        const value = numeric(accountPayload.account?.balance);
        setBalance(value);
      } else {
        setBalance(null);
      }
      if (specResponse.ok) {
        const specPayload = await specResponse.json().catch(() => ({})) as Record<string, unknown>;
        const candidate = {
          tick_size: numeric(specPayload.tick_size),
          tick_value_loss: numeric(specPayload.tick_value_loss),
          volume_min: numeric(specPayload.volume_min),
          volume_max: numeric(specPayload.volume_max),
          volume_step: numeric(specPayload.volume_step),
        };
        if (Object.values(candidate).every((v) => v !== null && v > 0)) {
          setSymbolSpec(candidate as { tick_size: number; tick_value_loss: number; volume_min: number; volume_max: number; volume_step: number });
        } else setSymbolSpec(null);
      } else setSymbolSpec(null);
      setUpdatedAt(Date.now());
    } catch (err) {
      setAnalysis(null);
      setError(err instanceof Error ? err.message : "Nem sikerült lekérni az M1 adatokat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const levels = useMemo(() => {
    if (!analysis || analysis.signal === "WAIT" || analysis.atr14 <= 0) return null;
    const entry = analysis.candles[analysis.candles.length - 1].close;
    const distance = analysis.atr14 * 1.5;
    const isBuy = analysis.signal === "BUY";
    const stopLoss = isBuy ? entry - distance : entry + distance;
    const takeProfit = isBuy ? entry + distance * 2 : entry - distance * 2;
    const riskAmount = balance !== null ? balance * riskPercent / 100 : null;
    const riskPerLot = symbolSpec
      ? (Math.abs(entry - stopLoss) / symbolSpec.tick_size) * symbolSpec.tick_value_loss
      : null;
    const rawLots = riskAmount !== null && riskPerLot !== null && riskPerLot > 0
      ? riskAmount / riskPerLot : null;
    const lots = rawLots !== null && symbolSpec
      ? Math.floor((rawLots + 1e-10) / symbolSpec.volume_step) * symbolSpec.volume_step
      : null;
    const minLotRisk = symbolSpec && riskPerLot !== null
      ? riskPerLot * symbolSpec.volume_min : null;
    const lotAllowed = lots !== null && symbolSpec !== null &&
      lots >= symbolSpec.volume_min && lots <= symbolSpec.volume_max;
    return { entry, stopLoss, takeProfit, distance, riskAmount, riskPerLot, lots, minLotRisk, lotAllowed };
  }, [analysis, balance, riskPercent, symbolSpec]);

  const latest = analysis?.candles[analysis.candles.length - 1];

  return (
    <section className="lg:col-span-12 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">XAUUSD automatikus M1 elemző</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Valós MT5 adatok · lezárt gyertyák · percenkénti frissítés · csak szimulált jelzés</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-60">
          {loading ? "Frissítés..." : "M1 adatok frissítése"}
        </button>
      </div>

      {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}

      {analysis && latest && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-[11px] text-slate-500">Utolsó lezárt ár</p>
              <p className="text-lg font-semibold tabular-nums">{fmt(latest.close)}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-[11px] text-slate-500">EMA 20 / 50</p>
              <p className="text-sm font-semibold tabular-nums">{fmt(analysis.ema20)} / {fmt(analysis.ema50)}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-[11px] text-slate-500">RSI 14</p>
              <p className="text-lg font-semibold tabular-nums">{fmt(analysis.rsi14)}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-[11px] text-slate-500">ATR 14</p>
              <p className="text-lg font-semibold tabular-nums">{fmt(analysis.atr14)}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
              <p className="text-[11px] text-slate-500">M1 gyertyák</p>
              <p className="text-lg font-semibold tabular-nums">{analysis.candles.length} db</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className={`px-4 py-2 rounded-xl text-sm font-bold ${analysis.signal === "BUY" ? "bg-emerald-100 text-emerald-800" : analysis.signal === "SELL" ? "bg-rose-100 text-rose-800" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>
              {analysis.signal === "WAIT" ? "VÁRAKOZÁS" : analysis.signal}
            </span>
            <p className="text-xs text-slate-600 dark:text-slate-300">{analysis.reason}</p>
          </div>

          {levels && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div><p className="text-[11px] text-slate-500">Szimulált belépő</p><p className="font-semibold tabular-nums">{fmt(levels.entry)}</p></div>
              <div><p className="text-[11px] text-slate-500">Stop Loss (1.5 × ATR)</p><p className="font-semibold tabular-nums">{fmt(levels.stopLoss)}</p></div>
              <div><p className="text-[11px] text-slate-500">Take Profit (1:2)</p><p className="font-semibold tabular-nums">{fmt(levels.takeProfit)}</p></div>
              <div>
                <label className="text-[11px] text-slate-500" htmlFor="m1-risk">Kockázat / számla</label>
                <select id="m1-risk" value={riskPercent} onChange={(e) => setRiskPercent(Number(e.target.value))} className="block mt-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1 text-sm">
                  <option value={0.5}>0,5%</option><option value={1}>1%</option><option value={2}>2%</option><option value={2.5}>2,5%</option><option value={5}>5%</option>
                </select>
                <p className="text-xs font-semibold mt-1">{levels.riskAmount !== null ? fmt(levels.riskAmount) : "—"} USD tervezett kockázat</p>
                <p className="text-xs mt-1">Számított lotméret: {levels.lotAllowed ? levels.lots?.toFixed(2) : "NEM ENGEDÉLYEZHETŐ"}</p>
                {symbolSpec && levels.minLotRisk !== null && !levels.lotAllowed && <p className="text-xs text-rose-600 mt-1">A minimum {symbolSpec.volume_min.toFixed(2)} lot becsült vesztesége SL-nél {fmt(levels.minLotRisk)} USD, ami meghaladja a választott {fmt(levels.riskAmount)} USD kockázati keretet.</p>}
                {!symbolSpec && <p className="text-xs text-amber-600 mt-1">A szimbólum specifikációja nem érhető el; lotméret nem számítható.</p>}
              </div>
            </div>
          )}
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {updatedAt ? `Utolsó frissítés: ${new Date(updatedAt).toLocaleTimeString("hu-HU")}` : ""}
            {" · "}A lotméret a Vantage MT5 tick- és volumenadataiból számított becslés. Csak olvasási/szimulációs adat: nem küld megbízást, és margin-ellenőrzést sem végez.
          </p>
        </>
      )}
    </section>
  );
}
