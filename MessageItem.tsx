import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Volume2, Square, Copy, Check, FileText, Loader2, AlertTriangle } from "lucide-react";
import { TamasLogo } from "./TamasLogo";
import type { ChatMessage } from "../types/chat";

interface MessageItemProps {
  message: ChatMessage;
  isStreaming?: boolean;
  speakingMessageId: string | null;
  loadingAudioMessageId: string | null;
  onSpeak: (messageId: string, text: string) => void;
  onStopSpeak: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MessageItem({
  message,
  isStreaming = false,
  speakingMessageId,
  loadingAudioMessageId,
  onSpeak,
  onStopSpeak,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);

  const isUser = message.role === "user";
  const isSpeakingThis = speakingMessageId === message.id;
  const isLoadingAudio = loadingAudioMessageId === message.id;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] sm:max-w-[75%] space-y-2">
          {message.attachmentMeta && (
            <div className="ml-auto w-fit max-w-full px-3.5 py-2 rounded-xl bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-800/70 flex items-center gap-2.5 text-xs text-orange-900 dark:text-orange-200">
              <FileText className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
              <span className="font-medium truncate">{message.attachmentMeta.name}</span>
              <span className="text-orange-700/80 dark:text-orange-300/80 tabular-nums shrink-0">
                {formatFileSize(message.attachmentMeta.size)}
              </span>
            </div>
          )}
          {message.text && (
            <div className="px-4 py-3 rounded-2xl rounded-br-md bg-gradient-to-br from-blue-600 to-violet-600 text-white shadow-xs">
              <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                {message.text}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 sm:gap-4">
      <div className="shrink-0 mt-0.5">
        <TamasLogo size={32} />
      </div>

      <div className="flex-1 min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            TAMÁS AI
          </span>
          {message.toolTraces && message.toolTraces.length > 0 && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              · Használt eszközök: {message.toolTraces.join(" · ")}
            </span>
          )}
        </div>

        <div
          className={`rounded-2xl rounded-tl-md px-4 py-3.5 border ${
            message.error
              ? "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/60 text-red-900 dark:text-red-200"
              : "bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800 text-slate-800 dark:text-slate-100 shadow-2xs"
          }`}
        >
          {message.error && (
            <div className="flex items-center gap-2 text-xs font-semibold text-red-700 dark:text-red-300 mb-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Hiba történt</span>
            </div>
          )}

          {message.text ? (
            <div className="tamas-prose break-words">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {message.text}
              </ReactMarkdown>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-violet-600 dark:text-violet-400" />
              <span>TAMÁS AI gondolkodik...</span>
            </div>
          )}
        </div>

        {!isStreaming && message.text && !message.error && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {isSpeakingThis ? (
              <button
                type="button"
                onClick={onStopSpeak}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-orange-100 dark:bg-orange-950/70 text-orange-800 dark:text-orange-200 border border-orange-200 dark:border-orange-800 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Felolvasás leállítása</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isLoadingAudio}
                onClick={() => onSpeak(message.id, message.text)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-violet-50 dark:bg-slate-800 dark:hover:bg-violet-950/60 text-slate-700 hover:text-violet-700 dark:text-slate-300 dark:hover:text-violet-300 border border-slate-200/80 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {isLoadingAudio ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600" />
                    <span>Hang előkészítése...</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    <span>Felolvasás férfihanggal</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 dark:bg-slate-800 dark:hover:bg-blue-950/60 text-slate-700 hover:text-blue-700 dark:text-slate-300 dark:hover:text-blue-300 border border-slate-200/80 dark:border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Másolva</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Másolás</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
