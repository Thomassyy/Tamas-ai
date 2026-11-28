export interface PersonalMemory {
  id: string;
  text: string;
  createdAt: number;
}

const MEMORY_KEY = "tamas_ai_personal_memories_v1";
const MAX_MEMORIES = 100;

export function loadPersonalMemories(): PersonalMemory[] {
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PersonalMemory =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as PersonalMemory).id === "string" &&
        typeof (item as PersonalMemory).text === "string" &&
        typeof (item as PersonalMemory).createdAt === "number"
    ).slice(0, MAX_MEMORIES);
  } catch {
    return [];
  }
}

function savePersonalMemories(memories: PersonalMemory[]): void {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memories.slice(0, MAX_MEMORIES)));
  } catch {
    // Storage may be unavailable or full; never interrupt chat.
  }
}

export function addPersonalMemory(text: string): PersonalMemory[] {
  const clean = text.trim().replace(/\s+/g, " ").slice(0, 500);
  if (!clean) return loadPersonalMemories();
  const current = loadPersonalMemories();
  const exists = current.some((item) => item.text.toLocaleLowerCase("hu") === clean.toLocaleLowerCase("hu"));
  if (exists) return current;
  const next = [{ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, text: clean, createdAt: Date.now() }, ...current].slice(0, MAX_MEMORIES);
  savePersonalMemories(next);
  return next;
}

export function deletePersonalMemories(match?: string): PersonalMemory[] {
  if (!match) {
    savePersonalMemories([]);
    return [];
  }
  const needle = match.trim().toLocaleLowerCase("hu");
  const next = loadPersonalMemories().filter((item) => !item.text.toLocaleLowerCase("hu").includes(needle));
  savePersonalMemories(next);
  return next;
}

export function handlePersonalMemoryCommand(message: string): "saved" | "deleted" | "cleared" | null {
  const text = message.trim();
  if (/^(felejts el mindent|töröld az összes memóriát|töröld az összes emléket)$/i.test(text)) {
    deletePersonalMemories();
    return "cleared";
  }
  const forget = text.match(/^(?:felejtsd el|töröld a memóriából)\s*,?\s*(?:hogy\s+)?(.+?)[.!]?$/i);
  if (forget) {
    deletePersonalMemories(forget[1]);
    return "deleted";
  }
  const remember = text.match(/^(?:jegyezd meg|emlékezz arra|mentsd el)\s*(?:,?\s*hogy)?\s+(.+?)[.!]?$/i);
  if (remember) {
    addPersonalMemory(remember[1]);
    return "saved";
  }
  return null;
}
