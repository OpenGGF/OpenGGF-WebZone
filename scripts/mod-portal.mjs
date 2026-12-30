// Private, one-shot operator for the submission queue. Run with a trusted
// extracted creator kit. Never give this process a catalogue signing key.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetName, digestPattern, problem } from '../src/lib/mod-submission.ts';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function client(origin, token) {
  check(origin && new URL(origin).origin === origin && origin.startsWith('https://') && token?.length >= 32,
    'Set MOD_PORTAL_ORIGIN to the exact HTTPS origin and supply the token for this command.');
  return async (path, data, limit = 384 * 1024) => {
    const response = await fetch(origin + '/api/mods/' + path, {
      method: data ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(120000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
    });
    check(response.status === 200 && response.body, 'Portal request failed (' + response.status + ').');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      check(size <= limit, 'Portal response exceeds its byte limit.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  };
}

// The parser gets no token, home, network client or other files. A crash,
// timeout or full disk leaves the submission waiting for another pass.
const tools = fileURLToPath(new URL('./java/', import.meta.url));
export function readApart(dir, ...args) {
  const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + tools, '--allow-fs-read=' + dir,
    '--max-old-space-size=512', join(tools, 'inspect-child.mjs'), ...args],
  { cwd: dir, env: {}, timeout: 180000, killSignal: 'SIGKILL', maxBuffer: 65536, encoding: 'utf8' });
  check(!result.error && result.status === 0, 'The mod reader did not finish. Check Node and available resources.');
  return JSON.parse(result.stdout);
}

async function stage(api, ref, dir, exporting) {
  check(typeof ref === 'string' && /^[0-9a-f-]{36}$/.test(ref), 'Invalid reference.');
  const row = JSON.parse(await api('candidates/' + ref));
  check(row.ref === ref && row.state === (exporting ? 'approved' : 'checking') && !problem(row),
    'Candidate is unavailable.');
  const { mod, version, baseGame, kind, notes, licence, provenance, files } = row;
  const sha256 = files[0].sha256;
  const added = new Date((row.reviewed ?? row.created) * 1000).toISOString().slice(0, 10);
  const listing = { version, baseGame, kind, notes, licence, provenance, sha256, added, featured: row.featured === 1 };
  const folder = join(dir, 'listings', mod);
  await mkdir(folder);
  await writeFile(join(folder, 'listing.json'), JSON.stringify(listing), { flag: 'wx' });
  for (const [i, asset] of files.entries()) {
    const bytes = await api('files/' + ref + '/' + i, null, asset.size);
    check(bytes.length === asset.size && createHash('sha256').update(bytes).digest('hex') === asset.sha256,
      'Upload changed in transit.');
    const target = i ? join(folder, assetName(i)) : join(dir, 'input', sha256 + '.jar');
    await writeFile(target, bytes, { flag: 'wx' });
  }
  return sha256;
}

