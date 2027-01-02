// Repairs the packaging of one submission that failed its check, and writes
// the copy and a report to a new folder. It never touches the original, never
// runs anything from a submission, and has no network client or token.
//
//   node scripts/mod-repair.mjs <kit> <jdk-25> <repair-child bundle> <listing.json> <upload> <new-output-directory> [fixes.json]
//
// src/lib/mod-repair.ts has the rules. Bundle it for a host without this checkout:
//   npx rolldown scripts/java/repair-child.mjs -p node -f esm --transform.define __SONIC_CD_OUT__:true -o repair-child.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { collect, convertArt, java, pin, sandbox, save } from './java-mod-build.mjs';
import { readArchive } from './java/archive.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function repairFolder(kitPath, jdkPath, child, listingPath, upload, outPath, fixesPath) {
  check(!Object.keys(process.env).some(k => /^MOD_.*TOKEN$|SIGNING/.test(k)), 'Run a repair without tokens or signing keys.');
  const [kit, jdk] = [realpathSync(kitPath), realpathSync(jdkPath)];
  for (const name of ['engine.jar', 'sdk.jar']) check(hash(readFileSync(join(kit, name))) === pin[name], 'The kit does not match its pin.');
  const { ref, mod, version, kind, authors, notes, games, baseGame } = JSON.parse(readFileSync(listingPath, 'utf8'));
  // Mods that don't say get the version of the kit that builds them.
  const [, major, minor] = pin.tag.match(/^v(\d+)\.(\d+)\./).map(Number);
  const job = { row: { mod, version, kind, authors, notes, games, baseGame }, api: `>=${major}.${minor}.0 <${major}.${minor + 1}.0`,
    fixes: fixesPath ? JSON.parse(readFileSync(fixesPath, 'utf8')) : {} };
  const work = mkdtempSync(join(tmpdir(), 'openggf-repair-'));
  const dir = (...parts) => join(work, ...parts);
  const run = (mounts, command) => {
    const result = spawnSync('prlimit', sandbox(jdk, kit, mounts, command), { env: { PATH: '/usr/bin:/bin' }, cwd: '/',
      timeout: 180000, killSignal: 'SIGKILL', maxBuffer: 1024 ** 2, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: !result.error && result.status === 0, log: ((result.stdout ?? '') + (result.stderr ?? '')).replace(/[^\x20-\x7e\n]/g, '?').slice(0, 4096) };
  };
  try {
    for (const name of ['read', 'out', 'art', 'jar']) mkdirSync(dir(name));
    writeFileSync(dir('read/job.json'), JSON.stringify(job));
    const { ok, log } = run([['read', realpathSync(process.execPath), '/node'], ['read', realpathSync(child), '/child.mjs'], ['read', dir('read'), '/read'],
      ['read', realpathSync(upload), '/upload'], ['write', dir('out'), '/out']], ['/node', '--max-old-space-size=1024', '/child.mjs', '/read/job.json', '/upload', '/out']);
    check(ok, 'The repair did not finish. ' + log);
    const files = new Map(collect(dir('out')));
    const { art, ...report } = JSON.parse(files.get('report.json').toString('utf8'));
    let fixed = files.get('fixed.zip');
    if (fixed && report.convert) {
      // Pictures as the creator kit's starter keeps them. The kit makes the pack from those the manifest names.
      const pack = readArchive(fixed, 'jar').files.map(file => [file.name, file.read().data]);
      const prefix = 'src/main/mod/';
      const pictures = pack.filter(([name]) => name.startsWith(prefix)).map(([name, data]) => [name.slice(prefix.length), data]);
      save(dir('src/mod'), pictures);
      const problems = [];
      const used = pictures.filter(([name]) => art.some(each => each.toLowerCase() === 'art/' + name.replace(/(-sheet\.yaml|\.png)$/, '.ggfs').toLowerCase()));
      const content = new Map(pack.filter(([name]) => !name.startsWith(prefix)));
      convertArt(new Map(used), new Set(art), new Set(content.keys()), (name, out, command) => {
        const step = run([['read', dir('src'), '/src'], ['write', dir('art'), '/art']], command);
        if (!step.ok) problems.push('Couldn’t convert ' + name + ': ' + step.log.slice(0, 200));
      });
      for (const [name, data] of collect(dir('art'))) content.set(name, data);
      if (!problems.length) problems.push(...art.filter(name => !content.has(name)).slice(0, 3).map(name => 'A picture is missing: ' + name.slice(0, 200)));
      save(dir('content'), content);
      const packed = problems.length ? undefined : run([['read', dir('content'), '/content'], ['write', dir('jar'), '/jar']],
        java('768m', 'GgfModCli', 'package', '--input', '/content', '--out', '/jar/built.jar'));
      if (packed && !packed.ok) problems.push('The kit couldn’t make the pack: ' + packed.log.slice(0, 200));
      fixed = problems.length ? undefined : readFileSync(dir('jar/built.jar'));
      report.stuck.push(...problems.map(each => each.replace(/\s+/g, ' ')));
    }
    const out = resolve(outPath);
    mkdirSync(out);
    const result = { format: 1, ref, replaces: hash(readFileSync(upload)), ...report,
      ...(fixed && { file: { size: fixed.length, sha256: hash(fixed) } }) };
    // The copy comes first, so a report always has its copy.
    if (fixed) writeFileSync(join(out, 'fixed.zip'), fixed, { flag: 'wx' });
    writeFileSync(join(out, 'repair.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    return result;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  check(args.length === 6 || args.length === 7, 'See the usage at the top of scripts/mod-repair.mjs.');
  const { file, changes, stuck } = repairFolder(...args);
  console.log('%s', file ? changes.length + ' changes' : 'A person has to look: ' + stuck.length + ' problems');
}
