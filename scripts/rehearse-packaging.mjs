// Runs the whole submission path on this PC with made-up mods and accounts:
// the built site, its real Functions with a local D1 and R2, the real form in
// Chromium, both real checkers and the real review desk. Nothing goes online.
// It answers one question: does every mod we could have packaged ourselves
// reach "waiting for review" with no further action from its creator?
//
//   PUBLIC_MOD_PORTAL_ENABLED=true PUBLIC_MOD_JAVA_ENABLED=true npx astro build --outDir <dist>
//   bwrap --dev-bind / / --unshare-net -- node scripts/rehearse-packaging.mjs <dist> <wrangler.js> <kit> <jdk-25> <desk checkout> <new-work-directory> [older site checkout]
//
// bwrap leaves it only loopback. Wrangler 4 isn't a dependency of this site, so
// install it somewhere else. The kit needs engine.jar and sdk.jar. The desk
// checkout can be any branch, and its own state, keys and submissions are not
// used. Allow two minutes. It writes report.json and prints a table.
// With an older site checkout it runs that site's Functions and checkers after
// today's migrations, to see that the desk can be updated first. It skips the form.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build } from './java-mod-build.mjs';

const [distPath, wrangler, kitPath, jdkPath, deskPath, workPath, olderPath] = process.argv.slice(2);
if (!workPath) throw new Error('See the usage at the top of scripts/rehearse-packaging.mjs.');
const [dist, kit, jdk, desk] = [distPath, kitPath, jdkPath, deskPath].map(path => realpathSync(path));
const work = resolve(workPath);
mkdirSync(work, { mode: 0o700 });
const dir = (...parts) => join(work, ...parts);
const site = resolve(import.meta.dirname, '..');
const older = olderPath && realpathSync(olderPath);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const [port, hookPort] = [8799, 8798];
const origin = 'https://localhost:' + port;
const keys = { validator: secret(), exporter: secret(), javaExporter: secret(), desk: secret(), repair: secret() };
const plainEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: work, JAVA_HOME: jdk };
const began = Date.now();
const log = (...text) => console.error(Math.round((Date.now() - began) / 1000) + 's', ...text);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 600000, maxBuffer: 64 * 1024 ** 2, env: plainEnv, ...options });
  if (result.status !== 0 && !options.mayFail) throw new Error(command + ' ' + args.slice(0, 3).join(' ') + '\n' + result.stdout + result.stderr);
  return result;
}

// ---- Made-up mods, from the creator kit's own starters.
const kitTool = ['--enable-native-access=ALL-UNNAMED', '-cp', join(kit, 'engine.jar') + ':' + join(kit, 'sdk.jar'), 'com.openggf.tools.modsdk.GgfModCli'];
const cli = args => run(join(jdk, 'bin/java'), [...kitTool, ...args]);
const manifestPath = 'src/main/resources/META-INF/openggf-mod.yaml';
function read(folder) {
  return Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(each => each.isFile())
    .map(each => join(each.parentPath, each.name)).map(path => [path.slice(folder.length + 1), readFileSync(path)]));
}
// Starting Java is most of the wait, so make them all at once.
async function makeStarters(list) {
  mkdirSync(dir('starters'));
  await together(list, 4, ([kind, id, name = id]) => new Promise((done, fail) => {
    const child = spawn(join(jdk, 'bin/java'), [...kitTool, 'init', dir('starters', name), '--id', id, '--kind', kind, ...(kind === 'music' ? ['--game', 's2'] : [])],
      { env: plainEnv, stdio: 'ignore' });
    child.on('error', fail).on('close', status => status ? fail(new Error('No starter for ' + name)) : done());
  }));
}
const starter = (kind, id, name = id) => read(dir('starters', name));
// Zipped by Python, so the reader meets an archive it didn't write itself.
const zipper = `import base64, io, json, sys, zipfile
out = io.BytesIO()
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for name, data in json.load(sys.stdin).items():
        z.writestr(name, base64.b64decode(data))
sys.stdout.buffer.write(out.getvalue())`;
const archive = files => run('python3', ['-I', '-c', zipper], { encoding: 'buffer',
  input: Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, Buffer.from(data).toString('base64')])))) }).stdout;
