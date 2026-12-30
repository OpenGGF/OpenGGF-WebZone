import { expect, it } from 'vitest';
import { parseManifest } from '../../src/lib/mod-manifest';
import { manifest } from '../portal/java-fixtures';

const problems = (text: string, java = true) => parseManifest(new TextEncoder().encode(text), java).problems;

it('reads what the summary shows', () => {
  expect(parseManifest(new TextEncoder().encode('\ufeff' + manifest({ name: "'Sam''s Mod'", authors: '[Ada, Sam]', description: '>-\n  Two\n  lines' })), true))
    .toMatchObject({ id: 'demo-mod', name: 'Sam’s Mod'.replace('’', "'"), authors: ['Ada', 'Sam'], description: 'Two lines', problems: [] });
});

it.each<[string, string, RegExp]>([
  ['an ID with capitals', manifest({ id: 'My Mod' }), /^Line 2: id is “My Mod”\. Use only lower-case letters/],
  ['a short version', manifest({ version: '1.0' }), /^Line 4: version is “1\.0”\. Use three whole numbers, like 1\.0\.0\.$/],
  ['a missing version', manifest({ version: null }), /^add a version, such as version: 1\.0\.0$/],
  ['an unknown game', manifest({ baseGame: 'sonic2' }), /^Line 9: baseGame is “sonic2”\. Use s1, s2, s3k or scd, or any if/],
  ['a standalone game with a base game', manifest({ type: 'standalone' }), /^Line 9: a standalone game doesn’t use baseGame/],
  ['no main class', manifest({ entrypoint: null }), /entrypoint/],
  ['a missing quote mark', manifest({ name: '"Ada' }), /^Line \d+: we can’t read this line/],
  ['tabs', 'id: demo-mod\n\tname: x\n', /^Line 2: we can’t read this line/],
  ['a missing list the game needs', manifest({ dependencies: null }), /^write this line as dependencies: \[\]$/],
  ['an empty setting', manifest({ artOverrides: '' }), /^Line 13: write this line as artOverrides: \{\}$/],
  ['no format version', manifest({ formatVersion: null }), /^write this line as formatVersion: 1$/],
  ['a setting the game doesn’t know', manifest({ homepage: 'x' }), /^Line 14: OpenGGF doesn’t know the setting “homepage”\. Take this line out\.$/],
  ['valid YAML the checker refuses', manifest({ name: '"A\\u0062a"' }), /^Line 3: write name as plain text/],
])('explains %s', (_, text, message) => {
  expect(problems(text)).toEqual([expect.stringMatching(message)]);
});

it('lists every problem at once', () => {
  expect(problems(manifest({ id: 'A', version: 'x', baseGame: 'x' }))).toHaveLength(3);
  expect(problems(manifest({ baseGame: 'any', entrypoint: null }), false)).toEqual([expect.stringMatching(/A pack without code is for one game/)]);
});

it('guesses which setting a misspelt one was', () => {
  expect(problems(manifest({ audioOverrides: null, audioOverides: '{}' }))).toContain('Line 13: OpenGGF doesn’t know the setting “audioOverides”. Did you mean audioOverrides?');
});
