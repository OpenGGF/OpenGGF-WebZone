import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onTestFinished } from 'vitest';
import { onRequest } from '../../functions/api/mods/[[path]]';
import type { Env } from '../../portal/http';

export const origin = 'https://portal.invalid';
export const validator = 'v'.repeat(40);
export const exporter = 'e'.repeat(40);
export const javaExporter = 'j'.repeat(40);
export const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const pack = (n = 0) => Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(80, n)]);
export const shot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMw7tj9HwAE3gJ2ORC57gAAAABJRU5ErkJggg==', 'base64');

export function payload(files = [pack()]) {
  return {
    mod: 'sky-music', kind: 'MUSIC', baseGame: 's2', version: '1.0.0', rights: true,
    notes: 'New music', licence: 'Original', provenance: 'Made with the sample generator',
    files: files.map(bytes => ({ size: bytes.length, sha256: hash(bytes) })),
  };
}

// Execute the migration, constraints, triggers and queries with real SQLite.
// Adapt just the D1/R2 methods used by the route, without a live account.
export function harness() {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  for (const file of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort())
    db.exec(readFileSync('migrations/' + file, 'utf8'));
  function prepare(sql: string) {
    const stmt = db.prepare(sql);
    let params: SQLInputValue[] = [];
    function execute(method: 'get' | 'all' | 'run') {
      if (!/\?\d/.test(sql)) return stmt[method](...params);
      return stmt[method](Object.fromEntries(params.map((v, i) => ['?' + (i + 1), v])));
    }
    return {
      bind(...values: SQLInputValue[]) { params = values; return this; },
      first() { return execute('get') ?? null; },
      all() { return { results: execute('all') }; },
      run() { return { meta: execute('run') }; },
    };
  }
  const objects = new Map<string, Uint8Array>();
  const env = {
    PUBLIC_MOD_PORTAL_ENABLED: 'true', MOD_PORTAL_ORIGIN: origin, MOD_REVIEWERS: '12,13', MOD_GITHUB_ID: 'test', MOD_GITHUB_SECRET: 'test-only',
    MOD_VALIDATOR_TOKEN: validator, MOD_EXPORT_TOKEN: exporter,
    PUBLIC_MOD_JAVA_ENABLED: 'true', MOD_JAVA_EXPORT_TOKEN: javaExporter,
    MOD_DB: {
      prepare,
      batch(statements: ReturnType<typeof prepare>[]) {
        db.exec('BEGIN');
        try {
          const result = statements.map(s => s.run());
          db.exec('COMMIT');
          return result;
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      },
    },
    MOD_FILES: {
      async put(key: string, body: ReadableStream, options: { sha256: string }) {
        const bytes = new Uint8Array(await new Response(body).arrayBuffer());
        if (hash(bytes) !== options.sha256) throw new Error('Checksum mismatch');
        objects.set(key, bytes);
        return { size: bytes.length };
      },
      get(key: string, options?: { range: { length: number } }) {
        const bytes = objects.get(key);
        if (!bytes) return null;
        return Object.assign(new Response(bytes.slice(0, options?.range.length)), { size: bytes.length });
      },
      delete(keys: string | string[]) {
        for (const key of [keys].flat()) objects.delete(key);
      },
    },
  } as unknown as Env;

  for (const id of [1, 2, 12, 13]) {
    const token = createHash('sha256').update('account-' + id).digest('base64url');
    db.prepare('INSERT INTO sessions VALUES (?,?,?,unixepoch()+600)').run(token, String(id), 'user-' + id);
  }

  function request(path: string, actor?: number | string, data?: object, extra: Record<string, string> = {}) {
    const headers = new Headers();
    if (typeof actor === 'number') {
      headers.set('cookie', '__Host-mod-session=account-' + actor);
      headers.set('origin', origin);
      headers.set('x-mod-portal', '1');
    } else if (actor) headers.set('authorization', 'Bearer ' + actor);
    const binary = Buffer.isBuffer(data);
    if (binary) headers.set('content-length', String(data.length));
    else if (data) headers.set('content-type', 'application/json');
    for (const [name, value] of Object.entries(extra)) headers.set(name, value);
    return onRequest({ request: new Request(origin + '/api/mods/' + path, {
      method: binary ? 'PUT' : data ? 'POST' : 'GET', headers,
      body: binary ? new Uint8Array(data) : data ? JSON.stringify(data) : undefined,
    }), env });
  }

  async function submit(actor = 1, n = 0, overrides = {}) {
    const bytes = pack(n);
    const { ref } = await (await request('submissions', actor, { ...payload([bytes]), ...overrides })).json();
    if (!ref || !(await request('files/' + ref + '/0', actor, bytes)).ok) throw new Error('Upload failed');
    const sha256 = hash(bytes);
    if (!(await request('checks/' + ref, validator, { sha256, passed: true })).ok) throw new Error('Check failed');
    return { ref, sha256, approve: { decision: 'approved', sha256, tested: true } };
  }
  return { db, env, request, objects, submit };
}
