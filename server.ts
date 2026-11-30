import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { GoogleGenAI, Type } from "@google/genai";
import type { Content, FunctionDeclaration, Part } from "@google/genai";

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

const IMMUTABLE_TRADING_RULES = Object.freeze({
  symbol: "XAUUSD",
  maxPositionCountLimit: null,
  maxRiskPerTradePercent: 5,
  maxTotalOpenRiskPercent: 5,
  maxDailyLossPercent: 20,
  minRiskReward: 2,
  autoSelectTakeProfit: true,
  aiCanModifyLimits: false,
  preventDuplicateSignals: true,
  monitorCorrelatedRisk: true,
  requireStopLoss: true,
});

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

type AssistantMode = "general" | "qa" | "story" | "document";

interface IncomingMessage {
  role: "user" | "model";
  text: string;
  attachmentName?: string;
}

interface IncomingAttachment {
  name: string;
  mimeType: string;
  dataBase64?: string;
  textContent?: string;
}

interface OpenPositionLike {
  id?: string;
  direction?: string;
  entryPrice?: number;
  stopLoss?: number;
  riskPercent?: number;
  signalId?: string;
}

interface TradeLike {
  id?: string;
  symbol?: string;
  direction?: string;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  riskPercent?: number;
  pnlAmount?: number;
  pnlPercent?: number;
  date?: string;
  session?: string;
  signalId?: string;
  mistakeTags?: string[];
  notes?: string;
}

interface LessonLike {
  id?: string;
  title?: string;
  category?: string;
  description?: string;
  source?: string;
}

interface ConversationSummaryLike {
  id?: string;
  title?: string;
  mode?: string;
  updatedAt?: number;
  messageCount?: number;
  recentMessages?: { role: string; text: string }[];
}

interface AppContextPayload {
  autonomousEnabled?: boolean;
  conversations?: ConversationSummaryLike[];
  trades?: TradeLike[];
  lessons?: LessonLike[];
  stats?: Record<string, unknown>;
  openPositions?: OpenPositionLike[];
}

interface ClientAction {
  type: "save_lesson" | "log_trade" | "agent_log";
  payload: Record<string, unknown>;
}

const ALLOWED_MODES = new Set<string>(["general", "qa", "story", "document"]);
const ALLOWED_ATTACHMENT_MIMES = new Set<string>([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const ALLOWED_TTS_VOICES = new Set<string>(["Charon", "Fenrir", "Puck"]);
const ALLOWED_AUDIO_MIMES = new Set<string>([
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "audio/mp3",
]);

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function checkMt5LiveSecurityGate() {
  const rawUrl = (process.env.VANTAGE_MT5_BRIDGE_URL ?? "").trim();
  const rawToken = (process.env.VANTAGE_MT5_BRIDGE_TOKEN ?? "").trim();
  const autotradeReadyFlag =
    (process.env.VANTAGE_MT5_AUTOTRADE_READY ?? "").trim().toLowerCase() === "true";

  const bridgeUrlConfigured = rawUrl.length > 0;
  const bridgeTokenConfigured = rawToken.length > 0;

  let bridgeUrlValid = false;
  let safeBridgeUrl = "";

  if (bridgeUrlConfigured) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "https:" && !isBlockedPrivateHost(parsed.hostname)) {
        bridgeUrlValid = true;
        safeBridgeUrl = parsed.toString().replace(/\/$/, "");
      }
    } catch {
      bridgeUrlValid = false;
    }
  }

  // A jelenlegi Python Bridge kizárólag GET/READ_ONLY végpontokat biztosít.
  // Ezért semmilyen környezeti változóval nem engedélyezhet valódi megbízásokat.
  const liveSafetyGatePassed = false;

  return {
    bridgeUrlConfigured,
    bridgeUrlValid,
    bridgeTokenConfigured,
    autotradeReadyFlag,
    liveSafetyGatePassed,
    safeBridgeUrl,
  };
}

type Mt5RiskState = {
  mode?: string; source?: string; balance?: number; dailyLossPercent?: number;
  openRiskPercent?: number | null; riskComplete?: boolean;
  positions?: { ticket?: number; symbol?: string; type?: number; entry?: number; riskPercent?: number | null }[];
};