const edit = (files, change) => ({ ...files, [manifestPath]: Buffer.from(change(files[manifestPath].toString())) });
const inside = (folder, files) => Object.fromEntries(Object.entries(files).map(([name, data]) => [folder + '/' + name, data]));
let builds = 0;
/** What a creator's own build gives them. Uses our build so no other tool is needed. */
function built(files) {
  const [source, out] = [dir('build-' + ++builds + '.zip'), dir('build-' + builds)];
  writeFileSync(source, archive(files));
  const report = build(kit, jdk, '-', source, out);
  if (report.result !== 'built') throw new Error('The starter did not build: ' + JSON.stringify(report));
  return readFileSync(join(out, 'built.jar'));
}
/** A data pack as `ggfmod package` makes it from src/main/resources. */
const packed = files => archive(Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith('src/main/resources/'))
  .map(([name, data]) => [name.slice('src/main/resources/'.length), data])));
const clutter = jar => ({
  '.git/config': '[core]\n', '.idea/workspace.xml': '<project/>', '.DS_Store': 'x', 'gradlew': '#!/bin/sh\nexit 1\n',
  'gradle/wrapper/gradle-wrapper.jar': archive({ 'org/gradle/A.class': Buffer.from('cafebabe00000045', 'hex') }),
  'target/classes/example/mod/MyObjectMod.class': Buffer.from('cafebabe00000045', 'hex'), 'target/maven-status/x.lst': 'x',
  ...(jar && { 'target/my-mod.jar': jar }),
});

log('Making the test mods…');
await makeStarters([
  ['object', 'stale-jar'],
  ['object', 'typed-version'],
  ['object', 'typed-game'],
  ['object', 'gradle-wrapper'],
  ['object', 'compiled-files'],
  ['object', 'whole-folder'],
  ['object', 'no-jar'],
  ['object', 'taken-version'],
  ['character', 'own-art'],
  ['character', 'lost-art'],
  ['music', 'short-manifest'],
  ['reskin', 'raw-pictures'],
  ['music', 'typo-pack'],
  ['music', 'team-pack'],
  ['music', 'nobody-named'],
  ['scene', 'small-story'],
  ['zone', 'small-campaign'],
  ['music', 'taken-version', 'same-id'],
]);
const object = (id, change = text => text) => edit(starter('object', id), change);
const newer = object('stale-jar');
const typed = object('typed-version');
const wrongGame = object('typed-game');
const wrapper = object('gradle-wrapper');
const compiled = object('compiled-files');
const whole = object('whole-folder');
const alone = object('no-jar');
const taken = object('taken-version');
// A character whose art has its own name, made by a script we never run. The
// second one also asks for a picture nobody has.
const renamed = (id, name) => Object.fromEntries([...Object.entries(starter('character', id)), ['generate_resources.py', Buffer.from('raise SystemExit(1)\n')]]
  .map(([path, data]) => [path.replace('src/main/mod/runner', 'src/main/mod/' + name), path.endsWith('.java') ? Buffer.from(data.toString().replace('art/runner.ggfp', 'art/' + name + '.ggfp')) : data]));
const ownArt = renamed('own-art', 'mega-hero');
const lostArt = renamed('lost-art', 'hero');
delete lostArt['src/main/mod/hero.png'];
const jars = Object.fromEntries([['typed', typed], ['wrongGame', wrongGame], ['older', edit(newer, text => text.replace('version: 1.0.0', 'version: 0.9.0'))],
  ['wrapper', wrapper], ['compiled', compiled], ['whole', whole], ['taken', taken]].map(([name, files]) => [name, built(files)]));
