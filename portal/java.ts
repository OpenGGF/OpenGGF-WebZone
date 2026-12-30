import { javaIssues as issues } from './check-feedback';
import type { Account } from './auth';
import { digestPattern, validText } from '../src/lib/mod-submission';
import { javaProblem, validFacts, type JavaReview, type JavaSubmission } from '../src/lib/java-submission';
import { json, PortalError, readObject, requireThat, type Env } from './http';
import { java, openFiles } from './lanes';
import { misnamed, needed, openPackaging, packagingOn, setAside, unrepaired, withUs } from './packaging';
import { approvedBytes, cleanup, full, maxOpen, reviewWindow, room, tidyNames, versionKey } from './submissions';

export const javaDetails = `ref, created, mod, version, games, 'JAVA' AS kind, notes, licence, provenance, repository,
  files, state, coalesce(withdrawal,feedback) AS feedback, reviewed, build_sha256 AS buildSha256`;
export type StoredJava = Omit<JavaReview, 'files' | 'games' | 'facts' | 'packaging'> &
  { files: string; games: string; facts?: string | null; packaging?: string | null };
export function javaTicket({ facts, ...row }: StoredJava) {
  return { ...row, ...openFiles(row.files), games: JSON.parse(row.games) as string[],
    ...(facts === undefined ? {} : { facts: facts && JSON.parse(facts) }), ...openPackaging(row) };
}

// An ID belongs to one account and one kind of mod. Our build and the
// submitted JAR both count as used files.
const conflict = `(EXISTS (
  SELECT 1 FROM java_submissions prior WHERE prior.state IN ('approved','superseded','withdrawn')
    AND (candidate.sha256 IN (prior.sha256, prior.build_sha256) OR
      (prior.mod = candidate.mod AND (prior.account <> candidate.account OR prior.version_key >= candidate.version_key)))
) OR EXISTS (
  SELECT 1 FROM submissions prior WHERE prior.state IN ('approved','superseded','withdrawn')
    AND (prior.mod = candidate.mod OR prior.sha256 = candidate.sha256)
))`;

// A mistyped build digest must not claim another release: reports, hides and
// withdrawals find a mod by it.
const used = (digest: string) => `(EXISTS (SELECT 1 FROM java_submissions prior
  WHERE prior.state IN ('approved','superseded','withdrawn') AND ${digest} IN (prior.sha256, prior.build_sha256)
) OR EXISTS (SELECT 1 FROM submissions prior
  WHERE prior.state IN ('approved','superseded','withdrawn') AND prior.sha256=${digest}))`;

export async function reserveJava(request: Request, env: Env, user: Account) {
  requireThat(env.PUBLIC_MOD_JAVA_ENABLED === 'true', 403, 'Java mods aren’t open for submission yet.');
  const body = await readObject(request);
  requireThat(body.rights === true, 400, 'Confirm you have permission to share this release.');
  const data = { ...tidyNames(body, env), repository: body.repository || null } as unknown as JavaSubmission;
  const error = javaProblem(data);
  if (error) throw new PortalError(400, error);
  const { mod, version, notes, licence, provenance, repository } = data;
  const games = JSON.stringify([...data.games].sort());
  requireThat(data.files[0] || packagingOn(env), 400, 'Add the JAR you built.');
  const files = data.files.map((file, i) => file && { size: file.size, sha256: file.sha256, ...(i === 1 && data.authors && { authors: data.authors }) });
  const source = files[1]!;
  // Without a JAR the source stands for the submission, and its upload comes first.
  const jar = files[0] ?? source;
  const key = versionKey(version);
  const db = env.MOD_DB;
  const taken = await db.prepare(`SELECT 1 FROM (SELECT ? AS account, ? AS mod, ? AS version_key, ? AS sha256) AS candidate
    WHERE ${conflict}`).bind(user.id, mod, key, jar.sha256).first();
  requireThat(!taken, 409, 'Use a new ID, or a higher version of your own Java mod.');
  const ref = crypto.randomUUID();
  const row = await db.prepare(`INSERT INTO java_submissions
    (ref,account,login,mod,version,version_key,games,sha256,source_sha256,files,bytes,notes,licence,provenance,repository,step)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16 WHERE ${room('?11')}
    ON CONFLICT DO NOTHING RETURNING ref`)
    .bind(ref, user.id, user.login, mod, version, key, games, jar.sha256, source.sha256, JSON.stringify(files),
      files.reduce((n, file) => n + (file?.size ?? 0), 0), notes, licence, provenance, repository, Number(!files[0])).first();
  requireThat(row, 429, full);
  return json(row, 201);
}

