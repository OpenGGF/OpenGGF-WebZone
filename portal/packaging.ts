// Packaging problems are ours to fix. A failed check waits here for a repaired
// copy. The creator's own upload is never changed, every repair comes with its
// diff, and the repaired copy goes through the same check and review.
import type { Account } from './auth';
import { json, PortalError, readObject, requireThat, type Env } from './http';
import { java, mainFile, openFiles, type Lane } from './lanes';
import { digestPattern, maxPack, problem, sameAuthors, validText, type Asset, type Submission } from '../src/lib/mod-submission';
import { javaProblem, maxSource, type JavaSubmission } from '../src/lib/java-submission';
import { objectKey, privateBytes, receive, versionKey } from './submissions';

export const packagingOn = (env: Env) => env.MOD_PACKAGING_ENABLED === 'true';
const maxDiff = 128 * 1024;

export const needed = `EXISTS (SELECT 1 FROM packaging p WHERE p.submission=ref AND p.state='needed')`;
/** In front of a person: in review, or waiting for us to repair it. */
export const withUs = `(state='review' OR (state='checking' AND ${needed}))`;
/** Approving a repaired copy needs a reviewer who has looked at the repair. */
export const unrepaired = `NOT EXISTS (SELECT 1 FROM packaging p WHERE p.submission=ref AND p.original IS NOT NULL)`;
const column = (fields: string) => `(SELECT json_object(${fields.split(',').map(f => `'${f}',p.${f}`).join(',')})
  FROM packaging p WHERE p.submission=ref) AS packaging`;
export const forCreator = column('state,changes,question,answer');
export const forReviewer = column('state,reason,detail,attempt,original,changes,diff,question,answer');

export function openPackaging(row: { packaging?: string | null }) {
  if (row.packaging === undefined) return {};
  const value = row.packaging && JSON.parse(row.packaging);
  if (value?.changes) value.changes = JSON.parse(value.changes);
  if (value?.original) value.original = openFiles(value.original).files;
  return { packaging: value };
}

/** Keep a failed check on our side. Returns false if the submission has moved on. */
export async function setAside(env: Env, lane: Lane, ref: string, digests: string[], reason: string, detail: unknown) {
  const text = typeof detail === 'string' ? detail.replace(/[^\P{C}\n]/gu, '?').slice(0, 600) : '';
  return env.MOD_DB.prepare(`INSERT INTO packaging (submission,state,reason,detail)
    SELECT ref,'needed',?1,?2 FROM ${lane.table} WHERE ref=?3 AND sha256=?4 ${lane === java ? 'AND source_sha256=?5' : ''}
      AND state='checking'
    ON CONFLICT (submission) DO UPDATE SET state='needed',reason=excluded.reason,detail=excluded.detail
      WHERE packaging.state='done' RETURNING state`)
    .bind(reason, text, ref, ...digests).first<{ state: string }>();
}

/** Why the names in a checked mod aren't the ones players should see, if they aren't. `authors` is what the checker read in it. */
export async function misnamed(env: Env, lane: Lane, ref: string, authors: unknown) {
  if (!packagingOn(env)) return;
  const row = await env.MOD_DB.prepare(`SELECT files FROM ${lane.table} WHERE ref=?`).bind(ref).first<{ files: string }>();
  const typed = row ? openFiles(row.files).authors : undefined;
  if (!typed) return Array.isArray(authors) && !authors.length ? 'Nobody has said which name players should see.' : undefined;
  // Wait rather than let a mod through under another name.
  requireThat(authors !== undefined, 409, 'Update the checker. It doesn’t read display names yet.');
  return sameAuthors(authors, typed) ? undefined : 'Players should see: ' + typed.join(', ');
}

interface Pending { id: string; by: Asset; index: number; row: Record<string, string>; changes: string[]; diff: string }