const music = starter('music', 'short-manifest');
const reskin = starter('reskin', 'raw-pictures');
const typo = starter('music', 'typo-pack');
const shortManifest = edit(music, text => text.replace(/^(dependencies|artOverrides).*\n/gm, ''));
const typoManifest = edit(typo, text => text.replace('engineApiRange', 'engineApiRnage').replace('version: 1.0.0', 'version: 1.0').replace('baseGame: s2', 'baseGame: S2'));
// Who players see: a team in the mod already, nobody at all, a campaign, and an ID that belongs to somebody else.
const authors = (files, list) => edit(files, text => text.replace(/^authors:.*\n(?:[ -].*\n)*/m, list));
const team = ['Ada Lovelace', 'Bo “Beep” 山田'];
const teamMod = authors(starter('music', 'team-pack'), 'authors:\n' + team.map(name => '  - ' + name + '\n').join(''));
const nobody = authors(starter('music', 'nobody-named'), '');
const story = starter('scene', 'small-story');
const campaign = (() => {
  const zone = starter('zone', 'small-campaign');
  const [level, out] = [dir('starters/small-campaign/src/main/mod/level-source'), dir('campaign')];
  // The starter's enemy needs its code, which a campaign can't have.
  writeFileSync(join(level, 'level.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(level, 'level.json'))), objects: [] }));
  cli(['convert', 'level', '--from-export', level, '--out', join(out, 'levels/act-1')]);
  const levels = [{ id: 'act-1', level: 'levels/act-1/level.json', next: null }];
  return archive({ ...read(out), 'campaign.json': JSON.stringify({ name: 'One act', game: 's2', localKey: 'campaign', levels }),
    'META-INF/openggf-mod.yaml': zone[manifestPath].toString().replace(/^entrypoint.*/m, 'campaign: campaign.json') });
})();
const clash = starter('music', 'taken-version', 'same-id');
const secondTry = { ...taken, 'src/main/java/example/mod/New.java': 'package example.mod;\n\nclass New { }\n' };

// `raw` is what an older page or an open tab would send, details typed by hand. `pick` is what they choose in the new form.
const java = (jar, files, listing) => ({ kind: 'JAVA', jar, source: archive(files), listing: { version: '1.0.0', games: ['s2'], ...listing } });
const pack = (kind, bytes, listing) => ({ kind, jar: bytes, listing: { version: '1.0.0', baseGame: 's2', ...listing } });
const cases = [
  ['failed before', 'The form has another version than the JAR', java(jars.typed, typed, { mod: 'typed-version', version: '1.0.1' }), { 'mod.jar': jars.typed, 'source.zip': archive(typed) }],
  ['failed before', 'The JAR is from an older build than the source', java(jars.older, newer, { mod: 'stale-jar' }), { 'mod.jar': jars.older, 'source.zip': archive(newer) }],
  ['failed before', 'The form has another game than the mod', java(jars.wrongGame, wrongGame, { mod: 'typed-game', games: ['s1'] }), { 'mod.jar': jars.wrongGame, 'source.zip': archive(wrongGame) }],
  ['failed before', 'A music pack whose manifest lacks two lines', pack('MUSIC', packed(shortManifest), { mod: 'short-manifest' }), { 'music.jar': packed(shortManifest) }],
  ['failed before', 'A reskin sent as its project, pictures not converted', pack('RESKIN', archive(reskin), { mod: 'raw-pictures' }), { 'reskin.zip': archive(reskin) }],
  ['failed before', 'gradle-wrapper.jar in the source', java(jars.wrapper, { ...wrapper, 'gradle/wrapper/gradle-wrapper.jar': clutter()['gradle/wrapper/gradle-wrapper.jar'] }, { mod: 'gradle-wrapper' }),
    { 'mod.jar': jars.wrapper, 'source.zip': archive({ ...wrapper, 'gradle/wrapper/gradle-wrapper.jar': clutter()['gradle/wrapper/gradle-wrapper.jar'] }) }],
  ['failed before', 'Compiled files in the source', java(jars.compiled, { ...compiled, ...clutter(jars.compiled) }, { mod: 'compiled-files' }),
    { 'mod.jar': jars.compiled, 'source.zip': archive({ ...compiled, ...clutter(jars.compiled) }) }],
  ['extra', 'The whole project folder with its build output', java(null, inside('whole-folder', { ...whole, ...clutter(jars.whole) }), { mod: 'whole-folder' }), { folder: { ...whole, ...clutter(jars.whole) } }],
  ['extra', 'A data pack with typos in its manifest', pack('MUSIC', packed(typoManifest), { mod: 'typo-pack' }), { 'typo.zip': archive(inside('typo-pack', typoManifest)) }],
  ['extra', 'A project with no JAR', java(null, alone, { mod: 'no-jar' }), { 'project.zip': archive(alone) }],
  ['extra', 'A character with its own art name and no JAR', java(null, ownArt, { mod: 'own-art' }), { 'project.zip': archive(ownArt) }],
  ['extra', 'A character whose picture is missing', java(null, lostArt, { mod: 'lost-art' }), { 'project.zip': archive(lostArt) }],
  ['names', 'A team that is in the mod already', pack('MUSIC', packed(teamMod), { mod: 'team-pack' }), { 'team.jar': packed(teamMod) }, { old: team, form: team, keep: true }],
  ['names', 'Nobody named anywhere', pack('MUSIC', packed(nobody), { mod: 'nobody-named' }), { 'nobody.jar': packed(nobody) }, { nobody: true }],
  ['names', 'A campaign made in the editor', pack('CAMPAIGN', campaign, { mod: 'small-campaign' }), { 'campaign.jar': campaign }, { old: ['Zoë: "Z"', "O'Neil, Jr."] }],
  ['names', 'A story scene with Java code', java(null, story, { mod: 'small-story' }), { 'story.zip': archive(story) }, { old: ['# not a comment', 'true'] }],
  ['names', 'An ID that somebody else has', pack('MUSIC', packed(clash), { mod: 'taken-version' }), { 'clash.jar': packed(clash) }],
  ['extra', 'A version number that is already out', java(jars.taken, secondTry, { mod: 'taken-version' }), { 'mod.jar': jars.taken, 'source.zip': archive(secondTry) }],
].map(([group, name, raw, pick, who = {}], i) => ({ group, name, raw, pick, who, slug: 'mod-' + i, account: 100 + i, i }));

// ---- The site, with its database and storage in the work folder.
log('Starting the site…');
run('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=localhost',
  '-addext', 'subjectAltName=DNS:localhost', '-keyout', dir('key.pem'), '-out', dir('cert.pem')]);
mkdirSync(dir('site'));
for (const name of ['functions', 'portal', 'src', 'migrations']) cpSync(join(older && name !== 'migrations' ? older : site, name), dir('site', name), { recursive: true });
symlinkSync(join(site, 'node_modules'), dir('site/node_modules'));
const database = 'd1-rehearsal';
writeFileSync(dir('d1.toml'), `name = "rehearsal"\ncompatibility_date = "2026-12-01"\n[[d1_databases]]\nbinding = "MOD_DB"\ndatabase_name = "${database}"\ndatabase_id = "${database}"\nmigrations_dir = "site/migrations"\n`);
const wranglerEnv = { ...plainEnv, WRANGLER_SEND_METRICS: 'false', CI: '1', CLOUDFLARE_CF_FETCH_ENABLED: 'false', XDG_CONFIG_HOME: dir('config') };
const d1 = args => run(process.execPath, [wrangler, 'd1', ...args, '--local', '--persist-to', dir('state'), '-c', dir('d1.toml')], { cwd: work, env: wranglerEnv });
d1(['migrations', 'apply', database]);
const people = [[1, 'reviewer'], ...cases.flatMap(each => [[each.account, 'maker-' + each.i], [each.account + 100, 'browser-' + each.i]])].map(([id, login]) => ({ id, login, token: secret() }));
const cookie = id => '__Host-mod-session=' + people.find(each => each.id === id).token;
const sql = people.map(({ id, login, token }) =>
  `INSERT INTO sessions VALUES ('${createHash('sha256').update(token).digest('base64url')}','${id}','${login}',unixepoch()+7200);`).join('\n');
writeFileSync(dir('sessions.sql'), sql);
d1(['execute', database, '--file', dir('sessions.sql')]);
const bindings = { PUBLIC_MOD_PORTAL_ENABLED: 'true', PUBLIC_MOD_JAVA_ENABLED: 'true', MOD_PACKAGING_ENABLED: 'true', MOD_PORTAL_ORIGIN: origin,
  MOD_GITHUB_ID: 'none', MOD_GITHUB_SECRET: 'none', MOD_REVIEWERS: '1', MOD_VALIDATOR_TOKEN: keys.validator, MOD_EXPORT_TOKEN: keys.exporter,
  MOD_JAVA_EXPORT_TOKEN: keys.javaExporter, MOD_DESK_TOKEN: keys.desk, MOD_REPAIR_TOKEN: keys.repair };
const server = spawn(process.execPath, [wrangler, 'pages', 'dev', dist, '--ip', '127.0.0.1', '--port', String(port), '--local-protocol', 'https',
  '--https-key-path', dir('key.pem'), '--https-cert-path', dir('cert.pem'), '--compatibility-date', '2026-12-01', '--persist-to', dir('state'),
  '--d1', 'MOD_DB=' + database, '--r2', 'MOD_FILES=mod-files', ...Object.entries(bindings).flatMap(([name, value]) => ['--binding', name + '=' + value])],
{ cwd: dir('site'), env: wranglerEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { serverLog += data; });
const wakes = [];
const hook = createServer((request, response) => {
  let body = '';
  request.on('data', data => { body += data; }).on('end', () => { wakes.push(JSON.parse(body)); response.end('{}'); });
}).listen(hookPort, '127.0.0.1');
let browser;
async function stop() {
  await browser?.close().catch(() => {});
  hook.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* Already gone. */ }
  writeFileSync(dir('server.log'), serverLog);
}

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stop().then(() => process.exit(1)));