export async function decideJava(request: Request, env: Env, user: Account, ref: string) {
  const { decision, feedback, sha256, sourceSha256, sourceRead, buildTested, buildSha256, rights, repairSeen } = await readObject(request);
  requireThat(decision === 'approved' || decision === 'rejected' || decision === 'changes', 400, 'Choose a decision.');
  const approval = decision === 'approved';
  requireThat(typeof sha256 === 'string' && digestPattern.test(sha256) &&
    typeof sourceSha256 === 'string' && digestPattern.test(sourceSha256), 400, 'Expected the reviewed digests.');
  if (approval) {
    requireThat(sourceRead === true && buildTested === true && rights === true &&
      typeof buildSha256 === 'string' && digestPattern.test(buildSha256), 400,
      'Confirm that you read the source, tested our own build from it and checked the rights. Add the SHA-256 of our build.');
  } else requireThat(validText(feedback, 1024), 400, 'Explain what needs changing.');
  const row = await env.MOD_DB.prepare(`UPDATE java_submissions AS candidate
    SET state=?1,reviewer=?2,reviewed=unixepoch(),feedback=?3,source_read=?4,build_tested=?4,build_sha256=?5
    WHERE ref=?6 AND sha256=?7 AND source_sha256=?8 AND (account<>?2 OR ?9) AND ${withUs} AND created>unixepoch()-${reviewWindow}
    AND (?1<>'approved' OR (state='review' AND (?10 OR ${unrepaired}) AND NOT ${conflict} AND NOT ${used('?5')} AND
      (SELECT count(*) FROM java_submissions WHERE state='approved' AND mod<>candidate.mod)<512 AND
      (SELECT coalesce(sum(bytes),0) FROM all_submissions WHERE state='approved' AND mod<>candidate.mod)
        + candidate.bytes <= ${approvedBytes}))
    RETURNING state`).bind(decision, user.id, approval ? null : feedback as string, Number(approval),
      approval ? buildSha256 as string : null, ref, sha256, sourceSha256, Number(user.admin), Number(repairSeen === true)).first();
  requireThat(row, 409, 'Review unavailable. Refresh and check the owner, version, build SHA-256 and storage.');
  return json(row);
}

// The checker's queue. Old checkers never ask for it and data packs never appear in it.
export async function javaChecks(env: Env) {
  await cleanup(env, java);
  const { results } = await env.MOD_DB.prepare(`SELECT ref FROM java_submissions
    WHERE state='checking' AND NOT ${needed} ORDER BY created,ref LIMIT ${maxOpen}`).all<{ ref: string }>();
  return json({ refs: results.map(row => row.ref), packaging: packagingOn(env) });
}

export async function javaChecked(request: Request, env: Env, ref: string) {
  const { sha256, sourceSha256, passed, issue, facts, detail, authors } = await readObject(request);
  requireThat(typeof passed === 'boolean' && typeof sha256 === 'string' && digestPattern.test(sha256) &&
    typeof sourceSha256 === 'string' && digestPattern.test(sourceSha256) &&
    (passed ? validFacts(facts) : typeof issue === 'string' && Object.hasOwn(issues, issue)),
    400, 'Expected a check result with both digests.');
  const moved = 'The candidate changed or was already checked.';
  if (!passed && issue !== 'unsafe' && packagingOn(env)) {
    const kept = await setAside(env, java, ref, [sha256, sourceSha256], issue as string, detail);
    requireThat(kept, 409, moved);
    return json({ state: 'packaging' });
  }
  const wrong = passed && await misnamed(env, java, ref, authors);
  if (wrong) {
    requireThat(await setAside(env, java, ref, [sha256, sourceSha256], 'identity', wrong), 409, moved);
    return json({ state: 'packaging' });
  }
  const row = await env.MOD_DB.prepare(`UPDATE java_submissions SET state=?, feedback=?, facts=?
    WHERE ref=? AND sha256=? AND source_sha256=? AND state='checking' AND NOT ${needed} AND created>unixepoch()-${reviewWindow} RETURNING state`)
    .bind(passed ? 'review' : 'invalid', passed ? null : issues[issue as string],
      passed ? JSON.stringify(facts) : null, ref, sha256, sourceSha256).first();
  requireThat(row, 409, moved);
  return json(row);
}

export async function javaCandidate(env: Env, ref: string, state: 'checking' | 'approved') {
  const row = await env.MOD_DB.prepare(`SELECT ${javaDetails} FROM java_listings
    WHERE ref=? AND state=? AND (state<>'approved' OR hidden=0)`).bind(ref, state).first<StoredJava>();
  requireThat(row, 404, 'Release no longer available.');
  return json(javaTicket(row));
}

// Approved Java mods for the build step. This is never part of the data-pack
// export, and nothing here publishes or signs a build.
export async function javaSnapshot(env: Env) {
  const { results } = await env.MOD_DB.prepare(`SELECT state,ref,mod,version,sha256,build_sha256 AS buildSha256 FROM java_listings
    WHERE (state='approved' AND hidden=0) OR state='withdrawn' ORDER BY mod,version_key`)
    .all<{ state: string; ref: string; mod: string; version: string; sha256: string; buildSha256: string }>();
  return json({
    refs: results.filter(row => row.state === 'approved').map(row => row.ref),
    withdrawn: results.filter(row => row.state === 'withdrawn')
      .map(({ mod, version, sha256, buildSha256 }) => ({ mod, version, sha256, buildSha256 })),
  });
}
