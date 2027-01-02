import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { build, convertArt } from '../../scripts/java-mod-build.mjs';
import { readArchive } from '../../scripts/java/archive.mjs';
import { conversions, inspect, inspectSource } from '../../scripts/java/inspect.mjs';
import { validFacts } from '../../src/lib/java-submission';
import { classFile, jarFile, sourceZip, zip, type Entry } from './java-fixtures';

// The creator kit's own starter sprites, under names of our own.
const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAICAYAAAC/K3xHAAAAOUlEQVR42mNgGA7gPw4wVOQZUDhYxAa7PAOGj3AYgMtQXKFGilno4rj0YJMfHjEwLJLQkM3EQxkAAGtkAhsqvZ9qAAAAAElFTkSuQmCC', 'base64');
const sheet = `formatVersion: 1
paletteLine: 0
palette: ["#000000", "#240000", "#490000", "#6D0000", "#920000", "#B60000", "#FFFFFF", "#DBDBDB", "#929292", "#494949", "#B69249", "#6D4924", "#FF0000", "#DB0000", "#FFB600", "#FFDB00"]
frames:
  - delay: 2
    pieces:
      - { sourceX: 0, sourceY: 0, widthPixels: 8, heightPixels: 8, xOffset: -4, yOffset: -4, hFlip: false, vFlip: false, paletteIndex: 0, priority: false }
`;
const playable = sheet + 'animations:\n  WAIT: { frames: [0], durations: [8], end: loop }\n';
const files = (...names: string[]) => new Map(names.map(name => [name, Buffer.from(name.startsWith('hero') ? playable : sheet)]));
const pair = (name: string) => [name + '.png', name + '-sheet.yaml'];
const outs = (...input: Parameters<typeof conversions>) => conversions(...input).make.map((each: { out: string }) => each.out);
const mod = (path: string, data: string | Buffer): Entry => ({ name: 'demo-mod/src/main/mod/' + path, data });
const java = (body: string, name = 'Art') => ({ name: 'demo-mod/src/main/java/demo/' + name + '.java', data: 'package demo; class ' + name + ' {\n' + body + '\n}' });

it('converts every picture that has a sheet, whatever it’s called', () => {
  expect(outs(files(...pair('hero'), ...pair('springpad'), 'title.png', 'notes-sheet.yaml', ...pair('old/pose')))).toEqual(['art/hero.ggfp', 'art/springpad.ggfs']);
  // The starters' names keep working, and are made again even if a finished one is there.
  const starter = new Map([...files(...pair('sample')), ['runner.png', picture], ['runner-sheet.yaml', Buffer.from(playable)]]);
  expect(outs(starter, new Set(), new Set(['art/runner.ggfp', 'art/sample.ggfs']))).toEqual(['art/runner.ggfp', 'art/sample.ggfs']);
  // Any other finished file is the one the creator tested.
  expect(outs(files(...pair('hero')), new Set(), new Set(['art/Hero.ggfp']))).toEqual([]);
  // The code decides between the two kinds, and on capitals.
  expect(outs(files(...pair('hero')), new Set(['art/hero.ggfs']))).toEqual(['art/hero.ggfs']);
  expect(outs(files(...pair('Pad')), new Set(['art/pad.ggfs', 'art/PAD.ggfs']))).toEqual(['art/pad.ggfs']);
  // A sheet with no animations can't be a character.
  expect(outs(files(...pair('pad')), new Set(['art/pad.ggfp']))).toEqual(['art/pad.ggfs']);
  // One level goes where the code looks for it, if that's certain.
  const level = files('level-source/level.json');
  expect(outs(level)).toEqual(['levels/sample']);
  expect(outs(level, new Set(['levels/ice/act1/level.json']))).toEqual(['levels/ice/act1']);
  expect(outs(level, new Set(['levels/a/level.json', 'levels/b/level.json']))).toEqual(['levels/sample']);
});

