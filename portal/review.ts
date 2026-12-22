import type { Account } from './auth';
import { digestPattern, validText } from '../src/lib/mod-submission';
import { json, readObject, requireThat, type Env } from './http';
import { approvedBytes, cleanup, conflict, details, maxOpen, privateBytes, ticket, type Stored } from './submissions';

export async function dashboard(env: Env, user?: Account) {
  const db = env.MOD_DB;
  // Don't expose unreviewed text, filenames, GitHub accounts or reasons to the public.
  const { results: queue } = await db.prepare(`SELECT ref,created,kind,state FROM submissions
    WHERE state IN ('checking','review') ORDER BY created,ref LIMIT ${maxOpen}`).all();
  if (!user) return json({ queue });
  const mine = await db.prepare(`SELECT ${details} FROM submissions WHERE account=?
    ORDER BY state IN ('uploading','checking','review') DESC,created DESC,rowid DESC LIMIT 30`).bind(user.id).all<Stored>();
  const result = { queue, user: { login: user.login, moderator: user.moderator }, mine: mine.results.map(ticket) };
  if (!user.moderator) return json(result);
  const reviews = await db.prepare(`SELECT ${details},account,login FROM submissions
    WHERE state='review' AND account<>? ORDER BY created,ref LIMIT ${maxOpen}`).bind(user.id).all<Stored>();
  const reports = await db.prepare(`SELECT r.ref,r.submission,s.mod,s.version,s.sha256,r.reason,r.created
    FROM reports r JOIN submissions s ON r.submission=s.ref
    WHERE r.closed_by IS NULL AND s.account<>? ORDER BY r.created,r.ref LIMIT 50`).bind(user.id).all();
  const totals = await db.prepare(`SELECT
    count(*) FILTER (WHERE state='checking') AS checking,
    count(*) FILTER (WHERE state IN ('uploading','checking','review')) AS open,
    count(*) FILTER (WHERE state='approved') AS approved,
    coalesce(sum(bytes),0) AS bytes,
    coalesce(sum(bytes) FILTER (WHERE state='approved'),0) AS activeBytes
    FROM submissions WHERE cleared=0`).first();
  const usage = { ...totals, maxOpen, storageLimit: privateBytes, approvalLimit: approvedBytes };
  return json({ ...result, reviews: reviews.results.map(ticket), reports: reports.results, usage });
}

export async function decide(request: Request, env: Env, user: Account, ref: string) {
  const { decision, feedback, featured, sha256, tested } = await readObject(request);
  requireThat(decision === 'approved' || decision === 'rejected' || decision === 'changes', 400, 'Choose a decision.');
  const approval = decision === 'approved';
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256), 400, 'Expected the reviewed digest.');
  requireThat(approval ? tested === true : validText(feedback, 1024), 400,
    'Confirm the in-engine test and rights, or explain what needs changing.');
  // Check the reviewed digest, ownership, version, immutable game/type and the
  // engine's active catalogue limit in the statement that admits a new release.
  const row = await env.MOD_DB.prepare(`UPDATE submissions AS candidate
    SET state=?1,reviewer=?2,reviewed=unixepoch(),feedback=?3,featured=?4
    WHERE ref=?5 AND sha256=?6 AND account<>?2 AND state='review' AND created>unixepoch()-1209600
    AND (?1<>'approved' OR (NOT ${conflict} AND
      (SELECT count(*) FROM submissions WHERE state='approved' AND mod<>candidate.mod)<512 AND
      (SELECT coalesce(sum(bytes),0) FROM submissions WHERE state='approved' AND mod<>candidate.mod)
        + candidate.bytes <= ${approvedBytes}))
    RETURNING state`).bind(decision, user.id, approval ? null : feedback, approval && featured === true ? 1 : 0,
      ref, sha256).first();
  requireThat(row, 409, 'Review unavailable. Refresh and check the owner, version and catalogue capacity.');
  return json(row);
}

export async function report(request: Request, env: Env, user: Account) {
  const { sha256, reason } = await readObject(request);
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) && validText(reason, 1024),
    400, 'Choose a release and describe the issue.');
  const row = await env.MOD_DB.prepare(`INSERT INTO reports (ref,submission,reporter,reason)
    SELECT ?1,ref,?2,?3 FROM submissions WHERE sha256=?4 AND state IN ('approved','superseded')
      AND (SELECT count(*) FROM reports WHERE reporter=?2 AND created>unixepoch()-86400)<5
      AND (SELECT count(*) FROM reports WHERE closed_by IS NULL)<256
    ON CONFLICT DO NOTHING RETURNING ref`)
    .bind(crypto.randomUUID(), user.id, reason, sha256).first();
  requireThat(row, 409, 'Already reported, unavailable or at the report limit. Contact the maintainers for urgent issues.');
  return json(row, 201);
}

