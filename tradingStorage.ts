import type {
  AutonomousActionLog,
  StrategyParams,
  TradingLesson,
  XauTrade,
} from "../types/trading";
import { getTodayIsoDate } from "./tradingEngine";

const TRADES_KEY = "tamas_ai_xau_trades_v1";
const LESSONS_KEY = "tamas_ai_xau_lessons_v1";
const STRATEGY_KEY = "tamas_ai_xau_strategy_v1";
const AUTONOMOUS_KEY = "tamas_ai_autonomous_mode_v1";
const AGENT_LOGS_KEY = "tamas_ai_agent_logs_v1";

export function loadAutonomousMode(): boolean {
  try {
    return localStorage.getItem(AUTONOMOUS_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveAutonomousMode(enabled: boolean): void {
  try {
    localStorage.setItem(AUTONOMOUS_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore
  }
}

export function loadAgentLogs(): AutonomousActionLog[] {
  try {
    const raw = localStorage.getItem(AGENT_LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AutonomousActionLog[]) : [];
  } catch {
    return [];
  }
}

export function saveAgentLogs(logs: AutonomousActionLog[]): void {
  try {
    localStorage.setItem(AGENT_LOGS_KEY, JSON.stringify(logs.slice(0, 120)));
  } catch {
    // Ignore
  }
}

export const DEFAULT_STRATEGY_PARAMS: StrategyParams = {
  name: "Többpozíciós XAUUSD kockázatvédett stratégia",
  riskPerTradePercent: 2.5,
  minRiskReward: 2,
  allowedSessions: ["Ázsia", "London", "New York", "Átfedés (LDN-NY)"],
  allowMultiplePositions: true,
  preventDuplicateSignals: true,
  monitorCorrelatedExposure: true,
  excludeMistakeTrades: false,
};

export function loadXauTrades(): XauTrade[] {
  try {
    const raw = localStorage.getItem(TRADES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as XauTrade[]) : [];
  } catch {
    return [];
  }
}

export function saveXauTrades(trades: XauTrade[]): void {
  try {
    localStorage.setItem(TRADES_KEY, JSON.stringify(trades.slice(0, 500)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadTradingLessons(): TradingLesson[] {
  try {
    const raw = localStorage.getItem(LESSONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TradingLesson[]) : [];
  } catch {
    return [];
  }
}

export function saveTradingLessons(lessons: TradingLesson[]): void {
  try {
    localStorage.setItem(LESSONS_KEY, JSON.stringify(lessons.slice(0, 100)));
  } catch {
    // Ignore
  }
}

export function loadStrategyParams(): StrategyParams {
  try {
    const raw = localStorage.getItem(STRATEGY_KEY);
    if (!raw) return DEFAULT_STRATEGY_PARAMS;
    const parsed = JSON.parse(raw) as Partial<StrategyParams>;
    return {
      name:
        typeof parsed.name === "string" && parsed.name
          ? parsed.name
          : DEFAULT_STRATEGY_PARAMS.name,
      riskPerTradePercent:
        typeof parsed.riskPerTradePercent === "number"
          ? Math.min(Math.max(parsed.riskPerTradePercent, 0.5), 5)
          : DEFAULT_STRATEGY_PARAMS.riskPerTradePercent,
      minRiskReward:
        typeof parsed.minRiskReward === "number" ? Math.max(parsed.minRiskReward, 2) : 2,
      allowedSessions:
        Array.isArray(parsed.allowedSessions) && parsed.allowedSessions.length > 0
          ? parsed.allowedSessions
          : DEFAULT_STRATEGY_PARAMS.allowedSessions,
      allowMultiplePositions: true,
      preventDuplicateSignals:
        parsed.preventDuplicateSignals !== undefined ? Boolean(parsed.preventDuplicateSignals) : true,
      monitorCorrelatedExposure:
        parsed.monitorCorrelatedExposure !== undefined
          ? Boolean(parsed.monitorCorrelatedExposure)
          : true,
      excludeMistakeTrades: Boolean(parsed.excludeMistakeTrades),
    };
  } catch {
    return DEFAULT_STRATEGY_PARAMS;
  }
}

export function saveStrategyParams(params: StrategyParams): void {
  try {
    localStorage.setItem(
      STRATEGY_KEY,
      JSON.stringify({
        ...params,
        allowMultiplePositions: true,
        riskPerTradePercent: Math.min(Math.max(params.riskPerTradePercent, 0.5), 5),
        minRiskReward: Math.max(params.minRiskReward, 2),
      })
    );
  } catch {
    // Ignore
  }
}

export function createSampleXauTrades(): XauTrade[] {
  const today = getTodayIsoDate();
  const baseTime = Date.now() - 1000 * 60 * 60 * 24 * 6;
  return [
    {
      id: "sample_xau_1",
      symbol: "XAUUSD",
      direction: "BUY",
      entryPrice: 2642.5,
      stopLoss: 2634.5,
      takeProfit: 2658.5,
      riskPercent: 2.5,
      pnlAmount: 500,
      pnlPercent: 5.0,
      date: "2026-11-20",
      session: "London",
      signalId: "LDN_BOS_01",
      strategyVersion: "v1.0",
      mistakeTags: [],
      notes: "Tiszta struktúratörés utáni visszateszt a London nyitásban.",
      createdAt: baseTime,
    },
    {
      id: "sample_xau_2",
      symbol: "XAUUSD",
      direction: "BUY",
      entryPrice: 2648.0,
      stopLoss: 2641.0,
      takeProfit: 2662.0,
      riskPercent: 2.5,
      pnlAmount: 500,
      pnlPercent: 5.0,
      date: "2026-11-20",
      session: "London",
      signalId: "LDN_CONT_02",
      strategyVersion: "v1.0",
      mistakeTags: [],
      notes: "Második, különálló folytatási jelzés; az együttes kockázat 5% alatt maradt.",
      createdAt: baseTime + 3600000,
    },
    {
      id: "sample_xau_3",
      symbol: "XAUUSD",
      direction: "SELL",
      entryPrice: 2661.0,
      stopLoss: 2665.0,
      takeProfit: 2649.0,
      riskPercent: 3.0,
      pnlAmount: -300,
      pnlPercent: -3.0,
      date: "2026-11-21",
      session: "New York",
      signalId: "NY_REV_01",
      strategyVersion: "v1.0",
      mistakeTags: ["Túl szűk Stop Loss", "Hírkereskedés hirtelen kilengéssel"],
      notes: "Amerikai makroadat előtt nyitva, a kanóc kiverte a szűk SL-t.",
      createdAt: baseTime + 86400000,
    },
    {
      id: "sample_xau_4",
      symbol: "XAUUSD",
      direction: "SELL",
      entryPrice: 2675.2,
      stopLoss: 2682.2,
      takeProfit: 2661.2,
      riskPercent: 5.0,
      pnlAmount: -500,
      pnlPercent: -5.0,
      date: "2026-11-25",
      session: "Ázsia",
      signalId: "ASIA_FADE_01",
      strategyVersion: "v1.0",
      mistakeTags: ["Trend elleni nyitás", "Késői belépés (FOMO)"],
      notes: "Erős emelkedő trend ellen nyitva alacsony ázsiai likviditásban.",
      createdAt: baseTime + 86400000 * 4,
    },
    {
      id: "sample_xau_5",
      symbol: "XAUUSD",
      direction: "BUY",
      entryPrice: 2668.4,
      stopLoss: 2660.4,
      takeProfit: 2684.4,
      riskPercent: 2.5,
      pnlAmount: 500,
      pnlPercent: 5.0,
      date: today,
      session: "London",
      signalId: "LDN_TREND_05",
      strategyVersion: "v1.0",
      mistakeTags: [],
      notes: "Trendirányú folytatás, pontos Stop Loss elhelyezés.",
      createdAt: baseTime + 86400000 * 5,
    },
  ];
}
