import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";
import type { Content, Part } from "@google/genai";

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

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

function buildSystemInstruction(mode: AssistantMode): string {
  const todayHu = new Intl.DateTimeFormat("hu-HU", {
    dateStyle: "full",
    timeZone: "Europe/Budapest",
  }).format(new Date());

  const base = [
    "A neved TAMÁS AI.",
    `A mai pontos dátum: ${todayHu}.`,
    "Te egy modern, barátságos, megbízható és intelligens magyar nyelvű AI-asszisztens vagy.",
    "Mindig természetes, helyes, választékos magyar nyelven válaszolj, hacsak a felhasználó kifejezetten nem kér más nyelvet.",
    "Ha a felhasználó képgenerálást vagy új kép rajzolását kéri, udvariasan és egyértelműen jelezd neki, hogy a TAMÁS AI ingyenes alapváltozatában a képgenerálás jelenleg nem aktív, mert a képgeneráló modellek fizetős API-kulcsot igényelnek.",
    "Soha ne találj ki hamis adatokat; ha valamiben nem vagy biztos, mondd el őszintén.",
  ].join(" ");

  switch (mode) {
    case "qa":
      return `${base} Kérdés-válasz módban dolgozol: adj pontos, lényegre törő, jól tagolt, közérthető válaszokat, hasznos példákkal és tiszta felsorolásokkal.`;
    case "story":
      return `${base} Mese- és történetíró módban dolgozol: írj varázslatos, élvezetes, szívhez szóló vagy izgalmas magyar nyelvű meséket és történeteket gazdag szókinccsel, szép párbeszédekkel és kerek lezárással. Igazodj a kért hangulathoz és korosztályhoz.`;
    case "document":
      return `${base} Dokumentumelemző módban dolgozol: vizsgáld meg alaposan a feltöltött fájlt vagy szöveget. Foglald össze a lényeget, emeld ki a legfontosabb megállapításokat, számokat, teendőket vagy következtetéseket átlátható szerkezetben.`;
    case "general":
    default:
      return `${base} Általános beszélgetési módban segítesz a mindennapi kérdésekben, ötletelésben, írásban, tanulásban és tervezésben.`;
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
      message: "Hiányzó vagy érvénytelen Gemini API-kulcs. Kérlek ellenőrizd a Beállítások > Titkok (Settings > Secrets) menüpontban a GEMINI_API_KEY beállítást.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      message: "Jelenleg elérted az ingyenes API-keret átmeneti korlátját. Kérlek várj egy kicsit, majd próbáld újra.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 404,
      message: "A kért AI-modell átmenetileg nem érhető el. Kérlek próbáld meg újra.",
    };
  }
  return {
    status: 500,
    message: "Váratlan hiba történt a TAMÁS AI válaszának elkészítése közben. Kérlek próbáld újra.",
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
    };

    const mode: AssistantMode = body.mode && ALLOWED_MODES.has(body.mode)
      ? (body.mode as AssistantMode)
      : "general";

    const rawMessages = Array.isArray(body.messages) ? body.messages.slice(-30) : [];
    const attachment = body.attachment ?? null;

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
      const stream = await ai.models.generateContentStream({
        model: "gemini-4-hydrogen",
        contents,
        config: {
          systemInstruction: buildSystemInstruction(mode),
        },
      });

      for await (const chunk of stream) {
        const chunkText = chunk.text;
        if (chunkText) {
          res.write(`data: ${JSON.stringify({ text: chunkText })}\n\n`);
        }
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
    const voiceName = body.voiceName && ALLOWED_TTS_VOICES.has(body.voiceName)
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

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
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
    const rawMime = typeof body.mimeType === "string" ? body.mimeType.split(";")[0].trim() : "audio/webm";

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