export async function dismiss(env: Env, user: Account, ref: string) {
  const row = await env.MOD_DB.prepare(`UPDATE reports SET closed_by=?1 WHERE ref=?2 AND closed_by IS NULL
    AND submission IN (SELECT ref FROM submissions WHERE account<>?1) RETURNING ref`).bind(user.id, ref).first();
  requireThat(row, 409, 'Report unavailable.');
  return json(row);
}

export async function findRelease(env: Env, sha256: string) {
  const row = await env.MOD_DB.prepare(`SELECT ref,mod,version,sha256,state FROM submissions
    WHERE sha256=? AND state IN ('approved','superseded')`).bind(sha256).first();
  requireThat(row, 404, 'No approved release with that SHA-256.');
  return json(row);
}

export async function withdraw(request: Request, env: Env, user: Account, ref: string) {
  const { sha256, reason } = await readObject(request);
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) && validText(reason, 1024),
    400, 'Provide the exact digest and a reason for withdrawal.');
  const [result] = await env.MOD_DB.batch([
    env.MOD_DB.prepare(`UPDATE submissions SET state='withdrawn',withdrawn_by=?1,withdrawal=?2
      WHERE ref=?3 AND sha256=?4 AND account<>?1 AND state IN ('approved','superseded')
        AND (SELECT count(*) FROM submissions WHERE state='withdrawn')<4096`)
      .bind(user.id, reason, ref, sha256),
    env.MOD_DB.prepare(`UPDATE reports SET closed_by=? WHERE submission=? AND closed_by IS NULL
      AND EXISTS (SELECT 1 FROM submissions WHERE ref=? AND state='withdrawn')`).bind(user.id, ref, ref),
  ]);
  requireThat(result.meta.changes, 409, 'Withdrawal unavailable. Check the release and revocation limit.');
  return json({ state: 'withdrawn' });
}

// Both service roles get a bounded list of immutable references, then fetch
// their allowed files separately. Neither token can approve or sign a package.
export async function checks(env: Env) {
  await cleanup(env);
  const { results } = await env.MOD_DB.prepare(`SELECT ref FROM submissions
    WHERE state='checking' ORDER BY created,ref LIMIT ${maxOpen}`).all<{ ref: string }>();
  return json({ refs: results.map(row => row.ref), withdrawn: [] });
}

export async function snapshot(env: Env) {
  const { results } = await env.MOD_DB.prepare(`SELECT state,ref,sha256 FROM submissions
    WHERE state IN ('approved','withdrawn') ORDER BY mod,version_key`)
    .all<{ state: string; ref: string; sha256: string }>();
  return json({
    refs: results.filter(row => row.state === 'approved').map(row => row.ref),
    withdrawn: results.filter(row => row.state === 'withdrawn').map(row => row.sha256).sort(),
  });
}

export async function candidate(env: Env, ref: string, state: 'checking' | 'approved') {
  const row = await env.MOD_DB.prepare(`SELECT ${details} FROM submissions WHERE ref=? AND state=?`)
    .bind(ref, state).first<Stored>();
  requireThat(row, 404, 'Release no longer available.');
  return json(ticket(row));
}

export async function checked(request: Request, env: Env, ref: string) {
  const { sha256, passed, issue } = await readObject(request);
  requireThat(typeof passed === 'boolean' && typeof sha256 === 'string' && digestPattern.test(sha256),
    400, 'Expected an SDK result and pack digest.');
  const reason = issue === 'identity' ? 'Check that the ID and version match the manifest inside the JAR.'
    : issue === 'type' ? 'The game or pack type does not match the JAR. Check both before resubmitting.'
    : issue === 'images' ? 'The SDK could not accept these screenshots. Check their size and format or remove them.'
    : 'The SDK rejected the pack or listing. Check the manifest and run ggfmod catalogue check before resubmitting.';
  const row = await env.MOD_DB.prepare(`UPDATE submissions SET state=?, feedback=?
    WHERE ref=? AND sha256=? AND state='checking' AND created>unixepoch()-1209600 RETURNING state`)
    .bind(passed ? 'review' : 'invalid', passed ? null : reason, ref, sha256).first();
  requireThat(row, 409, 'The candidate changed or was already checked.');
  return json(row);
}
