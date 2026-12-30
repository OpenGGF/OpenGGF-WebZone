import { expect, it } from 'vitest';
import { mismatch, readContents } from '../../src/lib/mod-manifest';
import { inspect } from '../../scripts/java/inspect.mjs';
import { jarFile, sourceZip, zip } from '../portal/java-fixtures';

const bytes = (b: Buffer) => new Uint8Array(b).buffer;
const form = { mod: 'demo-mod', version: '1.0.0', games: ['s1', 's2'], java: true };
async function compare(jar: Buffer, source?: Buffer, changes = {}) {
  return mismatch({ ...form, ...changes }, await readContents(bytes(jar)), source && await readContents(bytes(source), true));
}

it('agrees with the checker about files that match', async () => {
  for (const changes of [{}, { baseGame: 's2' }, { type: 'standalone', baseGame: null }, { name: "'It''s # mine' # note" }]) {
    const jar = jarFile({}, [], changes);
    const source = sourceZip([], changes);
    const { identity } = inspect(jar, source);
    const games = identity.type === 'standalone' ? ['own'] : identity.baseGame === 'any' ? ['s1', 's2'] : [identity.baseGame];
    expect(await compare(jar, source, { mod: identity.id, version: identity.version, games })).toBeUndefined();
  }
});

it.each([
  ['ID', {}, {}, { mod: '12345' }, /ID in your JAR is “demo-mod”, but the form says “12345”/],
  ['version', {}, {}, { version: '1.0.1' }, /version in your JAR is “1.0.0”/],
  ['games', { baseGame: 's2' }, { baseGame: 's2' }, {}, /baseGame: s2\. Tick only that game.*baseGame: any/],
  ['standalone', { type: 'standalone', baseGame: null }, {}, {}, /tick only “Its own standalone game”/],
  ['own game', {}, {}, { games: ['own'] }, /isn’t a standalone game/],
  ['type', {}, {}, { java: false }, /has Java code. Set “Type” to Java mod/],
  ['source', {}, { version: '1.0.1', name: 'Other' }, {}, /version is “1.0.0” in the JAR and “1.0.1” in the source; name is/],
])('names the %s that does not match', async (_, jar, source, changes, message) => {
  expect(await compare(jarFile({}, [], jar), sourceZip([], source), changes)).toMatch(message);
});

it('points at a missing manifest and leaves unreadable files to the checker', async () => {
  expect(await compare(zip([{ name: 'demo/DemoMod.class', data: 'x' }]))).toMatch(/has no META-INF/);
  expect(await compare(jarFile(), zip([{ name: 'README.md', data: 'x' }]))).toMatch(/Zip your project’s src folder/);
  const broken = zip([{ name: 'META-INF/openggf-mod.yaml', data: 'id: demo-mod', size: 2 ** 31 }]);
  expect(await readContents(bytes(broken))).toBeUndefined();
  expect(await compare(Buffer.from('not a zip at all, just some text here'))).toBeUndefined();
});

it('names built and packed files that the checker would refuse', async () => {
  const names = ['gradle/wrapper/gradle-wrapper.jar', 'build/classes/demo/DemoMod.class', 'build/libs/demo.jar', 'old.ZIP'];
  for (const name of names) {
    const source = sourceZip([{ name, data: 'x' }]);
    expect(() => inspect(jarFile(), source)).toThrow();
    expect(await compare(jarFile(), source)).toContain(name);
  }
  expect(await compare(jarFile(), sourceZip(names.map(name => ({ name, data: 'x' }))))).toMatch(/demo\.jar and 1 more\. Zip only your project’s src folder/);
});
