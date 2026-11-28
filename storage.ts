import type { Conversation, VoiceChoice } from "../types/chat";

const CONVERSATIONS_KEY = "tamas_ai_conversations_v1";
const ACTIVE_ID_KEY = "tamas_ai_active_id_v1";
const THEME_KEY = "tamas_ai_theme_v1";
const VOICE_KEY = "tamas_ai_voice_v1";
const AUTO_READ_KEY = "tamas_ai_autoread_v1";

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Conversation =>
        typeof item === "object" &&
        item !== null &&
        typeof item.id === "string" &&
        Array.isArray(item.messages)
    );
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(conversations.slice(0, 60)));
  } catch {
    // Ignore quota errors gracefully
  }
}

export function loadActiveConversationId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveActiveConversationId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_ID_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_ID_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadTheme(): "light" | "dark" {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "dark" || stored === "light") return stored;
    return "light";
  } catch {
    return "light";
  }
}

export function saveTheme(theme: "light" | "dark"): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}

export function loadVoiceChoice(): VoiceChoice {
  try {
    const v = localStorage.getItem(VOICE_KEY);
    if (v === "Charon" || v === "Fenrir" || v === "browser") return v;
    return "Charon";
  } catch {
    return "Charon";
  }
}

export function saveVoiceChoice(voice: VoiceChoice): void {
  try {
    localStorage.setItem(VOICE_KEY, voice);
  } catch {
    // Ignore
  }
}

export function loadAutoRead(): boolean {
  try {
    return localStorage.getItem(AUTO_READ_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveAutoRead(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_READ_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore
  }
}
