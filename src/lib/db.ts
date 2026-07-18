/**
 * Smart MongoDB client
 *
 * In Cloudflare Workers (even dev via platformProxy), env vars are NOT in
 * process.env or import.meta.env — they live in the Cloudflare runtime context.
 * Our middleware calls setRuntimeEnv() on every request to inject them here.
 *
 * Priority:
 *  1. MONGODB_URI  →  native MongoDB driver
 *  2. MONGODB_DATA_API_URL + MONGODB_DATA_API_KEY  →  Atlas HTTP Data API
 */

// ── Runtime env store (injected by middleware on every request) ───────────────

let _runtimeEnv: Record<string, string> = {};

/** Called by src/middleware.ts on every request with Cloudflare's runtime env */
export function setRuntimeEnv(env: Record<string, string>) {
  _runtimeEnv = env || {};
}

function getEnv(key: string): string {
  // 1. Cloudflare runtime env (injected by middleware)
  if (_runtimeEnv[key]) return _runtimeEnv[key];
  // 2. process.env (Node.js local dev without platformProxy)
  if (typeof process !== 'undefined' && (process.env as any)[key]) {
    return (process.env as any)[key];
  }
  // 3. import.meta.env (Vite dev / build-time)
  const ie = (import.meta as any).env;
  if (ie && ie[key]) return ie[key];
  return '';
}

// ── DB name ───────────────────────────────────────────────────────────────────

function getDbName(uri: string): string {
  const custom = getEnv('MONGODB_DB_NAME');
  if (custom) return custom;
  // Extract from URI: .../mydb?options
  const path = uri.split('/').pop()?.split('?')[0];
  return (path && path.length > 0) ? path : 'chat_db';
}

// ── Atlas Data API (HTTP, edge-compatible) ────────────────────────────────────

async function dataApi(action: string, body: Record<string, unknown>) {
  const url = getEnv('MONGODB_DATA_API_URL');
  const apiKey = getEnv('MONGODB_DATA_API_KEY');

  if (!url || !apiKey) {
    throw new Error(
      'No database configured. Set MONGODB_URI (recommended) or both ' +
      'MONGODB_DATA_API_URL and MONGODB_DATA_API_KEY in your .env file.'
    );
  }

  const dbName = getEnv('MONGODB_DB_NAME') || 'chat_db';
  const endpoint = `${url.replace(/\/$/, '')}/action/${action}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
    body: JSON.stringify({ dataSource: 'Cluster0', database: dbName, ...body }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Atlas Data API error (${res.status}): ${text}`);
  }
  return res.json();
}

// ── HTTP Data API Collection ──────────────────────────────────────────────────

class DataApiCollection {
  constructor(private name: string) {}

  async findOne(filter: Record<string, unknown>, options?: { projection?: Record<string, unknown> }) {
    const body: Record<string, unknown> = { collection: this.name, filter };
    if (options?.projection) body.projection = options.projection;
    const data = await dataApi('findOne', body);
    return data.document ?? null;
  }

  find(filter: Record<string, unknown> = {}, options?: { projection?: Record<string, unknown> }) {
    let _sort: Record<string, unknown> | undefined;
    let _limit: number | undefined;
    const cursor = {
      sort: (s: Record<string, unknown>) => { _sort = s; return cursor; },
      limit: (n: number) => { _limit = n; return cursor; },
      toArray: async (): Promise<Record<string, unknown>[]> => {
        const body: Record<string, unknown> = { collection: this.name, filter };
        if (options?.projection) body.projection = options.projection;
        if (_sort) body.sort = _sort;
        if (_limit !== undefined) body.limit = _limit;
        const data = await dataApi('find', body);
        return data.documents ?? [];
      },
    };
    return cursor;
  }

  async insertOne(doc: Record<string, unknown>) {
    const data = await dataApi('insertOne', { collection: this.name, document: doc });
    return { insertedId: data.insertedId };
  }

