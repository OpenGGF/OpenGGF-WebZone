import { failureReason, packIssues, repairable } from './check-feedback';
import type { Account } from './auth';
import { digestPattern, validText } from '../src/lib/mod-submission';
import { json, readObject, requireThat, type Env } from './http';
import { javaDetails, javaTicket, type StoredJava } from './java';
import { java, openFiles, packs, type Lane } from './lanes';
import { forCreator, forReviewer, misnamed, needed, openPackaging, packagingOn, setAside, unrepaired, withUs } from './packaging';
import { approvedBytes, cleanup, conflict, details, maxOpen, privateBytes, reviewWindow, ticket, type Stored } from './submissions';

// After a replacement is withdrawn, a previous version can still be in the
// signed gallery. Keep one control per mod without making old bytes exportable.
const manageable = (lane: Lane) => `s.state IN ('approved','superseded') AND NOT EXISTS (
  SELECT 1 FROM ${lane.table} newer WHERE newer.mod=s.mod AND newer.version_key>s.version_key
    AND newer.state IN ('approved','superseded')
)`;
const matches = (lane: Lane, value: string, row = '') => '(' + lane.digests.map(d => row + d + '=' + value).join(' OR ') + ')';

const byAge = (a: { created: number; ref: string }, b: { created: number; ref: string }) =>
  a.created - b.created || (a.ref < b.ref ? -1 : 1);
const waiting = (row: { state: string }) => Number(['uploading', 'checking', 'review'].includes(row.state));

export async function deskQueue(env: Env) {
  // Everything waiting for a person here, including packaging we still have to fix.
  const place = "CASE state WHEN 'review' THEN 'review' ELSE 'packaging' END AS state";
  const { results: queue } = await env.MOD_DB.prepare(`SELECT ref,created,kind,${place} FROM submissions WHERE ${withUs}
    UNION ALL SELECT ref,created,'JAVA',${place} FROM java_submissions WHERE ${withUs}
    ORDER BY created,ref LIMIT ${maxOpen}`).all();
  // Creation is the only timestamp recorded for failures. Limit independently
  // so a burst of failed checks can never displace a waiting review.
  const { results } = await env.MOD_DB.prepare(`SELECT ref,created,kind,mod,version,login,feedback FROM submissions
    WHERE state='invalid' AND created>unixepoch()-604800
    UNION ALL SELECT ref,created,'JAVA',mod,version,login,feedback FROM java_submissions
    WHERE state='invalid' AND created>unixepoch()-604800
    ORDER BY created DESC,ref DESC LIMIT 64`).all<{ ref: string; created: number; kind: string; mod: string;
      version: string; login: string; feedback: string | null }>();
  const failed = results.map(({ feedback, ...item }) => ({ ...item, reason: failureReason(feedback) }));
  // The mod bot announces these, so send only what the Marketplace shows anyway.
  const { results: approved } = await env.MOD_DB.prepare(`SELECT ref,created,kind,mod,version FROM (
    SELECT ref,created,kind,mod,version,reviewed FROM mod_listings WHERE state='approved' AND hidden=0 AND reviewed>unixepoch()-2592000
    UNION ALL SELECT ref,created,'JAVA',mod,version,reviewed FROM java_listings WHERE state='approved' AND hidden=0 AND reviewed>unixepoch()-2592000)
    ORDER BY reviewed DESC,ref DESC LIMIT 64`).all();
  return json({ queue, failed, approved });
}

export async function deskListing(env: Env, ref: string, code: boolean) {
  const common = 'ref,created,state,mod,version,account,login,notes,licence,provenance,files';
  const query = code ? "games,'JAVA' AS kind,repository,facts FROM java_submissions" :
    'base_game AS baseGame,kind FROM submissions';
  const row = await env.MOD_DB.prepare(`SELECT ${common},${forReviewer},${query} WHERE ref=? AND ${withUs}`)
    .bind(ref).first<{ files: string; games?: string; facts?: string | null; packaging?: string | null }>();
  requireThat(row, 404, 'Listing unavailable.');
  return json({ ...row, ...openFiles(row.files), ...openPackaging(row),
    ...(code && { games: JSON.parse(row.games!), facts: row.facts ? JSON.parse(row.facts) : null }) });
}

