import { createHash } from "node:crypto";
import { Pool } from "pg";

export interface StoredPersonalMemory {
  id: string;
  text: string;
  createdAt: number;
}

let pool: Pool | undefined;

function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === "production"
        ? { rejectUnauthorized: false }
        : undefined,
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    });
  }
  return pool;
}

async function ensureOwner(ownerId: string): Promise<void> {
  await getPool().query(
    "INSERT INTO app_users (owner_id) VALUES ($1) ON CONFLICT (owner_id) DO NOTHING",
    [ownerId]
  );
}

export async function listPersonalMemories(ownerId: string): Promise<StoredPersonalMemory[]> {
  await ensureOwner(ownerId);
  const result = await getPool().query(
    `SELECT id::text, memory_value, (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at
     FROM personal_memories
     WHERE owner_id = $1
     ORDER BY updated_at DESC
     LIMIT 100`,
    [ownerId]
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    text: String(row.memory_value),
    createdAt: Number(row.created_at),
  }));
}

export async function savePersonalMemory(ownerId: string, value: string): Promise<StoredPersonalMemory> {
  const clean = value.trim().replace(/\\s+/g, " ").slice(0, 500);
  if (!clean) throw new Error("Memory text is empty");
  await ensureOwner(ownerId);
  const key = createHash("sha256").update(clean.toLocaleLowerCase("hu")).digest("hex");
  const result = await getPool().query(
    `INSERT INTO personal_memories (owner_id, memory_key, memory_value, category)
     VALUES ($1, $2, $3, 'general')
     ON CONFLICT (owner_id, memory_key)
     DO UPDATE SET memory_value = EXCLUDED.memory_value, updated_at = NOW()
     RETURNING id::text, memory_value, (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at`,
    [ownerId, key, clean]
  );
  const row = result.rows[0];
  return { id: String(row.id), text: String(row.memory_value), createdAt: Number(row.created_at) };
}

export async function deletePersonalMemories(ownerId: string, match?: string): Promise<number> {
  await ensureOwner(ownerId);
  if (!match?.trim()) {
    const result = await getPool().query(
      "DELETE FROM personal_memories WHERE owner_id = $1",
      [ownerId]
    );
    return result.rowCount ?? 0;
  }
  const result = await getPool().query(
    "DELETE FROM personal_memories WHERE owner_id = $1 AND memory_value ILIKE $2",
    [ownerId, `%${match.trim().slice(0, 200)}%`]
  );
  return result.rowCount ?? 0;
}
