export const IMMUTABLE_MAX_RISK_PER_TRADE = 5;
export const IMMUTABLE_MAX_TOTAL_OPEN_RISK = 5;
export const IMMUTABLE_MAX_DAILY_LOSS = 20;
export const IMMUTABLE_MIN_RISK_REWARD = 2;

export type TradeDirection = "BUY" | "SELL";
export type TradingSession = "Ázsia" | "London" | "New York" | "Átfedés (LDN-NY)";

export interface XauTrade {
  id: string;
  symbol: "XAUUSD";
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskPercent: number;
  pnlAmount: number;
  pnlPercent: number;
  date: string; // YYYY-MM-DD
  session: TradingSession;
  signalId?: string;
  strategyVersion: string;
  mistakeTags: string[];
  notes: string;
  createdAt: number;
}

export interface OpenPositionPreview {
  id: string;
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  riskPercent: number;
  signalId: string;
}

export interface TradingLesson {
  id: string;
  title: string;
  category: "Hiba elkerülése" | "Belépési fegyelem" | "Kockázatkezelés" | "Sikeres minta";
  description: string;
  source: "AI elemzés" | "Saját tapasztalat";
  createdAt: number;
}

export interface StrategyParams {
  name: string;
  riskPerTradePercent: number; // max 5
  minRiskReward: number;
  allowedSessions: TradingSession[];
  allowMultiplePositions: boolean; // korlátlan darabszám az 5%-os összkockázaton belül
  preventDuplicateSignals: boolean;
  monitorCorrelatedExposure: boolean;
  excludeMistakeTrades: boolean;
}

export interface TradeStats {
  totalTrades: number;
  winCount: number;
  lossCount: number;
  breakevenCount: number;
  winRate: number;
  netPnlAmount: number;
  netPnlPercent: number;
  profitFactor: number;
  avgRiskReward: number;
  maxDrawdownPercent: number;
  todayDate: string;
  todayPnlPercent: number;
  todayLossPercent: number;
  dailyLimitReached: boolean;
  recurringMistakes: { tag: string; count: number; totalLossPercent: number }[];
  equityCurve: { index: number; label: string; cumulativePercent: number }[];
}

export interface BacktestResult {
  originalTradesCount: number;
  simulatedTradesCount: number;
  filteredOutCount: number;
  blockedByDailyLimitCount: number;
  blockedByDuplicateSignalCount: number;
  originalNetPercent: number;
  simulatedNetPercent: number;
  originalWinRate: number;
  simulatedWinRate: number;
  originalMaxDrawdown: number;
  simulatedMaxDrawdown: number;
  simulatedCurve: { index: number; label: string; original: number; simulated: number }[];
}

export interface AiTradeAnalysis {
  summary: string;
  winningPatterns: string[];
  losingPatterns: string[];
  recurringMistakes: string[];
  suggestedLessons: {
    title: string;
    category: TradingLesson["category"];
    description: string;
  }[];
  strategyCheckNote: string;
}

export interface VantageReadinessResponse {
  symbol: "XAUUSD";
  autoTradingEnabled: boolean;
  liveSafetyGatePassed: boolean;
  liveTradingHardLocked: boolean;
  bridgeUrlConfigured: boolean;
  bridgeUrlValid: boolean;
  bridgeTokenConfigured: boolean;
  autotradeReadyFlag: boolean;
  guardrails: {
    requireStopLoss: boolean;
    autoSelectTakeProfit: boolean;
    minRiskReward: number;
    maxPositionCountLimit: null;
    maxRiskPerTradePercent: number;
    maxTotalOpenRiskPercent: number;
    maxDailyLossPercent: number;
    aiCanModifyLimits: boolean;
    preventDuplicateSignals: boolean;
    monitorCorrelatedRisk: boolean;
  };
  architectureNotes: string[];
  securityChecklist: {
    id: string;
    label: string;
    passed: boolean;
    detail: string;
  }[];
}

export interface TraderValidationCheck {
  name: string;
  passed: boolean;
  message: string;
}

export interface TraderMarketOpportunity {
  id: string;
  signalId: string;
  symbol: "XAUUSD";
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskPercent: number;
  riskRewardRatio: number;
  dynamicSlRationale: string;
  dynamicTpRationale: string;
  setupReason: string;
  serverValidated: boolean;
  validationChecks: TraderValidationCheck[];
  executionStatus: "ELŐKÉSZÍTVE_TESZT" | "ELUTASÍTVA";
  createdAt: number;
}

export interface TraderScanResponse {
  dataSufficient: boolean;
  insufficientDataReason?: string;
  marketSummary: string;
  trendBias: string;
  volatilityAssessment: string;
  opportunities: TraderMarketOpportunity[];
  liveExecutionLocked: boolean;
  toolTraces?: string[];
}

export interface Win11BridgeStatusResponse {
  liveTradingAllowed: boolean;
  preparationMode: boolean;
  bridgeTokenConfigured: boolean;
  bridgeUrlConfigured: boolean;
  bridgeUrlValid: boolean;
  robotConnected: boolean;
  lastHeartbeatAt: number | null;
  lastRobotSnapshot: {
    terminalName: string;
    broker: string;
    accountMode: string;
    symbol: string;
    openPositionsCount: number;
  } | null;
  protocolEndpoints: {
    heartbeat: string;
    pollSignals: string;
    authScheme: string;
  };
}

export interface AutonomousActionLog {
  id: string;
  timestamp: number;
  source: "chat" | "trading_agent";
  actionType: "analysis" | "lesson_saved" | "trade_logged" | "backtest" | "mt5_open" | "mt5_close" | "mt5_blocked";
  summary: string;
  details?: string;
}

export const MISTAKE_TAG_OPTIONS: string[] = [
  "Túl szűk Stop Loss",
  "Késői belépés (FOMO)",
  "Hírkereskedés hirtelen kilengéssel",
  "Trend elleni nyitás",
  "Korai zárás félelemből",
  "Szabálytalan méretezés",
  "Azonos jelzésre duplázás",
  "Összefüggő pozíciók túlterhelése",
];
