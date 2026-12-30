import { expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ModGallery from '../../src/components/ModGallery.astro';
import ModPortal from '../../src/components/ModPortal.astro';
import { openLicences, otherLicence, privateSource } from '../../src/lib/java-submission';
import { validText } from '../../src/lib/mod-submission';

it('keeps the portal offline without configuration and preserves the external submission guide', async () => {
  const container = await AstroContainer.create();
  const page = await container.renderToString(ModPortal, { props: { enabled: false } });
  expect(page).toContain('Submissions are offline');
  expect(page).not.toContain('/api/mods/login');
  expect(page).not.toContain('<form');
  expect(page).toContain('What we can’t accept');
  const gallery = await container.renderToString(ModGallery, { props: { submissions: 'https://guide.invalid/' } });
  expect(gallery).not.toContain('/mods/submit/');
  expect(gallery).toContain('href="https://guide.invalid/"');
});

it('opens submissions before a catalogue exists and exposes a report route once it does', async () => {
  const container = await AstroContainer.create();
  const gallery = await container.renderToString(ModGallery, { props: { portal: true } });
  expect(gallery).toContain('href="/mods/submit/"');
  expect(gallery).not.toContain('Report this release');
  const live = await container.renderToString(ModGallery, {
    props: { portal: true, url: 'https://mods.invalid/', pin: 'pin', submissions: 'https://guide.invalid/' },
  });
  expect(live).toContain('Report this release');
  expect(live).toContain('data-moderated="on"');
  expect(live).not.toContain('https://guide.invalid/');
  const page = await container.renderToString(ModPortal, { props: { enabled: true } });
  for (const prompt of ['Sign in with GitHub', 'Choose a file', 'Choose a folder', 'Here’s what we read from your mod',
    'Who made the art, music and sound?', 'Pictures (optional)', 'Send my mod', 'Public queue', 'Approve for signing', 'Withdraw from the next catalogue'])
    expect(page).toContain(prompt);
  expect(page).toMatch(/name="rights" type="checkbox" required[^>]*>\s*<span[^>]*>I have permission to share everything in this mod.*<a href="#rules"/);
  expect(page.match(/id="rules"/g)).toHaveLength(1);
  expect(page).toMatch(/id="moderation" hidden/);
  expect(page).toMatch(/id="manage" hidden/);
  expect(page).toMatch(/id="submit-pack" hidden/);
});

it('offers Java mods only when they are switched on and says what happens to the code', async () => {
  const container = await AstroContainer.create();
  const render = (props: object) => container.renderToString(ModPortal, { props: { enabled: true, ...props } });
  const off = await render({});
  expect(off).toContain('data-java="off"');
  const on = (await render({ java: true })).replace(/\s+/g, ' ');
  expect(on).toContain('data-java="on"');
  for (const text of ['Our reviewers read your source, build the mod from it and publish that build on the Marketplace.',
    'We never run your build scripts.', 'Players are still asked before any code runs.']) {
    expect(on).toContain(text);
    expect(off).not.toContain(text);
  }
  for (const page of [off, on]) {
    expect(page).toContain('The name players will see. It doesn’t have to be your GitHub name.');
    expect(page).toMatch(/<input name="displayName"(?![^>]*value)/);
  }
  // Nobody types again what the mod already says.
  for (const page of [off, on]) expect(page).not.toMatch(/name="(mod|version|kind|games|baseGame|repository|source|pack)"/);
  // Every answer about the source has to fit the licence rules it is stored under.
  const answers = [...on.matchAll(/<option value="([^"]*)"[^>]*>(Yes|No), /g)].map(match => match[1]);
  expect(answers).toEqual([privateSource, ...openLicences, otherLicence]);
  for (const answer of answers) expect(validText(answer === otherLicence ? answer + 'x'.repeat(100) : answer, 128)).toBe(true);
  // Private comes first, so publishing source is always the creator's own choice.
  expect(answers[0]).toBe(privateSource);
  expect(on).toMatch(/name="otherLicence" maxlength="100"/);
  expect(off).not.toContain('Can we publish your source code?');
  // Reviewers keep their tools even while new Java mods are switched off.
  for (const page of [off, on]) for (const text of ['I read the source', 'Our own build from this source was tested',
    'It isn’t a safety check', 'an empty list proves nothing']) expect(page).toContain(text);
  expect(on).not.toMatch(/\b(store|shop)\b/i);
});
