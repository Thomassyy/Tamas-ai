import { useState, useEffect, useRef, useCallback } from "react";
import {
  Menu,
  Sun,
  Moon,
  Info,
  Send,
  Square,
  Mic,
  MicOff,
  Paperclip,
  X,
  FileText,
  BookOpen,
  HelpCircle,
  Sparkles,
  Compass,
  Upload,
  CandlestickChart,
  MessageSquare,
} from "lucide-react";
import { TamasLogo } from "./TamasLogo";
import { AuthGate } from "./AuthGate";
import { Sidebar } from "./Sidebar";
import { MessageItem } from "./MessageItem";
import { CapabilitiesModal } from "./CapabilitiesModal";
import { TradingWorkspace } from "./TradingWorkspace";
import {
  MODE_LIST,
  type AssistantMode,
  type AttachmentData,
  type ChatMessage,
  type Conversation,
  type VoiceChoice,
} from "./chat";
import {
  loadActiveConversationId,
  loadAutoRead,
  loadConversations,
  loadTheme,
  loadVoiceChoice,
  saveActiveConversationId,
  saveAutoRead,
  saveConversations,
  saveTheme,
  saveVoiceChoice,
} from "./storage";
import {
  getBrowserSpeechRecognition,
  speakHungarian,
  stopAllSpeech,
  type SpeechRecognitionLike,
} from "./speech";
import { calculateTradeStats } from "./tradingEngine";
import {
  loadAgentLogs,
  loadAutonomousMode,
  loadTradingLessons,
  loadXauTrades,
  saveAgentLogs,
  saveAutonomousMode,
  saveTradingLessons,
  saveXauTrades,
} from "./tradingStorage";
import type {
  AutonomousActionLog,
  TradingLesson,
  XauTrade,
} from "./trading";
import { handlePersonalMemoryCommand, loadPersonalMemories } from "./personalMemory";

export interface ClientActionPayload {
  type: "save_lesson" | "log_trade" | "agent_log";
  payload: Record<string, unknown>;
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function buildConversationTitle(text: string, attachmentName?: string): string {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean) {
    return clean.length > 44 ? `${clean.slice(0, 44)}...` : clean;
  }
  if (attachmentName) {
    return `Dokumentum: ${attachmentName}`;
  }
  return "Új beszélgetés";
}

function inferMimeType(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "";
}

const TEXT_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

const ACCEPTED_MIMES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

interface QuickQuestion {
  label: string;
  prompt: string;
  mode: AssistantMode;
}