export async function dashboard(env: Env, user?: Account) {
  const db = env.MOD_DB;
  // Don't expose unreviewed text, filenames, GitHub accounts or reasons to the public.
  const { results: queue } = await db.prepare(`SELECT ref,created,kind,state FROM submissions
    WHERE state IN ('checking','review') UNION ALL SELECT ref,created,'JAVA',state FROM java_submissions
    WHERE state IN ('checking','review') ORDER BY created,ref LIMIT ${maxOpen}`).all();
  if (!user) return json({ queue });
  const own = async <T>(lane: Lane, columns: string) => (await db.prepare(`SELECT ${columns},${forCreator},
    CASE WHEN state IN ('approved','superseded') THEN hidden ELSE 0 END AS hidden
    FROM ${lane.listings} WHERE account=?
    ORDER BY state IN ('uploading','checking','review') DESC,created DESC,submission_order DESC LIMIT 30`)
    .bind(user.id).all<T>()).results;
  // Each list is already in order and the sort is stable.
  const mine = [...(await own<Stored>(packs, details)).map(ticket), ...(await own<StoredJava>(java, javaDetails)).map(javaTicket)]
    .sort((a, b) => waiting(b) - waiting(a) || b.created - a.created).slice(0, 30)
    .map(item => packagingOn(env) && item.state === 'invalid' && repairable(item.feedback) ? { ...item, feedback: null, again: true } : item);
  const result = { queue, user: { login: user.login, moderator: user.moderator, admin: user.admin }, mine, packaging: packagingOn(env) };
  if (!user.moderator) return json(result);
  const admin = Number(user.admin);
  const open = async <T>(lane: Lane, columns: string) => (await db.prepare(`SELECT ${columns},${forReviewer},account,login,account=?1 AS own,hidden
    FROM ${lane.listings} WHERE ${withUs} AND (account<>?1 OR ?2) ORDER BY created,ref LIMIT ${maxOpen}`)
    .bind(user.id, admin).all<T>()).results;
  const reviews = [...(await open<Stored>(packs, details)).map(ticket),
    ...(await open<StoredJava>(java, javaDetails + ',facts')).map(javaTicket)].sort(byAge);
  const reports = [];
  const releases = [];
  for (const lane of [packs, java]) {
    const kind = lane === java ? { kind: 'JAVA' } : {};
    const filed = await db.prepare(`SELECT r.ref,r.submission,s.mod,s.version,s.sha256,r.reason,r.created
      FROM ${lane.reports} r JOIN ${lane.table} s ON r.submission=s.ref
      WHERE r.closed_by IS NULL AND (s.account<>? OR ?) ORDER BY r.created,r.ref LIMIT 50`)
      .bind(user.id, admin).all<{ created: number; ref: string }>();
    reports.push(...filed.results.map(row => ({ ...row, ...kind })));
    if (!user.admin) continue;
    // At most 512 current approvals plus one earlier release per withdrawn replacement.
    const managed = await db.prepare(`SELECT ref,mod,version,sha256,state,hidden,
        visibility_id AS visibilityId,visibility_by AS changedBy,visibility_reason AS reason
      FROM ${lane.listings} s WHERE ${manageable(lane)} ORDER BY hidden DESC,mod`).all();
    releases.push(...managed.results.map(row => ({ ...row, ...kind })));
  }
  const totals = await db.prepare(`SELECT
    count(*) FILTER (WHERE state='checking') AS checking,
    count(*) FILTER (WHERE state IN ('uploading','checking','review')) AS open,
    count(*) FILTER (WHERE state='approved') AS approved,
    coalesce(sum(bytes),0) AS bytes,
    coalesce(sum(bytes) FILTER (WHERE state='approved'),0) AS activeBytes
    FROM all_submissions WHERE cleared=0`).first();
  const usage = { ...totals, maxOpen, storageLimit: privateBytes, approvalLimit: approvedBytes };
  return json({ ...result, reviews, reports: reports.sort(byAge).slice(0, 50),
    releases: user.admin ? releases : undefined, usage });
}