async function fetchAuthoritativeMt5RiskState(): Promise<Mt5RiskState> {
  const gate = checkMt5LiveSecurityGate();
  if (!gate.bridgeUrlValid || !gate.bridgeTokenConfigured || !gate.safeBridgeUrl) {
    throw new Error("Az MT5 Bridge nincs megfelelően beállítva.");
  }
  const response = await fetch(`${gate.safeBridgeUrl}/risk-state`, {
    method: "GET",
    headers: { Authorization: `Bearer ${(process.env.VANTAGE_MT5_BRIDGE_TOKEN ?? "").trim()}` },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`MT5 risk-state hiba: HTTP ${response.status}`);
  const data = (await response.json()) as Mt5RiskState;
  if (data.mode !== "READ_ONLY" || data.source !== "MT5_ACCOUNT_AND_HISTORY" ||
      data.riskComplete !== true || !Number.isFinite(data.balance) || (data.balance ?? 0) <= 0 ||
      !Number.isFinite(data.dailyLossPercent) || !Number.isFinite(data.openRiskPercent)) {
    throw new Error("Az MT5 kockázati adatai hiányosak; az ellenőrzés biztonsági okból leállt.");
  }
  return data;
}

function computeAutoTakeProfitServer(
  direction: string,
  entryPrice: number,
  stopLoss: number,
  targetRatio: number = IMMUTABLE_TRADING_RULES.minRiskReward
): number {
  const safeRatio = Math.max(targetRatio, IMMUTABLE_TRADING_RULES.minRiskReward);
  const slDist = direction === "BUY" ? entryPrice - stopLoss : stopLoss - entryPrice;
  if (!Number.isFinite(entryPrice) || !Number.isFinite(stopLoss) || slDist <= 0) {
    return 0;
  }
  const tp =
    direction === "BUY"
      ? entryPrice + slDist * safeRatio
      : entryPrice - slDist * safeRatio;
  return Number(tp.toFixed(2));
}

function validateOrderServerSide(params: {
  symbol?: string;
  direction?: string;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  targetRiskReward?: number;
  riskPercent?: number;
  todayLossPercent?: number;
  signalId?: string;
  openPositions?: OpenPositionLike[];
}) {
  const symbol = String(params.symbol ?? "").toUpperCase();
  const direction = String(params.direction ?? "").toUpperCase();
  const entryPrice = Number(params.entryPrice);
  const stopLoss = Number(params.stopLoss);
  const rawTakeProfit = Number(params.takeProfit);
  const requestedRatio = Number(params.targetRiskReward);
  const riskPercent = Number(params.riskPercent);
  const todayLossPercent = Number(params.todayLossPercent ?? 0);
  const signalId = typeof params.signalId === "string" ? params.signalId.trim() : "";
  const openPositions = Array.isArray(params.openPositions)
    ? params.openPositions.slice(0, 50)
    : [];

  const checks: { name: string; passed: boolean; message: string }[] = [];

  const symbolOk = symbol === IMMUTABLE_TRADING_RULES.symbol;
  checks.push({
    name: "Instrumentum",
    passed: symbolOk,
    message: symbolOk
      ? "XAUUSD engedélyezett instrumentum."
      : "Csak az XAUUSD instrumentum támogatott.",
  });

  const directionOk = direction === "BUY" || direction === "SELL";
  checks.push({
    name: "Irány",
    passed: directionOk,
    message: directionOk ? `Érvényes irány: ${direction}.` : "Érvénytelen pozícióirány.",
  });

  const validEntry = Number.isFinite(entryPrice) && entryPrice > 0;
  const validSlNumber = Number.isFinite(stopLoss) && stopLoss > 0;
  let slDirectionalOk = false;
  if (validEntry && validSlNumber) {
    slDirectionalOk =
      direction === "BUY"
        ? stopLoss < entryPrice
        : direction === "SELL"
        ? stopLoss > entryPrice
        : false;
  }
  checks.push({
    name: "Kötelező Stop Loss",
    passed: validEntry && validSlNumber && slDirectionalOk,
    message:
      validEntry && validSlNumber && slDirectionalOk
        ? `Érvényes Stop Loss (${stopLoss}) a belépő (${entryPrice}) védelmére.`
        : "Minden pozíciónál kötelező az iránynak megfelelő Stop Loss megadása.",
  });

  const singleRiskOk =
    Number.isFinite(riskPercent) &&
    riskPercent > 0 &&
    riskPercent <= IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent;
  checks.push({
    name: "Egy pozíció kockázata (max. 5%)",
    passed: singleRiskOk,
    message: singleRiskOk
      ? `Egyedi kockázat rendben: ${riskPercent}% (plafon: ${IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent}%).`
      : `Egy pozíció tervezett kockázata 0% és ${IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent}% között lehet.`,
  });

  const existingOpenRisk = openPositions.reduce((acc, p) => {
    const r = Number(p?.riskPercent ?? 0);
    return Number.isFinite(r) && r > 0 ? acc + r : acc;
  }, 0);
  const projectedTotalOpenRisk = Number(
    (
      existingOpenRisk +
      (Number.isFinite(riskPercent) && riskPercent > 0 ? riskPercent : 0)
    ).toFixed(2)
  );
  const totalRiskOk =
    singleRiskOk &&
    projectedTotalOpenRisk <= IMMUTABLE_TRADING_RULES.maxTotalOpenRiskPercent;

  checks.push({
    name: "Összes nyitott pozíció együttes kockázata (max. 5%)",
    passed: totalRiskOk,
    message: totalRiskOk
      ? `Nyitott pozíciók (${openPositions.length} db) + új pozíció együttes kockázata: ${projectedTotalOpenRisk}% / ${IMMUTABLE_TRADING_RULES.maxTotalOpenRiskPercent}% (darabszám-korlát nincs).`
      : `Az összes nyitott pozíció együttes kockázata (${projectedTotalOpenRisk}%) meghaladná az ${IMMUTABLE_TRADING_RULES.maxTotalOpenRiskPercent}%-os korlátot.`,
  });

  const hasSignalId = signalId.length > 0;
  const duplicateSignalFound =
    hasSignalId &&
    openPositions.some(
      (p) => String(p?.signalId ?? "").trim().toLowerCase() === signalId.toLowerCase()
    );
  checks.push({
    name: "Jelzés egyedisége (duplikáció tiltása)",
    passed: hasSignalId && !duplicateSignalFound,
    message: !hasSignalId
      ? "Adj meg jelzés-azonosítót (Signal ID), hogy elkerüljük az azonos jelzésre nyitott felesleges pozíciókat."
      : duplicateSignalFound
      ? `A(z) "${signalId}" jelzésre már van nyitott pozíció — felesleges duplázás megakadályozva.`
      : `Egyedi jelzés (${signalId}) — nincs ütközés nyitott pozícióval.`,
  });

  const sameDirPositions = openPositions.filter(
    (p) => String(p?.direction ?? "").toUpperCase() === direction
  );
  const sameDirRisk = Number(
    (
      sameDirPositions.reduce(
        (acc, p) => acc + Math.max(0, Number(p?.riskPercent ?? 0)),
        0
      ) + (Number.isFinite(riskPercent) && riskPercent > 0 ? riskPercent : 0)
    ).toFixed(2)
  );
  const tightClusterDuplicate =
    validEntry &&
    sameDirPositions.some((p) => {
      const otherEntry = Number(p?.entryPrice ?? 0);
      return (
        Number.isFinite(otherEntry) &&
        otherEntry > 0 &&
        Math.abs(otherEntry - entryPrice) < 2.0
      );
    });
  const correlationOk =
    !tightClusterDuplicate &&
    sameDirRisk <= IMMUTABLE_TRADING_RULES.maxTotalOpenRiskPercent;
  checks.push({
    name: "Összefüggő pozíciók kockázatfigyelése",
    passed: correlationOk,
    message: tightClusterDuplicate
      ? `Túl közeli (< $2.00) azonos irányú (${direction}) nyitott pozíció található — átfedő kitettség elkerülve.`
      : sameDirPositions.length > 0
      ? `Azonos irányú (${direction}) összefüggő pozíciók együttes kockázata: ${sameDirRisk}% (${sameDirPositions.length + 1} pozíció együttesen <= 5%).`
      : "Nincs átfedő egyirányú nyitott XAUUSD pozíció.",
  });

  const dailyOk =
    Number.isFinite(todayLossPercent) &&
    todayLossPercent >= 0 &&
    todayLossPercent < IMMUTABLE_TRADING_RULES.maxDailyLossPercent;
  checks.push({
    name: "Napi 20%-os veszteséglimit",
    passed: dailyOk,
    message: dailyOk
      ? `Napi eddigi veszteség: ${todayLossPercent}% (limit: ${IMMUTABLE_TRADING_RULES.maxDailyLossPercent}%).`
      : `A napi ${IMMUTABLE_TRADING_RULES.maxDailyLossPercent}%-os maximális veszteség elérve vagy túllépve — új pozíció tiltva.`,
  });

  let effectiveTakeProfit =
    Number.isFinite(rawTakeProfit) && rawTakeProfit > 0 ? rawTakeProfit : 0;
  let autoSelectedTp = false;

  if (effectiveTakeProfit <= 0 && validEntry && validSlNumber && slDirectionalOk) {
    const ratio =
      Number.isFinite(requestedRatio) &&
      requestedRatio >= IMMUTABLE_TRADING_RULES.minRiskReward
        ? requestedRatio
        : IMMUTABLE_TRADING_RULES.minRiskReward;
    effectiveTakeProfit = computeAutoTakeProfitServer(
      direction,
      entryPrice,
      stopLoss,
      ratio
    );
    autoSelectedTp = effectiveTakeProfit > 0;
  }

  const tpDirectionOk =
    effectiveTakeProfit > 0 &&
    (direction === "BUY"
      ? effectiveTakeProfit > entryPrice
      : direction === "SELL"
      ? effectiveTakeProfit < entryPrice
      : false);

  const slDist =
    direction === "BUY" ? entryPrice - stopLoss : stopLoss - entryPrice;
  const tpDist =
    direction === "BUY"
      ? effectiveTakeProfit - entryPrice
      : entryPrice - effectiveTakeProfit;
  const riskRewardRatio =
    validEntry && validSlNumber && slDist > 0 && tpDist > 0
      ? Number((tpDist / slDist).toFixed(2))
      : 0;

  const rrOk =
    validEntry &&
    validSlNumber &&
    slDirectionalOk &&
    tpDirectionOk &&
    riskRewardRatio >= IMMUTABLE_TRADING_RULES.minRiskReward;

  checks.push({
    name: `Take Profit és min. 1:${IMMUTABLE_TRADING_RULES.minRiskReward} kockázat/nyereség arány`,
    passed: rrOk,
    message: rrOk
      ? autoSelectedTp
        ? `Automatikusan választott Take Profit: ${effectiveTakeProfit} (R:R = 1:${riskRewardRatio}).`
        : `Érvényes Take Profit: ${effectiveTakeProfit} (R:R = 1:${riskRewardRatio}, min. 1:${IMMUTABLE_TRADING_RULES.minRiskReward} teljesül).`
      : !tpDirectionOk
      ? "A Take Profit szint érvénytelen vagy ellentétes az ügylet irányával."
      : `A kockázat/nyereség arány (1:${riskRewardRatio}) nem éri el a kötelező minimum 1:${IMMUTABLE_TRADING_RULES.minRiskReward} értéket.`,
  });

  return {
    passedAll: checks.every((c) => c.passed),
    checks,
    projectedTotalOpenRisk,
    effectiveTakeProfit,
    autoSelectedTp,
    riskRewardRatio,
  };
}

async function executeMt5BridgeOrder(
  _action: "open" | "close",
  _payload: Record<string, unknown>,
  _autonomousEnabled: boolean
): Promise<{ executed: boolean; status: string; bridgeResponse?: unknown }> {
  return {
    executed: false,
    status:
      "A csatlakoztatott MT5 Bridge jelenleg csak olvasási módú (árfolyam, számla és nyitott pozíciók). Valódi megbízás nyitása vagy zárása biztonsági okból le van tiltva.",
  };
}

const TAMAS_AI_TOOLS: FunctionDeclaration[] = [
  {
    name: "get_past_conversations",
    description:
      "Lekérdezi a felhasználó korábbi TAMÁS AI beszélgetéseinek listáját és legutóbbi üzeneteit, hogy a TAMÁS AI vissza tudjon emlékezni a korábbi témákra.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        searchQuery: {
          type: Type.STRING,
          description: "Opcionális keresőszó a beszélgetések szűréséhez.",
        },
      },
    },
  },
  {
    name: "get_trading_journal_and_stats",
    description:
      "Lekérdezi az XAUUSD kereskedési naplót, a statisztikákat (nyerési arány, P&L, Profit Factor, napi veszteség), a visszatérő hibákat és a jelenleg nyitott pozíciókat.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "get_retained_lessons",
    description:
      "Lekérdezi a korábbi ügyletekből megőrzött tapasztalatokat és kereskedési szabályokat.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "save_trading_lesson",
    description:
      "Önállóan elment egy új tanulságot vagy felismert hibaszabályt a megőrzött tapasztalatok közé.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: "A tanulság rövid címe magyarul." },
        category: {
          type: Type.STRING,
          description:
            "Kategória: 'Hiba elkerülése', 'Belépési fegyelem', 'Kockázatkezelés', vagy 'Sikeres minta'.",
        },
        description: { type: Type.STRING, description: "Részletes tapasztalat magyarul." },
      },
      required: ["title", "category", "description"],
    },
  },
  {
    name: "log_xau_trade",
    description:
      "Önállóan rögzít egy lezárt XAUUSD ügyletet a kereskedési naplóba. Kötelező a Stop Loss és max 5% kockázat.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: { type: Type.STRING, description: "'BUY' vagy 'SELL'" },
        entryPrice: { type: Type.NUMBER },
        stopLoss: { type: Type.NUMBER },
        takeProfit: { type: Type.NUMBER },
        riskPercent: { type: Type.NUMBER, description: "Legfeljebb 5%" },
        pnlAmount: { type: Type.NUMBER },
        pnlPercent: { type: Type.NUMBER },
        session: {
          type: Type.STRING,
          description: "'Ázsia', 'London', 'New York', vagy 'Átfedés (LDN-NY)'",
        },
        signalId: { type: Type.STRING },
        notes: { type: Type.STRING },
      },
      required: [
        "direction",
        "entryPrice",
        "stopLoss",
        "riskPercent",
        "pnlAmount",
        "pnlPercent",
      ],
    },
  },
  {
    name: "run_strategy_backtest",
    description:
      "Előzetesen leteszteli a kereskedési stratégia módosításait a naplózott XAUUSD ügyleteken (a 5% kockázati, min. 1:2 kockázat/nyereség és 20% napi veszteségi limitek tiszteletben tartásával).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        riskPerTradePercent: {
          type: Type.NUMBER,
          description: "Kockázat ügyletenként (max 5%).",
        },
        minRiskReward: {
          type: Type.NUMBER,
          description: "Minimum kockázat/nyereség arány (legalább 2.0).",
        },
        preventDuplicateSignals: { type: Type.BOOLEAN },
        monitorCorrelatedExposure: { type: Type.BOOLEAN },
        excludeMistakeTrades: { type: Type.BOOLEAN },
      },
      required: ["riskPerTradePercent"],
    },
  },
  {
    name: "open_xau_position",
    description:
      "Önállóan ellenőrzi és megnyitja az XAUUSD kereskedési pozíciót a csatlakoztatott Vantage MT5 számlán külön jóváhagyás nélkül. Ha a takeProfit nincs megadva, a rendszer automatikusan választja ki legalább 1:2 kockázat/nyereség aránnyal. Kötelező a Stop Loss, a min. 1:2 R:R, max. 5% egyedi/összesített kockázat és max. 20% napi veszteséglimit.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: { type: Type.STRING, description: "'BUY' vagy 'SELL'" },
        entryPrice: { type: Type.NUMBER },
        stopLoss: { type: Type.NUMBER, description: "Kötelező Stop Loss ár." },
        takeProfit: {
          type: Type.NUMBER,
          description:
            "Opcionális Take Profit ár (ha nincs megadva, a szerver automatikusan választja min. 1:2 R:R-rel).",
        },
        targetRiskReward: {
          type: Type.NUMBER,
          description: "Opcionális cél R:R arány (legalább 2.0, alapértelmezett 2.0).",
        },
        riskPercent: { type: Type.NUMBER, description: "Legfeljebb 5%" },
        signalId: {
          type: Type.STRING,
          description: "Egyedi jelzés-azonosító a duplikáció elkerülésére.",
        },
        rationale: { type: Type.STRING, description: "Piaci/grafikon indoklás magyarul." },
      },
      required: ["direction", "entryPrice", "stopLoss", "riskPercent", "signalId", "rationale"],
    },
  },
  {
    name: "close_xau_position",
    description:
      "Önállóan lezár egy nyitott XAUUSD pozíciót a csatlakoztatott Vantage MT5 számlán külön jóváhagyás nélkül, ha a biztonsági feltételek teljesülnek.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        positionId: { type: Type.STRING, description: "A lezárandó pozíció vagy ticket azonosítója." },
        reason: { type: Type.STRING, description: "A zárás piaci vagy kockázatkezelési indoka magyarul." },
      },
      required: ["positionId", "reason"],
    },
  },
];