it('leaves unsafe names and long lists to a person', () => {
  const commands: string[][] = [];
  const awkward = ['-out', '..', '../x', '$(id)', 'a;b', 'héros', 'a\nb', 'x.', '..hero', 'a..b', 'y'.repeat(200)];
  const skipped = convertArt(files(...awkward.flatMap(pair), ...pair('Mega Hero v1.2')), new Set(), new Set(), (_: string, _out: string, command: string[]) => commands.push(command));
  expect(skipped.sort()).toEqual(awkward.filter(name => name !== '../x').map(name => 'art/' + name).sort());
  // An allowed name is always a whole argument that starts with our own folder.
  expect(commands).toHaveLength(1);
  expect(commands[0].slice(-6)).toEqual(['--image', '/src/mod/Mega Hero v1.2.png', '--sheet', '/src/mod/Mega Hero v1.2-sheet.yaml', '--out', '/art/art/Mega Hero v1.2.ggfs']);
  const many = conversions(files(...Array.from({ length: 40 }, (_, i) => pair('pad' + i)).flat()));
  expect([many.make.length, many.skipped.length]).toEqual([32, 8]);
  expect(conversions(files(...pair('héros')), new Set(), new Set(['art/héros.ggfs'])).skipped).toEqual([]);
});

it('tells the reviewer, not the creator, when the code asks for a file nobody has', () => {
  const asks = (body: string, ...extra: Entry[]) => inspectSource(null, sourceZip([java(body), ...extra])).facts;
  const gap = asks('byte[] a = assets.readBounded(\n "art/hero.ggfp", 9); Object b = new BakedLevelRef("levels/ice/level.json");');
  expect(gap.missing).toEqual(['art/hero.ggfp', 'levels/ice/level.json']);
  expect(validFacts(gap)).toBe(true);
  expect(validFacts({ ...gap, missing: Array(13).fill('x') })).toBe(false);
  expect(validFacts({ ...gap, missing: ['x\ny'] })).toBe(false);
  // We'd make it, or they sent it.
  const hero = 'Object a = "art/hero.ggfp", b = "art/hud/life.png";';
  expect(asks(hero, mod('hero.png', picture), mod('hero-sheet.yaml', playable), { name: 'demo-mod/src/main/resources/art/hud/life.png', data: picture })).not.toHaveProperty('missing');
  // Nothing here is certainly a file in the mod.
  expect(asks(`// "art/a.ggfp"
    /* "art/b.ggfp" */ String quote = "\\"art/c.ggfp"; char mark = '"';
    String d = "art/" + name + ".ggfp", e = "art/e.png" + more, f = folder + "art/f.png", g = "Missing art/g.ggfp";
    String h = "../art/h.ggfp", i = "art//i.ggfp", j = "art/x.ggfp and art/y.ggfp", k = "https://x.invalid/art/k.png", l = "saves/l.json";
    String m = """
      "art/m.ggfp" """;`)).not.toHaveProperty('missing');
  // Endless openings don't slow the reader down.
  const start = performance.now();
  asks('String a;' + '/*'.repeat(500000));
  asks('String a;' + '{ '.repeat(500000), mod('hero.png', picture), mod('hero-sheet.yaml', ' \n'.repeat(500000) + '{  '.repeat(200000)));
  expect(performance.now() - start).toBeLessThan(5000);
  // With a JAR it reads the compiled constants, and counts what is in either one.
  const jar = (...extra: Entry[]) => jarFile({ strings: ['art/hero.ggfp', 'art/\u0001.ggfp'] }, extra);
  expect(inspectSource(jar(), sourceZip()).facts.missing).toEqual(['art/hero.ggfp']);
  expect(inspect(jar(), sourceZip()).facts.missing).toEqual(['art/hero.ggfp']);
  expect(inspect(jar({ name: 'art/hero.ggfp', data: 'x' }), sourceZip()).facts).not.toHaveProperty('missing');
  expect(inspectSource(jar(), sourceZip([mod('hero.png', picture), mod('hero-sheet.yaml', playable)])).facts).not.toHaveProperty('missing');
});

const { OPENGGF_TEST_KIT: kit, OPENGGF_TEST_JDK: jdk } = process.env;

