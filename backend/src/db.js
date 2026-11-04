import './config.js';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';

const { Pool, types } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const connections = new AsyncLocalStorage();

// Keep everything as plain JS strings/numbers so date maths stays string-comparable
// and money never arrives as a string.
types.setTypeParser(1082, (v) => v);                        // DATE  -> 'YYYY-MM-DD'
types.setTypeParser(1114, (v) => new Date(v + 'Z').toISOString());  // TIMESTAMP
types.setTypeParser(1184, (v) => new Date(v).toISOString());        // TIMESTAMPTZ
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v))); // NUMERIC
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10))); // BIGINT (count())

let connectionString =
  process.env.DATABASE_URL || 'postgres://pp360:pp360@localhost:5433/peoplepay360';

const isSsl =
  process.env.DATABASE_SSL === 'true' || process.env.PGSSL === 'true' ||
  connectionString.includes('sslmode=require') ||
  connectionString.includes('ssl=true') ||
  connectionString.includes('neon.tech');

// pg connection-string SSL options override the Pool SSL object. Normalize them
// when TLS is enabled so a provider URL cannot disable certificate verification.
if (isSsl) {
  const url = new URL(connectionString);
  for (const key of ['sslmode', 'ssl', 'sslcert', 'sslkey', 'sslrootcert']) url.searchParams.delete(key);
  connectionString = url.toString();
}

export const pool = new Pool({
  connectionString,
  ssl: isSsl ? { rejectUnauthorized: true } : undefined,
  max: 10,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  options: '-c timezone=Asia/Kolkata',
  ...(process.env.DATABASE_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}),
});
pool.on('error', (err) => console.error('Idle database connection failed:', err.message));

/** Run a query. Returns rows. */
export const query = async (text, params = []) => (await (connections.getStore() || pool).query(text, params)).rows;
/** Run a query expecting at most one row. */
export const one = async (text, params = []) => (await query(text, params))[0] ?? null;

/** Run fn inside a transaction, passing it a dedicated client. */
export async function tx(fn) {
  const existing = connections.getStore();
  if (existing) return fn(existing);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await connections.run(client, () => fn(client));
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Versioned, atomic migrations, serialized across application instances. */
export async function migrate() {
  await tx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(360, 1)");
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const { rows: [base] } = await client.query("SELECT to_regclass('public.employees') AS name");
    if (!base.name) await client.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    const dir = path.join(__dirname, 'migrations');
    for (const version of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const { rowCount } = await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [version]);
      if (rowCount) continue;
      await client.query(fs.readFileSync(path.join(dir, version), 'utf8'));
      await client.query('INSERT INTO schema_migrations(version) VALUES ($1)', [version]);
    }
  });
}

export async function waitForDb(retries = 30) {
  let lastError = null;
  for (let i = 0; i < retries; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      lastError = err;
      if (i === 0) console.log('waiting for database connection...');
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const hint = connectionString.includes('neon.tech')
    ? 'Check your Neon connection string, credentials, and internet connection.'
    : 'Is `docker compose up -d db` running?';
  throw new Error(`Could not connect to database (${lastError?.message || 'unknown error'}). ${hint}`);
}
