import { expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ModGallery from '../../src/components/ModGallery.astro';
import ModPortal from '../../src/components/ModPortal.astro';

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
  for (const prompt of ['Sign in with GitHub', 'Pack ID', 'Version', 'Screenshots (optional)', 'Asset sources',
    'Submit for review', 'Public queue', 'Approve for signing', 'Withdraw from the next catalogue'])
    expect(page).toContain(prompt);
  expect(page).toMatch(/type="checkbox" required[^>]*>\s*<span[^>]*>I’ve read <a href="#rules"/);
  expect(page.match(/id="rules"/g)).toHaveLength(1);
  expect(page).toMatch(/id="moderation" hidden/);
  expect(page).toMatch(/id="manage" hidden/);
  expect(page).toMatch(/id="submit-pack" hidden/);
});