const QUICK_QUESTIONS: QuickQuestion[] = [
  {
    label: "Írj egy magyar népmesét",
    prompt: "Írj egy klasszikus hangulatú, szép magyar népmesét!",
    mode: "story",
  },
  {
    label: "Mi a mai dátum?",
    prompt: "Mi a mai dátum?",
    mode: "qa",
  },
  {
    label: "Segíts fogalmazni egy levelet",
    prompt: "Segíts megfogalmazni egy udvarias, világos hivatalos levelet magyarul! Kérdezd meg tőlem, kinek szól és mi a témája.",
    mode: "general",
  },
  {
    label: "Adj 5 gyors vacsoraötletet",
    prompt: "Adj 5 gyors, finom és egészséges vacsoraötletet hétköznap estére!",
    mode: "general",
  },
  {
    label: "Hogyan működik az AI?",
    prompt: "Magyarázd el egyszerűen, érthetően, hogyan működik a mesterséges intelligencia!",
    mode: "qa",
  },
  {
    label: "Írj egy rövid esti mesét",
    prompt: "Írj egy kedves, nyugtató esti mesét gyerekeknek egy álmos kis rókáról!",
    mode: "story",
  },
  {
    label: "Dokumentum összegzése",
    prompt: "Milyen formátumú dokumentumokat tudsz elemezni, és hogyan segítesz az összegzésben?",
    mode: "document",
  },
];

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [activeId, setActiveId] = useState<string | null>(() => loadActiveConversationId());
  const [mode, setMode] = useState<AssistantMode>("general");
  const [theme, setTheme] = useState<"light" | "dark">(() => loadTheme());
  const [voiceChoice, setVoiceChoice] = useState<VoiceChoice>(() => loadVoiceChoice());
  const [autoRead, setAutoRead] = useState<boolean>(() => loadAutoRead());

  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<AttachmentData | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState<"chat" | "trading">("chat");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<"checking" | "authenticated" | "unauthenticated" | "unconfigured">("checking");

  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingAudioMessageId, setLoadingAudioMessageId] = useState<string | null>(null);

  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [trades, setTrades] = useState<XauTrade[]>(() => loadXauTrades());
  const [lessons, setLessons] = useState<TradingLesson[]>(() => loadTradingLessons());
  const [autonomousEnabled, setAutonomousEnabled] = useState<boolean>(() =>
    loadAutonomousMode()
  );
  const [agentLogs, setAgentLogs] = useState<AutonomousActionLog[]>(() => loadAgentLogs());

  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeConversation = conversations.find((c) => c.id === activeId) ?? null;
  const currentMessages = activeConversation?.messages ?? [];

  // Check the server-side login session before showing private application data
  useEffect(() => {
    let active = true;
    fetch("/api/auth/status", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Nem sikerült ellenőrizni a belépést.");
        return response.json() as Promise<{ configured?: boolean; authenticated?: boolean }>;
      })
      .then((data) => {
        if (!active) return;
        setAuthStatus(!data.configured ? "unconfigured" : data.authenticated ? "authenticated" : "unauthenticated");
      })
      .catch(() => { if (active) setAuthStatus("unconfigured"); });
    return () => { active = false; };
  }, []);

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    saveTheme(theme);
  }, [theme]);

  // Persist conversations
  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  // Persist active conversation ID
  useEffect(() => {
    saveActiveConversationId(activeId);
  }, [activeId]);

  // Persist XAUUSD trading, lessons, autonomous mode, and agent logs
  useEffect(() => {
    saveXauTrades(trades);
  }, [trades]);

  useEffect(() => {
    saveTradingLessons(lessons);
  }, [lessons]);

  useEffect(() => {
    saveAutonomousMode(autonomousEnabled);
  }, [autonomousEnabled]);

  useEffect(() => {
    saveAgentLogs(agentLogs);
  }, [agentLogs]);

  // Sync mode when switching conversations
  useEffect(() => {
    if (activeConversation) {
      setMode(activeConversation.mode);
    }
  }, [activeConversation?.id]);

  // Auto-scroll messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [currentMessages.length, isStreaming]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  // Auto-dismiss transient notices
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Clean up speech on unmount
  useEffect(() => {
    return () => {
      stopAllSpeech();
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleStopSpeaking = useCallback(() => {
    stopAllSpeech();
    setSpeakingMessageId(null);
    setLoadingAudioMessageId(null);
  }, []);

  const handleSpeakMessage = useCallback(
    async (messageId: string, text: string) => {
      setLoadingAudioMessageId(messageId);
      setSpeakingMessageId(null);

      await speakHungarian(text, voiceChoice, {
        onStartPlaying: () => {
          setLoadingAudioMessageId(null);
          setSpeakingMessageId(messageId);
        },
        onFinished: () => {
          setSpeakingMessageId((prev) => (prev === messageId ? null : prev));
          setLoadingAudioMessageId(null);
        },
        onInfoNotice: (msg) => {
          setNotice(msg);
        },
        onError: (msg) => {
          setLoadingAudioMessageId(null);
          setSpeakingMessageId(null);
          setNotice(msg);
        },
      });
    },
    [voiceChoice]
  );

  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    handleStopSpeaking();
    setActiveId(null);
    setInput("");
    setAttachment(null);
    setMode("general");
  }, [isStreaming, handleStopSpeaking]);

  const handleSelectChat = useCallback(
    (id: string) => {
      if (isStreaming) {
        abortControllerRef.current?.abort();
        setIsStreaming(false);
      }
      handleStopSpeaking();
      setActiveWorkspace("chat");
      setActiveId(id);
    },
    [isStreaming, handleStopSpeaking]
  );

  const handleDeleteChat = useCallback(
    (id: string) => {
      if (activeId === id) {
        handleStopSpeaking();
        setActiveId(null);
      }
      setConversations((prev) => prev.filter((c) => c.id !== id));
    },
    [activeId, handleStopSpeaking]
  );

  const handleRenameChat = useCallback((id: string, title: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title, updatedAt: Date.now() } : c))
    );
  }, []);

  const handleClearAll = useCallback(() => {
    handleStopSpeaking();
    setConversations([]);
    setActiveId(null);
  }, [handleStopSpeaking]);

  const handleModeChange = useCallback(
    (nextMode: AssistantMode) => {
      setMode(nextMode);
      if (activeId) {
        setConversations((prev) =>
          prev.map((c) => (c.id === activeId ? { ...c, mode: nextMode } : c))
        );
      }
    },
    [activeId]
  );

  const processFile = useCallback((file: File) => {
    const mimeType = inferMimeType(file);
    if (!mimeType || !ACCEPTED_MIMES.has(mimeType)) {
      setNotice(
        "Nem támogatott fájltípus. Támogatott formátumok: PDF, TXT, MD, CSV, JSON, PNG, JPG, WEBP."
      );
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setNotice("A fájl mérete legfeljebb 10 MB lehet.");
      return;
    }

    const reader = new FileReader();
    if (TEXT_MIMES.has(mimeType)) {
      reader.onload = () => {
        const textContent = typeof reader.result === "string" ? reader.result : "";
        setAttachment({
          name: file.name,
          mimeType,
          size: file.size,
          textContent,
        });
        setMode("document");
      };
      reader.onerror = () => setNotice("Nem sikerült beolvasni a fájlt.");
      reader.readAsText(file, "UTF-8");
    } else {
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const base64 = result.includes(",") ? result.split(",")[1] : result;
        setAttachment({
          name: file.name,
          mimeType,
          size: file.size,
          dataBase64: base64,
        });
        setMode("document");
      };
      reader.onerror = () => setNotice("Nem sikerült feldolgozni a fájlt.");
      reader.readAsDataURL(file);
    }
  }, []);

  const handleToggleAutonomous = useCallback(() => {
    setAutonomousEnabled((prev) => {
      const next = !prev;
      setNotice(
        next
          ? "Önálló AI működés bekapcsolva: a TAMÁS AI hozzáfér az alkalmazás eszközeihez. Éles MT5 kereskedés csak érvényes szerveroldali biztonsági kapuval indulhat."
          : "Önálló AI működés kikapcsolva."
      );
      return next;
    });
  }, []);

  const buildAppContext = useCallback(() => {
    const stats = calculateTradeStats(trades);
    return {
      autonomousEnabled,
      conversations: conversations.slice(0, 15).map((c) => ({
        id: c.id,
        title: c.title,
        mode: c.mode,
        updatedAt: c.updatedAt,
        messageCount: c.messages.length,
        recentMessages: c.messages.slice(-4).map((m) => ({
          role: m.role,
          text: m.text.slice(0, 500),
        })),
      })),
      trades,
      lessons,
      personalMemories: loadPersonalMemories(),
      stats,
      openPositions: [],
    };
  }, [autonomousEnabled, conversations, trades, lessons]);

  const applyServerClientActions = useCallback(
    (actions: ClientActionPayload[], source: "chat" | "trading_agent") => {
      if (!Array.isArray(actions) || actions.length === 0) return;

      for (const act of actions) {
        if (!act || !act.payload) continue;
        if (act.type === "save_lesson") {
          const lesson = act.payload as unknown as TradingLesson;
          if (!lesson.title || !lesson.description) continue;
          setLessons((prev) => {
            if (prev.some((l) => l.title.toLowerCase() === lesson.title.toLowerCase())) {
              return prev;
            }
            return [lesson, ...prev];
          });
        } else if (act.type === "log_trade") {
          const trade = act.payload as unknown as XauTrade;
          if (!trade.direction || !trade.stopLoss) continue;
          setTrades((prev) => [trade, ...prev]);
        } else if (act.type === "agent_log") {
          const p = act.payload;
          const logEntry: AutonomousActionLog = {
            id: createId(),
            timestamp: Date.now(),
            source,
            actionType:
              (p.actionType as AutonomousActionLog["actionType"]) || "analysis",
            summary: String(p.summary ?? "Önálló művelet végrehajtva."),
            details: p.details ? String(p.details) : undefined,
          };
          setAgentLogs((prev) => [logEntry, ...prev]);
        }
      }
    },
    []
  );

  const sendMessage = useCallback(
    async (overrideText?: string, overrideMode?: AssistantMode) => {
      if (isStreaming) return;

      const textToSend = (overrideText ?? input).trim();
      const effectiveMode = overrideMode ?? mode;
      const attachedFile = attachment;

      if (!textToSend && !attachedFile) return;

      const memoryCommand = textToSend ? handlePersonalMemoryCommand(textToSend) : null;
      if (memoryCommand) {
        try {
          let memoryResponse: Response;
          if (memoryCommand === "saved") {
            const match = textToSend.match(/^(?:jegyezd meg|emlékezz arra|mentsd el)\s*(?:,?\s*hogy)?\s+(.+?)[.!]?$/i);
            memoryResponse = await fetch("/api/memories", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text: match?.[1] ?? "" }),
            });
          } else if (memoryCommand === "deleted") {
            const match = textToSend.match(/^(?:felejtsd el|töröld a memóriából)\s*,?\s*(?:hogy\s+)?(.+?)[.!]?$/i);
            memoryResponse = await fetch("/api/memories", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ match: match?.[1] ?? "" }),
            });
          } else {
            memoryResponse = await fetch("/api/memories", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ clearAll: true }),
            });
          }
          if (!memoryResponse.ok) {
            const errorBody = await memoryResponse.json().catch(() => ({})) as { error?: string };
            throw new Error(errorBody.error || "A memória mentése nem sikerült.");
          }
          if (memoryCommand === "saved") setNotice("Az emléket elmentettem a PostgreSQL-adatbázisba.");
          if (memoryCommand === "deleted") setNotice("A megadott emléket töröltem az adatbázisból.");
          if (memoryCommand === "cleared") setNotice("Az összes személyes emléket töröltem az adatbázisból.");
        } catch (memoryError) {
          setNotice(memoryError instanceof Error ? memoryError.message : "A memória művelet nem sikerült.");
          return;
        }
      }

      handleStopSpeaking();

      const userMsg: ChatMessage = {
        id: createId(),
        role: "user",
        text: textToSend || `Dokumentum elemzése: ${attachedFile?.name}`,
        createdAt: Date.now(),
        attachmentMeta: attachedFile
          ? {
              name: attachedFile.name,
              mimeType: attachedFile.mimeType,
              size: attachedFile.size,
            }
          : undefined,
      };

      const assistantMsgId = createId();
      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        role: "model",
        text: "",
        createdAt: Date.now(),
      };

      let targetConvId = activeId;
      let priorMessages: ChatMessage[] = [];

      if (!targetConvId) {
        const newId = createId();
        targetConvId = newId;
        const newConv: Conversation = {
          id: newId,
          title: buildConversationTitle(textToSend, attachedFile?.name),
          mode: effectiveMode,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [userMsg, assistantPlaceholder],
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveId(newId);
      } else {
        const existing = conversations.find((c) => c.id === targetConvId);
        priorMessages = existing ? existing.messages : [];
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  mode: effectiveMode,
                  title:
                    c.messages.length === 0
                      ? buildConversationTitle(textToSend, attachedFile?.name)
                      : c.title,
                  updatedAt: Date.now(),
                  messages: [...c.messages, userMsg, assistantPlaceholder],
                }
              : c
          )
        );
      }

      if (!overrideText) setInput("");
      setAttachment(null);
      setIsStreaming(true);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const payloadMessages = [...priorMessages, userMsg]
        .filter((m) => !m.error)
        .map((m) => ({
          role: m.role,
          text: m.text,
        }));

      let accumulatedText = "";
      let hadError = false;

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            mode: effectiveMode,
            messages: payloadMessages,
            appContext: buildAppContext(),
            attachment: attachedFile
              ? {
                  name: attachedFile.name,
                  mimeType: attachedFile.mimeType,
                  dataBase64: attachedFile.dataBase64,
                  textContent: attachedFile.textContent,
                }
              : null,
          }),
        });

        if (!response.ok) {
          const errJson = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || "Hiba történt a szerver válaszában.");
        }

        const reader = response.body?.getReader();
        if (!reader) {
          throw new Error("A válaszfolyam nem olvasható.");
        }

        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split("\n\n");
          buffer = events.pop() ?? "";

          for (const event of events) {
            const line = event.trim();
            if (!line.startsWith("data:")) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;

            const parsed = JSON.parse(jsonStr) as {
              text?: string;
              actions?: ClientActionPayload[];
              toolTraces?: string[];
              done?: boolean;
              error?: string;
            };

            if (parsed.error) {
              throw new Error(parsed.error);
            }

            if (Array.isArray(parsed.actions) && parsed.actions.length > 0) {
              applyServerClientActions(parsed.actions, "chat");
            }

            if (Array.isArray(parsed.toolTraces) && parsed.toolTraces.length > 0) {
              const traces = parsed.toolTraces;
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetConvId
                    ? {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId ? { ...m, toolTraces: traces } : m
                        ),
                      }
                    : c
                )
              );
            }

            if (parsed.text) {
              accumulatedText += parsed.text;
              const snapshot = accumulatedText;
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === targetConvId
                    ? {
                        ...c,
                        updatedAt: Date.now(),
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId ? { ...m, text: snapshot } : m
                        ),
                      }
                    : c
                )
              );
            }
          }
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          if (!accumulatedText.trim()) {
            accumulatedText = "A válaszadás megállítva.";
          }
        } else {
          hadError = true;
          const msg =
            err instanceof Error
              ? err.message
              : "Nem sikerült kapcsolódni a TAMÁS AI szerveréhez.";
          accumulatedText = msg;
        }

        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, text: accumulatedText, error: hadError }
                      : m
                  ),
                }
              : c
          )
        );
      } finally {
        setIsStreaming(false);
        abortControllerRef.current = null;

        if (!hadError && autoRead && accumulatedText.trim()) {
          void handleSpeakMessage(assistantMsgId, accumulatedText);
        }
      }
    },
    [
      isStreaming,
      input,
      mode,
      attachment,
      activeId,
      conversations,
      autoRead,
      handleStopSpeaking,
      handleSpeakMessage,
      buildAppContext,
      applyServerClientActions,
    ]
  );

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
  };

  const toggleVoiceInput = async () => {
    if (isListening) {
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      setIsListening(false);
      return;
    }

    handleStopSpeaking();

    const SpeechRec = getBrowserSpeechRecognition();
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = "hu-HU";
        rec.interimResults = false;
        rec.continuous = false;

        rec.onresult = (event) => {
          let spoken = "";
          for (let i = 0; i < event.results.length; i++) {
            spoken += event.results[i][0].transcript + " ";
          }
          const trimmed = spoken.trim();
          if (trimmed) {
            setInput((prev) => (prev ? `${prev.trim()} ${trimmed}` : trimmed));
          }
        };

        rec.onerror = (ev) => {
          if (ev.error === "not-allowed") {
            setNotice("A mikrofon használatához engedélyezned kell a hozzáférést a böngészőben.");
          } else if (ev.error !== "aborted" && ev.error !== "no-speech") {
            setNotice("A hangfelismerés megszakadt. Próbáld újra.");
          }
          setIsListening(false);
        };

        rec.onend = () => {
          setIsListening(false);
        };

        recognitionRef.current = rec;
        rec.start();
        setIsListening(true);
        return;
      } catch {
        // Fall through to MediaRecorder transcription
      }
    }

    // Fallback: record audio and transcribe with Gemini on server
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setNotice("Ez a böngésző nem támogatja a mikrofonfelvételt.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size === 0) return;

        setIsTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const res = typeof reader.result === "string" ? reader.result : "";
              resolve(res.includes(",") ? res.split(",")[1] : res);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });

          const res = await fetch("/api/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: blob.type || "audio/webm",
            }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) throw new Error(data.error || "Sikertelen hangátírás.");
          if (data.text) {
            setInput((prev) => (prev ? `${prev.trim()} ${data.text}` : data.text!));
          }
        } catch (err) {
          setNotice(err instanceof Error ? err.message : "Nem sikerült átírni a hangfelvételt.");
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
    } catch {
      setNotice("Nem sikerült elérni a mikrofont. Kérlek ellenőrizd az engedélyeket.");
    }
  };

  const activeModeInfo = MODE_LIST.find((m) => m.id === mode) ?? MODE_LIST[0];

  if (authStatus === "checking") {
    return <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500">Belépés ellenőrzése...</div>;
  }
  if (authStatus !== "authenticated") {
    return <AuthGate configured={authStatus !== "unconfigured"} onAuthenticated={() => setAuthStatus("authenticated")} />;
  }

  return (
    <div
      className="h-dvh flex overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) processFile(file);
      }}
    >
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        activeWorkspace={activeWorkspace}
        mobileOpen={mobileSidebarOpen}
        voiceChoice={voiceChoice}
        autoRead={autoRead}
        autonomousEnabled={autonomousEnabled}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onChangeWorkspace={setActiveWorkspace}
        onNewChat={handleNewChat}
        onSelectChat={handleSelectChat}
        onDeleteChat={handleDeleteChat}
        onRenameChat={handleRenameChat}
        onClearAll={handleClearAll}
        onChangeVoice={(v) => {
          setVoiceChoice(v);
          saveVoiceChoice(v);
        }}
        onToggleAutoRead={() => {
          setAutoRead((prev) => {
            const next = !prev;
            saveAutoRead(next);
            return next;
          });
        }}
        onToggleAutonomous={handleToggleAutonomous}
        onOpenCapabilities={() => setCapabilitiesOpen(true)}
      />

      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Compact Top Bar */}
        <header className="h-14 shrink-0 px-3 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Előzmények és menü megnyitása"
              className="md:hidden min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 md:hidden min-w-0">
              <TamasLogo size={26} className="shrink-0" />
              <span className="font-display font-bold text-base tracking-tight bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 bg-clip-text text-transparent whitespace-nowrap">
                TAMÁS AI
              </span>
            </div>
            <h1 className="hidden md:block font-display text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
              {activeWorkspace === "trading"
                ? "TAMÁS AI · XAUUSD Kereskedés"
                : activeConversation
                ? activeConversation.title
                : "TAMÁS AI"}
            </h1>
          </div>

          {/* Desktop mode segmented control */}
          {activeWorkspace === "chat" && (
            <div
              className="hidden lg:flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/60"
              role="tablist"
              aria-label="Asszisztens módok"
            >
              {MODE_LIST.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleModeChange(m.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? "bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    {m.shortLabel}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setActiveWorkspace((w) => (w === "chat" ? "trading" : "chat"))
              }
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeWorkspace === "trading"
                  ? "border-orange-300 dark:border-orange-700 bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300"
                  : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-orange-300 dark:hover:border-orange-700 text-slate-700 dark:text-slate-200"
              }`}
            >
              {activeWorkspace === "trading" ? (
                <>
                  <MessageSquare className="w-4 h-4" />
                  <span className="hidden sm:inline">AI Csevegés</span>
                </>
              ) : (
                <>
                  <CandlestickChart className="w-4 h-4 text-orange-500" />
                  <span className="hidden sm:inline">XAUUSD Modul</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
              aria-label={theme === "light" ? "Sötét téma bekapcsolása" : "Világos téma bekapcsolása"}
              title={theme === "light" ? "Sötét téma" : "Világos téma"}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {theme === "light" ? <Moon className="w-4.5 h-4.5" /> : <Sun className="w-4.5 h-4.5" />}
            </button>
            <button
              type="button"
              onClick={() => setCapabilitiesOpen(true)}
              aria-label="TAMÁS AI képességek"
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-violet-300 dark:hover:border-violet-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Info className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <span className="hidden sm:inline">Képességek</span>
            </button>
          </div>
        </header>

        {/* Mobile / Tablet Mode Selector */}
        {activeWorkspace === "chat" && (
          <div className="lg:hidden shrink-0 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/90 dark:bg-slate-950/90 overflow-x-auto">
            <div className="flex items-center gap-1.5 w-max">
              {MODE_LIST.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleModeChange(m.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? "bg-gradient-to-r from-blue-600 to-violet-600 text-white shadow-2xs"
                        : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    {m.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Transient Notice Toast */}
        {notice && (
          <div className="mx-auto mt-2 px-4 max-w-2xl w-full z-20">
            <div className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs sm:text-sm flex items-center justify-between gap-3 shadow-lg">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Értesítés bezárása"
                className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Drag and Drop Overlay */}
        {activeWorkspace === "chat" && isDraggingFile && (
          <div className="absolute inset-0 z-30 bg-blue-600/10 dark:bg-blue-500/15 backdrop-blur-xs border-2 border-dashed border-blue-500 m-3 rounded-2xl flex flex-col items-center justify-center pointer-events-none">
            <Upload className="w-10 h-10 text-blue-600 dark:text-blue-400 mb-2" />
            <p className="font-display text-lg font-semibold text-blue-900 dark:text-blue-100">
              Engedd el a fájlt a TAMÁS AI-nak
            </p>
            <p className="text-sm text-blue-700 dark:text-blue-300 mt-1">
              PDF, TXT, MD, CSV, JSON vagy kép (max. 10 MB)
            </p>
          </div>
        )}

        {activeWorkspace === "trading" ? (
          <TradingWorkspace
            trades={trades}
            setTrades={setTrades}
            lessons={lessons}
            setLessons={setLessons}
            autonomousEnabled={autonomousEnabled}
            onToggleAutonomous={handleToggleAutonomous}
            agentLogs={agentLogs}
            onClearAgentLogs={() => setAgentLogs([])}
            onApplyActions={applyServerClientActions}
            buildAppContext={buildAppContext}
          />
        ) : (
          <>
        {/* Scrollable Chat Viewport */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-3xl mx-auto">
            {currentMessages.length === 0 ? (
              <div className="py-4 sm:py-10 space-y-8">
                {/* Hero Header */}
                <div className="text-center space-y-4">
                  <div className="inline-flex p-2 rounded-2xl bg-gradient-to-br from-blue-500/15 via-violet-500/15 to-orange-500/15 border border-violet-200/60 dark:border-violet-800/50">
                    <TamasLogo size={56} />
                  </div>
                  <div className="space-y-2">
                    <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                      Szia! Én vagyok a{" "}
                      <span className="bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 bg-clip-text text-transparent">
                        TAMÁS AI
                      </span>
                      .
                    </h2>
                    <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-xl mx-auto leading-relaxed">
                      {activeModeInfo.description}
                    </p>
                  </div>
                </div>

                {/* 4 Action Starter Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() =>
                      void sendMessage(
                        "Magyarázd el közérthetően, hogyan működik a napenergia és a napelemek!",
                        "qa"
                      )
                    }
                    className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 text-left transition-all shadow-2xs hover:shadow-sm group cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                        <HelpCircle className="w-5 h-5" />
                      </div>
                      <span className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        Kérdések megválaszolása
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-2.5 leading-relaxed">
                      „Magyarázd el közérthetően, hogyan működik a napenergia és a napelemek!”
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void sendMessage(
                        "Írj egy kedves, varázslatos esti mesét egy kíváncsi kis süniről, aki meg akarta számolni az erdő csillagait!",
                        "story"
                      )
                    }
                    className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-400 dark:hover:border-violet-600 text-left transition-all shadow-2xs hover:shadow-sm group cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/70 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                        <BookOpen className="w-5 h-5" />
                      </div>
                      <span className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors">
                        Mesék és történetek írása
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-2.5 leading-relaxed">
                      „Írj egy kedves esti mesét egy kíváncsi kis süniről és az erdő csillagairól!”
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-orange-400 dark:hover:border-orange-600 text-left transition-all shadow-2xs hover:shadow-sm group cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-orange-50 dark:bg-orange-950/70 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                      <span className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-orange-600 dark:group-hover:text-orange-400 transition-colors">
                        Dokumentumok elemzése
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-2.5 leading-relaxed">
                      Tölts fel PDF, TXT, CSV, JSON fájlt vagy képet, és összegzem a tartalmát.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void sendMessage(
                        "Állíts össze egy hangulatos, 3 napos balatoni hétvégi programtervet családoknak!",
                        "general"
                      )
                    }
                    className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 text-left transition-all shadow-2xs hover:shadow-sm group cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-50 to-orange-50 dark:from-blue-950/70 dark:to-orange-950/70 text-blue-600 dark:text-orange-400 flex items-center justify-center shrink-0">
                        <Compass className="w-5 h-5" />
                      </div>
                      <span className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        Magyar beszélgetés és tervezés
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-2.5 leading-relaxed">
                      „Állíts össze egy hangulatos, 3 napos balatoni hétvégi programtervet!”
                    </p>
                  </button>
                </div>

                {/* Honest Free Tier Notice */}
                <div className="p-4 rounded-2xl bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-start gap-3">
                  <Sparkles className="w-5 h-5 text-orange-500 shrink-0 mt-0.5" />
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    <strong className="font-semibold text-slate-800 dark:text-slate-200">
                      Ingyenesen használható alapváltozat:
                    </strong>{" "}
                    a magyar beszélgetés, kérdés-válasz, meseírás, dokumentumelemzés, előzménymentés és a magyar férfihangú felolvasás díjmentes. A képek készítése fizetős AI-modellt igényel, ezért ebben a változatban nem aktív.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-6 pb-4">
                {currentMessages.map((msg, idx) => (
                  <MessageItem
                    key={msg.id}
                    message={msg}
                    isStreaming={isStreaming && idx === currentMessages.length - 1 && msg.role === "model"}
                    speakingMessageId={speakingMessageId}
                    loadingAudioMessageId={loadingAudioMessageId}
                    onSpeak={handleSpeakMessage}
                    onStopSpeak={handleStopSpeaking}
                  />
                ))}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
        </main>

        {/* Bottom Composer & Quick Questions */}
        <footer className="shrink-0 px-3 sm:px-6 pb-3 sm:pb-5 pt-1.5 bg-gradient-to-t from-slate-50 via-slate-50 to-transparent dark:from-slate-950 dark:via-slate-950">
          <div className="max-w-3xl mx-auto">
            {/* Horizontally scrollable quick questions strip */}
            <div
              className="mb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
              role="region"
              aria-label="Gyors kérdések"
            >
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pr-1">
                Gyors kérdések:
              </span>
              {QUICK_QUESTIONS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => void sendMessage(item.prompt, item.mode)}
                  className="h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-400 dark:hover:border-violet-500 hover:text-violet-700 dark:hover:text-violet-300 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
                >
                  {item.label}
                </button>
              ))}
            </div>

            {attachment && (
              <div className="mb-2 px-3.5 py-2 rounded-xl bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-800/70 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
                  <span className="text-xs sm:text-sm font-medium text-orange-900 dark:text-orange-100 truncate">
                    {attachment.name}
                  </span>
                  <span className="text-xs text-orange-700 dark:text-orange-300 tabular-nums shrink-0">
                    {(attachment.size / 1024).toFixed(0)} KB
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  aria-label="Csatolt fájl eltávolítása"
                  className="p-1.5 rounded-lg text-orange-700 hover:bg-orange-100 dark:text-orange-300 dark:hover:bg-orange-900/50 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm focus-within:border-blue-500 dark:focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 transition-all p-2 flex items-end gap-1.5 sm:gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) processFile(file);
                  e.target.value = "";
                }}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Dokumentum vagy kép feltöltése"
                title="Dokumentum feltöltése (PDF, TXT, MD, CSV, JSON, kép)"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-orange-600 dark:text-slate-400 dark:hover:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/40 transition-colors shrink-0 cursor-pointer"
              >
                <Paperclip className="w-5 h-5" />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendMessage();
                  }
                }}
                placeholder={
                  isListening
                    ? "Hallgatlak, beszélj magyarul..."
                    : isTranscribing
                    ? "Hangfelvétel átírása folyamatban..."
                    : activeModeInfo.placeholder
                }
                aria-label="Üzenet a TAMÁS AI-nak"
                className="flex-1 min-w-0 max-h-40 py-2.5 px-1 bg-transparent text-[15px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none focus:outline-none leading-relaxed"
              />

              <button
                type="button"
                onClick={() => void toggleVoiceInput()}
                disabled={isTranscribing}
                aria-label={isListening ? "Hangfelvétel leállítása" : "Hangos beszéd indítása"}
                title={isListening ? "Leállítás" : "Hangos beszéd (magyar)"}
                className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors shrink-0 cursor-pointer ${
                  isListening
                    ? "bg-orange-500 text-white hover:bg-orange-600"
                    : "text-slate-500 hover:text-violet-600 dark:text-slate-400 dark:hover:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40"
                }`}
              >
                {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStopStreaming}
                  aria-label="Válaszadás megállítása"
                  title="Megállítás"
                  className="min-h-[44px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-sm font-medium flex items-center justify-center gap-1.5 transition-colors shrink-0 cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span className="hidden sm:inline">Állj</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim() && !attachment}
                  onClick={() => void sendMessage()}
                  aria-label="Üzenet küldése"
                  title="Küldés"
                  className="min-h-[44px] min-w-[44px] sm:px-4 rounded-xl bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 hover:brightness-105 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-all shrink-0 cursor-pointer"
                >
                  <Send className="w-4.5 h-4.5" />
                  <span className="hidden sm:inline">Küldés</span>
                </button>
              )}
            </div>

            <p className="text-[11px] text-center text-slate-400 dark:text-slate-500 mt-2">
              TAMÁS AI · Magyar nyelvű ingyenes alapváltozat · A beszélgetések a készülékeden mentődnek.
            </p>
          </div>
        </footer>
          </>
        )}
      </div>

      <CapabilitiesModal
        open={capabilitiesOpen}
        onClose={() => setCapabilitiesOpen(false)}
      />
    </div>
  );
}
