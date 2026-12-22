import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { run } from '../../scripts/mod-portal.mjs';
import { exporter, harness, hash, origin, pack, payload, shot, validator } from './harness';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function setup() {
  const backend = harness();
  const kit = mkdtempSync(join(tmpdir(), 'portal-test-'));
  onTestFinished(() => rmSync(kit, { recursive: true, force: true }));
  const env = { MOD_PORTAL_ORIGIN: origin, MOD_VALIDATOR_TOKEN: validator, MOD_EXPORT_TOKEN: exporter };
  vi.stubEnv('MOD_VALIDATOR_TOKEN', validator);
  vi.stubEnv('MOD_EXPORT_TOKEN', exporter);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(init.redirect).toBe('error');
    expect(url.startsWith(origin + '/api/mods/')).toBe(true);
    const token = new Headers(init.headers).get('authorization')!.slice(7);
    return backend.request(new URL(url).pathname.slice('/api/mods/'.length), token,
      init.body ? JSON.parse(String(init.body)) : undefined);
  });
  const stub = (script: string) => writeFileSync(join(kit, 'ggfmod'), 'set -eu\n' + script);
  return { ...backend, env, kit, stub };
}

it('checks private files, hands the SDK matching listings and exports only moderator-approved bytes', async () => {
  const { request, kit, env, stub } = setup();
  stub(`
    test "$1 $2 $3 $5 $7" = "catalogue check --input --listings --revoke-file"
    if env | grep -qE '^MOD_(VALIDATOR|EXPORT)_TOKEN='; then exit 2; fi
    test -f "$4/${hash(pack())}.jar"
    test -f "$6/sky-music/1.png"
    test -f "$6/sky-music/listing.json"
    test -f "$8"
    echo 'Checked 1 submissions without signing'
  `);
  const { ref } = await (await request('submissions', 1, payload([pack(), shot]))).json();
  await request('files/' + ref + '/0', 1, pack());
  await request('files/' + ref + '/1', 1, shot);
  await run('check', kit, undefined, env);
  expect((await (await request('export', exporter)).json()).refs).toEqual([]);
  await request('decide/' + ref, 12, { decision: 'approved', tested: true, featured: true, sha256: hash(pack()) });
  const output = join(kit, 'out');
  await run('export', kit, output, env);
  const listing = JSON.parse(readFileSync(join(output, 'listings/sky-music/listing.json'), 'utf8'));
  expect(listing).toEqual({
    version: '1.0.0', baseGame: 's2', kind: 'MUSIC', sha256: hash(pack()), featured: true,
    added: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), licence: 'Original', notes: 'New music',
    provenance: 'Made with the sample generator',
  });
  expect(readFileSync(join(output, 'input', hash(pack()) + '.jar'))).toEqual(pack());
  expect(readFileSync(join(output, 'listings/sky-music/1.png'))).toEqual(shot);
  await expect(run('export', kit, output, env)).rejects.toThrow(/EEXIST/);
  expect(existsSync(join(output, 'withdrawn.txt'))).toBe(true);
});

it('distinguishes an unavailable validator or corrupt storage from an SDK rejection', async () => {
  const { request, kit, env, stub, objects } = setup();
  const { ref } = await (await request('submissions', 1, payload())).json();
  await request('files/' + ref + '/0', 1, pack());
  const state = async () => (await (await request('dashboard', 1)).json()).mine[0].state;
  for (const diagnostic of ['', 'CATALOGUE_REJECTED No space left on device',
    'CATALOGUE_REJECTED /tmp/1.png: Permission denied', 'CLI_INPUT_INVALID Invalid path',
    'CATALOGUE_REJECTED Catalogue package failed validation: Input/output error',
    'CATALOGUE_REJECTED Unable to open OGG/Vorbis stream: 3', // STBVorbis.VORBIS_outofmem
    'CATALOGUE_REJECTED Unable to open OGG/Vorbis stream: 6', // STBVorbis.VORBIS_file_open_failure
    'CATALOGUE_REJECTED Unable to open OGG/Vorbis stream: 301',
    'CATALOGUE_REJECTED Unknown SDK error']) {
    stub("echo 'ERROR " + diagnostic + "'\nexit 1");
    await expect(run('check', kit, undefined, env)).rejects.toThrow('incomplete');
    expect(await state()).toBe('checking');
    expect(objects.size).toBe(1);
  }
  const [key] = objects.keys();
  objects.set(key, pack(4));
  stub("echo 'Checked 1 submissions without signing'");
  await expect(run('check', kit, undefined, env)).rejects.toThrow('incomplete');
  expect(await state()).toBe('checking');
  objects.set(key, pack());
  stub("echo 'ERROR CATALOGUE_REJECTED Review game or pack kind does not match sky-music'\nexit 1");
  await run('check', kit, undefined, env);
  expect(await state()).toBe('invalid');
  const item = (await (await request('dashboard', 1)).json()).mine[0];
  expect(item.feedback).toContain('game or pack type');
  expect(item.feedback).not.toContain('sky-music');
});

it.each([
  'Unable to open OGG/Vorbis stream: 30', // STBVorbis.VORBIS_missing_capture_pattern
  'Loop metadata exceeds decoded source frames',
  'Not a little-endian RIFF file',
  'Catalogue package failed validation: Unknown stock art key "ring" for s2',
  'Invalid baked sheet: bad magic',
])('returns a definite content error to the creator for %s', async diagnostic => {
  const { request, kit, env, stub } = setup();
  const { ref } = await (await request('submissions', 1, payload())).json();
  await request('files/' + ref + '/0', 1, pack());
  stub("echo 'ERROR CATALOGUE_REJECTED " + diagnostic + "'\nexit 1");
  await run('check', kit, undefined, env);
  const item = (await (await request('dashboard', 1)).json()).mine[0];
  expect(item.state).toBe('invalid');
  expect(item.feedback).toContain('SDK rejected the pack');
  expect(item.feedback).not.toContain(diagnostic);
});

it('discards an export if the approved set changes during transfer', async () => {
  const { request, kit, env, stub, submit } = setup();
  const { ref, approve } = await submit();
  await request('decide/' + ref, 12, approve);
  stub("echo 'Checked 1 submissions without signing'");
  const transport = globalThis.fetch;
  let snapshots = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/export') && ++snapshots === 2)
      await request('withdraw/' + ref, 12, { sha256: approve.sha256, reason: 'Recalled' });
    return transport(url, init);
  });
  const output = join(kit, 'stale');
  await expect(run('export', kit, output, env)).rejects.toThrow('changed during export');
  expect(existsSync(output)).toBe(false);
});