  async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) {
    const body: Record<string, unknown> = { collection: this.name, filter, update };
    if (options?.upsert) body.upsert = true;
    const data = await dataApi('updateOne', body);
    return { matchedCount: data.matchedCount ?? 0, modifiedCount: data.modifiedCount ?? 0, upsertedId: data.upsertedId };
  }

  async deleteOne(filter: Record<string, unknown>) {
    const data = await dataApi('deleteOne', { collection: this.name, filter });
    return { deletedCount: data.deletedCount ?? 0 };
  }

  async deleteMany(filter: Record<string, unknown>) {
    const data = await dataApi('deleteMany', { collection: this.name, filter });
    return { deletedCount: data.deletedCount ?? 0 };
  }

  async countDocuments(filter: Record<string, unknown> = {}) {
    const data = await dataApi('find', { collection: this.name, filter, projection: { _id: 1 }, limit: 10000 });
    return (data.documents ?? []).length;
  }
}

class DataApiDb {
  collection(name: string) { return new DataApiCollection(name); }
}

// ── Native driver wrapper ─────────────────────────────────────────────────────

class NativeCollection {
  constructor(private col: any) {}

  async findOne(filter: Record<string, unknown>, options?: { projection?: Record<string, unknown> }) {
    return this.col.findOne(filter, options ?? {});
  }

  find(filter: Record<string, unknown> = {}, options?: { projection?: Record<string, unknown> }) {
    let _sort: Record<string, unknown> | undefined;
    let _limit: number | undefined;
    const cursor = {
      sort: (s: Record<string, unknown>) => { _sort = s; return cursor; },
      limit: (n: number) => { _limit = n; return cursor; },
      toArray: async (): Promise<Record<string, unknown>[]> => {
        let q = this.col.find(filter, options ?? {});
        if (_sort) q = q.sort(_sort);
        if (_limit !== undefined) q = q.limit(_limit);
        return q.toArray();
      },
    };
    return cursor;
  }

  async insertOne(doc: Record<string, unknown>) {
    const result = await this.col.insertOne(doc);
    return { insertedId: result.insertedId?.toString() };
  }

  async updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) {
    const result = await this.col.updateOne(filter, update, options ?? {});
    return { matchedCount: result.matchedCount ?? 0, modifiedCount: result.modifiedCount ?? 0, upsertedId: result.upsertedId?.toString() };
  }

  async deleteOne(filter: Record<string, unknown>) {
    const result = await this.col.deleteOne(filter);
    return { deletedCount: result.deletedCount ?? 0 };
  }

  async deleteMany(filter: Record<string, unknown>) {
    const result = await this.col.deleteMany(filter);
    return { deletedCount: result.deletedCount ?? 0 };
  }

  async countDocuments(filter: Record<string, unknown> = {}) {
    return this.col.countDocuments(filter);
  }
}

class NativeDb {
  constructor(private nativeDb: any) {}
  collection(name: string) { return new NativeCollection(this.nativeDb.collection(name)); }
}

// ── Connection cache (per process) ───────────────────────────────────────────
// NOTE: In Cloudflare Workers each request may be a new isolate, so we use a
// module-level promise to reuse the connection within the same isolate lifetime.

let _cachedDb: DataApiDb | NativeDb | null = null;
let _connectPromise: Promise<DataApiDb | NativeDb> | null = null;

async function connect(): Promise<DataApiDb | NativeDb> {
  const uri = getEnv('MONGODB_URI');

  if (uri) {
    try {
      const { MongoClient } = await import('mongodb');
      const client = new MongoClient(uri);
      await client.connect();
      const dbName = getDbName(uri);
      console.log(`[DB] ✅ Connected via native MongoDB driver → ${dbName}`);
      return new NativeDb(client.db(dbName));
    } catch (err) {
      console.error('[DB] ❌ Native driver failed, will try Data API:', err);
    }
  }

  console.log('[DB] Using Atlas Data API (HTTP)');
  return new DataApiDb();
}

export async function getDb(): Promise<DataApiDb | NativeDb> {
  // If we have a cached connection, return it
  if (_cachedDb) return _cachedDb;

  // If a connection is in progress, wait for it
  if (!_connectPromise) {
    _connectPromise = connect().then(db => {
      _cachedDb = db;
      return db;
    }).catch(err => {
      _connectPromise = null; // allow retry
      throw err;
    });
  }

  return _connectPromise;
}
