import type { D1Database, R2Bucket } from '@cloudflare/workers-types';

export interface Env {
  PUBLIC_MOD_PORTAL_ENABLED: string;
  PUBLIC_MOD_JAVA_ENABLED?: string;
  MOD_REHEARSAL_START?: string;
  ASSETS?: { fetch(url: string): Promise<Response> };
  MOD_DB: D1Database;
  MOD_FILES: R2Bucket;
  MOD_PORTAL_ORIGIN: string;
  MOD_GITHUB_ID: string;
  MOD_GITHUB_SECRET: string;
  MOD_REVIEWERS?: string;
  MOD_ADMINS?: string;
  MOD_VALIDATOR_TOKEN: string;
  MOD_EXPORT_TOKEN: string;
  MOD_JAVA_EXPORT_TOKEN?: string;
  MOD_DESK_TOKEN?: string;
  MOD_PACKAGING_ENABLED?: string;
  MOD_REPAIR_TOKEN?: string;
}

export class PortalError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function requireThat(ok: unknown, status: number, message: string): asserts ok {
  if (!ok) throw new PortalError(status, message);
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

export async function readObject(request: Request, limit = 24 * 1024): Promise<Record<string, unknown>> {
  requireThat(request.headers.get('content-type') === 'application/json' && request.body, 415, 'Expected JSON.');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    requireThat(offset + value.length <= bytes.length, 413, 'The form is too large.');
    bytes.set(value, offset);
    offset += value.length;
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Malformed or non-UTF8 request. */ }
  throw new PortalError(400, 'Expected a JSON object.');
}

export function secure(response: Response) {
  response.headers.set('cache-control', 'private, no-store');
  const shell = response.headers.get('content-type') === 'text/html; charset=utf-8';
  response.headers.set('content-security-policy', shell
    ? "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
    : "default-src 'none'; frame-ancestors 'none'; sandbox");
  response.headers.set('x-content-type-options', 'nosniff');
  response.headers.set('cross-origin-resource-policy', 'same-origin');
  response.headers.set('referrer-policy', 'no-referrer');
  return response;
}
