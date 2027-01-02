import { uploadFailure } from './check-feedback';
import type { ReadableStream as WorkerStream } from '@cloudflare/workers-types';
import { problem, type Asset, type Submission, type Review } from '../src/lib/mod-submission';
import type { Account } from './auth';
import { json, PortalError, readObject, requireThat, type Env } from './http';
import { java, openFiles, packs, type Lane } from './lanes';
import { openPackaging, packagingOn, withUs } from './packaging';

// Leave room for replacements even when the approved catalogue is full.
export const maxOpen = 64;
export const privateBytes = 8 * 1024 ** 3;
export const approvedBytes = 7 * 1024 ** 3;

export const details = `ref, created, mod, version, base_game AS baseGame, kind, notes, licence,
  provenance, files, state, coalesce(withdrawal,feedback) AS feedback, featured, reviewed`;
export type Stored = Omit<Review, 'files' | 'account' | 'login' | 'own' | 'packaging'> & { files: string; packaging?: string | null };
// Long enough for us to repair a mod and for one answer from its creator.
export const reviewWindow = 2592000;
export function ticket(row: Stored) {
  return { ...row, ...openFiles(row.files), ...openPackaging(row) };
}

// Re-evaluate at approval too. Two creators can submit the same unclaimed name.
// A name only belongs to an account once a moderator accepts its first pack.
export const conflict = `(EXISTS (
  SELECT 1 FROM submissions prior WHERE prior.state IN ('approved','superseded','withdrawn')
    AND (prior.sha256 = candidate.sha256 OR
      (prior.mod = candidate.mod AND (prior.account <> candidate.account
       OR prior.kind <> candidate.kind OR prior.base_game <> candidate.base_game
       OR prior.version_key >= candidate.version_key)))
) OR EXISTS (
  SELECT 1 FROM java_submissions prior WHERE prior.state IN ('approved','superseded','withdrawn')
    AND (prior.mod = candidate.mod OR candidate.sha256 IN (prior.sha256, prior.build_sha256))
))`;

// Both kinds of submission share one set of account, queue and storage limits.
// Use inside the INSERT that reserves a submission. ?2 is the account, ?4 the mod.
export function room(bytes: string) {
  // A failed or dropped upload doesn't use up one of the five, within reason.
  return `(SELECT count(*) FROM all_submissions WHERE account=?2 AND created>unixepoch()-86400 AND state NOT IN ('invalid','cancelled')) < 5
      AND (SELECT count(*) FROM all_submissions WHERE account=?2 AND created>unixepoch()-86400) < 12
      AND (SELECT count(*) FROM all_submissions WHERE created>unixepoch()-86400) < 128
      AND (SELECT count(*) FROM all_submissions WHERE account=?2 AND state IN ('uploading','checking','review')) < 2
      AND (SELECT count(*) FROM all_submissions WHERE state IN ('uploading','checking','review')) < ${maxOpen}
      AND NOT EXISTS (SELECT 1 FROM all_submissions WHERE account=?2 AND mod=?4 AND state IN ('uploading','checking','review'))
      AND (SELECT coalesce(sum(bytes),0) FROM all_submissions WHERE cleared=0) + ${bytes} <= ${privateBytes}`;
}
export const full = 'Check for an active submission. If the queue is full or you hit a daily limit, try again later.';

// Each version component is a validated 32-bit non-negative integer.
export function versionKey(version: string) {
  return version.split('.').map(n => n.padStart(10, '0')).join('');
}

/** Names go in without spaces at the ends. Only a repair can put them in the mod, so don't keep them without one. */
export function tidyNames(body: Record<string, unknown>, env: Env) {
  const { authors, ...rest } = body;
  if (!packagingOn(env) || authors === undefined) return rest;
  return { ...rest, authors: Array.isArray(authors) ? authors.map(name => typeof name === 'string' ? name.trim() : name) : authors };
}

