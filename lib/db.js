// DB 연결 — DATABASE_URL 이 있으면 PostgreSQL, 없으면 내장 PGlite(로컬 파일)로 같은 SQL을 실행
import path from 'node:path';
import fs from 'node:fs';

let db;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  pw_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS applications_user_idx ON applications(user_id);
CREATE TABLE IF NOT EXISTS experiences (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS experiences_user_idx ON experiences(user_id);
`;

export async function initDb({ dataDir } = {}) {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    // Render 내부 주소(점 없는 호스트)·로컬은 SSL 없이, 외부 주소는 SSL. DATABASE_SSL=require|disable 로 강제 가능
    const host = new URL(process.env.DATABASE_URL).hostname;
    const auto = !(host === 'localhost' || host === '127.0.0.1' || !host.includes('.') || /sslmode=disable/.test(process.env.DATABASE_URL));
    const useSsl = process.env.DATABASE_SSL ? process.env.DATABASE_SSL === 'require' : auto;
    const ssl = useSsl ? { rejectUnauthorized: false } : false;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 5 });
    db = { kind: 'postgres', query: (sql, params) => pool.query(sql, params), close: () => pool.end() };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = dataDir ?? process.env.PGLITE_DIR ?? path.resolve('data/pglite');
    if (dir !== 'memory') fs.mkdirSync(dir, { recursive: true });
    const lite = dir === 'memory' ? new PGlite() : new PGlite(dir);
    db = { kind: 'pglite', query: (sql, params) => lite.query(sql, params), close: () => lite.close() };
  }
  // PGlite 는 한 번에 한 문장씩 query 하는 것이 안전
  for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) await db.query(stmt);
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  return db;
}

export const query = (sql, params = []) => db.query(sql, params);
export const dbKind = () => db?.kind;
export const closeDb = () => db?.close();

// ---- 사용자 문서(지원서/경험) 공통 CRUD ----
const TABLES = new Set(['applications', 'experiences']);
function table(name) {
  if (!TABLES.has(name)) throw new Error('bad table');
  return name;
}

export async function listDocs(name, userId) {
  const { rows } = await query(`SELECT data FROM ${table(name)} WHERE user_id = $1 ORDER BY updated_at DESC`, [userId]);
  return rows.map((r) => r.data);
}

/** 내 문서만 덮어쓴다. 다른 사용자의 같은 id 문서는 건드리지 않고 false 반환 */
export async function upsertDoc(name, userId, id, data) {
  const { rows } = await query(
    `INSERT INTO ${table(name)} (id, user_id, data, updated_at) VALUES ($1, $2, $3::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()
     WHERE ${table(name)}.user_id = EXCLUDED.user_id
     RETURNING id`,
    [id, userId, JSON.stringify({ ...data, id })],
  );
  return rows.length > 0;
}

export async function deleteDoc(name, userId, id) {
  await query(`DELETE FROM ${table(name)} WHERE id = $1 AND user_id = $2`, [id, userId]);
}
