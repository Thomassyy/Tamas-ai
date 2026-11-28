import { useState, useEffect, useMemo, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Plus,
  Trash2,
  ShieldCheck,
  Lock,
  TrendingUp,
  AlertTriangle,
  Brain,
  FlaskConical,
  BookMarked,
  CheckCircle2,
  XCircle,
  Loader2,
  Bot,
  ImagePlus,
  X,
  Play,
  Radar,
  FileSpreadsheet,
  Monitor,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import { EquityChart } from "./EquityChart";
import type { ClientActionPayload } from "../../App";
import {
  IMMUTABLE_MAX_DAILY_LOSS,
  IMMUTABLE_MAX_RISK_PER_TRADE,
  IMMUTABLE_MAX_TOTAL_OPEN_RISK,
  IMMUTABLE_MIN_RISK_REWARD,
  MISTAKE_TAG_OPTIONS,
  type AiTradeAnalysis,
  type AutonomousActionLog,
  type OpenPositionPreview,
  type StrategyParams,
  type TradeDirection,
  type TraderMarketOpportunity,
  type TraderScanResponse,
  type TradingLesson,
  type TradingSession,
  type VantageReadinessResponse,
  type Win11BridgeStatusResponse,
  type XauTrade,
} from "../../types/trading";
import {
  calculatePlannedRiskReward,
  calculateTradeStats,
  computeAutoTakeProfit,
  getTodayIsoDate,
  runStrategyBacktest,
} from "../../utils/tradingEngine";
import {
  DEFAULT_STRATEGY_PARAMS,
  loadStagedSignals,
  loadStrategyParams,
  saveStagedSignals,
  saveStrategyParams,
} from "../../utils/tradingStorage";

type TradingSubTab =
  | "scanner"
  | "journal"
  | "autonomous"
  | "learning"
  | "backtest"
  | "vantage";

interface TradingWorkspaceProps {
  trades: XauTrade[];
  setTrades: React.Dispatch<React.SetStateAction<XauTrade[]>>;
  lessons: TradingLesson[];
  setLessons: React.Dispatch<React.SetStateAction<TradingLesson[]>>;
  autonomousEnabled: boolean;
  onToggleAutonomous: () => void;
  agentLogs: AutonomousActionLog[];
  onClearAgentLogs: () => void;
  onApplyActions: (actions: ClientActionPayload[], source: "chat" | "trading_agent") => void;
  buildAppContext: () => Record<string, unknown>;
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatLogTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat("hu-HU", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

const ALL_SESSIONS: TradingSession[] = [
  "Ázsia",
  "London",
  "New York",
  "Átfedés (LDN-NY)",
];

export function TradingWorkspace({
  trades,
  setTrades,
  lessons,
  setLessons,
  autonomousEnabled,
  onToggleAutonomous,
  agentLogs,
  onClearAgentLogs,
  onApplyActions,
  buildAppContext,
}: TradingWorkspaceProps) {
  const [subTab, setSubTab] = useState<TradingSubTab>("scanner");
  const [appliedStrategy, setAppliedStrategy] = useState<StrategyParams>(() =>
    loadStrategyParams()
  );
  const [draftStrategy, setDraftStrategy] = useState<StrategyParams>(() =>
    loadStrategyParams()
  );
  const [stagedSignals, setStagedSignals] = useState<TraderMarketOpportunity[]>(() =>
    loadStagedSignals()
  );

  // Scanner (Piacelemző és Jelzések) state — real market inputs only
  const [scannerChart, setScannerChart] = useState<{
    name: string;
    mimeType: string;
    dataBase64: string;
    previewUrl: string;
  } | null>(null);
  const [scannerDataFile, setScannerDataFile] = useState<{
    name: string;
    content: string;
  } | null>(null);
  const [scannerMarketText, setScannerMarketText] = useState("");
  const [scannerRiskPercent, setScannerRiskPercent] = useState("2.5");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<TraderScanResponse | null>(null);
  const scannerChartInputRef = useRef<HTMLInputElement | null>(null);
  const scannerFileInputRef = useRef<HTMLInputElement | null>(null);

  // Trade logging form state (no fabricated default prices)
  const [direction, setDirection] = useState<TradeDirection>("BUY");
  const [entryPrice, setEntryPrice] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [autoTpEnabled, setAutoTpEnabled] = useState(true);
  const [riskPercent, setRiskPercent] = useState("2.5");
  const [pnlAmount, setPnlAmount] = useState("");
  const [pnlPercent, setPnlPercent] = useState("");
  const [tradeDate, setTradeDate] = useState(() => getTodayIsoDate());
  const [session, setSession] = useState<TradingSession>("London");
  const [signalId, setSignalId] = useState("");
  const [selectedMistakes, setSelectedMistakes] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // AI analysis state
  const [analysis, setAnalysis] = useState<AiTradeAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  // Manual lesson form
  const [lessonTitle, setLessonTitle] = useState("");
  const [lessonCategory, setLessonCategory] =
    useState<TradingLesson["category"]>("Kockázatkezelés");
  const [lessonDesc, setLessonDesc] = useState("");

  // Vantage Windows 11 MT5 readiness & dry-run validator state (no fake pre-seeded positions)
  const [readiness, setReadiness] = useState<VantageReadinessResponse | null>(null);
  const [win11Bridge, setWin11Bridge] = useState<Win11BridgeStatusResponse | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(false);
  const [dryOpenPositions, setDryOpenPositions] = useState<OpenPositionPreview[]>([]);
  const [dryDirection, setDryDirection] = useState<TradeDirection>("BUY");
  const [dryEntry, setDryEntry] = useState("");
  const [drySl, setDrySl] = useState("");
  const [dryTp, setDryTp] = useState("");
  const [dryAutoTp, setDryAutoTp] = useState(true);
  const [dryRisk, setDryRisk] = useState("2.5");
  const [drySignalId, setDrySignalId] = useState("");
  const [dryTodayLoss, setDryTodayLoss] = useState("0");
  const [dryResult, setDryResult] = useState<{
    approvedForDryRun: boolean;
    autoExecutionAllowed: boolean;
    checks: { name: string; passed: boolean; message: string }[];
    summary: string;
  } | null>(null);
  const [validatingDryRun, setValidatingDryRun] = useState(false);

  const [strategyAppliedNotice, setStrategyAppliedNotice] = useState<string | null>(null);

  // Autonomous agent chart/market runner state
  const [autoInstruction, setAutoInstruction] = useState(
    "Elemezd a feltöltött valódi XAUUSD piaci adatokat, ellenőrizd a naplót és a megőrzött tanulságokat, majd készíts döntési jelentést!"
  );
  const [marketDataText, setMarketDataText] = useState("");
  const [chartImage, setChartImage] = useState<{
    name: string;
    mimeType: string;
    dataBase64: string;
    previewUrl: string;
  } | null>(null);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoReport, setAutoReport] = useState<string | null>(null);
  const [autoTraces, setAutoTraces] = useState<string[]>([]);
  const [autoError, setAutoError] = useState<string | null>(null);
  const chartInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    saveStrategyParams(appliedStrategy);
  }, [appliedStrategy]);

  useEffect(() => {
    saveStagedSignals(stagedSignals);
  }, [stagedSignals]);

  const stats = useMemo(() => calculateTradeStats(trades), [trades]);
  const backtestResult = useMemo(
    () => runStrategyBacktest(trades, draftStrategy),
    [trades, draftStrategy]
  );

  useEffect(() => {
    setDryTodayLoss(String(stats.todayLossPercent));
  }, [stats.todayLossPercent]);

  const fetchReadiness = async () => {
    setLoadingReadiness(true);
    try {
      const [readyRes, bridgeRes] = await Promise.all([
        fetch("/api/trading/readiness"),
        fetch("/api/trader/win11-bridge/status"),
      ]);
      if (readyRes.ok) {
        const data = (await readyRes.json()) as VantageReadinessResponse;
        setReadiness(data);
      }
      if (bridgeRes.ok) {
        const bridgeData = (await bridgeRes.json()) as Win11BridgeStatusResponse;
        setWin11Bridge(bridgeData);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoadingReadiness(false);
    }
  };

  useEffect(() => {
    if (!readiness || !win11Bridge) {
      void fetchReadiness();
    }
  }, [readiness, win11Bridge]);

  useEffect(() => {
    if (!autoTpEnabled) return;
    const autoTp = computeAutoTakeProfit(
      direction,
      Number(entryPrice),
      Number(stopLoss),
      IMMUTABLE_MIN_RISK_REWARD
    );
    if (autoTp > 0) {
      setTakeProfit(String(autoTp));
    }
  }, [autoTpEnabled, direction, entryPrice, stopLoss]);

  useEffect(() => {
    if (!dryAutoTp) return;
    const autoTp = computeAutoTakeProfit(
      dryDirection,
      Number(dryEntry),
      Number(drySl),
      IMMUTABLE_MIN_RISK_REWARD
    );
    if (autoTp > 0) {
      setDryTp(String(autoTp));
    }
  }, [dryAutoTp, dryDirection, dryEntry, drySl]);

  const handleScannerChartUpload = (file: File) => {
    const mime = file.type;
    if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) {
      setScanError("Csak PNG, JPG vagy WEBP grafikon képfájl tölthető fel.");
      return;
    }
    if (file.size > 7 * 1024 * 1024) {
      setScanError("A grafikon kép mérete legfeljebb 7 MB lehet.");
      return;
    }
    setScanError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      setScannerChart({
        name: file.name,
        mimeType: mime,
        dataBase64: base64,
        previewUrl: result,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleScannerDataFileUpload = (file: File) => {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".csv") && !lower.endsWith(".json") && !lower.endsWith(".txt")) {
      setScanError("Piaci adatfájlként csak CSV, JSON vagy TXT formátum tölthető fel.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setScanError("A piaci adatfájl mérete legfeljebb 2 MB lehet.");
      return;
    }
    setScanError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setScannerDataFile({ name: file.name, content: text });
    };
    reader.readAsText(file, "UTF-8");
  };

  const handleRunTraderScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannerChart && !scannerDataFile && !scannerMarketText.trim()) {
      setScanError(
        "Valódi elemzéshez tölts fel egy XAUUSD grafikon képet, piaci adatfájlt (.csv/.json/.txt) vagy illessz be valós árszinteket."
      );
      return;
    }

    setScanning(true);
    setScanError(null);

    try {
      const res = await fetch("/api/trader/scan-setups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chartImage: scannerChart
            ? { mimeType: scannerChart.mimeType, dataBase64: scannerChart.dataBase64 }
            : null,
          marketDataFileName: scannerDataFile?.name ?? "",
          marketDataFileContent: scannerDataFile?.content ?? "",
          marketDataText: scannerMarketText.trim(),
          riskPerTradePercent: Math.min(
            Math.max(Number(scannerRiskPercent) || 2.5, 0.5),
            IMMUTABLE_MAX_RISK_PER_TRADE
          ),
          openPositions: dryOpenPositions,
          todayLossPercent: stats.todayLossPercent,
          lessons,
        }),
      });

      const data = (await res.json()) as TraderScanResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Nem sikerült a piaci elemzés futtatása.");
      }

      setScanResult(data);
      if (Array.isArray(data.opportunities) && data.opportunities.length > 0) {
        setStagedSignals((prev) => [...data.opportunities, ...prev].slice(0, 30));
      }

      onApplyActions(
        [
          {
            type: "agent_log",
            payload: {
              actionType: "analysis",
              summary: data.dataSufficient
                ? `TAMÁS TRADER elemzés kész: ${data.opportunities.length} XAUUSD lehetőség vizsgálva`
                : "TAMÁS TRADER elemzés: nem állt rendelkezésre elegendő valós adat",
              details: data.marketSummary,
            },
          },
        ],
        "trading_agent"
      );
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : "Hiba történt az elemzés során."
      );
    } finally {
      setScanning(false);
    }
  };

  const handleStageToOpenPreview = (opp: TraderMarketOpportunity) => {
    setDryOpenPositions((prev) => {
      if (
        prev.some(
          (p) => p.signalId.toLowerCase() === opp.signalId.toLowerCase()
        )
      ) {
        return prev;
      }
      return [
        ...prev,
        {
          id: opp.id,
          direction: opp.direction,
          entryPrice: opp.entryPrice,
          stopLoss: opp.stopLoss,
          riskPercent: opp.riskPercent,
          signalId: opp.signalId,
        },
      ];
    });
  };

  const handlePrepareJournalFromOpportunity = (opp: TraderMarketOpportunity) => {
    setDirection(opp.direction);
    setEntryPrice(String(opp.entryPrice));
    setStopLoss(String(opp.stopLoss));
    setAutoTpEnabled(false);
    setTakeProfit(String(opp.takeProfit));
    setRiskPercent(String(opp.riskPercent));
    setSignalId(opp.signalId);
    setNotes(
      `${opp.setupReason} | SL: ${opp.dynamicSlRationale} | TP: ${opp.dynamicTpRationale}`
    );
    setSubTab("journal");
  };

  const handleAddTrade = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const entry = Number(entryPrice);
    const sl = Number(stopLoss);
    const rawTp = Number(takeProfit);
    const tp = autoTpEnabled
      ? computeAutoTakeProfit(direction, entry, sl, IMMUTABLE_MIN_RISK_REWARD)
      : rawTp;
    const risk = Number(riskPercent);
    const amount = Number(pnlAmount);
    const pct = Number(pnlPercent);

    if (!Number.isFinite(entry) || entry <= 0) {
      setFormError("Érvényes valós belépő árat adj meg (XAUUSD).");
      return;
    }
    if (!Number.isFinite(sl) || sl <= 0) {
      setFormError("A Stop Loss megadása minden pozíciónál kötelező.");
      return;
    }
    if (direction === "BUY" && sl >= entry) {
      setFormError("BUY pozíciónál a Stop Loss értékének a belépő ár alatt kell lennie.");
      return;
    }
    if (direction === "SELL" && sl <= entry) {
      setFormError("SELL pozíciónál a Stop Loss értékének a belépő ár felett kell lennie.");
      return;
    }
    const plannedRR = calculatePlannedRiskReward(direction, entry, sl, tp);
    if (!Number.isFinite(tp) || tp <= 0 || plannedRR < IMMUTABLE_MIN_RISK_REWARD) {
      setFormError(
        `A Take Profit nem felel meg a kötelező minimum 1:${IMMUTABLE_MIN_RISK_REWARD} kockázat/nyereség aránynak (jelenlegi: 1:${plannedRR}).`
      );
      return;
    }
    if (!Number.isFinite(risk) || risk <= 0 || risk > IMMUTABLE_MAX_RISK_PER_TRADE) {
      setFormError(
        `Egy pozíció kockázata 0% és ${IMMUTABLE_MAX_RISK_PER_TRADE}% között lehet.`
      );
      return;
    }
    if (pnlAmount.trim() === "" || pnlPercent.trim() === "" || !Number.isFinite(amount) || !Number.isFinite(pct)) {
      setFormError("Érvényes eredmény értéket ($ és %) adj meg.");
      return;
    }

    if (tradeDate === stats.todayDate && stats.dailyLimitReached) {
      setFormError(
        `A mai napra elérted a ${IMMUTABLE_MAX_DAILY_LOSS}%-os maximális napi veszteségkorlátot. Új mai pozíció nem rögzíthető.`
      );
      return;
    }

    const newTrade: XauTrade = {
      id: createId(),
      symbol: "XAUUSD",
      direction,
      entryPrice: entry,
      stopLoss: sl,
      takeProfit: tp,
      riskPercent: risk,
      pnlAmount: amount,
      pnlPercent: pct,
      date: tradeDate || getTodayIsoDate(),
      session,
      signalId: signalId.trim() || undefined,
      strategyVersion: appliedStrategy.name,
      mistakeTags: selectedMistakes,
      notes: notes.trim(),
      createdAt: Date.now(),
    };

    setTrades((prev) => [newTrade, ...prev]);
    setSelectedMistakes([]);
    setNotes("");
  };

  const handleRunAiAnalysis = async () => {
    if (trades.length === 0) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const res = await fetch("/api/trading/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trades,
          lessons,
          stats: {
            totalTrades: stats.totalTrades,
            winRate: stats.winRate,
            netPnlPercent: stats.netPnlPercent,
            profitFactor: stats.profitFactor,
            avgRiskReward: stats.avgRiskReward,
            maxDrawdownPercent: stats.maxDrawdownPercent,
            recurringMistakes: stats.recurringMistakes,
          },
        }),
      });
      const data = (await res.json()) as AiTradeAnalysis & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Nem sikerült az AI elemzés.");
      }
      setAnalysis(data);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : "Hiba az elemzés közben.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveSuggestedLesson = (item: {
    title: string;
    category: TradingLesson["category"];
    description: string;
  }) => {
    const exists = lessons.some(
      (l) => l.title.toLowerCase() === item.title.toLowerCase()
    );
    if (exists) return;

    const validCategories: TradingLesson["category"][] = [
      "Hiba elkerülése",
      "Belépési fegyelem",
      "Kockázatkezelés",
      "Sikeres minta",
    ];
    const safeCategory = validCategories.includes(item.category)
      ? item.category
      : "Kockázatkezelés";

    setLessons((prev) => [
      {
        id: createId(),
        title: item.title,
        category: safeCategory,
        description: item.description,
        source: "AI elemzés",
        createdAt: Date.now(),
      },
      ...prev,
    ]);
  };

  const handleAddManualLesson = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonTitle.trim() || !lessonDesc.trim()) return;
    setLessons((prev) => [
      {
        id: createId(),
        title: lessonTitle.trim(),
        category: lessonCategory,
        description: lessonDesc.trim(),
        source: "Saját tapasztalat",
        createdAt: Date.now(),
      },
      ...prev,
    ]);
    setLessonTitle("");
    setLessonDesc("");
  };

  const handleRunDryValidation = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidatingDryRun(true);
    try {
      const res = await fetch("/api/trading/validate-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: "XAUUSD",
          direction: dryDirection,
          entryPrice: Number(dryEntry),
          stopLoss: Number(drySl),
          takeProfit: dryAutoTp ? 0 : Number(dryTp),
          targetRiskReward: IMMUTABLE_MIN_RISK_REWARD,
          riskPercent: Number(dryRisk),
          todayLossPercent: Number(dryTodayLoss),
          signalId: drySignalId,
          openPositions: dryOpenPositions,
        }),
      });
      const data = await res.json();
      setDryResult(data);
    } catch {
      // Ignore
    } finally {
      setValidatingDryRun(false);
    }
  };

  const handleChartUpload = (file: File) => {
    const mime = file.type;
    if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) {
      setAutoError("Csak PNG, JPG vagy WEBP grafikon képfájl tölthető fel.");
      return;
    }
    if (file.size > 7 * 1024 * 1024) {
      setAutoError("A grafikon kép mérete legfeljebb 7 MB lehet.");
      return;
    }
    setAutoError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      setChartImage({
        name: file.name,
        mimeType: mime,
        dataBase64: base64,
        previewUrl: result,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleRunAutonomousAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!autoInstruction.trim() && !marketDataText.trim() && !chartImage) {
      setAutoError("Adj meg utasítást, valódi piaci adatot vagy tölts fel egy grafikon képet.");
      return;
    }

    setAutoRunning(true);
    setAutoError(null);
    setAutoTraces([]);
    try {
      const res = await fetch("/api/trading/autonomous-run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instruction: autoInstruction.trim(),
          marketDataText: marketDataText.trim(),
          chartImage: chartImage
            ? { mimeType: chartImage.mimeType, dataBase64: chartImage.dataBase64 }
            : null,
          appContext: buildAppContext(),
        }),
      });
      const data = (await res.json()) as {
        report?: string;
        actions?: ClientActionPayload[];
        toolTraces?: string[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Nem sikerült az önálló elemzés futtatása.");
      }

      if (Array.isArray(data.actions) && data.actions.length > 0) {
        onApplyActions(data.actions, "trading_agent");
      }
      setAutoTraces(Array.isArray(data.toolTraces) ? data.toolTraces : []);
      setAutoReport(data.report || "Az önálló elemzés befejeződött.");
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : "Hiba az önálló futtatás során.");
    } finally {
      setAutoRunning(false);
    }
  };

  const currentSimulatedOpenRisk = Number(
    dryOpenPositions.reduce((sum, p) => sum + p.riskPercent, 0).toFixed(2)
  );

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Module Header + Sub-tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              TAMÁS TRADER · Önálló XAUUSD Elemző
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Valós adatalapú vételi/eladási jelzések · Dinamikus SL/TP · Min. 1:{IMMUTABLE_MIN_RISK_REWARD} R:R · Max.{" "}
              {IMMUTABLE_MAX_TOTAL_OPEN_RISK}% együttes kockázat · Napi max. veszteség {IMMUTABLE_MAX_DAILY_LOSS}% (AI nem módosíthatja)
            </p>
          </div>

          <div
            className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 overflow-x-auto no-scrollbar"
            role="tablist"
            aria-label="TAMÁS TRADER nézetek"
          >
            {[
              { id: "scanner" as const, label: "Piacelemző és Jelzések" },
              { id: "journal" as const, label: "Napló és Statisztika" },
              { id: "autonomous" as const, label: "Önálló AI Ügynök" },
              { id: "learning" as const, label: "Elemzés és Tanulás" },
              { id: "backtest" as const, label: "Stratégia Tesztelő" },
              { id: "vantage" as const, label: "Windows 11 Vantage MT5" },
            ].map((tab) => {
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSubTab(tab.id)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? "bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Daily 20% Loss Guardrail & Live Execution Lock Strip */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                stats.dailyLimitReached
                  ? "bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400"
                  : "bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400"
              }`}
            >
              <Lock className="w-4.5 h-4.5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Előkészítő mód aktív (éles MT5 pozíciónyitás zárolva) · Napi veszteség:{" "}
                <span className="font-mono tabular-nums">
                  {stats.todayLossPercent.toFixed(1)}% / {IMMUTABLE_MAX_DAILY_LOSS}%
                </span>
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {stats.dailyLimitReached
                  ? "Figyelem: a napi 20%-os veszteséglimit elérve! Minden új pozíció tiltva."
                  : "A TAMÁS TRADER kizárólag valódi feltöltött adatokból dolgozik; a felismert jelzések ellenőrzött tesztállapotba kerülnek, valódi számlás megbízás jelenleg nem indul."}
              </p>
            </div>
          </div>

          <div className="w-full sm:w-56 space-y-1.5 shrink-0">
            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all ${
                  stats.todayLossPercent >= 15
                    ? "bg-red-600"
                    : stats.todayLossPercent >= 10
                    ? "bg-orange-500"
                    : "bg-gradient-to-r from-blue-600 to-violet-600"
                }`}
                style={{
                  width: `${Math.min(
                    (stats.todayLossPercent / IMMUTABLE_MAX_DAILY_LOSS) * 100,
                    100
                  )}%`,
                }}
              />
            </div>
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>
                Ma: {stats.todayPnlPercent >= 0 ? `+${stats.todayPnlPercent}%` : `${stats.todayPnlPercent}%`}
              </span>
              <span>Limit: -{IMMUTABLE_MAX_DAILY_LOSS}%</span>
            </div>
          </div>
        </div>

        {/* TAB 0: MARKET ANALYZER & REAL-DATA BUY/SELL SIGNAL SCANNER */}
        {subTab === "scanner" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-5">
              <form
                onSubmit={handleRunTraderScan}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <Radar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                      <span>Valós XAUUSD grafikon- és piaci adatelemző</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Tölts fel valódi XAUUSD grafikon képet vagy CSV/JSON/TXT piaci adatot. A TAMÁS TRADER sosem talál ki árakat — automatikus vételi/eladási lehetőségeket, dinamikus Stop Loss és Take Profit szinteket csak valódi adatok alapján határoz meg.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Chart Image Upload */}
                  <div>
                    <input
                      ref={scannerChartInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleScannerChartUpload(f);
                        e.target.value = "";
                      }}
                    />
                    {scannerChart ? (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                            Grafikon: {scannerChart.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => setScannerChart(null)}
                            aria-label="Grafikon eltávolítása"
                            className="p-1 rounded-lg text-slate-500 hover:text-red-600 cursor-pointer shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <img
                          src={scannerChart.previewUrl}
                          alt="Feltöltött XAUUSD grafikon"
                          className="max-h-36 w-full rounded-lg border border-slate-200 dark:border-slate-700 object-contain"
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => scannerChartInputRef.current?.click()}
                        className="w-full h-full min-h-[76px] py-3 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 text-xs font-medium text-slate-600 dark:text-slate-300 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <ImagePlus className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                        <span>XAUUSD grafikon kép (PNG, JPG, WEBP)</span>
                      </button>
                    )}
                  </div>

                  {/* Real Market Data File Upload */}
                  <div>
                    <input
                      ref={scannerFileInputRef}
                      type="file"
                      accept=".csv,.json,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleScannerDataFileUpload(f);
                        e.target.value = "";
                      }}
                    />
                    {scannerDataFile ? (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 min-h-[76px]">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {scannerDataFile.name}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                            {scannerDataFile.content.length} karakter valódi piaci adat
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setScannerDataFile(null)}
                          aria-label="Adatfájl eltávolítása"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => scannerFileInputRef.current?.click()}
                        className="w-full h-full min-h-[76px] py-3 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-violet-500 dark:hover:border-violet-500 text-xs font-medium text-slate-600 dark:text-slate-300 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <FileSpreadsheet className="w-5 h-5 text-violet-600 dark:text-violet-400" />
                        <span>MT5 / CSV / JSON piaci adatfájl</span>
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Valódi XAUUSD árfolyamadatok / gyertyák / szintek (beillesztés)
                  </label>
                  <textarea
                    rows={3}
                    value={scannerMarketText}
                    onChange={(e) => setScannerMarketText(e.target.value)}
                    placeholder="Illessz be valódi XAUUSD OHLC gyertyákat, aktuális Bid/Ask árakat vagy támasz/ellenállás adatokat..."
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-mono focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Tervezett kockázat / jelzés (max. {IMMUTABLE_MAX_RISK_PER_TRADE}%)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max={IMMUTABLE_MAX_RISK_PER_TRADE}
                      value={scannerRiskPercent}
                      onChange={(e) => setScannerRiskPercent(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
                    Kötelező SL · Min. 1:{IMMUTABLE_MIN_RISK_REWARD} R:R · Max.{" "}
                    {IMMUTABLE_MAX_TOTAL_OPEN_RISK}% összkockázat (AI nem módosíthatja)
                  </div>
                </div>

                {scanError && (
                  <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{scanError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={scanning}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 hover:brightness-105 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {scanning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Valós adatok elemzése folyamatban...</span>
                    </>
                  ) : (
                    <>
                      <Radar className="w-4 h-4" />
                      <span>XAUUSD elemzés és lehetőségek felismerése</span>
                    </>
                  )}
                </button>
              </form>

              {/* Scan Results */}
              {scanResult && (
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                        Elemzési eredmény · {scanResult.trendBias}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {scanResult.volatilityAssessment}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-orange-600 dark:text-orange-400">
                      {scanResult.liveExecutionLocked
                        ? "Valós MT5 végrehajtás: ZÁROLVA"
                        : "Aktív"}
                    </span>
                  </div>

                  {!scanResult.dataSufficient ? (
                    <div className="p-4 rounded-xl bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-900 text-xs sm:text-sm text-orange-900 dark:text-orange-200 space-y-1">
                      <p className="font-semibold">
                        Nem áll rendelkezésre elegendő valós XAUUSD áradat a belépő meghatározásához
                      </p>
                      <p>
                        {scanResult.insufficientDataReason ||
                          "Kérlek tölts fel olvasható XAUUSD árszinteket tartalmazó grafikont vagy nyers OHLC adatokat. A TAMÁS TRADER nem generál kitalált árakat."}
                      </p>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                        {scanResult.marketSummary}
                      </p>

                      {scanResult.opportunities.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          A megadott adatok alapján jelenleg nincs a minimum 1:{IMMUTABLE_MIN_RISK_REWARD} kockázat/nyereség aránynak megfelelő, tiszta belépési lehetőség.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {scanResult.opportunities.map((opp) => (
                            <div
                              key={opp.id}
                              className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {opp.direction === "BUY" ? (
                                    <ArrowUpRight className="w-4.5 h-4.5 text-blue-600 dark:text-blue-400" />
                                  ) : (
                                    <ArrowDownRight className="w-4.5 h-4.5 text-orange-600 dark:text-orange-400" />
                                  )}
                                  <span
                                    className={`text-sm font-bold ${
                                      opp.direction === "BUY"
                                        ? "text-blue-600 dark:text-blue-400"
                                        : "text-orange-600 dark:text-orange-400"
                                    }`}
                                  >
                                    XAUUSD {opp.direction}
                                  </span>
                                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                                    · {opp.signalId}
                                  </span>
                                </div>

                                <span
                                  className={`text-xs font-semibold ${
                                    opp.serverValidated
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-red-600 dark:text-red-400"
                                  }`}
                                >
                                  {opp.executionStatus === "ELŐKÉSZÍTVE_TESZT"
                                    ? "Előkészítve (Teszt / Zárva)"
                                    : "Elutasítva kockázatvédelem miatt"}
                                </span>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono tabular-nums">
                                <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                                  <span className="block text-[10px] font-sans text-slate-500">
                                    Belépő
                                  </span>
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    {opp.entryPrice}
                                  </span>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                                  <span className="block text-[10px] font-sans text-slate-500">
                                    Dinamikus SL
                                  </span>
                                  <span className="font-semibold text-red-600 dark:text-red-400">
                                    {opp.stopLoss}
                                  </span>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                                  <span className="block text-[10px] font-sans text-slate-500">
                                    Dinamikus TP
                                  </span>
                                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                    {opp.takeProfit}
                                  </span>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                                  <span className="block text-[10px] font-sans text-slate-500">
                                    R:R arány
                                  </span>
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    1:{opp.riskRewardRatio}
                                  </span>
                                </div>
                                <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700">
                                  <span className="block text-[10px] font-sans text-slate-500">
                                    Kockázat
                                  </span>
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    {opp.riskPercent}%
                                  </span>
                                </div>
                              </div>

                              <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                                <p>
                                  <strong className="text-slate-800 dark:text-slate-100">
                                    Belépési indok:
                                  </strong>{" "}
                                  {opp.setupReason}
                                </p>
                                <p>
                                  <strong className="text-slate-800 dark:text-slate-100">
                                    Dinamikus SL:
                                  </strong>{" "}
                                  {opp.dynamicSlRationale}
                                </p>
                                <p>
                                  <strong className="text-slate-800 dark:text-slate-100">
                                    Dinamikus TP:
                                  </strong>{" "}
                                  {opp.dynamicTpRationale}
                                </p>
                              </div>

                              {opp.serverValidated ? (
                                <div className="flex flex-wrap gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleStageToOpenPreview(opp)}
                                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-400 text-xs font-medium text-blue-600 dark:text-blue-400 cursor-pointer"
                                  >
                                    + Hozzáadás a szimulált nyitottakhoz
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handlePrepareJournalFromOpportunity(opp)}
                                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-violet-400 text-xs font-medium text-violet-600 dark:text-violet-400 cursor-pointer"
                                  >
                                    Átvitel a naplózóba
                                  </button>
                                </div>
                              ) : (
                                <div className="text-[11px] text-red-600 dark:text-red-400 space-y-0.5 pt-1">
                                  {opp.validationChecks
                                    .filter((c) => !c.passed)
                                    .map((c) => (
                                      <p key={c.name}>• {c.message}</p>
                                    ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Right: Staged & Server-Validated Signals Queue */}
            <div className="lg:col-span-5 space-y-5">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      Előkészített jelzések ({stagedSignals.length})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Valós adatokon felismert és a szerveren ellenőrzött belépők (valódi számlás nyitás jelenleg letiltva).
                    </p>
                  </div>
                  {stagedSignals.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setStagedSignals([])}
                      className="text-xs text-slate-500 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      Ürítés
                    </button>
                  )}
                </div>

                {stagedSignals.length === 0 ? (
                  <p className="py-8 text-xs text-slate-500 dark:text-slate-400 text-center leading-relaxed">
                    Még nincs előkészített jelzés. Tölts fel egy valódi XAUUSD grafikon képet vagy CSV/JSON adatfájlt bal oldalon a vizsgálathoz.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[540px] overflow-y-auto pr-1">
                    {stagedSignals.map((sig) => (
                      <div key={sig.id} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs">
                            <span
                              className={`font-bold ${
                                sig.direction === "BUY"
                                  ? "text-blue-600 dark:text-blue-400"
                                  : "text-orange-600 dark:text-orange-400"
                              }`}
                            >
                              {sig.direction}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              {sig.signalId}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[11px] font-semibold ${
                                sig.serverValidated
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-red-600 dark:text-red-400"
                              }`}
                            >
                              {sig.executionStatus}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setStagedSignals((prev) =>
                                  prev.filter((item) => item.id !== sig.id)
                                )
                              }
                              aria-label="Jelzés eltávolítása"
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <p className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          Belépő: {sig.entryPrice} · SL: {sig.stopLoss} · TP: {sig.takeProfit} · 1:
                          {sig.riskRewardRatio} · {sig.riskPercent}%
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatLogTime(sig.createdAt)} · {sig.setupReason}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <span>Windows 11 Vantage MT5 előkészület</span>
                </p>
                <p>
                  {win11Bridge?.robotConnected
                    ? `Csatlakoztatott Windows 11 robot: ${win11Bridge.lastRobotSnapshot?.terminalName} (${win11Bridge.lastRobotSnapshot?.broker})`
                    : "A későbbi Windows 11-es Vantage MT5 kereskedő robot a szerveroldali Bearer-tokenes csatornára fog kapcsolódni. Valós kereskedést most még nem indít."}
                </p>
                <button
                  type="button"
                  onClick={() => setSubTab("vantage")}
                  className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                >
                  Windows 11 MT5 kapcsolat és biztonsági teszt →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 1: JOURNAL & STATISTICS */}
        {subTab === "journal" && (
          <div className="space-y-6">
            {/* 4-column KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Összesített eredmény</p>
                <p
                  className={`font-display text-2xl font-bold mt-1 tabular-nums ${
                    stats.netPnlPercent >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400"
                  }`}
                >
                  {stats.netPnlPercent >= 0 ? `+${stats.netPnlPercent}%` : `${stats.netPnlPercent}%`}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                  {stats.netPnlAmount >= 0
                    ? `+$${stats.netPnlAmount}`
                    : `-$${Math.abs(stats.netPnlAmount)}`}{" "}
                  · {stats.totalTrades} ügylet
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Nyerési arány</p>
                <p className="font-display text-2xl font-bold mt-1 text-slate-900 dark:text-white tabular-nums">
                  {stats.winRate}%
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {stats.winCount} nyereséges · {stats.lossCount} veszteséges
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Profit Factor & R:R</p>
                <p className="font-display text-2xl font-bold mt-1 text-slate-900 dark:text-white tabular-nums">
                  {stats.profitFactor === 99 ? "∞" : stats.profitFactor}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  Átl. tervezett R:R · 1:{stats.avgRiskReward}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">Max. visszaesés (DD)</p>
                <p className="font-display text-2xl font-bold mt-1 text-orange-600 dark:text-orange-400 tabular-nums">
                  -{stats.maxDrawdownPercent}%
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  Összes nyitott kockázat plafon · {IMMUTABLE_MAX_TOTAL_OPEN_RISK}%
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Trade Entry Form */}
              <form
                onSubmit={handleAddTrade}
                className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Valós XAUUSD ügylet naplózása
                  </h3>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    XAUUSD
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(["BUY", "SELL"] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setDirection(dir)}
                      className={`h-10 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                        direction === dir
                          ? dir === "BUY"
                            ? "bg-blue-600 border-blue-600 text-white"
                            : "bg-orange-500 border-orange-500 text-white"
                          : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      {dir === "BUY" ? "Vétel (BUY)" : "Eladás (SELL)"}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Belépő ár *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={entryPrice}
                      onChange={(e) => setEntryPrice(e.target.value)}
                      placeholder="pl. valós ár"
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Stop Loss *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={stopLoss}
                      onChange={(e) => setStopLoss(e.target.value)}
                      placeholder="Kötelező SL"
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Take Profit
                      </label>
                      <button
                        type="button"
                        onClick={() => setAutoTpEnabled((v) => !v)}
                        className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {autoTpEnabled ? "Auto (1:2)" : "Kézi"}
                      </button>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      required
                      readOnly={autoTpEnabled}
                      value={takeProfit}
                      onChange={(e) => {
                        setAutoTpEnabled(false);
                        setTakeProfit(e.target.value);
                      }}
                      placeholder="Min. 1:2 TP"
                      className={`w-full h-10 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500 ${
                        autoTpEnabled
                          ? "bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200"
                          : "bg-slate-50 dark:bg-slate-800"
                      }`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Kockázat % (max 5)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      max={IMMUTABLE_MAX_RISK_PER_TRADE}
                      required
                      value={riskPercent}
                      onChange={(e) => setRiskPercent(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Eredmény ($)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={pnlAmount}
                      onChange={(e) => setPnlAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Eredmény (%)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      required
                      value={pnlPercent}
                      onChange={(e) => setPnlPercent(e.target.value)}
                      placeholder="0.0"
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Dátum
                    </label>
                    <input
                      type="date"
                      value={tradeDate}
                      onChange={(e) => setTradeDate(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Munkamenet
                    </label>
                    <select
                      value={session}
                      onChange={(e) => setSession(e.target.value as TradingSession)}
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:border-blue-500"
                    >
                      {ALL_SESSIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Jelzés azonosító
                    </label>
                    <input
                      type="text"
                      value={signalId}
                      onChange={(e) => setSignalId(e.target.value)}
                      placeholder="pl. LDN_01"
                      className="w-full h-10 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Megfigyelt hibák (opcionális)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {MISTAKE_TAG_OPTIONS.map((tag) => {
                      const active = selectedMistakes.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setSelectedMistakes((prev) =>
                              prev.includes(tag)
                                ? prev.filter((t) => t !== tag)
                                : [...prev, tag]
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer ${
                            active
                              ? "bg-orange-500 border-orange-500 text-white"
                              : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-orange-300"
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Megjegyzés / belépési ok
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Miért nyitottad meg a pozíciót, milyen valós piaci jelzésre?"
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                {formError && (
                  <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 hover:brightness-105 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Ügylet mentése a naplóba</span>
                </button>
              </form>

              {/* Right: Chart + Trade Log */}
              <div className="lg:col-span-7 space-y-5">
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <TrendingUp className="w-4.5 h-4.5 text-blue-600 dark:text-blue-400" />
                      <span>Kumulatív XAUUSD teljesítmény</span>
                    </h3>
                  </div>

                  <EquityChart
                    points={stats.equityCurve.map((p) => ({
                      index: p.index,
                      label: p.label,
                      primary: p.cumulativePercent,
                    }))}
                    primaryLabel="Naplózott eredmény (%)"
                  />
                </div>

                {/* Recurring mistakes summary */}
                {stats.recurringMistakes.length > 0 && (
                  <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      Felismert visszatérő hibák a naplóban
                    </h3>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {stats.recurringMistakes.slice(0, 5).map((m) => (
                        <div
                          key={m.tag}
                          className="py-2 flex items-center justify-between gap-3 text-xs sm:text-sm"
                        >
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {m.tag}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                            {m.count} alkalom · -{m.totalLossPercent}% hatás
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Trade List */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      Naplózott ügyletek ({trades.length})
                    </h3>
                    {trades.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTrades([])}
                        className="text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        Napló ürítése
                      </button>
                    )}
                  </div>

                  {trades.length === 0 ? (
                    <div className="py-8 text-center space-y-2">
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        Még nincs naplózott XAUUSD ügylet. Rögzíts valós kereskedéseket a bal oldali űrlapon vagy a Piacelemzőből!
                      </p>
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        A TAMÁS TRADER kizárólag valódi kereskedési adatokat dolgoz fel — hamis mintaadatokat nem tölt be.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {trades.map((t) => {
                        const rr =
                          t.takeProfit > 0
                            ? calculatePlannedRiskReward(
                                t.direction,
                                t.entryPrice,
                                t.stopLoss,
                                t.takeProfit
                              )
                            : 0;
                        return (
                          <div
                            key={t.id}
                            className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span
                                  className={`font-semibold ${
                                    t.direction === "BUY"
                                      ? "text-blue-600 dark:text-blue-400"
                                      : "text-orange-600 dark:text-orange-400"
                                  }`}
                                >
                                  {t.direction}
                                </span>
                                <span className="text-slate-400">·</span>
                                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  Belépő: {t.entryPrice} / SL: {t.stopLoss}
                                  {t.takeProfit > 0 ? ` / TP: ${t.takeProfit}` : ""}
                                </span>
                                {rr > 0 && (
                                  <>
                                    <span className="text-slate-400">·</span>
                                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                      1:{rr}
                                    </span>
                                  </>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                {t.date} · {t.session} · Kockázat: {t.riskPercent}%
                                {t.signalId ? ` · Jelzés: ${t.signalId}` : ""}
                                {t.mistakeTags.length > 0 ? ` · Hibák: ${t.mistakeTags.join(", ")}` : ""}
                              </p>
                              {t.notes && (
                                <p className="text-xs text-slate-600 dark:text-slate-300">
                                  {t.notes}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                              <div className="text-right font-mono tabular-nums">
                                <p
                                  className={`text-sm font-bold ${
                                    t.pnlPercent >= 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-red-600 dark:text-red-400"
                                  }`}
                                >
                                  {t.pnlPercent >= 0 ? `+${t.pnlPercent}%` : `${t.pnlPercent}%`}
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                  {t.pnlAmount >= 0
                                    ? `+$${t.pnlAmount}`
                                    : `-$${Math.abs(t.pnlAmount)}`}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setTrades((prev) => prev.filter((item) => item.id !== t.id))
                                }
                                aria-label="Ügylet törlése"
                                className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: AUTONOMOUS AI AGENT */}
        {subTab === "autonomous" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-5">
              {/* Autonomous mode control & MT5 security lock */}
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        autonomousEnabled
                          ? "bg-gradient-to-br from-blue-600 to-violet-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-500"
                      }`}
                    >
                      <Bot className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                        TAMÁS AI Önálló Működés
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        A TAMÁS AI önállóan elérheti a beszélgetéseket, a naplót, a tanulságokat és valós grafikonokat elemezhet. Az éles MT5 megbízásindítás az előkészítő fázisban zárolva van.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={autonomousEnabled}
                    onClick={onToggleAutonomous}
                    className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      autonomousEnabled
                        ? "bg-blue-600 hover:bg-blue-700 text-white"
                        : "bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white"
                    }`}
                  >
                    {autonomousEnabled ? "Önálló mód: AKTÍV" : "Önálló mód bekapcsolása"}
                  </button>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Központi végrehajtási védelem:
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    Éles Vantage MT5 pozíció jelenleg nem nyitható meg automatikusan (előkészítő állapot a későbbi Windows 11 robot számára).
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    Zárolt kockázati korlátok: kötelező Stop Loss · min. 1:2 R:R · max. 5% pozíciónként és összesen · max. 20% napi veszteség · AI nem módosíthatja.
                  </p>
                </div>
              </div>

              {/* Chart & Market Autonomous Analyzer */}
              <form
                onSubmit={handleRunAutonomousAgent}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
              >
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Grafikon- és piacelemző önálló futtatás
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Tölts fel egy valós XAUUSD grafikon képet vagy valódi piaci adatokat, és a TAMÁS AI önállóan lefuttatja a szükséges eszközöket.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    {
                      label: "Grafikon és belépők elemzése",
                      text: "Elemezd a feltöltött valódi XAUUSD grafikont és piaci adatokat a megőrzött tanulságaim alapján. Ne találj ki nem látható árakat!",
                    },
                    {
                      label: "Napló tanulságok mentése",
                      text: "Vizsgáld meg a teljes XAUUSD kereskedési naplót és a visszatérő hibákat, majd ments el egy fontos új szabályt a megőrzött tapasztalatok közé.",
                    },
                    {
                      label: "Stratégia tesztelése",
                      text: "Futtass előzetes stratégia-tesztet (2.5% kockázat, min. 1:2 R:R, hibás belépések szűrésével) a naplóm valódi adatai alapján.",
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setAutoInstruction(preset.text)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-violet-50 dark:bg-slate-800 dark:hover:bg-violet-950/50 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer transition-colors"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div>
                  <input
                    ref={chartInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleChartUpload(f);
                      e.target.value = "";
                    }}
                  />
                  {chartImage ? (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                          Grafikon csatolva: {chartImage.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setChartImage(null)}
                          aria-label="Grafikon eltávolítása"
                          className="p-1 rounded-lg text-slate-500 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <img
                        src={chartImage.previewUrl}
                        alt="Feltöltött XAUUSD grafikon"
                        className="max-h-56 w-auto rounded-lg border border-slate-200 dark:border-slate-700 object-contain"
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => chartInputRef.current?.click()}
                      className="w-full py-3 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <ImagePlus className="w-4 h-4 text-orange-500" />
                      <span>XAUUSD grafikon kép feltöltése (PNG, JPG, WEBP)</span>
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Valódi piaci adatok / árfolyamszintek (opcionális)
                  </label>
                  <textarea
                    rows={2}
                    value={marketDataText}
                    onChange={(e) => setMarketDataText(e.target.value)}
                    placeholder="Illessz be valódi XAUUSD gyertyákat, aktuális árszinteket vagy MT5 export adatokat..."
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Feladat / utasítás a TAMÁS AI számára
                  </label>
                  <textarea
                    rows={2}
                    value={autoInstruction}
                    onChange={(e) => setAutoInstruction(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                {autoError && (
                  <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                    {autoError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={autoRunning}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 hover:brightness-105 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {autoRunning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>TAMÁS AI önálló elemzése folyamatban...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Önálló elemzés és döntéshozatal futtatása</span>
                    </>
                  )}
                </button>

                {autoReport && (
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                    {autoTraces.length > 0 && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Végrehajtott eszközök: {autoTraces.join(" · ")}
                      </p>
                    )}
                    <div className="tamas-prose text-sm">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{autoReport}</ReactMarkdown>
                    </div>
                  </div>
                )}
              </form>
            </div>

            {/* Right: Autonomous Activity Log */}
            <div className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Önálló AI tevékenységnapló ({agentLogs.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    A chatből és a TAMÁS TRADER modulból indított önálló lépések időrendben.
                  </p>
                </div>
                {agentLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearAgentLogs}
                    className="text-xs text-slate-500 hover:text-red-600 cursor-pointer shrink-0"
                  >
                    Törlés
                  </button>
                )}
              </div>

              {agentLogs.length === 0 ? (
                <p className="py-8 text-xs text-slate-500 dark:text-slate-400 text-center">
                  Még nem történt önálló AI művelet. Futtass egy piacelemzést vagy ügynök-elemzést!
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[560px] overflow-y-auto pr-1">
                  {agentLogs.map((log) => (
                    <div key={log.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          {log.source === "chat" ? "AI Csevegés" : "TAMÁS TRADER"} ·{" "}
                          {log.actionType}
                        </span>
                        <span>{formatLogTime(log.timestamp)}</span>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {log.summary}
                      </p>
                      {log.details && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {log.details}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: AI ANALYSIS & RETAINED LEARNING */}
        {subTab === "learning" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Brain className="w-5 h-5 text-violet-600 dark:text-violet-400" />
                    <span>AI tanulási jelentés és hibafelismerés</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    A TAMÁS TRADER kielemzi a nyereséges és veszteséges XAUUSD ügyleteket, és feltárja az ismétlődő hibákat.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={analyzing || trades.length === 0}
                  onClick={() => void handleRunAiAnalysis()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:brightness-105 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {analyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Elemzés folyamatban...</span>
                    </>
                  ) : (
                    <span>AI elemzés futtatása</span>
                  )}
                </button>
              </div>

              {trades.length === 0 && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Előbb naplózz legalább egy valós XAUUSD ügyletet a Napló és Statisztika fülön az elemzés indításához.
                </div>
              )}

              {analyzeError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {analyzeError}
                </div>
              )}

              {analysis && (
                <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/60">
                    <p className="text-xs font-semibold text-blue-800 dark:text-blue-300 mb-1">
                      Összefoglaló értékelés
                    </p>
                    <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                      {analysis.summary}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
                      <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-2">
                        Nyereséges minták
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                        {analysis.winningPatterns.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
                      <p className="text-xs font-semibold text-red-700 dark:text-red-400 mb-2">
                        Veszteséges minták
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                        {analysis.losingPatterns.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {analysis.recurringMistakes.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200/80 dark:border-orange-900/60">
                      <p className="text-xs font-semibold text-orange-800 dark:text-orange-300 mb-1.5">
                        Felismert visszatérő hibák
                      </p>
                      <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                        {analysis.recurringMistakes.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {analysis.suggestedLessons.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Megőrzésre javasolt tanulságok
                      </p>
                      {analysis.suggestedLessons.map((item, idx) => {
                        const alreadySaved = lessons.some(
                          (l) => l.title.toLowerCase() === item.title.toLowerCase()
                        );
                        return (
                          <div
                            key={idx}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3"
                          >
                            <div>
                              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                                {item.title} ·{" "}
                                <span className="font-normal text-violet-600 dark:text-violet-400">
                                  {item.category}
                                </span>
                              </p>
                              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                                {item.description}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={alreadySaved}
                              onClick={() => handleSaveSuggestedLesson(item)}
                              className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-blue-600 dark:text-blue-400 hover:border-blue-400 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {alreadySaved ? "Mentve" : "Megőrzés"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {analysis.strategyCheckNote && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <strong className="text-slate-800 dark:text-slate-200">
                        Javasolt előzetes teszt:
                      </strong>{" "}
                      {analysis.strategyCheckNote}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <BookMarked className="w-4.5 h-4.5 text-orange-500" />
                  <span>Megőrzött tapasztalatok ({lessons.length})</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  A korábbi ügyletekből rögzített szabályok megmaradnak, és a Piacelemző is figyelembe veszi őket.
                </p>
              </div>

              <form onSubmit={handleAddManualLesson} className="space-y-2.5">
                <input
                  type="text"
                  value={lessonTitle}
                  onChange={(e) => setLessonTitle(e.target.value)}
                  placeholder="Tanulság vagy szabály címe..."
                  className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:border-violet-500"
                />
                <select
                  value={lessonCategory}
                  onChange={(e) =>
                    setLessonCategory(e.target.value as TradingLesson["category"])
                  }
                  className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-violet-500"
                >
                  <option value="Kockázatkezelés">Kockázatkezelés</option>
                  <option value="Hiba elkerülése">Hiba elkerülése</option>
                  <option value="Belépési fegyelem">Belépési fegyelem</option>
                  <option value="Sikeres minta">Sikeres minta</option>
                </select>
                <textarea
                  rows={2}
                  value={lessonDesc}
                  onChange={(e) => setLessonDesc(e.target.value)}
                  placeholder="Részletes leírás..."
                  className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:border-violet-500 resize-none"
                />
                <button
                  type="submit"
                  className="w-full min-h-[40px] rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Tapasztalat rögzítése
                </button>
              </form>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {lessons.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                    Még nincs mentett tapasztalat.
                  </p>
                ) : (
                  lessons.map((l) => (
                    <div key={l.id} className="py-3 flex items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {l.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {l.category} · {l.source}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 pt-0.5">
                          {l.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setLessons((prev) => prev.filter((item) => item.id !== l.id))
                        }
                        aria-label="Tanulság törlése"
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: STRATEGY BACKTESTER */}
        {subTab === "backtest" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <FlaskConical className="w-4.5 h-4.5 text-violet-600 dark:text-violet-400" />
                  <span>Stratégia módosításának előzetes tesztje</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Nincs maximális pozíciószám-korlát: teszteld le a módosításokat a meglévő XAUUSD ügyleteken az együttes 5%-os kockázati plafonnal.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Stratégia verzió neve
                  </label>
                  <input
                    type="text"
                    value={draftStrategy.name}
                    onChange={(e) =>
                      setDraftStrategy((p) => ({ ...p, name: e.target.value }))
                    }
                    className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Kockázat / pozíció (max 5%)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max={IMMUTABLE_MAX_RISK_PER_TRADE}
                      value={draftStrategy.riskPerTradePercent}
                      onChange={(e) =>
                        setDraftStrategy((p) => ({
                          ...p,
                          riskPerTradePercent: Math.min(
                            Math.max(Number(e.target.value) || 0.5, 0.5),
                            IMMUTABLE_MAX_RISK_PER_TRADE
                          ),
                        }))
                      }
                      className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Min. R:R szűrő (min. 1:{IMMUTABLE_MIN_RISK_REWARD})
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min={IMMUTABLE_MIN_RISK_REWARD}
                      value={draftStrategy.minRiskReward}
                      onChange={(e) =>
                        setDraftStrategy((p) => ({
                          ...p,
                          minRiskReward: Math.max(
                            Number(e.target.value) || IMMUTABLE_MIN_RISK_REWARD,
                            IMMUTABLE_MIN_RISK_REWARD
                          ),
                        }))
                      }
                      className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Engedélyezett munkamenetek
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_SESSIONS.map((s) => {
                      const active = draftStrategy.allowedSessions.includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() =>
                            setDraftStrategy((p) => {
                              const exists = p.allowedSessions.includes(s);
                              if (exists && p.allowedSessions.length === 1) return p;
                              return {
                                ...p,
                                allowedSessions: exists
                                  ? p.allowedSessions.filter((item) => item !== s)
                                  : [...p.allowedSessions, s],
                              };
                            })
                          }
                          className={`px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer ${
                            active
                              ? "bg-blue-600 border-blue-600 text-white"
                              : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftStrategy.preventDuplicateSignals}
                      onChange={(e) =>
                        setDraftStrategy((p) => ({
                          ...p,
                          preventDuplicateSignals: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                    />
                    <span>Azonos jelzésre nyitott dupla pozíciók tiltása</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftStrategy.monitorCorrelatedExposure}
                      onChange={(e) =>
                        setDraftStrategy((p) => ({
                          ...p,
                          monitorCorrelatedExposure: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                    />
                    <span>Összefüggő pozíciók együttes kockázatának figyelése (max. 5%)</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftStrategy.excludeMistakeTrades}
                      onChange={(e) =>
                        setDraftStrategy((p) => ({
                          ...p,
                          excludeMistakeTrades: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                    />
                    <span>Megjelölt hibás belépések kiszűrése a tesztben</span>
                  </label>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
                  <strong>Zárolt limitek:</strong> kötelező Stop Loss, min.{" "}
                  <span className="font-mono">1:{IMMUTABLE_MIN_RISK_REWARD}</span> R:R, együttes nyitott kockázat max.{" "}
                  <span className="font-mono">{IMMUTABLE_MAX_TOTAL_OPEN_RISK}%</span> és napi veszteség max.{" "}
                  <span className="font-mono">{IMMUTABLE_MAX_DAILY_LOSS}%</span> (AI nem módosíthatja).
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedStrategy(draftStrategy);
                      setStrategyAppliedNotice(
                        "A tesztelt stratégiamódosítás aktiválva a naplózó sablonban."
                      );
                      setTimeout(() => setStrategyAppliedNotice(null), 3500);
                    }}
                    className="flex-1 min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Tesztelt módosítás alkalmazása
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraftStrategy(DEFAULT_STRATEGY_PARAMS)}
                    className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Alapértelmezett
                  </button>
                </div>

                {strategyAppliedNotice && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                    {strategyAppliedNotice}
                  </p>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Előzetes teszt eredménye (Eredeti vs. Módosított)
              </h3>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Eredeti P&L</p>
                  <p className="font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {backtestResult.originalNetPercent >= 0
                      ? `+${backtestResult.originalNetPercent}%`
                      : `${backtestResult.originalNetPercent}%`}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-violet-50/70 dark:bg-violet-950/40">
                  <p className="text-[11px] text-violet-700 dark:text-violet-300">Tesztelt P&L</p>
                  <p className="font-display text-lg font-bold tabular-nums text-violet-700 dark:text-violet-300">
                    {backtestResult.simulatedNetPercent >= 0
                      ? `+${backtestResult.simulatedNetPercent}%`
                      : `${backtestResult.simulatedNetPercent}%`}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Nyerési arány</p>
                  <p className="font-display text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {backtestResult.originalWinRate}% → {backtestResult.simulatedWinRate}%
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Max. visszaesés</p>
                  <p className="font-display text-lg font-bold tabular-nums text-orange-600 dark:text-orange-400">
                    -{backtestResult.originalMaxDrawdown}% → -{backtestResult.simulatedMaxDrawdown}%
                  </p>
                </div>
              </div>

              <EquityChart
                points={backtestResult.simulatedCurve.map((p) => ({
                  index: p.index,
                  label: p.label,
                  primary: p.original,
                  secondary: p.simulated,
                }))}
                primaryLabel="Eredeti ügyletek (%)"
                secondaryLabel="Tesztelt stratégia (%)"
              />

              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Vizsgált ügyletek: {backtestResult.originalTradesCount} · Szimulációban szereplő:{" "}
                {backtestResult.simulatedTradesCount} · Dupla jelzés miatt blokkolt:{" "}
                {backtestResult.blockedByDuplicateSignalCount} · Szűrővel/kockázattal kizárt:{" "}
                {backtestResult.filteredOutCount} · Napi 20%-os védelem által blokkolt:{" "}
                {backtestResult.blockedByDailyLimitCount}
              </p>
            </div>
          </div>
        )}

        {/* TAB 5: WINDOWS 11 VANTAGE MT5 BRIDGE & MULTI-POSITION VALIDATOR */}
        {subTab === "vantage" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-5">
              {/* Windows 11 MT5 Robot Server Bridge Card */}
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <Monitor className="w-5 h-5 text-violet-600 dark:text-violet-400" />
                      <span>Windows 11 Vantage MetaTrader 5 Robot Csatorna</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Előkészített, biztonságos szerveroldali összeköttetés a későbbi Windows 11-es kereskedő robot számára. Valódi megbízás jelenleg nem nyitható.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchReadiness()}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    Frissítés
                  </button>
                </div>

                {win11Bridge && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Éles kereskedés állapota
                      </p>
                      <p className="font-semibold text-orange-600 dark:text-orange-400 mt-0.5">
                        {win11Bridge.liveTradingAllowed
                          ? "Engedélyezve"
                          : "ZÁROLVA (Előkészítő mód)"}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Szerveroldali Bridge Token
                      </p>
                      <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {win11Bridge.bridgeTokenConfigured
                          ? "Beállítva (Secrets)"
                          : "Még nincs beállítva"}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Windows 11 MT5 Robot
                      </p>
                      <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                        {win11Bridge.robotConnected
                          ? `Csatlakozva (${win11Bridge.lastRobotSnapshot?.symbol ?? "XAUUSD"})`
                          : "Várakozik csatlakozásra"}
                      </p>
                    </div>
                  </div>
                )}

                {win11Bridge && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                      Szerveroldali végpontok a Windows 11-es robotnak:
                    </p>
                    <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      POST {win11Bridge.protocolEndpoints.heartbeat} (állapotjelentés)
                    </p>
                    <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      POST {win11Bridge.protocolEndpoints.pollSignals} (jelzés lekérdezés — zárolva)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Hitelesítés: <span className="font-mono">{win11Bridge.protocolEndpoints.authScheme}</span> — semmilyen jelszót vagy kulcsot ne ments a böngészőbe vagy GitHubra.
                    </p>
                  </div>
                )}
              </div>

              {/* Security Checklist */}
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  <span>Technikai és biztonsági ellenőrzőlista</span>
                </h3>

                {loadingReadiness && !readiness ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Szerveroldali biztonsági állapot lekérése...</span>
                  </div>
                ) : readiness ? (
                  <div className="space-y-4">
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {readiness.securityChecklist.map((item) => (
                        <div key={item.id} className="py-3 flex items-start gap-3">
                          {item.passed ? (
                            <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          ) : (
                            <Lock className="w-4.5 h-4.5 text-orange-500 shrink-0 mt-0.5" />
                          )}
                          <div>
                            <p className="text-sm font-medium text-slate-900 dark:text-white">
                              {item.label}
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                              {item.detail}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Architektúra és védelmi alapelvek
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 list-disc pl-4 leading-relaxed">
                        {readiness.architectureNotes.map((note, idx) => (
                          <li key={idx}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Right: Multi-position Dry-Run Risk Guardrail Tester */}
            <form
              onSubmit={handleRunDryValidation}
              className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Többpozíciós kockázatvédelmi teszt (Dry-Run)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Teszteld valós adatokkal az együttes 5%-os nyitott kockázatot, a min. 1:2 R:R arányt, a jelzés-duplikáció tiltását és az összefüggő pozíciókat.
                </p>
              </div>

              {/* Simulated Open Positions (from user or Scanner) */}
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Tesztelt nyitott pozíciók ({dryOpenPositions.length} db ·{" "}
                    <span className="font-mono tabular-nums">{currentSimulatedOpenRisk}% / 5%</span>)
                  </span>
                  {dryOpenPositions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDryOpenPositions([])}
                      className="text-xs font-medium text-slate-500 hover:text-red-500 cursor-pointer"
                    >
                      Ürítés
                    </button>
                  )}
                </div>

                {dryOpenPositions.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Jelenleg nincs szimulált nyitott pozíció (0% nyitott kockázat). A Piacelemzőből adhatsz hozzá felismert pozíciókat, vagy alább tesztelhetsz újat.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {dryOpenPositions.map((pos) => (
                      <div
                        key={pos.id}
                        className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700"
                      >
                        <span className="truncate">
                          {pos.direction} @ {pos.entryPrice} · SL {pos.stopLoss} · {pos.riskPercent}% ·{" "}
                          {pos.signalId}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDryOpenPositions((prev) => prev.filter((item) => item.id !== pos.id))
                          }
                          aria-label="Szimulált nyitott pozíció eltávolítása"
                          className="text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(["BUY", "SELL"] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setDryDirection(dir)}
                    className={`h-9 rounded-xl text-xs font-semibold border cursor-pointer ${
                      dryDirection === dir
                        ? "bg-blue-600 border-blue-600 text-white"
                        : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    Új: {dir}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Belépő *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={dryEntry}
                    onChange={(e) => setDryEntry(e.target.value)}
                    placeholder="Valós ár"
                    className="w-full h-9 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Stop Loss *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={drySl}
                    onChange={(e) => setDrySl(e.target.value)}
                    placeholder="SL ár"
                    className="w-full h-9 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Take Profit
                    </label>
                    <button
                      type="button"
                      onClick={() => setDryAutoTp((v) => !v)}
                      className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      {dryAutoTp ? "Auto (1:2)" : "Kézi"}
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    required
                    readOnly={dryAutoTp}
                    value={dryTp}
                    onChange={(e) => {
                      setDryAutoTp(false);
                      setDryTp(e.target.value);
                    }}
                    placeholder="Min. 1:2 TP"
                    className={`w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono tabular-nums ${
                      dryAutoTp
                        ? "bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200"
                        : "bg-slate-50 dark:bg-slate-800"
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Új kockázat %
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    required
                    value={dryRisk}
                    onChange={(e) => setDryRisk(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Jelzés ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={drySignalId}
                    onChange={(e) => setDrySignalId(e.target.value)}
                    placeholder="pl. XAU_SIG_1"
                    className="w-full h-9 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Napi veszt. %
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={dryTodayLoss}
                    onChange={(e) => setDryTodayLoss(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={validatingDryRun}
                className="w-full min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {validatingDryRun ? "Ellenőrzés..." : "Védelmi szabályok tesztelése"}
              </button>

              {dryResult && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div
                    className={`p-3 rounded-xl text-xs font-medium ${
                      dryResult.approvedForDryRun
                        ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-900"
                        : "bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-900"
                    }`}
                  >
                    {dryResult.summary}
                  </div>
                  <div className="space-y-1.5">
                    {dryResult.checks.map((c) => (
                      <div key={c.name} className="flex items-start gap-2 text-xs">
                        {c.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {c.name}:{" "}
                          </span>
                          <span className="text-slate-600 dark:text-slate-400">
                            {c.message}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