const clientEnv = { ...plainEnv, NODE_EXTRA_CA_CERTS: dir('cert.pem'), MOD_PORTAL_ORIGIN: origin };
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // This process only talks to its own loopback server.
async function call(path, { as, token, data, method }) {
  const raw = data instanceof Uint8Array;
  const response = await fetch(origin + '/api/mods/' + path, { method: method ?? (raw ? 'PUT' : data ? 'POST' : 'GET'),
    headers: { ...(as && { cookie: cookie(as), origin, 'x-mod-portal': '1' }), ...(token && { authorization: 'Bearer ' + token }),
      'content-type': raw ? 'application/octet-stream' : 'application/json' },
    body: raw ? data : data && JSON.stringify(data) });
  const bytes = Buffer.from(await response.arrayBuffer());
  let body = bytes;
  try { body = JSON.parse(bytes.toString()); } catch { /* A file. */ }
  return { status: response.status, body, bytes };
}
const okay = async promise => {
  const answer = await promise;
  if (answer.status >= 300) throw new Error(answer.status + ' ' + JSON.stringify(answer.body));
  return answer.body;
};
async function submit(as, { kind, jar, source, listing }, names) {
  const lane = kind === 'JAVA' ? 'java/' : '';
  const files = kind === 'JAVA' ? [jar, source] : [jar];
  const { ref } = await okay(call(lane + 'submissions', { as, data: { ...listing, kind, notes: 'A rehearsal.', provenance: 'Made for this rehearsal.', rights: true,
    licence: 'MIT', ...(names && { authors: names }), ...(lane && { repository: null }), files: files.map(file => file && { size: file.length, sha256: hash(file) }) } }));
  for (const [i, file] of files.entries()) if (file) await okay(call(lane + 'files/' + ref + '/' + i, { as, data: file }));
  return ref;
}
const checkers = () => ['mod-portal.mjs', 'java-mods.mjs'].map(name => {
  const result = run(process.execPath, [join(older ?? site, 'scripts', name), 'check', ...(name === 'mod-portal.mjs' ? [dir('kit')] : [])],
    { env: { ...clientEnv, MOD_VALIDATOR_TOKEN: keys.validator }, mayFail: true });
  if (result.status) throw new Error(name + '\n' + result.stdout + result.stderr);
  return result.stdout.trim();
});