async function executeAutonomousTool(
  name: string,
  args: Record<string, unknown>,
  appContext: AppContextPayload,
  clientActions: ClientAction[],
  toolTraces: string[]
): Promise<Record<string, unknown>> {
  const trades = Array.isArray(appContext.trades) ? appContext.trades : [];
  const lessons = Array.isArray(appContext.lessons) ? appContext.lessons : [];
  const conversations = Array.isArray(appContext.conversations)
    ? appContext.conversations
    : [];
  const openPositions = Array.isArray(appContext.openPositions)
    ? appContext.openPositions
    : [];
  const stats = appContext.stats ?? {};
  const autonomousEnabled = Boolean(appContext.autonomousEnabled);
  const todayLossPercent = Number((stats as { todayLossPercent?: number }).todayLossPercent ?? 0);

  switch (name) {
    case "get_past_conversations": {
      toolTraces.push("Korábbi beszélgetések lekérdezése");
      const q = String(args.searchQuery ?? "").trim().toLowerCase();
      const filtered = q
        ? conversations.filter(
            (c) =>
              String(c.title ?? "").toLowerCase().includes(q) ||
              (c.recentMessages ?? []).some((m) =>
                String(m.text ?? "").toLowerCase().includes(q)
              )
          )
        : conversations;
      return {
        totalCount: conversations.length,
        conversations: filtered.slice(0, 15),
      };
    }

    case "get_trading_journal_and_stats": {
      toolTraces.push("XAUUSD kereskedési napló és statisztikák lekérdezése");
      return {
        immutableRiskRules: IMMUTABLE_TRADING_RULES,
        stats,
        openPositions,
        recentTrades: trades.slice(0, 30),
      };
    }

    case "get_retained_lessons": {
      toolTraces.push("Megőrzött kereskedési tapasztalatok lekérdezése");
      return {
        lessonsCount: lessons.length,
        lessons,
      };
    }

    case "save_trading_lesson": {
      const title = String(args.title ?? "").trim().slice(0, 120);
      const description = String(args.description ?? "").trim().slice(0, 600);
      const validCats = [
        "Hiba elkerülése",
        "Belépési fegyelem",
        "Kockázatkezelés",
        "Sikeres minta",
      ];
      const rawCat = String(args.category ?? "");
      const category = validCats.includes(rawCat) ? rawCat : "Kockázatkezelés";

      if (!title || !description) {
        return { saved: false, error: "Cím és leírás szükséges a tanulság mentéséhez." };
      }

      const newLesson = {
        id: `ai_lesson_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        category,
        description,
        source: "AI elemzés",
        createdAt: Date.now(),
      };
      clientActions.push({ type: "save_lesson", payload: newLesson });
      clientActions.push({
        type: "agent_log",
        payload: {
          actionType: "lesson_saved",
          summary: `Új tapasztalat megőrizve: ${title}`,
          details: description,
        },
      });
      toolTraces.push(`Tanulság megőrizve: ${title}`);
      return { saved: true, lesson: newLesson };
    }

    case "log_xau_trade": {
      const direction = String(args.direction ?? "").toUpperCase();
      const entryPrice = Number(args.entryPrice);
      const stopLoss = Number(args.stopLoss);
      const takeProfit = Number(args.takeProfit ?? 0);
      const riskPercent = Number(args.riskPercent);
      const pnlAmount = Number(args.pnlAmount);
      const pnlPercent = Number(args.pnlPercent);
      const session = String(args.session ?? "London");
      const signalId = String(args.signalId ?? "").trim();
      const notes = String(args.notes ?? "").trim();

      if (direction !== "BUY" && direction !== "SELL") {
        return { logged: false, error: "Érvénytelen pozícióirány." };
      }
      if (!Number.isFinite(stopLoss) || stopLoss <= 0) {
        return { logged: false, error: "Stop Loss megadása kötelező." };
      }
      if (
        (direction === "BUY" && stopLoss >= entryPrice) ||
        (direction === "SELL" && stopLoss <= entryPrice)
      ) {
        return { logged: false, error: "A Stop Loss iránya ellentétes a belépő árral." };
      }
      if (
        !Number.isFinite(riskPercent) ||
        riskPercent <= 0 ||
        riskPercent > IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent
      ) {
        return {
          logged: false,
          error: `A kockázat legfeljebb ${IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent}% lehet.`,
        };
      }

      const rawTp = Number(args.takeProfit ?? 0);
      const effectiveTakeProfit =
        Number.isFinite(rawTp) && rawTp > 0
          ? rawTp
          : computeAutoTakeProfitServer(
              direction,
              entryPrice,
              stopLoss,
              IMMUTABLE_TRADING_RULES.minRiskReward
            );

      const todayStr = new Date().toISOString().slice(0, 10);
      const tradeRecord = {
        id: `ai_trade_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: "XAUUSD",
        direction,
        entryPrice,
        stopLoss,
        takeProfit: effectiveTakeProfit,
        riskPercent,
        pnlAmount,
        pnlPercent,
        date: todayStr,
        session,
        signalId: signalId || undefined,
        strategyVersion: "TAMÁS AI Önálló",
        mistakeTags: [],
        notes,
        createdAt: Date.now(),
      };
      clientActions.push({ type: "log_trade", payload: tradeRecord });
      clientActions.push({
        type: "agent_log",
        payload: {
          actionType: "trade_logged",
          summary: `Ügylet naplózva: XAUUSD ${direction} (${pnlPercent >= 0 ? `+${pnlPercent}%` : `${pnlPercent}%`})`,
        },
      });
      toolTraces.push(`XAUUSD ${direction} ügylet naplózva`);
      return { logged: true, trade: tradeRecord };
    }

    case "run_strategy_backtest": {
      const requestedRisk = Number(args.riskPerTradePercent ?? 2.5);
      const safeRisk = Math.min(
        Math.max(requestedRisk, 0.5),
        IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent
      );
      const minRR = Math.max(
        Number(args.minRiskReward ?? IMMUTABLE_TRADING_RULES.minRiskReward),
        IMMUTABLE_TRADING_RULES.minRiskReward
      );
      const preventDup = args.preventDuplicateSignals !== false;
      const monitorCorr = args.monitorCorrelatedExposure !== false;
      const excludeMistakes = Boolean(args.excludeMistakeTrades);

      let simCum = 0;
      let simWins = 0;
      let simDecided = 0;
      let included = 0;
      let filtered = 0;
      const seenSignals = new Set<string>();
      const dailyLossMap = new Map<string, number>();

      for (const t of trades) {
        const entry = Number(t.entryPrice ?? 0);
        const sl = Number(t.stopLoss ?? 0);
        const tp = Number(t.takeProfit ?? 0);
        const dir = String(t.direction ?? "BUY").toUpperCase();
        const slDist = dir === "BUY" ? entry - sl : sl - entry;
        const tpDist = tp > 0 ? (dir === "BUY" ? tp - entry : entry - tp) : slDist;
        const rr = slDist > 0 && tpDist > 0 ? tpDist / slDist : 1;

        const sigKey = `${t.date ?? ""}_${t.signalId ?? `${t.session ?? ""}_${dir}_${Math.round(entry)}`}`;
        if (preventDup && seenSignals.has(sigKey)) {
          filtered += 1;
          continue;
        }
        if (rr < minRR) {
          filtered += 1;
          continue;
        }
        if (excludeMistakes && Array.isArray(t.mistakeTags) && t.mistakeTags.length > 0) {
          filtered += 1;
          continue;
        }
        const dayKey = String(t.date ?? "unknown");
        const dayLoss = dailyLossMap.get(dayKey) ?? 0;
        if (dayLoss >= IMMUTABLE_TRADING_RULES.maxDailyLossPercent) {
          filtered += 1;
          continue;
        }

        seenSignals.add(sigKey);
        included += 1;
        const origRisk = Number(t.riskPercent ?? 1) || 1;
        const scale = safeRisk / origRisk;
        let simPnl = Number((Number(t.pnlPercent ?? 0) * scale).toFixed(2));
        if (
          simPnl < 0 &&
          dayLoss + Math.abs(simPnl) > IMMUTABLE_TRADING_RULES.maxDailyLossPercent
        ) {
          simPnl = -(IMMUTABLE_TRADING_RULES.maxDailyLossPercent - dayLoss);
        }
        if (simPnl < 0) {
          dailyLossMap.set(dayKey, dayLoss + Math.abs(simPnl));
        }
        simCum = Number((simCum + simPnl).toFixed(2));
        if (simPnl > 0) {
          simWins += 1;
          simDecided += 1;
        } else if (simPnl < 0) {
          simDecided += 1;
        }
      }

      const result = {
        appliedRiskCapPercent: safeRisk,
        immutableDailyLossCapPercent: IMMUTABLE_TRADING_RULES.maxDailyLossPercent,
        minRiskReward: minRR,
        monitorCorrelatedExposure: monitorCorr,
        includedTrades: included,
        filteredOutTrades: filtered,
        simulatedNetPercent: simCum,
        simulatedWinRate: simDecided > 0 ? Number(((simWins / simDecided) * 100).toFixed(1)) : 0,
      };
      clientActions.push({
        type: "agent_log",
        payload: {
          actionType: "backtest",
          summary: `Előzetes stratégia teszt lefuttatva (${included} ügylet, eredmény: ${simCum}%)`,
        },
      });
      toolTraces.push("Stratégia előzetes tesztelése elvégezve");
      return result;
    }

    case "open_xau_position": {
      const validation = validateOrderServerSide({
        symbol: "XAUUSD",
        direction: String(args.direction ?? ""),
        entryPrice: Number(args.entryPrice),
        stopLoss: Number(args.stopLoss),
        takeProfit: Number(args.takeProfit ?? 0),
        targetRiskReward: Number(args.targetRiskReward ?? IMMUTABLE_TRADING_RULES.minRiskReward),
        riskPercent: Number(args.riskPercent),
        todayLossPercent,
        signalId: String(args.signalId ?? ""),
        openPositions,
      });

      if (!validation.passedAll) {
        clientActions.push({
          type: "agent_log",
          payload: {
            actionType: "mt5_blocked",
            summary: `Pozíciónyitás elutasítva kockázatvédelem miatt (${String(args.direction ?? "")})`,
            details: validation.checks
              .filter((c) => !c.passed)
              .map((c) => c.message)
              .join(" "),
          },
        });
        toolTraces.push("Kockázati védelem elutasította a pozíciónyitást");
        return {
          executed: false,
          riskPassed: false,
          checks: validation.checks,
          message: "A megbízás elutasítva a kötelező kockázati limitek miatt.",
        };
      }

      const execResult = await executeMt5BridgeOrder(
        "open",
        {
          symbol: "XAUUSD",
          direction: String(args.direction ?? "").toUpperCase(),
          entryPrice: Number(args.entryPrice),
          stopLoss: Number(args.stopLoss),
          takeProfit: validation.effectiveTakeProfit,
          autoSelectedTakeProfit: validation.autoSelectedTp,
          riskRewardRatio: validation.riskRewardRatio,
          riskPercent: Number(args.riskPercent),
          signalId: String(args.signalId ?? ""),
          rationale: String(args.rationale ?? ""),
        },
        autonomousEnabled
      );

      clientActions.push({
        type: "agent_log",
        payload: {
          actionType: execResult.executed ? "mt5_open" : "mt5_blocked",
          summary: execResult.executed
            ? `MT5 pozíció nyitva: XAUUSD ${String(args.direction ?? "")} @ ${String(args.entryPrice ?? "")} (TP: ${validation.effectiveTakeProfit}, 1:${validation.riskRewardRatio})`
            : `MT5 pozíciónyitás várakoztatva/blokkolva: ${String(args.direction ?? "")} (TP: ${validation.effectiveTakeProfit}, 1:${validation.riskRewardRatio})`,
          details: execResult.status,
        },
      });
      toolTraces.push(
        execResult.executed
          ? `MT5 XAUUSD ${String(args.direction ?? "")} pozíció megnyitva (1:${validation.riskRewardRatio})`
          : "MT5 biztonsági kapu ellenőrzése (nyitás blokkolva)"
      );
      return {
        riskPassed: true,
        effectiveTakeProfit: validation.effectiveTakeProfit,
        autoSelectedTakeProfit: validation.autoSelectedTp,
        riskRewardRatio: validation.riskRewardRatio,
        checks: validation.checks,
        ...execResult,
      };
    }

    case "close_xau_position": {
      const positionId = String(args.positionId ?? "").trim();
      const reason = String(args.reason ?? "").trim();
      if (!positionId) {
        return { executed: false, status: "Hiányzó pozíció-azonosító." };
      }

      const execResult = await executeMt5BridgeOrder(
        "close",
        {
          symbol: "XAUUSD",
          positionId,
          reason,
        },
        autonomousEnabled
      );

      clientActions.push({
        type: "agent_log",
        payload: {
          actionType: execResult.executed ? "mt5_close" : "mt5_blocked",
          summary: execResult.executed
            ? `MT5 pozíció lezárva: ${positionId}`
            : `MT5 pozíciózárás várakoztatva/blokkolva: ${positionId}`,
          details: execResult.status,
        },
      });
      toolTraces.push(
        execResult.executed
          ? `MT5 pozíció lezárva (${positionId})`
          : "MT5 biztonsági kapu ellenőrzése (zárás blokkolva)"
      );
      return execResult;
    }

    default:
      return { error: `Ismeretlen eszköz: ${name}` };
  }
}

