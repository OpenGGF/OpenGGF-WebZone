// Builds a submitted Java mod from its source with our own fixed steps and
// compares the result with the submitted JAR, if there is one (use - if not).
// It never publishes or signs.
//
//   node scripts/java-mod-build.mjs fetch <new-kit-directory>
//   node scripts/java-mod-build.mjs build <kit> <jdk-25> <submitted.jar or -> <source.zip> <new-output-directory>
//   node scripts/java-mod-build.mjs build-all <kit> <jdk-25> <directory from java-mods.mjs export>
//
// Only `fetch` uses the network. A submission's build files, plugins,
// annotation processors, tests and scripts are never run.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { readArchive, Rejected } from './java/archive.mjs';
import { readClass } from './java/class-file.mjs';
import { askedByClass, conversions, inspect, matchesListing, readSource } from './java/inspect.mjs';
import { readManifest } from './java/manifest.mjs';

export const pin = JSON.parse(readFileSync(new URL('./java/kit.json', import.meta.url), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export async function fetchKit(out) {
  const response = await fetch(pin.url, { signal: AbortSignal.timeout(600000) });
  check(response.ok && Number(response.headers.get('content-length')) === pin.size, 'The pinned kit is unavailable.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    check(size <= pin.size, 'The kit is larger than its pin.');
    chunks.push(chunk);
  }
  unpackKit(Buffer.concat(chunks), out);
}

export function unpackKit(bytes, out) {
  check(bytes.length === pin.size && hash(bytes) === pin.sha256, 'The kit does not match its pin.');
  const { files } = readArchive(bytes, 'kit', { entries: 65535, expanded: 1024 ** 3, entry: 256 * 1024 ** 2 });
  mkdirSync(out);
  for (const name of ['engine.jar', 'sdk.jar']) {
    const data = files.find(f => f.name === name).bytes();
    check(hash(data) === pin[name], 'The kit does not match its pin.');
    writeFileSync(join(out, name), data, { flag: 'wx' });
  }
}

// A new, empty view of the system for each step: read-only system libraries,
// JDK and kit, plus the folders named by the step. No network, home, host
// files, environment or other processes.
export function sandbox(jdk, kit, mounts, command) {
  const args = ['--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--clearenv',
    '--setenv', 'HOME', '/tmp', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'TZ', 'UTC',
    '--hostname', 'build', '--proc', '/proc', '--dev', '/dev', '--size', String(512 * 1024 ** 2), '--tmpfs', '/tmp'];
  for (const path of ['/usr/lib', '/usr/lib64', '/lib', '/lib64']) {
    if (!existsSync(path)) continue;
    if (lstatSync(path).isSymbolicLink()) args.push('--symlink', readlinkSync(path), path);
    else args.push('--ro-bind', path, path);
  }
  // Distribution packages keep the JDK's own settings under /etc.
  const conf = join(jdk, 'conf');
  if (lstatSync(conf).isSymbolicLink()) args.push('--ro-bind', realpathSync(conf), resolve(jdk, readlinkSync(conf)));
  args.push('--ro-bind', jdk, '/jdk', '--ro-bind', kit, '/kit');
  for (const [mode, from, to] of mounts) args.push(mode === 'write' ? '--bind' : '--ro-bind', from, to);
  return ['--core=0', '--cpu=600', '--fsize=' + 256 * 1024 ** 2, '--nofile=4096', '--',
    'bwrap', ...args, '--remount-ro', '/', '--chdir', '/tmp', '--', ...command];
}

const classpath = '/kit/engine.jar:/kit/sdk.jar';
export const java = (heap, main, ...args) => ['/jdk/bin/java', '-Xmx' + heap, '-XX:-UsePerfData', '-Djava.io.tmpdir=/tmp',
  '--enable-native-access=ALL-UNNAMED', '-cp', classpath, 'com.openggf.tools.modsdk.' + main, ...args];

// `conversions` picks what to make and under which name. The converters are ours. Pictures are
// in /src/mod and the result goes to /art.
export function convertArt(assets, asked, ready, run) {
  const { make, skipped } = conversions(assets, asked, ready);
  for (const { file, sheet, out } of make) run(file, out, java('768m', 'GgfModCli', 'convert', ...(sheet
    ? ['art', ...(out.endsWith('.ggfp') ? ['--playable'] : []), '--image', '/src/mod/' + file, '--sheet', '/src/mod/' + sheet]
    : ['level', '--from-export', '/src/mod/' + file]), '--out', '/art/' + out));
  return skipped;
}

export function save(folder, files) {
  mkdirSync(folder, { recursive: true });
  for (const [name, data] of files) {
    const path = join(folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { flag: 'wx' });
  }
}

// Take regular files only from a folder a build step wrote to.
export function collect(folder, prefix = '', left = { files: 16384, bytes: 256 * 1024 ** 2 }) {
  check(prefix.split('/').length <= 64, 'A build step made too many folders.');
  const files = [];
  for (const entry of readdirSync(join(folder, prefix), { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...collect(folder, name + '/', left));
    else {
      check(entry.isFile(), 'A build step left something other than a file.');
      left.bytes -= lstatSync(join(folder, name)).size;
      check(--left.files >= 0 && left.bytes >= 0, 'A build step wrote too much.');
      files.push([name, readFileSync(join(folder, name))]);
    }
  }
  return files;
}

// Some projects convert art or write files with their own scripts, which we
// never run. Take those from the creator's JAR when our build lacks them. Code
// and settings only ever come from the source.
function convertedFiles(submitted, project, have) {
  if (!submitted) return [];
  let files;
  const taken = new Set([...have.keys()].map(name => name.toLowerCase()));
  try {
    files = readArchive(submitted, 'jar').files;
    const own = files.find(f => f.name === 'META-INF/openggf-mod.yaml');
    const manifest = own && readManifest(own.read().data, 'jar');
    if (manifest?.id !== project.manifest.id || manifest.version !== project.manifest.version) return [];
    return files.filter(f => !taken.has(f.name.toLowerCase()) && !/^META-INF\/|\.(class|java)$/i.test(f.name) && f.name !== 'ggfmod.local.json')
      .map(f => [f.name, f.read()]).filter(([name, { native }]) => !native && !/\.(so|dll|dylib|jnilib|exe)$/i.test(name))
      .map(([name, { data }]) => [name, data]);
  } catch (error) {
    if (error instanceof Rejected) return [];
    throw error;
  }
}

function compare(submitted, built) {
  const digests = bytes => new Map(readArchive(bytes, 'jar').files.map(f => [f.name, hash(f.bytes())]));
  const [theirs, ours] = [digests(submitted), digests(built)];
  const part = names => ({ count: names.length, first: names.sort().slice(0, 100) });
  const both = [...theirs.keys()].filter(name => ours.has(name));
  return {
    sameFile: hash(submitted) === hash(built),
    same: both.filter(name => theirs.get(name) === ours.get(name)).length,
    different: part(both.filter(name => theirs.get(name) !== ours.get(name))),
    onlyInSubmitted: part([...theirs.keys()].filter(name => !ours.has(name))),
    onlyInOurBuild: part([...ours.keys()].filter(name => !theirs.has(name))),
  };
}

export function build(kitPath, jdkPath, jarPath, sourcePath, outPath, submission) {
  // Nothing here needs a secret, so stop if one is close by.
  check(!Object.keys(process.env).some(k => /^MOD_.*TOKEN$|SIGNING/.test(k)), 'Run the build without tokens or signing keys.');
  const [kit, jdk] = [realpathSync(kitPath), realpathSync(jdkPath)];
  for (const name of ['engine.jar', 'sdk.jar']) check(hash(readFileSync(join(kit, name))) === pin[name], 'The kit does not match its pin.');
  const sent = jarPath !== '-';
  for (const path of [...(sent ? [jarPath] : []), sourcePath]) check(statSync(path).size <= 32 * 1024 ** 2, 'Submission is too large.');
  const [submitted, source] = [sent ? readFileSync(jarPath) : null, readFileSync(sourcePath)];
  const out = resolve(outPath);
  mkdirSync(out);
  const work = mkdtempSync(join(tmpdir(), 'openggf-java-build-'));
  const report = {
    format: 1, note: 'Facts about one build. This does not say the mod is safe. Nothing was published.',
    submittedSha256: submitted && hash(submitted), sourceSha256: hash(source), kit: pin.tag, engineSha256: pin['engine.jar'],
    jdk: '', result: 'failed', steps: [],
  };
  const step = (name, mounts, command, mayFail = false) => {
    const run = spawnSync('prlimit', sandbox(jdk, kit, mounts, command), { env: { PATH: '/usr/bin:/bin' }, cwd: '/',
      timeout: 600000, killSignal: 'SIGKILL', maxBuffer: 1024 ** 2, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    // Compiler messages quote the submission. Strip anything a terminal would act on.
    const log = (run.stdout + run.stderr).replace(/[^\x20-\x7e\n]/g, '?').slice(0, 16384);
    report.steps.push({ name, status: run.error ? String(run.error.code) : run.status, log });
    check(!run.error || run.error.code === 'ENOBUFS' || run.error.code === 'ETIMEDOUT', 'The sandbox did not start. Install bwrap and prlimit.');
    if (run.error || (run.status !== 0 && !mayFail)) throw new Rejected('build', 'Failed at: ' + name);
    return run.status === 0 && log;
  };
  const dir = (...parts) => join(work, ...parts);
  // The JAR comes last, so it never stands there without its report.
  const finish = jar => {
    try {
      writeFileSync(join(out, 'build-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
      if (jar) writeFileSync(join(out, 'built.jar'), jar, { flag: 'wx' });
    } catch (error) {
      rmSync(out, { recursive: true, force: true }); // Never leave half a result.
      throw error;
    }
  };
  try {
    report.jdk = step('jdk', [], ['/jdk/bin/javac', '-J-XX:-UsePerfData', '-version']).trim();
    check(/^javac 25[.\d]*$/.test(report.jdk), 'Use a Java 25 JDK.');
    const project = readSource(source);
    report.notRun = project.scripts.slice(0, 50);
    save(dir('src/java'), project.java);
    save(dir('src/resources'), [...project.resources].filter(([name]) => name !== 'ggfmod.local.json'));
    save(dir('src/mod'), project.assets);
    writeFileSync(dir('src/files.txt'), [...project.java.keys()].sort().map(name => '"/src/java/' + name + '"\n').join(''));
    for (const name of ['classes', 'art', 'jar']) mkdirSync(dir(name));
    const src = ['read', dir('src'), '/src'];

    step('compile', [src, ['write', dir('classes'), '/classes']], ['/jdk/bin/javac', '-J-Xmx1g', '-J-XX:-UsePerfData',
      '-J-Djava.io.tmpdir=/tmp', '-encoding', 'UTF-8', '--release', '25', '-Xmaxerrs', '50', '-Xmaxwarns', '20', '-proc:none',
      '-cp', classpath, '-processorpath', classpath, '-Xplugin:OpenGGFSupported', '-d', '/classes', '@/src/files.txt']);
    step('supported API', [src, ['read', dir('classes'), '/classes']],
      java('768m', 'SupportedSourceCheckCli', '/classes', '/src/resources/META-INF/openggf-mod.yaml'));
    const classes = collect(dir('classes'));
    const asked = new Set(classes.filter(([name]) => name.endsWith('.class')).flatMap(([, data]) => askedByClass(readClass(data))));
    // One picture we can't convert may be one the mod never uses, so carry on and say so below.
    const failed = [];
    const skipped = convertArt(project.assets, asked, new Set(project.resources.keys()), (file, out, command) => {
      if (step('convert ' + file, [src, ['write', dir('art'), '/art']], command, true) !== false) return;
      rmSync(join(dir('art'), out), { recursive: true, force: true });
      failed.push([file, out]);
    });

    const content = new Map([...project.resources].filter(([name]) => name !== 'ggfmod.local.json'));
    for (const [name, data] of collect(dir('art'))) content.set(name, data);
    for (const [name, data] of classes) content.set(name, data);
    const carried = convertedFiles(submitted, project, content);
    for (const [name, data] of carried) content.set(name, data);
    // A reviewer has to look at these. They aren't in the source.
    report.fromSubmittedJar = carried.map(([name, data]) => ({ name, size: data.length, sha256: hash(data) }));
    save(dir('content'), content);
    step('package', [['read', dir('content'), '/content'], ['write', dir('jar'), '/jar']],
      java('768m', 'GgfModCli', 'package', '--input', '/content', '--out', '/jar/built.jar'));
    const [[name, built], ...rest] = collect(dir('jar'));
    check(name === 'built.jar' && !rest.length, 'Packaging left unexpected files.');
    report.builtSha256 = hash(built);
    const { identity, facts } = inspect(built, source, () => []);
    if (submission) {
      report.matchesTestedBuild = submission.testedBuildSha256 === report.builtSha256;
      report.matchesListing = matchesListing(submission, identity);
    }
    report.facts = facts;
    // Packaging is our job, so these never go back to the creator. They don't
    // stop the build either: the mod may not need the file after all.
    report.needsOurHelp = [
      ...(facts.missing ?? []).map(name => 'The code asks for ' + name + ', and our build does not have it.'),
      ...failed.filter(([, out]) => !carried.some(([name]) => name === out || name.startsWith(out + '/'))).map(([file, out]) => 'We could not convert ' + file + ' to ' + out + '.'),
      ...skipped.filter(out => !content.has(out + '.ggfs') && !content.has(out + '.ggfp'))
        .slice(0, 12).map(out => 'We did not convert ' + out.slice(4, 104).replace(/[^\x20-\x7e]/g, '?') + '.png. Its name is unusual, or there are too many.'),
    ];
    // The same reader the game uses. It inspects bytes and never loads the mod's classes.
    step('validate our build', [['read', dir('jar'), '/jar']], java('768m', 'GgfModCli', 'validate', '/jar/built.jar'));
    if (submitted) try { report.comparedWithSubmitted = compare(submitted, built); } catch (error) {
      if (!(error instanceof Rejected)) throw error;
      report.comparedWithSubmitted = { unreadable: error.message.replace(/[^\x20-\x7e]/g, '?').slice(0, 300) };
    }
    report.result = 'built';
    finish(built);
  } catch (error) {
    if (!(error instanceof Rejected)) {
      rmSync(out, { recursive: true, force: true });
      throw error;
    }
    report.problem = error.message;
    finish();
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return report;
}

function show(report) {
  console.log('%s%s', report.result === 'built' ? 'Built ' + report.builtSha256 : report.problem,
    (report.matchesTestedBuild === false ? '\nThis is NOT the build the reviewer tested.' : '') +
    (report.matchesListing === false ? '\nThe build does NOT match its listing.' : '') +
    (report.needsOurHelp?.length ? '\nPackaging needs our help:\n- ' + report.needsOurHelp.join('\n- ') : ''));
}

async function main([command, ...args]) {
  if (command === 'fetch' && args.length === 1) return fetchKit(resolve(args[0]));
  if (command === 'build' && args.length === 5) {
    const report = build(...args);
    show(report);
    if (report.result !== 'built') process.exitCode = 1;
    return;
  }
  check(command === 'build-all' && args.length === 3, 'See the usage at the top of scripts/java-mod-build.mjs.');
  const [kit, jdk, root] = args;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = join(root, entry.name);
    const submission = JSON.parse(readFileSync(join(folder, 'submission.json'), 'utf8'));
    console.log('%s %s', submission.mod, submission.version);
    const jar = join(folder, 'submitted.jar');
    const report = build(kit, jdk, existsSync(jar) ? jar : '-', join(folder, 'source.zip'), join(folder, 'build'),
      submission);
    show(report);
    if (report.result !== 'built' || !report.matchesTestedBuild || !report.matchesListing) process.exitCode = 1;
  }
}

if (import.meta.main) await main(process.argv.slice(2));