export async function decide(request: Request, env: Env, user: Account, ref: string) {
  const { decision, feedback, featured, sha256, tested, repairSeen } = await readObject(request);
  requireThat(decision === 'approved' || decision === 'rejected' || decision === 'changes', 400, 'Choose a decision.');
  const approval = decision === 'approved';
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256), 400, 'Expected the reviewed digest.');
  requireThat(approval ? tested === true : validText(feedback, 1024), 400,
    'Confirm the in-engine test and rights, or explain what needs changing.');
  // Check the reviewed digest, ownership, version, immutable game/type and the
  // engine's active catalogue limit in the statement that admits a new release.
  const row = await env.MOD_DB.prepare(`UPDATE submissions AS candidate
    SET state=?1,reviewer=?2,reviewed=unixepoch(),feedback=?3,featured=?4
    WHERE ref=?5 AND sha256=?6 AND (account<>?2 OR ?7) AND ${withUs} AND created>unixepoch()-${reviewWindow}
    AND (?1<>'approved' OR (state='review' AND (?8 OR ${unrepaired}) AND NOT ${conflict} AND
      (SELECT count(*) FROM submissions WHERE state='approved' AND mod<>candidate.mod)<512 AND
      (SELECT coalesce(sum(bytes),0) FROM all_submissions WHERE state='approved' AND mod<>candidate.mod)
        + candidate.bytes <= ${approvedBytes}))
    RETURNING state`).bind(decision, user.id, approval ? null : feedback, approval && featured === true ? 1 : 0,
      ref, sha256, Number(user.admin), Number(repairSeen === true)).first();
  requireThat(row, 409, 'Review unavailable. Refresh and check the owner, version and catalogue capacity.');
  return json(row);
}

// A report carries a digest and nothing else, so find out which kind it names.
async function released(env: Env, sha256: string) {
  for (const lane of [packs, java]) {
    const build = lane === java ? ",'JAVA' AS kind,build_sha256 AS buildSha256" : '';
    const row = await env.MOD_DB.prepare(`SELECT ref,mod,version,sha256,state${build} FROM ${lane.table}
      WHERE ${matches(lane, '?1')} AND state IN ('approved','superseded')`).bind(sha256).first<{ ref: string }>();
    if (row) return { lane, row };
  }
}

export async function report(request: Request, env: Env, user: Account) {
  const { sha256, reason } = await readObject(request);
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) && validText(reason, 1024),
    400, 'Choose a release and describe the issue.');
  const lane = (await released(env, sha256))?.lane ?? packs;
  const row = await env.MOD_DB.prepare(`INSERT INTO ${lane.reports} (ref,submission,reporter,reason)
    SELECT ?1,ref,?2,?3 FROM ${lane.table} WHERE ${matches(lane, '?4')} AND state IN ('approved','superseded')
      AND (SELECT count(*) FROM all_reports WHERE reporter=?2 AND created>unixepoch()-86400)<5
      AND (SELECT count(*) FROM all_reports WHERE closed_by IS NULL)<256 LIMIT 1
    ON CONFLICT DO NOTHING RETURNING ref`)
    .bind(crypto.randomUUID(), user.id, reason, sha256).first();
  requireThat(row, 409, 'Already reported, unavailable or at the report limit. Contact the maintainers for urgent issues.');
  return json(row, 201);
}

export async function dismiss(env: Env, user: Account, ref: string, lane = packs) {
  const row = await env.MOD_DB.prepare(`UPDATE ${lane.reports} SET closed_by=?1 WHERE ref=?2 AND closed_by IS NULL
    AND submission IN (SELECT ref FROM ${lane.table} WHERE account<>?1 OR ?3) RETURNING ref`)
    .bind(user.id, ref, Number(user.admin)).first();
  requireThat(row, 409, 'Report unavailable.');
  return json(row);
}