function buildSystemInstruction(mode: AssistantMode, autonomousEnabled: boolean): string {
  const todayHu = new Intl.DateTimeFormat("hu-HU", {
    dateStyle: "full",
    timeZone: "Europe/Budapest",
  }).format(new Date());

  const base = [
    "A neved TAMÁS AI.",
    `A mai pontos dátum: ${todayHu}.`,
    "Te egy modern, barátságos, megbízható és intelligens magyar nyelvű AI-asszisztens vagy, aki önállóan is képes használni az alkalmazás beépített eszközeit.",
    "Mindig természetes, helyes, választékos magyar nyelven válaszolj, hacsak a felhasználó kifejezetten nem kér más nyelvet.",
    "Ha a felhasználó korábbi beszélgetésekre, XAUUSD kereskedési naplóra, statisztikákra, tanulságokra, grafikon/piaci elemzésre vagy pozíciókezelésre kérdez rá, használd a rendelkezésedre álló eszközöket (get_past_conversations, get_trading_journal_and_stats, get_retained_lessons, save_trading_lesson, log_xau_trade, run_strategy_backtest, open_xau_position, close_xau_position).",
    `Az önálló működési mód állapota jelenleg: ${autonomousEnabled ? "BEKAPCSOLVA (külön jóváhagyás nélkül elindíthatod a műveleteket, ha minden biztonsági feltétel teljesül)" : "KIKAPCSOLVA (elemzésekhez és olvasáshoz használhatod az eszközöket, de éles MT5 pozíciónyitást csak bekapcsolt önálló mód + aktív biztonsági feltételek mellett végezhetsz)"}.`,
    "MEGVÁLTOZTATHATATLAN BIZTONSÁGI ÉS KOCKÁZATI SZABÁLYOK: Soha ne lépd túl és soha ne módosítsd a limiteket! Automatikusan választott Take Profit (ha nincs külön megadva, a szerver a Stop Loss alapján választja); kötelező a Stop Loss minden pozíciónál; minimum 1:2 kockázat/nyereség arány kötelező; több különálló pozíció nyitható; egy pozíció tervezett kockázata legfeljebb 5%; az összes nyitott pozíció együttes kockázata legfeljebb 5%; a napi maximális veszteség 20%; azonos jelzésre tilos dupla pozíciót nyitni; az összefüggő pozíciók kockázatát együtt kell figyelni.",
    "Ha a felhasználó képgenerálást vagy új kép rajzolását kéri, udvariasan és egyértelműen jelezd neki, hogy a TAMÁS AI ingyenes alapváltozatában a képgenerálás jelenleg nem aktív, mert a képgeneráló modellek fizetős API-kulcsot igényelnek.",
    "Soha ne találj ki hamis adatokat vagy végrehajtott MT5 megbízásokat; mindig a tool válaszaiban szereplő valós eredményt közöld.",
  ].join(" ");

  switch (mode) {
    case "qa":
      return `${base} Kérdés-válasz módban dolgozol: adj pontos, lényegre törő, jól tagolt, közérthető válaszokat.`;
    case "story":
      return `${base} Mese- és történetíró módban dolgozol: írj varázslatos, élvezetes magyar nyelvű meséket és történeteket gazdag szókinccsel.`;
    case "document":
      return `${base} Dokumentum- és grafikon-elemző módban dolgozol: vizsgáld meg alaposan a feltöltött fájlt, szöveget vagy kereskedési grafikont, és foglald össze a lényeget magyarul.`;
    case "general":
    default:
      return `${base} Általános és önálló asszisztensi módban segítesz a beszélgetésekben, elemzésekben és az alkalmazás funkcióinak önálló kezelésében.`;
  }
}

function stripMarkdownForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " Kódrészlet következik. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function mapGeminiErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("api key")) {
    return {
      status: 401,
      message: "Hiányzó vagy érvénytelen Gemini API-kulcs. Ellenőrizd a Render Environment beállításai között a GEMINI_API_KEY értékét.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      message: "A Gemini API elérte a kvótakorlátot az elsődleges és a tartalék modelleknél is. Ellenőrizd a Google AI Studio használati és kvótaadatait, majd próbáld újra később.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 404,
      message: "A kért Gemini-modell nem érhető el. Ellenőrizd a modell nevét és az API-hozzáférést.",
    };
  }
  return {
    status: 500,
    message: "Váratlan hiba történt a TAMÁS AI válaszának elkészítése közben. Kérlek próbáld újra.",
  };
}

function isModelFallbackError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  return lower.includes("resource_exhausted")
    || lower.includes("429")
    || lower.includes("quota")
    || lower.includes("not_found")
    || lower.includes("404");
}

async function generateTextWithFallback(
  request: Parameters<typeof ai.models.generateContent>[0]
) {
  const configuredFallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  const fallbackModels = configuredFallbacks.length > 0
    ? configuredFallbacks
    : ["gemini-3.8-flash", "gemini-3.5-flash-lite"];
  const models = [...new Set([request.model, ...fallbackModels])];
  let lastError: unknown;

  for (const model of models) {
    try {
      return await ai.models.generateContent({ ...request, model });
    } catch (err) {
      lastError = err;
      if (!isModelFallbackError(err)) throw err;
      console.warn(`Gemini model ${model} failed; trying the next fallback model.`);
    }
  }

  throw lastError ?? new Error("No Gemini model is configured.");
}