export async function reserve(request: Request, env: Env, user: Account) {
  const body = await readObject(request);
  requireThat(body.rights === true, 400, 'Confirm you have permission to share this release.');
  const data = tidyNames(body, env) as unknown as Submission;
  const error = problem(data);
  if (error) throw new PortalError(400, error);
  const { mod, version, baseGame, kind, notes, licence, provenance } = data;
  const files = data.files.map(({ size, sha256 }, i) => ({ size, sha256, ...(!i && data.authors && { authors: data.authors }) }));
  const bytes = files.reduce((n, file) => n + file.size, 0);
  const key = versionKey(version);
  const ref = crypto.randomUUID();
  const db = env.MOD_DB;
  const taken = await db.prepare(`SELECT 1 FROM
    (SELECT ? AS account, ? AS mod, ? AS version_key, ? AS base_game, ? AS kind, ? AS sha256) AS candidate
    WHERE ${conflict}`).bind(user.id, mod, key, baseGame, kind, files[0].sha256).first();
  requireThat(!taken, 409, 'Use a new ID or a higher version of your own pack with the same game and type.');

  // Reserve before any PUT. Count outstanding bytes until R2 deletion has actually succeeded.
  const row = await db.prepare(`INSERT INTO submissions
    (ref,account,login,mod,version,version_key,base_game,kind,sha256,files,bytes,notes,licence,provenance)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14
    WHERE ${room('?11')}
    ON CONFLICT DO NOTHING RETURNING ref`)
    .bind(ref, user.id, user.login, mod, version, key, baseGame, kind, files[0].sha256,
      JSON.stringify(files), bytes, notes, licence, provenance).first();
  requireThat(row, 429, full);
  return json(row, 201);
}

export function objectKey(lane: Lane, ref: string, index: number, asset?: Asset | null) {
  return lane.prefix + ref + '/' + (asset?.fix ? 'fix-' + asset.fix + '/' : '') + lane.name(index);
}

/** Store one file. R2 verifies the SHA-256 while streaming. */
export async function receive(request: Request, env: Env, lane: Lane, ref: string, asset: Asset, index: number) {
  requireThat(request.body && !request.headers.has('content-encoding') &&
    request.headers.get('content-length') === String(asset.size), 400, 'The file size changed. Start a new submission.');
  const key = objectKey(lane, ref, index, asset);
  try {
    // The DOM and Workers type libraries declare incompatible BYOB readers on the same stream.
    const stream = request.body as unknown as WorkerStream;
    const stored = await env.MOD_FILES.put(key, stream, { sha256: asset.sha256 });
    const prefix = await env.MOD_FILES.get(key, { range: { offset: 0, length: 24 } });
    requireThat(stored?.size === asset.size && prefix && lane.header(await prefix.arrayBuffer(), index),
      400, lane.name(index).endsWith('.png') ? 'Use a PNG up to 640 × 480.'
        : index ? 'Upload your source as a zip.' : 'Upload the JAR made by ggfmod.');
  } catch (error) {
    throw error instanceof PortalError ? error
      : new PortalError(400, 'The upload could not be verified. Check the file and try again.');
  }
}

export async function upload(request: Request, env: Env, user: Account, ref: string, index: number, lane = packs) {
  const db = env.MOD_DB;
  const row = await db.prepare(`SELECT files FROM ${lane.table}
    WHERE ref=? AND account=? AND state='uploading' AND step=? AND created>unixepoch()-3600`)
    .bind(ref, user.id, index).first<{ files: string }>();
  const files: Asset[] = row ? JSON.parse(row.files) : [];
  const asset = files[index];
  requireThat(asset, 409, 'This upload is no longer available.');
  requireThat(request.body && !request.headers.has('content-encoding') &&
    request.headers.get('content-length') === String(asset.size), 400, 'The file size changed. Start a new submission.');

  // Claim exactly one attempt for each object. Files are streamed, so
  // concurrent large uploads never share a Worker-sized buffer.
  const lock = await db.prepare(`UPDATE ${lane.table} SET step=-1
    WHERE ref=? AND step=? AND state='uploading' RETURNING ref`).bind(ref, index).first();
  requireThat(lock, 409, 'This upload has already started.');
  let failure: PortalError | undefined;
  try { await receive(request, env, lane, ref, asset, index); } catch (error) { failure = error as PortalError; }
  // Release the claim even if cancellation or expiry won the race. Only the
  // sweeper deletes objects, so a failed delete always has a retry record.
  const state = failure ? 'invalid' : index + 1 === files.length ? 'checking' : 'uploading';
  const result = await db.prepare(`UPDATE ${lane.table} SET step=?,cleared=0,
    feedback=CASE WHEN state='uploading' THEN ? ELSE feedback END,
    state=CASE WHEN state='uploading' THEN ? ELSE state END
    WHERE ref=? AND step=-1 RETURNING state`)
    .bind(index + 1, failure ? uploadFailure : null, state, ref).first<{ state: string }>();
  requireThat(result?.state === state, 409, 'This upload is no longer available.');
  if (failure) throw failure;
  return json(result);
}