/** Describe a repaired copy. Its bytes follow in one PUT. */
export async function repair(request: Request, env: Env, ref: string, lane: Lane) {
  requireThat(packagingOn(env), 403, 'Repairs are switched off.');
  const { replaces, file, changes, diff, listing } = await readObject(request, 256 * 1024);
  const index = mainFile(lane);
  const asset = file as Asset;
  requireThat(asset && typeof asset === 'object' && typeof replaces === 'string' && digestPattern.test(replaces) &&
    typeof asset.sha256 === 'string' && digestPattern.test(asset.sha256) && asset.sha256 !== replaces &&
    Number.isInteger(asset.size) && asset.size >= 24 && asset.size <= (index ? maxSource : maxPack), 400, 'Expected one repaired file.');
  requireThat(Array.isArray(changes) && changes.length > 0 && changes.length <= 20 && changes.every(c => validText(c, 200) && !/[\r\n]/.test(c)) &&
    typeof diff === 'string' && diff.length <= maxDiff && validText(diff, maxDiff), 400, 'List every change and include the diff.');
  const db = env.MOD_DB;
  const row = await db.prepare(`SELECT * FROM ${lane.table} WHERE ref=? AND ${withUs}`).bind(ref).first<Record<string, string>>();
  const files = row ? JSON.parse(row.files) as (Asset | null)[] : [];
  requireThat(row && files[index]?.sha256 === replaces, 409, 'The submission changed. Read it again before repairing it.');

  // Only what a manifest repair can touch. Credits, notes and licence stay the creator's own words.
  const fix = (listing ?? {}) as Record<string, unknown>;
  const allowed = lane === java ? ['mod', 'version', 'games'] : ['mod', 'version', 'baseGame', 'kind'];
  requireThat(typeof fix === 'object' && Object.keys(fix).every(key => allowed.includes(key)), 400, 'That part of the listing can’t be repaired.');
  const next = { size: asset.size, sha256: asset.sha256, fix: 0 };
  const after: Record<string, any> = { ...row, baseGame: row.base_game, games: row.games && JSON.parse(row.games), ...fix,
    files: files.map((each, i) => i === index ? next : each) };
  const wrong = lane === java ? javaProblem(after as unknown as JavaSubmission) : problem(after as unknown as Submission);
  if (wrong) throw new PortalError(400, wrong);
  const pending: Pending = { id: crypto.randomUUID(), by: next, index, changes: changes as string[], diff, row: {
    mod: after.mod, version: after.version, version_key: versionKey(after.version),
    ...(lane === java ? { games: JSON.stringify([...after.games].sort()) } : { base_game: after.baseGame, kind: after.kind }) } };

  // Count the new copy first, as for any upload. The database allows five tries.
  const text = JSON.stringify(pending);
  const [charged] = await db.batch([
    db.prepare(`INSERT INTO packaging (submission,state,reason,attempt,pending)
      SELECT ref,'done','build',1,?1 FROM ${lane.table} WHERE ref=?2 AND ${withUs}
        AND (SELECT coalesce(sum(bytes),0) FROM all_submissions WHERE cleared=0)+?3<=${privateBytes}
      ON CONFLICT (submission) DO UPDATE SET attempt=attempt+1,pending=excluded.pending WHERE attempt<5`).bind(text, ref, asset.size),
    db.prepare(`UPDATE ${lane.table} SET bytes=bytes+?1 WHERE ref=?2
      AND EXISTS (SELECT 1 FROM packaging WHERE submission=?2 AND pending=?3)`).bind(asset.size, ref, text),
  ]);
  requireThat(charged.meta.changes, 409, 'No repairs left for this submission, or the storage is full.');
  return json({ ref }, 201);
}