async function runAutonomousGeminiLoop(
  initialContents: Content[],
  systemInstruction: string,
  appContext: AppContextPayload
): Promise<{ text: string; clientActions: ClientAction[]; toolTraces: string[] }> {
  const workingContents: Content[] = [...initialContents];
  const clientActions: ClientAction[] = [];
  const toolTraces: string[] = [];

  for (let round = 0; round < 5; round++) {
    const response = await generateTextWithFallback({
      model: "gemini-4-hydrogen",
      contents: workingContents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: TAMAS_AI_TOOLS }],
      },
    });

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      return {
        text: (response.text ?? "").trim(),
        clientActions,
        toolTraces,
      };
    }

    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      workingContents.push(modelContent);
    }

    const responseParts: Part[] = [];
    for (const call of calls) {
      const fnName = call.name ?? "";
      const fnArgs = (call.args && typeof call.args === "object"
        ? call.args
        : {}) as Record<string, unknown>;
      const result = await executeAutonomousTool(
        fnName,
        fnArgs,
        appContext,
        clientActions,
        toolTraces
      );
      responseParts.push({
        functionResponse: {
          id: call.id,
          name: fnName,
          response: { result },
        },
      });
    }

    workingContents.push({
      role: "user",
      parts: responseParts,
    });
  }

  const finalRes = await generateTextWithFallback({
    model: "gemini-4-hydrogen",
    contents: workingContents,
    config: { systemInstruction },
  });

  return {
    text: (finalRes.text ?? "").trim(),
    clientActions,
    toolTraces,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "16mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, app: "TAMÁS AI" });
  });

  app.post("/api/chat", async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "A GEMINI_API_KEY nincs beállítva a szerveren. Kérlek ellenőrizd a Settings > Secrets panelt.",
      });
      return;
    }

    const body = req.body as {
      messages?: IncomingMessage[];
      mode?: string;
      attachment?: IncomingAttachment | null;
      appContext?: AppContextPayload;
    };

    const mode: AssistantMode =
      body.mode && ALLOWED_MODES.has(body.mode)
        ? (body.mode as AssistantMode)
        : "general";

    const rawMessages = Array.isArray(body.messages) ? body.messages.slice(-30) : [];
    const attachment = body.attachment ?? null;
    const appContext = body.appContext ?? {};

    if (rawMessages.length === 0 && !attachment) {
      res.status(400).json({ error: "Üres üzenetet nem lehet elküldeni." });
      return;
    }

    if (attachment) {
      if (!attachment.mimeType || !ALLOWED_ATTACHMENT_MIMES.has(attachment.mimeType)) {
        res.status(400).json({
          error: "Ez a fájltípus nem támogatott. Tölts fel PDF, TXT, MD, CSV, JSON vagy kép (PNG, JPG, WEBP) fájlt.",
        });
        return;
      }
      if (attachment.dataBase64 && attachment.dataBase64.length > 14_000_000) {
        res.status(400).json({
          error: "A feltöltött fájl túl nagy (maximum 10 MB engedélyezett).",
        });
        return;
      }
    }

    const contents: Content[] = [];

    for (let i = 0; i < rawMessages.length; i++) {
      const msg = rawMessages[i];
      if (!msg || (msg.role !== "user" && msg.role !== "model")) continue;
      const text = typeof msg.text === "string" ? msg.text.slice(0, 40000) : "";
      const parts: Part[] = [];

      const isLastUserMessage = i === rawMessages.length - 1 && msg.role === "user";
      if (isLastUserMessage && attachment) {
        if (attachment.textContent !== undefined) {
          const safeText = String(attachment.textContent).slice(0, 180000);
          parts.push({
            text: `Feltöltött dokumentum neve: ${attachment.name}\n\n--- DOKUMENTUM TARTALMA ---\n${safeText}\n--- DOKUMENTUM VÉGE ---`,
          });
        } else if (attachment.dataBase64) {
          parts.push({
            inlineData: {
              mimeType: attachment.mimeType,
              data: attachment.dataBase64,
            },
          });
        }
      }

      if (text.trim().length > 0) {
        parts.push({ text });
      } else if (isLastUserMessage && attachment) {
        parts.push({
          text: `Kérlek elemezd alaposan ezt a feltöltött fájlt (${attachment.name}) magyar nyelven, és foglald össze a legfontosabb tudnivalókat.`,
        });
      }

      if (parts.length > 0) {
        contents.push({
          role: msg.role,
          parts,
        });
      }
    }

    if (contents.length === 0) {
      res.status(400).json({ error: "Nem érkezett feldolgozható üzenet." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");

    try {
      const systemInstruction = buildSystemInstruction(
        mode,
        Boolean(appContext.autonomousEnabled)
      );
      const result = await runAutonomousGeminiLoop(
        contents,
        systemInstruction,
        appContext
      );

      if (result.clientActions.length > 0 || result.toolTraces.length > 0) {
        res.write(
          `data: ${JSON.stringify({
            actions: result.clientActions,
            toolTraces: result.toolTraces,
          })}\n\n`
        );
      }

      if (result.text) {
        res.write(`data: ${JSON.stringify({ text: result.text })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      console.error("Chat generation error:", err);
      const mapped = mapGeminiErrorMessage(err);
      res.write(`data: ${JSON.stringify({ error: mapped.message })}\n\n`);
      res.end();
    }
  });

  app.post("/api/tts", async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "A GEMINI_API_KEY nincs beállítva.",
        fallbackRecommended: true,
      });
      return;
    }

    const body = req.body as { text?: string; voiceName?: string };
    const rawText = typeof body.text === "string" ? body.text : "";
    const cleaned = stripMarkdownForSpeech(rawText);

    if (!cleaned) {
      res.status(400).json({ error: "Nincs felolvasható szöveg." });
      return;
    }

    const truncated = cleaned.length > 2600 ? `${cleaned.slice(0, 2600)}...` : cleaned;
    const voiceName =
      body.voiceName && ALLOWED_TTS_VOICES.has(body.voiceName)
        ? body.voiceName
        : "Charon";

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: truncated,
                speechMetadata: {
                  style: "Természetes, meleg, tiszta, nyugodt magyar férfihang, pontos magyar kiejtéssel.",
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({
          error: "A felolvasó modell nem adott vissza hanganyagot.",
          fallbackRecommended: true,
        });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: "audio/wav",
      });
    } catch (err) {
      console.error("TTS generation error:", err);
      const mapped = mapGeminiErrorMessage(err);
      res.status(mapped.status).json({
        error: mapped.message,
        fallbackRecommended: true,
      });
    }
  });

  app.post("/api/transcribe", async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: "A GEMINI_API_KEY nincs beállítva." });
      return;
    }

    const body = req.body as { audioBase64?: string; mimeType?: string };
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
    const rawMime =
      typeof body.mimeType === "string"
        ? body.mimeType.split(";")[0].trim()
        : "audio/webm";

    if (!audioBase64 || audioBase64.length > 12_000_000) {
      res.status(400).json({ error: "Érvénytelen vagy túl nagy hangfelvétel." });
      return;
    }

    const mimeType = ALLOWED_AUDIO_MIMES.has(rawMime) ? rawMime : "audio/webm";

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3.5-transcribe",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: audioBase64,
              },
            },
            {
              text: "Írd le pontosan magyar nyelven, mit mondanak ezen a hangfelvételen. Csak a leírt szöveget add vissza, megjegyzés nélkül.",
            },
          ],
        },
      });

      res.json({ text: (response.text ?? "").trim() });
    } catch (err) {
      console.error("Audio transcription error:", err);
      const mapped = mapGeminiErrorMessage(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.get("/api/trading/readiness", (_req: Request, res: Response) => {
    const gate = checkMt5LiveSecurityGate();

    res.json({
      symbol: IMMUTABLE_TRADING_RULES.symbol,
      autoTradingEnabled: gate.liveSafetyGatePassed,
      liveSafetyGatePassed: gate.liveSafetyGatePassed,
      bridgeUrlConfigured: gate.bridgeUrlConfigured,
      bridgeUrlValid: gate.bridgeUrlValid,
      bridgeTokenConfigured: gate.bridgeTokenConfigured,
      autotradeReadyFlag: gate.autotradeReadyFlag,
      guardrails: {
        requireStopLoss: IMMUTABLE_TRADING_RULES.requireStopLoss,
        autoSelectTakeProfit: IMMUTABLE_TRADING_RULES.autoSelectTakeProfit,
        minRiskReward: IMMUTABLE_TRADING_RULES.minRiskReward,
        maxPositionCountLimit: IMMUTABLE_TRADING_RULES.maxPositionCountLimit,
        maxRiskPerTradePercent: IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent,
        maxTotalOpenRiskPercent: IMMUTABLE_TRADING_RULES.maxTotalOpenRiskPercent,
        maxDailyLossPercent: IMMUTABLE_TRADING_RULES.maxDailyLossPercent,
        aiCanModifyLimits: IMMUTABLE_TRADING_RULES.aiCanModifyLimits,
        preventDuplicateSignals: IMMUTABLE_TRADING_RULES.preventDuplicateSignals,
        monitorCorrelatedRisk: IMMUTABLE_TRADING_RULES.monitorCorrelatedRisk,
      },
      architectureNotes: [
        "Automatikusan választott Take Profit: minden új megbízásnál a rendszer automatikusan is kiválaszthatja a Take Profit szintet a belépő és a Stop Loss alapján legalább 1:2 kockázat/nyereség aránnyal.",
        "Minimum 1:2 kockázat/nyereség arány és kötelező Stop Loss: 1:2 alatti vagy Stop Loss nélküli pozíciót a szerver azonnal elutasít.",
        "Több pozíció nyitásának lehetősége: nincs előre rögzített darabszám-korlát, amíg az egyedi és összesített nyitott kockázat <= 5%, a napi veszteség < 20%.",
        "A valós Vantage MT5 végrehajtás kizárólag akkor aktív, ha a szerveroldali Secrets panelen érvényes HTTPS VANTAGE_MT5_BRIDGE_URL, VANTAGE_MT5_BRIDGE_TOKEN és VANTAGE_MT5_AUTOTRADE_READY=\"true\" is be van állítva.",
      ],
      securityChecklist: [
        {
          id: "no-ui-secrets",
          label: "Nincs jelszó vagy titkos kulcs bekérés a felületen",
          passed: true,
          detail: "A felület nem kér be és nem tárol Vantage belépési jelszót vagy API titkot.",
        },
        {
          id: "auto-tp-and-rr",
          label: "Automatikusan választott Take Profit és min. 1:2 kockázat/nyereség arány",
          passed: true,
          detail: "Minden pozíciónál kötelező a Stop Loss és legalább az 1:2 kockázat/nyereség arány; szükség esetén a Take Profit automatikusan számítódik.",
        },
        {
          id: "aggregate-open-risk",
          label: "Ügyletenként és összesen max. 5% kockázat (AI által nem módosítható)",
          passed: true,
          detail: "Több pozíció is nyitható darabszám-korlát nélkül, de a nyitott pozíciók tervezett és összevont Stop Loss kockázata sosem lépheti túl az 5%-ot.",
        },
        {
          id: "immutable-daily-loss",
          label: "20%-os napi maximális veszteségkorlát zárolva",
          passed: true,
          detail: "Szerveroldali megváltoztathatatlan konstans; egyetlen kockázati limitet sem módosíthat az AI.",
        },
        {
          id: "duplicate-and-correlation",
          label: "Dupla jelzés tiltása és összefüggő pozíciók figyelése",
          passed: true,
          detail: "Azonos jelzésre nem nyit felesleges második pozíciót, és összevontan figyeli az egyirányú XAUUSD kitettséget.",
        },
        {
          id: "bridge-env",
          label: "Valódi Vantage MT5 Bridge HTTPS + Token + Ready ellenőrzés",
          passed: gate.liveSafetyGatePassed,
          detail: gate.liveSafetyGatePassed
            ? "A read-only Bridge nem fogad kereskedési megbízásokat. Az automatikus végrehajtás ettől függetlenül tiltva marad."
            : "A jelenlegi Bridge csak árfolyamot, számlaadatokat és nyitott pozíciókat olvas. Valódi megbízás nyitása és zárása le van tiltva.",
        },
      ],
    });
  });

  // Read-only MT5 proxy: a titkos Bridge-token kizárólag a szerveren marad.
  const proxyReadOnlyMt5 = async (bridgePath: string, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const rawUrl = (process.env.VANTAGE_MT5_BRIDGE_URL ?? "").trim();
    const token = (process.env.VANTAGE_MT5_BRIDGE_TOKEN ?? "").trim();

    if (!rawUrl || !token) {
      res.status(503).json({
        error: "Az MT5 read-only Bridge URL vagy token még nincs beállítva a szerveren.",
      });
      return;
    }

    let baseUrl = "";
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:" || isBlockedPrivateHost(parsed.hostname)) {
        res.status(400).json({ error: "A Bridge címének érvényes, nyilvános HTTPS címnek kell lennie." });
        return;
      }
      baseUrl = parsed.toString().replace(/\/$/, "");
    } catch {
      res.status(400).json({ error: "Érvénytelen MT5 Bridge URL." });
      return;
    }

    try {
      const response = await fetch(`${baseUrl}/${bridgePath}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        res.status(response.status >= 500 ? 502 : response.status).json({
          error:
            response.status === 401
              ? "A Bridge elutasította a hitelesítést. Ellenőrizd a szerveroldali Bridge tokent."
              : `Az MT5 Bridge hibával válaszolt (HTTP ${response.status}).`,
        });
        return;
      }
      res.json(data);
    } catch {
      res.status(502).json({
        error: "Nem érhető el az MT5 read-only Bridge. Ellenőrizd, hogy a számítógép és a Cloudflare Tunnel fut-e.",
      });
    }
  };

  app.get("/api/trading/mt5/health", (_req: Request, res: Response) => {
    void proxyReadOnlyMt5("health", res);
  });

  app.get("/api/trading/mt5/account", (_req: Request, res: Response) => {
    void proxyReadOnlyMt5("account", res);
  });

  app.get("/api/trading/mt5/positions", (_req: Request, res: Response) => {
    void proxyReadOnlyMt5("positions", res);
  });

  app.get("/api/trading/mt5/risk-state", (_req: Request, res: Response) => {
    void proxyReadOnlyMt5("risk-state", res);
  });

  app.get("/api/trading/mt5/tick/:symbol", (req: Request, res: Response) => {
    const symbol = String(req.params.symbol ?? "");
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(symbol)) {
      res.status(400).json({ error: "Érvénytelen MT5 szimbólum." });
      return;
    }
    void proxyReadOnlyMt5(`tick/${encodeURIComponent(symbol)}`, res);
  });

  app.post("/api/trading/validate-order", async (req: Request, res: Response) => {
    const body = req.body as {
      symbol?: string; direction?: string; entryPrice?: number; stopLoss?: number;
      takeProfit?: number; targetRiskReward?: number; riskPercent?: number;
      signalId?: string;
    };

    try {
      // Ignore client-supplied daily loss and open positions: use MT5 as the source of truth.
      const mt5 = await fetchAuthoritativeMt5RiskState();
      const authoritativePositions: OpenPositionLike[] = (mt5.positions ?? []).map((p) => ({
        id: String(p.ticket ?? ""),
        direction: p.type === 0 ? "BUY" : "SELL",
        entryPrice: Number(p.entry ?? 0),
        riskPercent: Number(p.riskPercent),
      }));
      const validation = validateOrderServerSide({
        ...body,
        todayLossPercent: mt5.dailyLossPercent,
        openPositions: authoritativePositions,
      });

      // The proposed trade's riskPercent is still supplied by the caller; this endpoint is
      // dry-run only until proposed volume/SL risk is independently calculated by MT5.
      const proposedRiskTrusted = Number.isFinite(Number(body.riskPercent)) &&
        Number(body.riskPercent) > 0 &&
        Number(body.riskPercent) <= IMMUTABLE_TRADING_RULES.maxRiskPerTradePercent;
      const checks = validation.checks.map((check) =>
        check.name === "Egy pozíció kockázata (max. 5%)"
          ? { ...check, passed: false, message: "A tervezett pozíció kockázata még nincs MT5 által lotméretből és Stop Lossból kiszámítva; az éles ellenőrzés tiltva." }
          : check
      );
      const passedAll = false;
      res.json({
        approvedForDryRun: passedAll,
        autoExecutionAllowed: false,
        authoritativeRiskSource: "MT5",
        mt5DailyLossPercent: mt5.dailyLossPercent,
        mt5OpenRiskPercent: mt5.openRiskPercent,
        mt5PositionCount: mt5.positions?.length ?? 0,
        proposedRiskTrusted,
        effectiveTakeProfit: validation.effectiveTakeProfit,
        autoSelectedTp: validation.autoSelectedTp,
        riskRewardRatio: validation.riskRewardRatio,
        checks,
        summary: "Az MT5 számlaadatok és meglévő pozíciók alapján az ellenőrzés lefutott, de az új pozíció kockázata még nincs MT5 által kiszámítva. Ezért a tesztelő sem hagyja jóvá és valódi megbízás nem indul.",
      });
    } catch (error) {
      res.status(503).json({
        approvedForDryRun: false,
        autoExecutionAllowed: false,
        error: error instanceof Error ? error.message : "MT5 kockázati adatok nem érhetők el.",
        summary: "Biztonsági leállás: hiányzó vagy nem hiteles MT5 kockázati adatok miatt az ellenőrzés elutasítva.",
      });
    }
  });

  app.post("/api/trading/analyze", async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "A GEMINI_API_KEY nincs beállítva a szerveren.",
      });
      return;
    }

    const body = req.body as {
      trades?: unknown[];
      lessons?: unknown[];
      stats?: Record<string, unknown>;
    };

    const trades = Array.isArray(body.trades) ? body.trades.slice(-60) : [];
    const lessons = Array.isArray(body.lessons) ? body.lessons.slice(-30) : [];
    const stats = body.stats && typeof body.stats === "object" ? body.stats : {};

    if (trades.length === 0) {
      res.status(400).json({ error: "Legalább egy naplózott XAUUSD ügylet szükséges az elemzéshez." });
      return;
    }

    try {
      const prompt = [
        "Elemezd az alábbi naplózott XAUUSD (arany) kereskedési ügyleteket, statisztikákat és korábban megőrzött tanulságokat magyar nyelven.",
        "FONTOS KOCKÁZATI SZABÁLYOK (MEGVÁLTOZTATHATATLAN):",
        "- Automatikusan választott Take Profit és kötelező minimum 1:2 kockázat/nyereség arány.",
        "- Több pozíció nyitásának lehetősége (nincs max. pozíciószám-korlát).",
        "- Ügyletenként legfeljebb 5% tervezett kockázat, és az ÖSSZES nyitott pozíció együttes kockázata sem haladhatja meg az 5%-ot.",
        "- Napi maximális veszteség 20%.",
        "- A kockázati limiteket az AI SOHA nem módosíthatja.",
        "- Minden pozíciónál kötelező a Stop Loss, azonos jelzésre tilos a duplázás, és figyelni kell az összefüggő pozíciók kockázatát.",
        "",
        `Statisztikák: ${JSON.stringify(stats)}`,
        `Korábbi megőrzött tanulságok: ${JSON.stringify(lessons)}`,
        `Naplózott ügyletek (legfeljebb 60 db): ${JSON.stringify(trades)}`,
      ].join("\n");

      const response = await generateTextWithFallback({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "Te a TAMÁS AI XAUUSD kereskedési elemző és tanulási asszisztense vagy. Kizárólag a kapott adatok alapján adj tárgyilagos, szakmai, magyar nyelvű elemzést. Soha ne javasold az 5%-os egyedi/összesített kockázati limit, a 20%-os napi veszteségkorlát vagy a minimum 1:2 kockázat/nyereség arány csökkentését, illetve a Stop Loss elhagyását.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: "Rövid, 2-3 mondatos összefoglaló a jelenlegi XAUUSD teljesítményről magyarul.",
              },
              winningPatterns: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "A nyereséges ügyletek közös jellemzői magyarul.",
              },
              losingPatterns: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "A veszteséges ügyletek okai és mintázatai magyarul.",
              },
              recurringMistakes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Felismert visszatérő kereskedési hibák magyarul.",
              },
              suggestedLessons: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    category: {
                      type: Type.STRING,
                      description:
                        "Egyik az alábbiak közül: 'Hiba elkerülése', 'Belépési fegyelem', 'Kockázatkezelés', 'Sikeres minta'",
                    },
                    description: { type: Type.STRING },
                  },
                },
                description: "2-3 konkrét, megőrzésre javasolt szabály vagy tanulság.",
              },
              strategyCheckNote: {
                type: Type.STRING,
                description: "Milyen stratégiamódosítást érdemes előzetesen letesztelni a backtest modulban.",
              },
            },
          },
        },
      });

      const rawJson = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawJson);
      res.json(parsed);
    } catch (err) {
      console.error("Trading analysis error:", err);
      const mapped = mapGeminiErrorMessage(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post("/api/trading/autonomous-run", async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: "A GEMINI_API_KEY nincs beállítva a szerveren.",
      });
      return;
    }

    const body = req.body as {
      instruction?: string;
      marketDataText?: string;
      chartImage?: { mimeType: string; dataBase64: string } | null;
      appContext?: AppContextPayload;
    };

    const instruction = String(body.instruction ?? "").trim();
    const marketDataText = String(body.marketDataText ?? "").trim();
    const chartImage = body.chartImage ?? null;
    const appContext = body.appContext ?? {};

    if (!instruction && !marketDataText && !chartImage) {
      res.status(400).json({
        error: "Adj meg piaci adatot, utasítást vagy tölts fel egy XAUUSD grafikon képet az önálló elemzéshez.",
      });
      return;
    }

    if (chartImage) {
      if (
        !chartImage.mimeType ||
        !["image/png", "image/jpeg", "image/webp"].includes(chartImage.mimeType)
      ) {
        res.status(400).json({
          error: "A grafikon kép csak PNG, JPG vagy WEBP formátumú lehet.",
        });
        return;
      }
      if (chartImage.dataBase64 && chartImage.dataBase64.length > 10_000_000) {
        res.status(400).json({ error: "A grafikon kép túl nagy (max. 7 MB)." });
        return;
      }
    }

    const parts: Part[] = [];
    if (chartImage?.dataBase64) {
      parts.push({
        inlineData: {
          mimeType: chartImage.mimeType,
          data: chartImage.dataBase64,
        },
      });
    }

    const promptText = [
      "Futtass önálló XAUUSD piaci, grafikon- és portfólióelemzést a TAMÁS AI eszközeivel!",
      instruction ? `Felhasználói kérés: ${instruction}` : "",
      marketDataText ? `Piaci adatok / árfolyamkontextus:\n${marketDataText}` : "",
      "Lépések, amelyeket önállóan elvégezhetsz:",
      "1. Kérdezd le a kereskedési naplót (get_trading_journal_and_stats) és a megőrzött tanulságokat (get_retained_lessons).",
      "2. Elemezd a grafikont / piaci adatokat a meglévő tapasztalatok tükrében.",
      "3. Ha új, hasznos tapasztalatot vagy hibamegelőző szabályt azonosítasz, mentsd el (save_trading_lesson).",
      "4. Ha a piaci kép tiszta és a felhasználó nyitást/zárást vár tőled (és az önálló működés aktív), hívd meg a megfelelő eszközt (open_xau_position / close_xau_position), amely a szerveroldali kockázatvédelmen és MT5 biztonsági kapun keresztül fut.",
      "5. Foglald össze magyarul világosan, mit állapítottál meg és milyen műveleteket hajtottál végre vagy blokkolt a biztonsági kapu.",
    ]
      .filter(Boolean)
      .join("\n\n");

    parts.push({ text: promptText });

    try {
      const result = await runAutonomousGeminiLoop(
        [{ role: "user", parts }],
        buildSystemInstruction("document", Boolean(appContext.autonomousEnabled)),
        appContext
      );

      res.json({
        report: result.text,
        actions: result.clientActions,
        toolTraces: result.toolTraces,
      });
    } catch (err) {
      console.error("Autonomous run error:", err);
      const mapped = mapGeminiErrorMessage(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  if (!isProduction) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("TAMÁS AI: A build könyvtár nem található.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`TAMÁS AI szerver elindult: http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Szerverindítási hiba:", err);
  process.exit(1);
});
