import type { Account } from './auth';
import { digestPattern, validText } from '../src/lib/mod-submission';
import { json, readObject, requireThat, type Env } from './http';
import { approvedBytes, cleanup, conflict, details, maxOpen, privateBytes, ticket, type Stored } from './submissions';

// After a replacement is withdrawn, a previous version can still be in the
// signed gallery. Keep one control per mod without making old bytes exportable.
const manageable = `s.state IN ('approved','superseded') AND NOT EXISTS (
  SELECT 1 FROM submissions newer WHERE newer.mod=s.mod AND newer.version_key>s.version_key
    AND newer.state IN ('approved','superseded')
)`;

export async function dashboard(env: Env, user?: Account) {
  const db = env.MOD_DB;
  // Don't expose unreviewed text, filenames, GitHub accounts or reasons to the public.
  const { results: queue } = await db.prepare(`SELECT ref,created,kind,state FROM submissions
    WHERE state IN ('checking','review') ORDER BY created,ref LIMIT ${maxOpen}`).all();
  if (!user) return json({ queue });
  const mine = await db.prepare(`SELECT ${details},CASE WHEN state IN ('approved','superseded') THEN hidden ELSE 0 END AS hidden
    FROM mod_listings WHERE account=?
    ORDER BY state IN ('uploading','checking','review') DESC,created DESC,submission_order DESC LIMIT 30`).bind(user.id).all<Stored>();
  const result = { queue, user: { login: user.login, moderator: user.moderator, admin: user.admin },
    mine: mine.results.map(ticket) };
  if (!user.moderator) return json(result);
  const admin = Number(user.admin);
  const reviews = await db.prepare(`SELECT ${details},account,login,account=?1 AS own,hidden FROM mod_listings
    WHERE state='review' AND (account<>?1 OR ?2) ORDER BY created,ref LIMIT ${maxOpen}`)
    .bind(user.id, admin).all<Stored>();
  const reports = await db.prepare(`SELECT r.ref,r.submission,s.mod,s.version,s.sha256,r.reason,r.created
    FROM reports r JOIN submissions s ON r.submission=s.ref
    WHERE r.closed_by IS NULL AND (s.account<>? OR ?) ORDER BY r.created,r.ref LIMIT 50`).bind(user.id, admin).all();
  // At most 512 current approvals plus one earlier release per withdrawn replacement.
  const releases = user.admin ? (await db.prepare(`SELECT ref,mod,version,sha256,state,hidden,
      visibility_id AS visibilityId,visibility_by AS changedBy,visibility_reason AS reason
    FROM mod_listings s WHERE ${manageable} ORDER BY hidden DESC,mod`).all()).results : undefined;
  const totals = await db.prepare(`SELECT
    count(*) FILTER (WHERE state='checking') AS checking,
    count(*) FILTER (WHERE state IN ('uploading','checking','review')) AS open,
    count(*) FILTER (WHERE state='approved') AS approved,
    coalesce(sum(bytes),0) AS bytes,
    coalesce(sum(bytes) FILTER (WHERE state='approved'),0) AS activeBytes
    FROM submissions WHERE cleared=0`).first();
  const usage = { ...totals, maxOpen, storageLimit: privateBytes, approvalLimit: approvedBytes };
  return json({ ...result, reviews: reviews.results.map(ticket), reports: reports.results, releases, usage });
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
    WHERE ref=?5 AND sha256=?6 AND (account<>?2 OR ?7) AND state='review' AND created>unixepoch()-1209600
    AND (?1<>'approved' OR (NOT ${conflict} AND
      (SELECT count(*) FROM submissions WHERE state='approved' AND mod<>candidate.mod)<512 AND
      (SELECT coalesce(sum(bytes),0) FROM submissions WHERE state='approved' AND mod<>candidate.mod)
        + candidate.bytes <= ${approvedBytes}))
    RETURNING state`).bind(decision, user.id, approval ? null : feedback, approval && featured === true ? 1 : 0,
      ref, sha256, Number(user.admin)).first();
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
    AND submission IN (SELECT ref FROM submissions WHERE account<>?1 OR ?3) RETURNING ref`)
    .bind(user.id, ref, Number(user.admin)).first();
  requireThat(row, 409, 'Report unavailable.');
  return json(row);
}

export async function visibility(request: Request, env: Env, user: Account, ref: string) {
  requireThat(user.admin, 403, 'Administrator access required.');
  const { sha256, hidden, visibilityId, reason } = await readObject(request);
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) && typeof hidden === 'boolean' &&
    typeof visibilityId === 'number' && Number.isSafeInteger(visibilityId) && validText(reason, 1024),
    400, 'Choose a release and explain the visibility change.');
  // A stale page must not override another admin, even after a hide/restore cycle.
  const row = await env.MOD_DB.prepare(`INSERT INTO mod_visibility (mod,submission,hidden,changed_by,reason)
    SELECT mod,ref,?1,?2,?3 FROM mod_listings s WHERE ref=?4 AND sha256=?5 AND ${manageable}
      AND visibility_id=?6 AND hidden<>?1 RETURNING hidden`)
    .bind(Number(hidden), user.id, reason.trim(), ref, sha256, visibilityId).first();
  requireThat(row, 409, 'This release or its visibility changed. Refresh before trying again.');
  return json(row);
}

// The gallery can only remove entries from its verified index. Never enumerate
// private approvals, unlisted digests, moderation reasons or account details.
export async function omissions(request: Request, env: Env) {
  const { digests } = await readObject(request, 36 * 1024);
  requireThat(Array.isArray(digests) && digests.length <= 512 &&
    digests.every(d => typeof d === 'string' && digestPattern.test(d)), 400, 'Expected catalogue digests.');
  // Drive the digest index from the bounded input, not the whole release history.
  const { results } = await env.MOD_DB.prepare(`SELECT DISTINCT s.sha256 FROM json_each(?) d CROSS JOIN mod_listings s
    WHERE s.sha256=d.value AND (s.state='withdrawn' OR (s.state IN ('approved','superseded') AND s.hidden=1))`)
    .bind(JSON.stringify(digests)).all<{ sha256: string }>();
  return json({ omitted: results.map(row => row.sha256) });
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
      WHERE ref=?3 AND sha256=?4 AND (account<>?1 OR ?5) AND state IN ('approved','superseded')
        AND (SELECT count(*) FROM submissions WHERE state='withdrawn')<4096`)
      .bind(user.id, reason, ref, sha256, Number(user.admin)),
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
  const { results } = await env.MOD_DB.prepare(`SELECT state,ref,sha256 FROM mod_listings
    WHERE (state='approved' AND hidden=0) OR state='withdrawn' ORDER BY mod,version_key`)
    .all<{ state: string; ref: string; sha256: string }>();
  return json({
    refs: results.filter(row => row.state === 'approved').map(row => row.ref),
    withdrawn: results.filter(row => row.state === 'withdrawn').map(row => row.sha256).sort(),
  });
}

export async function candidate(env: Env, ref: string, state: 'checking' | 'approved') {
  const row = await env.MOD_DB.prepare(`SELECT ${details} FROM mod_listings
    WHERE ref=? AND state=? AND (state<>'approved' OR hidden=0)`)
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
