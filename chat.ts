export type AssistantMode = "general" | "qa" | "story" | "document";

export type VoiceChoice = "Charon" | "Fenrir" | "browser";

export interface AttachmentData {
  name: string;
  mimeType: string;
  size: number;
  dataBase64?: string;
  textContent?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "model";
  text: string;
  createdAt: number;
  attachmentMeta?: {
    name: string;
    mimeType: string;
    size: number;
  };
  toolTraces?: string[];
  error?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  mode: AssistantMode;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface ModeInfo {
  id: AssistantMode;
  label: string;
  shortLabel: string;
  description: string;
  placeholder: string;
}

export const MODE_LIST: ModeInfo[] = [
  {
    id: "general",
    label: "Általános beszélgetés",
    shortLabel: "Beszélgetés",
    description: "Segítőkész magyar nyelvű társalgás, ötletelés és mindennapi teendők.",
    placeholder: "Írj üzenetet a TAMÁS AI-nak...",
  },
  {
    id: "qa",
    label: "Kérdések megválaszolása",
    shortLabel: "Kérdés-válasz",
    description: "Pontos, világos, lényegre törő magyarázatok és tényalapú válaszok.",
    placeholder: "Tegyél fel bármilyen kérdést magyarul...",
  },
  {
    id: "story",
    label: "Mesék és történetek",
    shortLabel: "Meseírás",
    description: "Kreatív magyar mesék, esti történetek és kalandok írása bármilyen témában.",
    placeholder: "Miről szóljon a mai mese vagy történet?",
  },
  {
    id: "document",
    label: "Dokumentumelemzés",
    shortLabel: "Dokumentum",
    description: "PDF, szövegfájlok, táblázatok és képek feltöltése, összegzése és elemzése.",
    placeholder: "Tölts fel egy fájlt, és kérdezz róla a TAMÁS AI-tól...",
  },
];

export const VOICE_OPTIONS: { id: VoiceChoice; label: string; hint: string }[] = [
  {
    id: "Charon",
    label: "Mélyebb férfihang",
    hint: "Nyugodt, határozott magyar felolvasás",
  },
  {
    id: "Fenrir",
    label: "Barátságos férfihang",
    hint: "Meleg, mesélős tónus történetekhez",
  },
  {
    id: "browser",
    label: "Böngésző magyar hangja",
    hint: "Beépített készülékhang (offline is működik)",
  },
];