// ---- The desk, copied so its folders and keys are ours.
mkdirSync(dir('kit'));
for (const name of ['engine.jar', 'sdk.jar']) symlinkSync(join(kit, name), dir('kit', name));
writeFileSync(dir('kit/ggfmod'), '#!/bin/sh\nexec "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED -cp "$(dirname "$0")/engine.jar:$(dirname "$0")/sdk.jar" com.openggf.tools.modsdk.GgfModCli "$@"\n', { mode: 0o755 });
for (const name of ['desk', 'desk/runtime', 'desk/state', 'desk/cases', 'desk/inbox', 'keys']) mkdirSync(dir(name), { mode: 0o700 });
for (const name of readdirSync(desk).filter(each => each.endsWith('.py'))) copyFileSync(join(desk, name), dir('desk', name));
cpSync(join(site, 'scripts/java'), dir('desk/runtime/java'), { recursive: true });
for (const name of ['java-mod-build.mjs', 'mod-repair.mjs']) copyFileSync(join(site, 'scripts', name), dir('desk/runtime', name));
symlinkSync(kit, dir('desk/runtime/kit'));
run(process.execPath, [join(site, 'node_modules/rolldown/bin/cli.mjs'), 'scripts/java/repair-child.mjs', '-p', 'node', '-f', 'esm',
  '--transform.define', '__SONIC_CD_OUT__:true', '-o', dir('desk/runtime/repair-child.mjs')], { cwd: site });
