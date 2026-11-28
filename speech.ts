import type { VoiceChoice } from "../types/chat";

let currentAudio: HTMLAudioElement | null = null;
let currentAudioUrl: string | null = null;

function cleanTextForBrowserSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " Kódrészlet. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function stopAllSpeech(): void {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function pickHungarianMaleBrowserVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const hungarianVoices = voices.filter((v) =>
    v.lang.toLowerCase().startsWith("hu")
  );
  if (hungarianVoices.length === 0) return null;

  const maleKeywords = ["szabolcs", "tamás", "tamas", "gábor", "gabor", "balázs", "balazs", "miklós", "miklos", "male", "férfi", "ferfi", "man"];
  const femaleKeywords = ["noémi", "noemi", "eszter", "réka", "reka", "female", "női", "noi", "woman"];

  const explicitMale = hungarianVoices.find((v) =>
    maleKeywords.some((k) => v.name.toLowerCase().includes(k))
  );
  if (explicitMale) return explicitMale;

  const nonFemale = hungarianVoices.find(
    (v) => !femaleKeywords.some((k) => v.name.toLowerCase().includes(k))
  );
  return nonFemale ?? hungarianVoices[0];
}

function speakWithBrowserSynthesis(
  rawText: string,
  onEnd: () => void,
  onError: (msg: string) => void
): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onError("A böngésződ sajnos nem támogatja a hangos felolvasást.");
    return;
  }

  const text = cleanTextForBrowserSpeech(rawText);
  if (!text) {
    onEnd();
    return;
  }

  window.speechSynthesis.cancel();

  const startSpeaking = () => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "hu-HU";
    utterance.rate = 0.98;
    utterance.pitch = 0.92;

    const voices = window.speechSynthesis.getVoices();
    const chosen = pickHungarianMaleBrowserVoice(voices);
    if (chosen) {
      utterance.voice = chosen;
    }

    utterance.onend = () => onEnd();
    utterance.onerror = () => onEnd();
    window.speechSynthesis.speak(utterance);
  };

  if (window.speechSynthesis.getVoices().length === 0) {
    let triggered = false;
    const handleVoices = () => {
      if (triggered) return;
      triggered = true;
      window.speechSynthesis.removeEventListener("voiceschanged", handleVoices);
      startSpeaking();
    };
    window.speechSynthesis.addEventListener("voiceschanged", handleVoices);
    setTimeout(() => {
      if (!triggered) {
        triggered = true;
        window.speechSynthesis.removeEventListener("voiceschanged", handleVoices);
        startSpeaking();
      }
    }, 250);
  } else {
    startSpeaking();
  }
}

export async function speakHungarian(
  text: string,
  voiceChoice: VoiceChoice,
  callbacks: {
    onStartPlaying: () => void;
    onFinished: () => void;
    onInfoNotice?: (msg: string) => void;
    onError: (msg: string) => void;
  }
): Promise<void> {
  stopAllSpeech();

  if (voiceChoice === "browser") {
    callbacks.onStartPlaying();
    speakWithBrowserSynthesis(text, callbacks.onFinished, callbacks.onError);
    return;
  }

  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceName: voiceChoice }),
    });

    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as {
        error?: string;
        fallbackRecommended?: boolean;
      };
      if (errData.fallbackRecommended) {
        callbacks.onInfoNotice?.(
          "A szerveroldali hanggenerálás most átmenetileg nem elérhető, a böngésző magyar hangjával olvasom fel."
        );
        callbacks.onStartPlaying();
        speakWithBrowserSynthesis(text, callbacks.onFinished, callbacks.onError);
        return;
      }
      throw new Error(errData.error || "Nem sikerült a felolvasás elindítása.");
    }

    const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
    if (!data.audioBase64) {
      throw new Error("Üres hangválasz érkezett.");
    }

    const binary = atob(data.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: data.mimeType || "audio/wav" });
    const url = URL.createObjectURL(blob);
    currentAudioUrl = url;

    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = () => {
      stopAllSpeech();
      callbacks.onFinished();
    };
    audio.onerror = () => {
      stopAllSpeech();
      callbacks.onInfoNotice?.("A hangfájl lejátszása sikertelen, átváltás böngészőhangra.");
      callbacks.onStartPlaying();
      speakWithBrowserSynthesis(text, callbacks.onFinished, callbacks.onError);
    };

    callbacks.onStartPlaying();
    await audio.play();
  } catch (err) {
    console.warn("TTS fallback to browser speech:", err);
    callbacks.onInfoNotice?.(
      "A beépített magyar hangot használom a felolvasáshoz."
    );
    callbacks.onStartPlaying();
    speakWithBrowserSynthesis(text, callbacks.onFinished, callbacks.onError);
  }
}

export interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function getBrowserSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}
