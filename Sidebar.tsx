import { useState } from "react";
import {
  Plus,
  Search,
  Trash2,
  Pencil,
  Check,
  X,
  Volume2,
  Info,
  MessageSquare,
  CandlestickChart,
  Bot,
} from "lucide-react";
import { TamasLogo } from "./TamasLogo";
import { VOICE_OPTIONS } from "../types/chat";
import type { Conversation, VoiceChoice } from "../types/chat";

interface SidebarProps {
  conversations: Conversation[];
  activeId: string | null;
  activeWorkspace: "chat" | "trading";
  mobileOpen: boolean;
  voiceChoice: VoiceChoice;
  autoRead: boolean;
  autonomousEnabled: boolean;
  onCloseMobile: () => void;
  onChangeWorkspace: (ws: "chat" | "trading") => void;
  onNewChat: () => void;
  onSelectChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onClearAll: () => void;
  onChangeVoice: (voice: VoiceChoice) => void;
  onToggleAutoRead: () => void;
  onToggleAutonomous: () => void;
  onOpenCapabilities: () => void;
}

function formatHuDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat("hu-HU", {
      month: "short",
      day: "numeric",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

export function Sidebar({
  conversations,
  activeId,
  activeWorkspace,
  mobileOpen,
  voiceChoice,
  autoRead,
  autonomousEnabled,
  onCloseMobile,
  onChangeWorkspace,
  onNewChat,
  onSelectChat,
  onDeleteChat,
  onRenameChat,
  onClearAll,
  onChangeVoice,
  onToggleAutoRead,
  onToggleAutonomous,
  onOpenCapabilities,
}: SidebarProps) {
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = conversations.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.title.toLowerCase().includes(q) ||
      c.messages.some((m) => m.text.toLowerCase().includes(q))
    );
  });

  const handleStartEdit = (c: Conversation) => {
    setEditingId(c.id);
    setEditTitle(c.title);
  };

  const handleSaveEdit = (id: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      onRenameChat(id, trimmed);
    }
    setEditingId(null);
  };

  const content = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 w-76 max-w-[85vw]">
      {/* Brand & New Chat */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <TamasLogo size={34} className="shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 bg-clip-text text-transparent whitespace-nowrap">
              TAMÁS AI
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Oldalsáv bezárása"
            className="md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => {
              onChangeWorkspace("chat");
              onCloseMobile();
            }}
            className={`min-h-[36px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              activeWorkspace === "chat"
                ? "bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-2xs"
                : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Asszisztens</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeWorkspace("trading");
              onCloseMobile();
            }}
            className={`min-h-[36px] px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeWorkspace === "trading"
                ? "bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 shadow-2xs"
                : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
            }`}
          >
            <CandlestickChart className="w-3.5 h-3.5 shrink-0" />
            <span>TAMÁS TRADER</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onChangeWorkspace("chat");
            onNewChat();
            onCloseMobile();
          }}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 via-violet-600 to-orange-500 hover:brightness-105 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Új beszélgetés</span>
        </button>

        {conversations.length > 0 && (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Keresés az előzményekben..."
              aria-label="Keresés a beszélgetési előzményekben"
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-transparent focus:border-blue-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none transition-colors"
            />
          </div>
        )}
      </div>

      {/* History List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-1">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Előzmények
          </span>
          {conversations.length > 0 && !confirmClear && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="text-xs text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 transition-colors cursor-pointer"
            >
              Összes törlése
            </button>
          )}
          {confirmClear && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClear(false);
                }}
                className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
              >
                Törlés
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="text-xs text-slate-500 hover:underline cursor-pointer"
              >
                Mégse
              </button>
            </div>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <MessageSquare className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {conversations.length === 0
                ? "Még nincs mentett beszélgetésed. Kezdj egy újat a fenti gombbal!"
                : "Nincs találat erre a keresésre."}
            </p>
          </div>
        ) : (
          filtered.map((conv) => {
            const isActive = conv.id === activeId;
            const isEditing = editingId === conv.id;

            return (
              <div
                key={conv.id}
                className={`group rounded-xl transition-colors ${
                  isActive
                    ? "bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/70"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800/60 border border-transparent"
                }`}
              >
                {isEditing ? (
                  <div className="p-2 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveEdit(conv.id);
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      autoFocus
                      className="flex-1 min-w-0 px-2 py-1 text-sm rounded-lg bg-white dark:bg-slate-900 border border-blue-500 text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(conv.id)}
                      aria-label="Mentés"
                      className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Mégse"
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 p-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectChat(conv.id);
                        onCloseMobile();
                      }}
                      className="flex-1 min-w-0 text-left px-2 py-1.5 rounded-lg cursor-pointer"
                    >
                      <p
                        className={`text-sm font-medium truncate ${
                          isActive
                            ? "text-blue-700 dark:text-blue-300"
                            : "text-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {conv.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                        {formatHuDate(conv.updatedAt)} · {conv.messages.length} üzenet
                      </p>
                    </button>

                    <div className="flex items-center shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(conv)}
                        aria-label="Átnevezés"
                        title="Átnevezés"
                        className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteChat(conv.id)}
                        aria-label="Beszélgetés törlése"
                        title="Törlés"
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Voice Settings, Autonomous Toggle & Honest Free Tier Notice */}
      <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/70 dark:bg-slate-900/80">
        <button
          type="button"
          role="switch"
          aria-checked={autonomousEnabled}
          onClick={onToggleAutonomous}
          className={`w-full px-3 py-2 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
            autonomousEnabled
              ? "bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200"
              : "bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
          }`}
        >
          <span className="flex items-center gap-2 text-xs font-semibold min-w-0">
            <Bot className={`w-4 h-4 shrink-0 ${autonomousEnabled ? "text-blue-600 dark:text-blue-400" : "text-slate-500"}`} />
            <span className="truncate">Önálló AI működés</span>
          </span>
          <span className="text-[11px] font-bold shrink-0">
            {autonomousEnabled ? "BE" : "KI"}
          </span>
        </button>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="tamas-voice-select"
              className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5"
            >
              <Volume2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Felolvasó hang</span>
            </label>
            <button
              type="button"
              role="switch"
              aria-checked={autoRead}
              onClick={onToggleAutoRead}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {autoRead ? "Auto felolvasás: Be" : "Auto felolvasás: Ki"}
            </button>
          </div>
          <select
            id="tamas-voice-select"
            value={voiceChoice}
            onChange={(e) => onChangeVoice(e.target.value as VoiceChoice)}
            className="w-full h-9 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-violet-500 cursor-pointer"
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => {
            onOpenCapabilities();
            onCloseMobile();
          }}
          className="w-full p-2.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 text-left hover:border-orange-300 dark:hover:border-orange-700 transition-colors flex items-start gap-2.5 cursor-pointer"
        >
          <Info className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Ingyenes alapváltozat
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
              Képgenerálás fizetős API-t igényel, ezért itt nem aktív. Részletek →
            </p>
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden md:block shrink-0 h-full">{content}</aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full shadow-2xl">{content}</aside>
        </div>
      )}
    </>
  );
}