for (const [name, value] of [['portal-token', keys.desk], ['repair-token', keys.repair], ['desk-webhook', 'http://127.0.0.1:' + hookPort + '/hook']])
  writeFileSync(dir('keys', name), value, { mode: 0o600 });
writeFileSync(dir('desk/state/LIVE'), '');
writeFileSync(dir('poll.py'), `import json, sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(dir('desk'))})
import desk, notice, review
review.SCRATCH = ${JSON.stringify(work)}
for part in (desk, notice):
    part.API, part.CONFIG = ${JSON.stringify(origin + '/api/mods/')}, Path(${JSON.stringify(dir('keys'))})
failed = desk.main()
said = Path(${JSON.stringify(dir('notices.json'))})
state = Path(${JSON.stringify(dir('notice-state.json'))})
market = {"revision": 1, "releases": []}
posts = json.loads(said.read_text()) if said.exists() else []
def post(message):
    posts.append(message["content"])
    return str(len(posts))
feed = notice.fetch(notice.API + "desk", 256 * 1024, notice.secret("portal-token"))
st = json.loads(state.read_text()) if state.exists() else notice.start({"queue": [], "approved": []}, market)
for _ in range(20):
    notice.tick(st, feed, market, post, lambda st: state.write_text(json.dumps(st)))
said.write_text(json.dumps(posts))
sys.exit(failed)
`);
// spawn, not spawnSync: the hook below has to answer while the desk runs.
const python = (args, options = {}) => new Promise(done => {
  const child = spawn('python3', ['-I', ...args], { env: { ...process.env, ...plainEnv, SSL_CERT_FILE: dir('cert.pem') }, stdio: ['ignore', 'pipe', 'pipe'], ...options });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { text += data; });
  child.on('close', status => done({ status, text }));
});

// The names in a built mod. The kit's own reader has passed it by now, so a plain look is enough.
const namer = `import json, re, sys, zipfile
text = zipfile.ZipFile(sys.argv[1]).read("META-INF/openggf-mod.yaml").decode()
block = re.search(r"^authors:(.*(?:\\n[ -].*)*)", text, re.M).group(1)
one = r'''"(?:[^"\\\\]|\\\\.)*"|'(?:[^']|'')*'|[^\\[\\],\\s][^,\\]\\n]*'''
names = [name.strip() for name in re.findall(one, re.sub(r"^ *- +", ", ", block, flags=re.M))]
print(json.dumps([name[1:-1].replace("''", "'") if name[0] == "'" else json.loads(name) if name[0] == '"' else name for name in names]))`;
const idsInUse = async () => (await Promise.all(people.filter(each => each.id !== 1).map(async ({ id }) => (await call('dashboard', { as: id })).body.mine.map(item => item.mod)))).flat();