export async function repaired(request: Request, env: Env, ref: string, lane: Lane) {
  requireThat(packagingOn(env), 403, 'Repairs are switched off.');
  const db = env.MOD_DB;
  // Take the description out first, so each one accepts a single upload.
  const held = await db.prepare(`SELECT attempt,pending FROM packaging WHERE submission=? AND pending IS NOT NULL`)
    .bind(ref).first<{ attempt: number; pending: string }>();
  requireThat(held, 409, 'Describe the repair first.');
  const claim = await db.prepare('UPDATE packaging SET pending=NULL WHERE submission=? AND attempt=? AND pending=? RETURNING attempt')
    .bind(ref, held.attempt, held.pending).first();
  requireThat(claim, 409, 'This upload has already started.');
  const { by, index, row, changes, diff } = JSON.parse(held.pending) as Pending;
  const stored: Asset = { ...by, fix: held.attempt };
  await receive(request, env, lane, ref, stored, index);
  const current = await db.prepare(`SELECT files FROM ${lane.table} WHERE ref=? AND ${withUs}`).bind(ref).first<{ files: string }>();
  requireThat(current, 409, 'The submission changed. Read it again before repairing it.');
  const files = JSON.parse(current.files) as (Asset | null)[];
  const { authors } = openFiles(current.files);
  const asset = { ...stored, ...(authors && { authors }) };
  files[index] = asset;
  const digests = lane === java ? { source_sha256: asset.sha256, sha256: files[0]?.sha256 ?? asset.sha256, facts: null } : { sha256: asset.sha256 };
  const after = JSON.stringify(files);
  const values = Object.entries({ ...row, ...digests, files: after });
  // The checker sees the repaired copy as a new file and starts again.
  const [moved] = await db.batch([
    db.prepare(`UPDATE ${lane.table} SET state='checking',${values.map(([key]) => key + '=?').join(',')} WHERE ref=? AND files=? AND ${withUs}`)
      .bind(...values.map(([, value]) => value), ref, current.files),
    db.prepare(`UPDATE packaging SET state='done',original=coalesce(original,?),changes=?,diff=?
      WHERE submission=? AND EXISTS (SELECT 1 FROM ${lane.table} WHERE ref=submission AND files=?)`)
      .bind(current.files, JSON.stringify(changes), diff, ref, after),
  ]);
  requireThat(moved.meta.changes, 409, 'The submission changed. Read it again before repairing it.');
  return json({ state: 'checking' });
}

/** What the creator sent, before any repair. */
export async function original(env: Env, ref: string, lane: Lane) {
  const row = await env.MOD_DB.prepare(`SELECT original FROM packaging WHERE submission=? AND original IS NOT NULL
    AND EXISTS (SELECT 1 FROM ${lane.table} WHERE ref=submission AND (state='checking' OR state='review'))`).bind(ref).first<{ original: string }>();
  const index = mainFile(lane);
  const asset = row && (JSON.parse(row.original) as (Asset | null)[])[index];
  const object = asset && await env.MOD_FILES.get(objectKey(lane, ref, index, asset));
  requireThat(object, 404, 'File unavailable.');
  return new Response(object.body as unknown as ReadableStream, { headers: {
    'content-type': 'application/octet-stream', 'content-length': String(object.size),
    'content-disposition': 'attachment; filename="' + ref + '-original-' + lane.name(index) + '"',
  } });
}

/** One question, once. Only a moderator can send it. */
export async function ask(request: Request, env: Env, user: Account, ref: string, lane: Lane) {
  const { question } = await readObject(request);
  requireThat(validText(question, 1024), 400, 'Write the question.');
  const row = await env.MOD_DB.prepare(`INSERT INTO packaging (submission,state,reason,question,asked_by,asked)
    SELECT ref,'done','question',?1,?2,unixepoch() FROM ${lane.table} WHERE ref=?3 AND (account<>?2 OR ?4) AND ${withUs}
    ON CONFLICT (submission) DO UPDATE SET question=excluded.question,asked_by=excluded.asked_by,asked=excluded.asked
      WHERE packaging.question IS NULL RETURNING question`).bind(question, user.id, ref, Number(user.admin)).first();
  requireThat(row, 409, 'You can ask one question for each submission, and this one has been asked.');
  return json({ ok: true });
}

export async function answer(request: Request, env: Env, user: Account, ref: string, lane: Lane) {
  const { answer: text } = await readObject(request);
  requireThat(validText(text, 2048), 400, 'Write an answer up to 2,048 characters.');
  const row = await env.MOD_DB.prepare(`UPDATE packaging SET answer=?,answered=unixepoch()
    WHERE submission=? AND question IS NOT NULL AND answer IS NULL
      AND EXISTS (SELECT 1 FROM ${lane.table} WHERE ref=submission AND account=? AND state IN ('checking','review')) RETURNING answered`)
    .bind(text, ref, user.id).first();
  requireThat(row, 409, 'This question has been answered or the submission has moved on.');
  return json({ ok: true });
}
