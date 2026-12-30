// Private operator for Java mod submissions. `check` lists facts for reviewers.
// `export` saves approved mods and their source for the build step. Neither
// starts Java, and neither signs or publishes anything.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesListing } from './java/inspect.mjs';
import { client } from './mod-portal.mjs';
import { javaAssetName, javaProblem, validFacts, validJavaHeader } from '../src/lib/java-submission.ts';
import { digestPattern } from '../src/lib/mod-submission.ts';

const tools = fileURLToPath(new URL('./java/', import.meta.url));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function stage(api, ref, state, save) {
  check(typeof ref === 'string' && /^[0-9a-f-]{36}$/.test(ref), 'Invalid reference.');
  const row = JSON.parse(await api('java/candidates/' + ref));
  check(row.ref === ref && row.state === state && row.kind === 'JAVA' && !javaProblem(row), 'Candidate is unavailable.');
  for (const [i, asset] of row.files.entries()) {
    if (!asset) continue; // A creator can send just their project.
    const bytes = await api('java/files/' + ref + '/' + i, null, asset.size);
    check(bytes.length === asset.size && createHash('sha256').update(bytes).digest('hex') === asset.sha256 &&
      validJavaHeader(new Uint8Array(bytes.subarray(0, 24)).buffer, i), 'Upload changed in transit.');
    await save(row, i, bytes);
  }
  return row;
}

// The parser gets no token, home, network client or other files. A crash,
// timeout or full disk leaves the submission waiting for another pass.
export function inspectFiles(dir, lenient = false) {
  const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + tools, '--allow-fs-read=' + dir,
    '--max-old-space-size=512', join(tools, 'inspect-child.mjs'), join(dir, 'mod.jar'), join(dir, 'source.zip'), ...(lenient ? ['lenient'] : [])],
  { cwd: dir, env: {}, timeout: 180000, killSignal: 'SIGKILL', maxBuffer: 65536, encoding: 'utf8' });
  check(!result.error && result.status === 0, 'The Java mod reader did not finish. Check Node and available resources.');
  return JSON.parse(result.stdout);
}

async function checkAll(env) {
  const api = client(env.MOD_PORTAL_ORIGIN, env.MOD_VALIDATOR_TOKEN);
  const { refs, packaging } = JSON.parse(await api('java/checks', {}));
  check(Array.isArray(refs) && refs.length <= 64, 'Invalid queue response.');
  let failures = 0;
  for (const ref of refs) {
    const dir = await mkdtemp(join(tmpdir(), 'openggf-java-'));
    try {
      // Screenshots are checked as they arrive and never use workspace.
      const row = await stage(api, ref, 'checking', async (_, i, bytes) => {
        if (i < 2) await writeFile(join(dir, javaAssetName(i)), bytes, { flag: 'wx' });
      });
      // Accepted without a JAR, so don't ask for one now, even if packaging has been switched off since.
      const result = inspectFiles(dir, packaging === true || !row.files[0]);
      // A server that repairs packaging itself wants to know what to repair.
      const issue = packaging && result.unsafe ? 'unsafe' : result.issue ?? (matchesListing(row, result.identity) ? undefined : 'identity');
      check(issue || validFacts(result.facts), 'The reader returned an unexpected report.');
      await api('java/checks/' + ref, { sha256: (row.files[0] ?? row.files[1]).sha256, sourceSha256: row.files[1].sha256,
        ...(issue ? { passed: false, issue, ...(packaging && { detail: result.detail ?? 'The listing says something else: ' +
          [row.mod, row.version, ...row.games].join(' ') + '. The manifest says ' + Object.values(result.identity).join(' ') }) } : { passed: true, facts: result.facts }) });
      console.log('%s %s', ref, issue ? 'returned: ' + issue : 'ready for review');
    } catch (error) {
      failures++;
      console.error('Java check incomplete. %s', error.message);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  check(!failures, failures + ' Java checks incomplete. Retry after correcting the error.');
}

async function exportAll(out, env) {
  const api = client(env.MOD_PORTAL_ORIGIN, env.MOD_JAVA_EXPORT_TOKEN);
  // Room for 512 approvals and all 4,096 withdrawals.
  const list = async () => JSON.parse(await api('java/export', null, 2 * 1024 ** 2));
  const plan = await list();
  const { refs, withdrawn } = plan;
  check(Array.isArray(refs) && refs.length <= 512 && Array.isArray(withdrawn) && withdrawn.length <= 4096 &&
    withdrawn.every(w => w && digestPattern.test(w.sha256) && digestPattern.test(w.buildSha256)), 'Invalid export response.');
  const target = resolve(out);
  const dir = await mkdtemp(target + '.partial-');
  try {
    await writeFile(join(dir, 'withdrawn.json'), JSON.stringify(withdrawn, null, 2) + '\n', { flag: 'wx' });
    for (const ref of refs) {
      const row = await stage(api, ref, 'approved', async (row, i, bytes) => {
        // The ID passed the same pattern as a folder name, so it can't leave this directory.
        const folder = join(dir, row.mod);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, i ? javaAssetName(i) : 'submitted.jar'), bytes, { flag: 'wx' });
      });
      check(digestPattern.test(row.buildSha256), 'Approval is missing the tested build.');
      const { mod, version, games, notes, licence, provenance, repository, reviewed, buildSha256 } = row;
      await writeFile(join(dir, mod, 'submission.json'), JSON.stringify({ format: 1, ref, mod, version, games, notes, licence,
        provenance, repository, reviewed, submittedSha256: row.files[0]?.sha256 ?? null, sourceSha256: row.files[1].sha256,
        testedBuildSha256: buildSha256 }, null, 2) + '\n', { flag: 'wx' });
    }
    check(JSON.stringify(await list()) === JSON.stringify(plan),
      'Approvals or withdrawals changed during export. Start again.');
    await mkdir(target, { mode: 0o700 });
    await rename(dir, target);
    console.log('Saved %d approved Java mods and %d withdrawals. Build them with java-mod-build.mjs. Nothing was published.',
      refs.length, withdrawn.length);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function run(command, out, env = process.env) {
  check((command === 'check' && !out) || (command === 'export' && out),
    'Usage: node scripts/java-mods.mjs check | export <new-directory>');
  return command === 'check' ? checkAll(env) : exportAll(out, env);
}

if (import.meta.main) await run(...process.argv.slice(2));