async function together(items, limit, job) {
  const left = [...items];
  await Promise.all(Array.from({ length: limit }, async () => { while (left.length) await job(left.shift()); }));
}

async function inBrowser(each) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const [name, value] = cookie(each.account + 100).split('=');
  await context.addCookies([{ name, value, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/mods/submit/');
  await page.locator('#submit-pack').waitFor();
  const folder = dir('pick', each.slug);
  mkdirSync(folder, { recursive: true });
  let actions = 1;
  if (each.pick.folder) {
    for (const [path, data] of Object.entries(each.pick.folder)) { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), data); }
    await page.locator('#pick-folder').setInputFiles(folder);
  } else {
    for (const [path, data] of Object.entries(each.pick)) writeFileSync(join(folder, path), data);
    await page.locator('#pick-file').setInputFiles(Object.keys(each.pick).map(path => join(folder, path)));
  }
  await page.locator('#send:visible, #problem:visible').first().waitFor();
  const read = async selector => await page.locator(selector).isVisible() ? (await page.locator(selector).innerText()).trim() : '';
  const problem = await read('#problem');
  let note = await read('#sorting');
  let names;
  if (!problem) {
    const field = page.locator('[name=displayName]');
    const before = await field.inputValue();
    names = each.who.keep ? each.who.form : ['Player ' + each.i, 'Friend & co'];
    if (each.who.keep ? before !== names.join(', ') : before) errors.push('The display name began as ' + before);
    if (!each.who.keep) await field.fill(names.join(', '));
    if (await page.locator('#same').isVisible() && await page.locator('[name=provenance]').isVisible()) await page.locator('[name=provenance]').fill('I made all of it.');
    if (await page.locator('[name=notes]').evaluate(field => field.required)) await page.locator('[name=notes]').fill('A new bit.');
    if (await page.locator('[name=rights]').isVisible()) await page.locator('[name=rights]').check();
    await page.locator('#send button[type=submit]').click();
    await page.waitForFunction(() => !document.querySelector('#submit-pack [type=submit]').disabled && document.querySelector('[role=status]').textContent);
    note = [note, await read('p[role=status][tabindex]')].filter(Boolean).join(' / ');
  }
  const { mine } = (await call('dashboard', { as: each.account + 100 })).body;
  await context.close();
  return { problem, note, errors, actions, names, ref: mine.find(item => item.state !== 'approved')?.ref };
}