it.skipIf(!kit || !jdk)('builds a character and an object under their own names, and says what is still missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'java-art-test-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const code = `package demo;
    public final class RealMod implements com.openggf.mods.code.GgfMod {
      static final String FOLDER = "art/";
      public void register(com.openggf.mods.code.ModContext context) {
        try { var assets = context.modAssets();
          assets.readBounded("art/mega-hero.ggfp", 9); assets.readBounded(FOLDER + "spring_pad.ggfs", 9); assets.readBounded(FOLDER + "lost.ggfp", 9);
        } catch (java.io.IOException e) { throw new IllegalStateException(e); } } }`;
  const project = (...extra: Entry[]) => sourceZip([{ name: 'demo-mod/src/main/java/demo/RealMod.java', data: code },
    { name: 'demo-mod/generate_resources.py', data: 'raise SystemExit(1)' },
    mod('mega-hero.png', picture), mod('mega-hero-sheet.yaml', playable), mod('spring_pad.png', picture), mod('spring_pad-sheet.yaml', sheet), ...extra],
  { entrypoint: 'demo.RealMod' });
  const make = (name: string, source: Buffer, jar?: Buffer) => {
    writeFileSync(join(dir, name + '.zip'), source);
    if (jar) writeFileSync(join(dir, name + '.jar'), jar);
    const report = build(kit!, jdk!, jar ? join(dir, name + '.jar') : '-', join(dir, name + '.zip'), join(dir, name));
    const inside = readArchive(readFileSync(join(dir, name, 'built.jar')), 'jar').files as { name: string; bytes(): Buffer }[];
    return { report, art: Object.fromEntries(inside.filter(f => f.name.startsWith('art/')).map(f => [f.name, f.bytes()])) };
  };
  // A gap never stops the build. A person sees it and decides.
  const first = make('first', project(mod('-x.png', picture), mod('-x-sheet.yaml', sheet), mod('other.png', picture), mod('other-sheet.yaml', 'tool: another\n')));
  expect(first.report).toMatchObject({ result: 'built', needsOurHelp: ['The code asks for art/lost.ggfp, and our build does not have it.',
    'We could not convert other.png to art/other.ggfs.', 'We did not convert -x.png. Its name is unusual, or there are too many.'] });
  expect(Object.keys(first.art).sort()).toEqual(['art/mega-hero.ggfp', 'art/spring_pad.ggfs']);
  // The same bytes as the creator would get from the kit.
  for (const [name, character] of [['mega-hero', true], ['spring_pad', false]] as const) {
    writeFileSync(join(dir, 'p.png'), picture);
    writeFileSync(join(dir, 'p.yaml'), character ? playable : sheet);
    const out = join(dir, name + '.out');
    expect(spawnSync(join(jdk!, 'bin/java'), ['--enable-native-access=ALL-UNNAMED', '-cp', join(kit!, 'engine.jar') + ':' + join(kit!, 'sdk.jar'), 'com.openggf.tools.modsdk.GgfModCli',
      'convert', 'art', ...(character ? ['--playable'] : []), '--image', join(dir, 'p.png'), '--sheet', join(dir, 'p.yaml'), '--out', out]).status).toBe(0);
    expect(first.art['art/' + name + (character ? '.ggfp' : '.ggfs')]).toEqual(readFileSync(out));
  }
  // Their own JAR fills the gap, even with other capitals than our copy of the same thing.
  const theirs = zip([{ name: 'META-INF/openggf-mod.yaml', data: readManifest(project()) }, { name: 'demo/RealMod.class', data: classFile({ name: 'demo/RealMod' }) },
    { name: 'art/lost.ggfp', data: 'theirs' }, { name: 'art/Spring_Pad.ggfs', data: 'theirs' }]);
  const second = make('second', project(), theirs);
  expect(second.report).toMatchObject({ result: 'built', needsOurHelp: [], fromSubmittedJar: [{ name: 'art/lost.ggfp' }] });
}, 60000);

function readManifest(source: Buffer) {
  return (readArchive(source, 'source').files as { name: string; bytes(): Buffer }[]).find(f => f.name.endsWith('openggf-mod.yaml'))!.bytes();
}