function validate(kit, dir, count, packaging = false) {
  // Use the kit's catalogue inspector. Never run the submitted JAR, extract
  // user paths or pass operator secrets to Java. The diagnostic can quote the
  // pack, so it only goes to reviewers, as short plain text.
  const result = spawnSync('/bin/sh', [join(kit, 'ggfmod'), 'catalogue', 'check',
    '--input', join(dir, 'input'), '--listings', join(dir, 'listings'),
    '--revoke-file', join(dir, 'withdrawn.txt')], {
    cwd: dir, timeout: count > 1 ? 900000 : 120000, maxBuffer: 65536, encoding: 'utf8',
    env: { PATH: process.env.PATH, JAVA_HOME: process.env.JAVA_HOME, TMPDIR: tmpdir(),
      JAVA_TOOL_OPTIONS: '-Xmx768m -Djava.io.tmpdir="' + tmpdir() + '"' },
  });
  if (!result.error && result.status === 0 &&
      result.stdout.trim() === 'Checked ' + count + ' submissions without signing') return { passed: true };
  // The SDK also prints CATALOGUE_REJECTED for I/O failures. Only known
  // submission diagnostics may retire a candidate and release its files.
  if (!result.error && result.status === 1) {
    const verdict = issue => ({ passed: false, issue, detail: text.slice(0, 600) });
    const text = result.stdout.match(/^ERROR (?:CLI_INPUT_INVALID|CATALOGUE_REJECTED) (.+)/)?.[1]
      ?.replace(/^Catalogue package failed validation: /, '') ?? '';
    if (/^Review game or pack kind does not match /.test(text)) return verdict('type');
    if (/^(Unexpected listing folder |Missing listing for |Review digest or version does not match )/.test(text))
      return verdict('identity');
    if (/^(PNG |Unsupported PNG |Input is (not|too short to be) a PNG|Only 8-bit PNGs|Interlaced PNGs)/.test(text)
        || /^(Invalid screenshot size|Expected a screenshot )/.test(text))
      return verdict('images');
    if (/^(Duplicate entry name: |Case-folding entry collision: |Jar (entry|declared bytes) |Invalid mod entry name: )/.test(text)
        || /^(zip END header not found|invalid (CEN|LOC) header)/.test(text)) return verdict(packaging ? 'unsafe' : 'pack');
    if (/^(Invalid catalogue package: |Unexpected catalogue package entry |Incompatible engine API )/.test(text)
        || /^(Expected plain text in |Missing (mod|audio) asset: )/.test(text)
        || /^(Catalogue (packs|reskins|music|campaigns) |Expected (a music pack|a standalone editor campaign|exported levels) )/.test(text)
        // stb_vorbis_open_memory format errors only. Memory (3), file (6)
        // and unknown failures must never send an upload to cleanup.
        || /^Unable to open OGG\/Vorbis stream: (4|5|10|20|21|3[0-6]|38)$/.test(text)
        || text === 'Loop metadata exceeds decoded source frames'
        || /^(Unknown stock art key |Invalid baked sheet: |Unsupported audio asset extension)/.test(text)
        || /^(WAV |Truncated WAV |Unsupported WAV |Missing WAV |Not a (little-endian RIFF|WAVE) file)/.test(text)
        || /^(Only integer PCM WAV |RIFF size does not match |(Duplicate|No) (fmt|data) chunk|fmt chunk too small)/.test(text)
        || /^(OGG (asset|stream|compressed|sample count|decoded size|decoder) |Decoded (PCM|audio) exceeds )/.test(text))
      return verdict('pack');
  }
  throw new Error('The SDK did not finish a catalogue check. Check Java, the kit and available resources.');
}

async function initialise(dir, withdrawn) {
  await mkdir(join(dir, 'input'));
  await mkdir(join(dir, 'listings'));
  await writeFile(join(dir, 'withdrawn.txt'), withdrawn.map(digest => digest + '\n').join(''), { flag: 'wx' });
}

export async function run(command, kitPath, out, env = process.env) {
  const exporting = command === 'export';
  check((exporting || command === 'check') && kitPath && exporting === Boolean(out),
    'Usage: node scripts/mod-portal.mjs check <kit> | export <kit> <new-directory>');
  const kit = resolve(kitPath);
  const api = client(env.MOD_PORTAL_ORIGIN, exporting ? env.MOD_EXPORT_TOKEN : env.MOD_VALIDATOR_TOKEN);
  const plan = JSON.parse(await (exporting ? api('export') : api('checks', {})));
  const { refs, withdrawn } = plan;
  check(Array.isArray(refs) && refs.length <= (exporting ? 512 : 64) && Array.isArray(withdrawn) &&
    withdrawn.length <= 4096 && withdrawn.every(s => typeof s === 'string' && digestPattern.test(s)),
    'Invalid queue response.');
  if (exporting) {
    // Publish only complete input sets, without overwriting an earlier export.
    const target = resolve(out);
    const dir = await mkdtemp(target + '.partial-');
    try {
      await initialise(dir, withdrawn);
      for (const ref of refs) await stage(api, ref, dir, true);
      check(validate(kit, dir, refs.length).passed, 'The SDK rejected the combined catalogue.');
      check(JSON.stringify(JSON.parse(await api('export'))) === JSON.stringify(plan),
        'Approvals or withdrawals changed during export. Start again.');
      await mkdir(target, { mode: 0o700 });
      await rename(dir, target);
      console.log('Checked %d approved packs and %d withdrawals. Private signing inputs only.', refs.length, withdrawn.length);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
    return;
  }
  let failures = 0;
  for (const ref of refs) {
    const dir = await mkdtemp(join(tmpdir(), 'openggf-check-'));
    try {
      await initialise(dir, []);
      const sha256 = await stage(api, ref, dir, false);
      const result = validate(kit, dir, 1, plan.packaging === true);
      if (!plan.packaging) delete result.detail; // An older portal has nowhere to keep it.
      // The portal compares these with the display name.
      else if (result.passed) Object.assign(result, readApart(dir, join(dir, 'input', sha256 + '.jar'), '-', 'authors'));
      await api('checks/' + ref, { sha256, ...result });
      console.log('%s %s', ref, result.passed ? 'ready for review' : 'failed SDK validation');
    } catch (error) {
      failures++;
      console.error('Check incomplete. %s', error.message);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  check(!failures, failures + ' checks incomplete. Retry after correcting the error.');
}

if (import.meta.main) await run(...process.argv.slice(2));