const report = { cases: [] };
try {
  for (let i = 0; ; i++) {
    const up = await fetch(origin + '/api/mods/dashboard').then(answer => answer.status, () => 0);
    if (up === 200) break;
    if (i > 120) throw new Error('The site did not start.\n' + serverLog.slice(-3000));
    await new Promise(done => setTimeout(done, 500));
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium', args: ['--no-sandbox'] });

  // One mod is already out, for both of its owner's routes.
  const last = cases.at(-1);
  log('Approving an earlier version…');
  for (const [as, id] of [[last.account + 100, last.raw.listing.mod]]) {
    const before = java(jars.taken, taken, { mod: id });
    const ref = await submit(as, before);
    checkers();
    await okay(call('java/decide/' + ref, { as: 1, data: { decision: 'approved', sha256: hash(before.jar), sourceSha256: hash(before.source),
      sourceRead: true, buildTested: true, rights: true, buildSha256: hash(before.jar) } }));
  }

  log('Sending every mod twice: as an older page would, and through the form…');
  report.cases = cases.map(({ name, group }) => ({ name, group, old: {}, form: {} }));
  await together(cases, 3, async each => {
    const entry = report.cases[each.i];
    try { entry.old.ref = await submit(each === last ? each.account + 100 : each.account, each.raw, each.who.old); } catch (error) { entry.old.refused = error.message; }
    if (!older) entry.form = await inBrowser(each);
  });

  const everyone = report.cases.flatMap(each => [each.old, each.form]).filter(each => each.ref);
  const states = async () => {
    const feed = await okay(call('desk', { token: keys.desk }));
    for (const each of everyone) {
      const item = feed.queue.find(row => row.ref === each.ref);
      const failed = feed.failed.find(row => row.ref === each.ref);
      const now = item ? item.state ?? 'review' : failed ? 'returned: ' + failed.reason : 'checking';
      if ((each.path ??= []).at(-1) !== now) each.path.push(now);
    }
    return feed.queue.some(row => row.state === 'packaging');
  };
  for (let round = 1; round <= 4; round++) {
    log('Check ' + round + '…');
    checkers();
    const more = await states();
    log('Desk ' + round + '…');
    const { status, text } = await python([dir('poll.py')]);
    report.desk = [...(report.desk ?? []), { status, text }];
    if (!more) break;
  }

  log('Reading what a reviewer gets, and preparing the mods…');
  for (const each of cases) report.cases[each.i].old.names = each.who.old;
  await together(everyone, 3, async each => {
    const folder = dir('desk/repairs', each.ref, '0');
    if (existsSync(folder)) {
      const { changes, diff, stuck } = JSON.parse(readFileSync(join(folder, 'result/repair.json')));
      Object.assign(each, { changes, diff, stuck });
      const lane = existsSync(join(folder, 'source.zip')) ? 'java/' : '';
      const original = await call(lane + 'originals/' + each.ref, { token: keys.desk });
      each.originalKept = hash(original.bytes) === hash(readFileSync(join(folder, lane ? 'source.zip' : 'submitted.bin')));
    }
    if (each.path.at(-1) !== 'review') return;
    const { status, text } = await python([dir('desk/review.py'), 'prepare', each.ref]);
    each.prepared = status === 0 || text.slice(-600);
    if (each.prepared === true) {
      const jar = dir('desk/cases', each.ref, 'built.jar');
      each.published = JSON.parse(run('python3', ['-I', '-c', namer, jar]).stdout);
    }
    const built = dir('desk/cases', each.ref, 'build-report.json');
    if (existsSync(built)) each.needsOurHelp = JSON.parse(readFileSync(built)).needsOurHelp;
  });
  // Players see the names people chose, and never a GitHub name.
  report.wrongNames = everyone.filter(each => each.published && each.names && JSON.stringify(each.published) !== JSON.stringify(each.names)).map(each => each.ref);
  const logins = /(maker|browser)-\d/;
  const pages = await Promise.all(['dashboard', 'export', 'releases', 'java/dashboard', 'desk'].map(path => call(path, {})));
  report.pages = pages.map(({ status }) => status);
  report.loginSeen = [...pages.map(({ bytes }) => bytes.toString()), ...everyone.map(each => JSON.stringify(each.published ?? '')),
    readFileSync(dir('notices.json'), 'utf8'), ...wakes.map(wake => JSON.stringify(wake)), ...await idsInUse()].filter(text => logins.test(text));
  report.wakes = wakes.map(({ batch }) => batch);
  report.notices = JSON.parse(readFileSync(dir('notices.json')));
} finally {
  await stop();
  writeFileSync(dir('report.json'), JSON.stringify(report, null, 2));
}
if (report.wrongNames.length || report.loginSeen.length) { console.log('Wrong names: ' + report.wrongNames + '\nA GitHub name was seen in: ' + report.loginSeen.join('\n').slice(0, 2000)); process.exitCode = 1; }
const cell = each => each.refused ? 'refused: ' + each.refused : each.problem ? 'stopped in the form: ' + each.problem.replace(/\s+/g, ' ') : (each.path ?? ['-']).join(' → ');
console.log('| Mod | Sent as before | New form |\n| --- | --- | --- |');
for (const each of report.cases) console.log(`| ${each.name} | ${cell(each.old)} | ${cell(each.form)} |`);
for (const each of report.cases) for (const line of (each.form.needsOurHelp ?? each.old.needsOurHelp) ?? []) console.log('Needs our help: ' + each.name + '. ' + line);