export async function download(env: Env, ref: string, index: number, state: 'checking' | 'approved' | 'review', lane = packs) {
  const row = await env.MOD_DB.prepare(`SELECT files FROM ${lane.listings}
    WHERE ref=? AND ${state === 'review' ? withUs : `state='${state}'`} AND (state<>'approved' OR hidden=0)`)
    .bind(ref).first<{ files: string }>();
  const asset = row && JSON.parse(row.files)[index] as Asset | null;
  requireThat(asset, 404, 'File unavailable.');
  const object = await env.MOD_FILES.get(objectKey(lane, ref, index, asset));
  requireThat(object, 404, 'File unavailable.');
  return new Response(object.body as unknown as ReadableStream, { headers: {
    'content-type': 'application/octet-stream',
    'content-disposition': 'attachment; filename="' + ref + '-' + lane.name(index) + '"',
    'content-length': String(object.size),
  } });
}

/** A creator's own approved pictures, so an update can keep them. */
export async function ownPicture(env: Env, user: Account, ref: string, index: number, lane = packs) {
  const row = await env.MOD_DB.prepare(`SELECT 1 FROM ${lane.table} WHERE ref=? AND account=? AND state='approved'`).bind(ref, user.id).first();
  requireThat(row && lane.name(index).endsWith('.png'), 404, 'File unavailable.');
  return download(env, ref, index, 'approved', lane);
}

export async function cancel(env: Env, user: Account, ref: string, lane = packs) {
  const row = await env.MOD_DB.prepare(`UPDATE ${lane.table} SET state='cancelled'
    WHERE ref=? AND account=? AND state IN ('uploading','checking','review') RETURNING state`)
    .bind(ref, user.id).first();
  requireThat(row, 409, 'Submission has already changed. Refresh to check its status.');
  return json(row);
}

// Run on each validator pass, even for an empty queue. A failed delete stays
// charged to the budget and is retried on the next pass.
export async function cleanup(env: Env, lane = packs) {
  await env.MOD_DB.prepare('DELETE FROM sessions WHERE expires<=unixepoch()').run();
  await sweep(env, lane);
  if (lane === java) return;
  // Also clear Java mods when only the older data-pack checker is running. A
  // fault here must not hold up data packs. The files stay charged and the
  // Java check reports the fault itself.
  try { await sweep(env, java); } catch { /* Retried on the next pass. */ }
}

async function sweep(env: Env, lane: Lane) {
  const db = env.MOD_DB;
  await db.batch([
    db.prepare(`UPDATE ${lane.table} SET state='expired'
      WHERE (state='uploading' AND created<=unixepoch()-3600)
      OR (state IN ('checking','review') AND created<=unixepoch()-${reviewWindow})`),
    db.prepare(`DELETE FROM ${lane.reports} WHERE closed_by IS NOT NULL AND created<unixepoch()-2592000`),
    db.prepare(`DELETE FROM ${lane.table} WHERE cleared=1 AND created<unixepoch()-2592000
      AND state IN ('cancelled','changes','rejected','invalid','expired')`),
    db.prepare(`DELETE FROM packaging WHERE submission NOT IN
      (SELECT ref FROM submissions UNION ALL SELECT ref FROM java_submissions)`),
  ]);
  // Allow abandoned claims to expire after the upload window. A late
  // completion changes step and recharges the row even if deletion raced it.
  const { results } = await db.prepare(`SELECT ref,files,step,
    (SELECT attempt FROM packaging WHERE submission=ref) AS attempt FROM ${lane.table} WHERE cleared=0 AND
    (step<>-1 OR created<=unixepoch()-3600) AND
    state IN ('expired','invalid','cancelled','changes','rejected','withdrawn','superseded') LIMIT 32`)
    .all<{ ref: string; files: string; step: number; attempt: number | null }>();
  if (!results.length) return;
  const repairs = lane === java ? 1 : 0;
  await env.MOD_FILES.delete(results.flatMap(({ ref, files, attempt }) => [
    ...(JSON.parse(files) as Asset[]).map((_, i) => objectKey(lane, ref, i)),
    ...Array.from({ length: attempt ?? 0 }, (_, i) => objectKey(lane, ref, repairs, { size: 0, sha256: '', fix: i + 1 }))]));
  await db.batch(results.map(row => db.prepare(`UPDATE ${lane.table} SET cleared=1 WHERE ref=? AND step=?`)
    .bind(row.ref, row.step)));
}
