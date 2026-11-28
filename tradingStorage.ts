import type {
  AutonomousActionLog,
  StrategyParams,
  TraderMarketOpportunity,
  TradingLesson,
  XauTrade,
} from "../types/trading";

const TRADES_KEY = "tamas_ai_xau_trades_v1";
const LESSONS_KEY = "tamas_ai_xau_lessons_v1";
const STRATEGY_KEY = "tamas_ai_xau_strategy_v1";
const AUTONOMOUS_KEY = "tamas_ai_autonomous_mode_v1";
const AGENT_LOGS_KEY = "tamas_ai_agent_logs_v1";
const STAGED_SIGNALS_KEY = "tamas_trader_staged_signals_v1";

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

export function loadStagedSignals(): TraderMarketOpportunity[] {
  try {
    const raw = localStorage.getItem(STAGED_SIGNALS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TraderMarketOpportunity[]) : [];
  } catch {
    return [];
  }
}

export function saveStagedSignals(signals: TraderMarketOpportunity[]): void {
  try {
    localStorage.setItem(STAGED_SIGNALS_KEY, JSON.stringify(signals.slice(0, 50)));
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
