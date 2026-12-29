import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APK = 'OpenGGF-android-beta.apk';
const release = (tag: string, ...names: string[]) => ({
  tag_name: tag, html_url: tag, prerelease: false, published_at: '', body: '',
  assets: names.map((name) => ({ name, browser_download_url: `${tag}/${name}` })),
});
const old = release('v1', 'OpenGGF-windows.zip', APK);
const fresh = [release('v2', 'OpenGGF-windows.zip'), old];
const complete = [release('v2', 'OpenGGF-windows.zip', APK), old];

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the script in a clone of a throwaway repository. `answers[i]` is GitHub's i-th reply (the last repeats);
    null is an outage. `during` runs before a reply, in a second clone. */
async function run(args: string[], answers: (object[] | null)[], during?: (call: number, other: string) => void) {
  dir = mkdtempSync(join(tmpdir(), 'refresh-'));
  const [remote, work, other] = ['remote', 'work', 'other'].map((name) => join(dir, name));
  const git = (cwd: string, ...rest: string[]) => execFileSync('git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...rest], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git(dir, 'init', '--quiet', '--bare', '-b', 'master', remote);
  git(dir, 'clone', '--quiet', remote, work);
  mkdirSync(join(work, 'src/data'), { recursive: true });
  for (const name of ['refresh-releases.sh', 'refresh-cache.mjs']) cpSync(`scripts/${name}`, join(work, 'scripts', name));
  writeFileSync(join(work, 'src/data/releases.cache.json'), '[]\n');
  git(work, 'checkout', '--quiet', '-B', 'master');
  git(work, 'add', '.'); git(work, 'commit', '--quiet', '-m', 'start'); git(work, 'push', '--quiet', 'origin', 'master');
  git(dir, 'clone', '--quiet', remote, other);

  let calls = 0;
  const server = createServer((_, res) => {
    during?.(calls, other);
    const body = answers[Math.min(calls++, answers.length - 1)];
    res.writeHead(body ? 200 : 503).end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const child = spawn('bash', ['scripts/refresh-releases.sh', ...args], { cwd: work, env: { ...process.env, CI: '1',
    RELEASES_API: `http://127.0.0.1:${(server.address() as any).port}/`, TRIES: '6', PAUSE: '0', RETRY_PAUSE: '0',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
  const status = await new Promise((done) => child.on('close', done));
  server.close();
  const cache = JSON.parse(git(remote, 'show', 'master:src/data/releases.cache.json'));
  return { status, calls, newest: cache[0] && [cache[0].tag, ...cache[0].assets.map((a: any) => a.name)],
    log: git(remote, 'log', '--format=%s', 'master').trim().split('\n') };
}
const REFRESH = 'chore: refresh releases cache';

describe('refresh-releases.sh', () => {
  it('waits for an Android app uploaded after the release', async () => {
    // GitHub first still lists the old release, which has an APK of its own.
    const r = await run(['--wait'], [[old], fresh, fresh, fresh, complete]);
    expect(r).toMatchObject({ status: 0, calls: 5, newest: ['v2', 'OpenGGF-windows.zip', APK], log: [REFRESH, REFRESH, REFRESH, 'start'] });
  });
  it('puts the release up straight away, and fails if the app never comes', async () => {
    const r = await run(['--wait'], [fresh]);
    expect(r).toMatchObject({ status: 1, calls: 6, newest: ['v2', 'OpenGGF-windows.zip'], log: [REFRESH, 'start'] });
  });
  it('checks once without --wait', async () => {
    expect(await run([], [fresh])).toMatchObject({ status: 0, calls: 1, log: [REFRESH, 'start'] });
  });
  it('survives a GitHub outage and a news post pushed at the same moment', async () => {
    const r = await run([], [null, complete], (call, other) => {
      if (call !== 1) return;
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'news'], { cwd: other });
      execFileSync('git', ['push', '--quiet', 'origin', 'master'], { cwd: other, stdio: 'ignore' });
    });
    expect(r).toMatchObject({ status: 0, calls: 3, newest: ['v2', 'OpenGGF-windows.zip', APK], log: [REFRESH, 'news', 'start'] });
  });
});