export async function visibility(request: Request, env: Env, user: Account, ref: string, lane = packs) {
  requireThat(user.admin, 403, 'Administrator access required.');
  const { sha256, hidden, visibilityId, reason } = await readObject(request);
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) && typeof hidden === 'boolean' &&
    typeof visibilityId === 'number' && Number.isSafeInteger(visibilityId) && validText(reason, 1024),
    400, 'Choose a release and explain the visibility change.');
  // A stale page must not override another admin, even after a hide/restore cycle.
  const row = await env.MOD_DB.prepare(`INSERT INTO ${lane.visibility} (mod,submission,hidden,changed_by,reason)
    SELECT mod,ref,?1,?2,?3 FROM ${lane.listings} s WHERE ref=?4 AND sha256=?5 AND ${manageable(lane)}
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
  // Drive the digest indexes from the bounded input, not the whole release history.
  const { results } = await env.MOD_DB.prepare([packs, java].map(lane => `SELECT d.value AS sha256
    FROM json_each(?1) d CROSS JOIN ${lane.listings} s WHERE ${matches(lane, 'd.value', 's.')}
    AND (s.state='withdrawn' OR (s.state IN ('approved','superseded') AND s.hidden=1))`).join(' UNION '))
    .bind(JSON.stringify(digests)).all<{ sha256: string }>();
  return json({ omitted: results.map(row => row.sha256) });
}

export async function findRelease(env: Env, sha256: string) {
  const match = await released(env, sha256);
  requireThat(match, 404, 'No approved release with that SHA-256.');
  return json(match.row);
}

export async function withdraw(request: Request, env: Env, user: Account, ref: string, lane = packs) {
  const { sha256, reason } = await readObject(request);
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) && validText(reason, 1024),
    400, 'Provide the exact digest and a reason for withdrawal.');
  const [result] = await env.MOD_DB.batch([
    env.MOD_DB.prepare(`UPDATE ${lane.table} SET state='withdrawn',withdrawn_by=?1,withdrawal=?2
      WHERE ref=?3 AND sha256=?4 AND (account<>?1 OR ?5) AND state IN ('approved','superseded')
        AND (SELECT count(*) FROM ${lane.table} WHERE state='withdrawn')<4096`)
      .bind(user.id, reason, ref, sha256, Number(user.admin)),
    env.MOD_DB.prepare(`UPDATE ${lane.reports} SET closed_by=? WHERE submission=? AND closed_by IS NULL
      AND EXISTS (SELECT 1 FROM ${lane.table} WHERE ref=? AND state='withdrawn')`).bind(user.id, ref, ref),
  ]);
  requireThat(result.meta.changes, 409, 'Withdrawal unavailable. Check the release and revocation limit.');
  return json({ state: 'withdrawn' });
}

// Both service roles get a bounded list of immutable references, then fetch
// their allowed files separately. Neither token can approve or sign a package.
export async function checks(env: Env) {
  await cleanup(env);
  const { results } = await env.MOD_DB.prepare(`SELECT ref FROM submissions
    WHERE state='checking' AND NOT ${needed} ORDER BY created,ref LIMIT ${maxOpen}`).all<{ ref: string }>();
  return json({ refs: results.map(row => row.ref), withdrawn: [], packaging: packagingOn(env) });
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
  const { sha256, passed, issue, detail, authors } = await readObject(request);
  requireThat(typeof passed === 'boolean' && typeof sha256 === 'string' && digestPattern.test(sha256),
    400, 'Expected an SDK result and pack digest.');
  const code = typeof issue === 'string' && Object.hasOwn(packIssues, issue) ? issue : 'pack';
  const moved = 'The candidate changed or was already checked.';
  if (!passed && code !== 'unsafe' && packagingOn(env)) {
    requireThat(await setAside(env, packs, ref, [sha256], code, detail), 409, moved);
    return json({ state: 'packaging' });
  }
  const wrong = passed && await misnamed(env, packs, ref, authors);
  if (wrong) {
    requireThat(await setAside(env, packs, ref, [sha256], 'identity', wrong), 409, moved);
    return json({ state: 'packaging' });
  }
  const row = await env.MOD_DB.prepare(`UPDATE submissions SET state=?, feedback=?
    WHERE ref=? AND sha256=? AND state='checking' AND NOT ${needed} AND created>unixepoch()-${reviewWindow} RETURNING state`)
    .bind(passed ? 'review' : 'invalid', passed ? null : packIssues[code], ref, sha256).first();
  requireThat(row, 409, moved);
  return json(row);
}
