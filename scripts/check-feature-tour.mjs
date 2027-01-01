// Optional real-browser check against a production build (0.8 or newer).
// Uses the project's Playwright dependency and a Chromium with H.264 support.
import assert from 'node:assert/strict';
import { preview } from 'astro';
import { chromium } from 'playwright-core';

const site = await preview({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
const baseURL = 'http://127.0.0.1:' + site.port;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' });
  const page = await browser.newPage({ baseURL, reducedMotion: 'reduce' });
  const errors = [];
  const videos = new Set();
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('response', (res) => { if (res.status() >= 400) errors.push(res.url()); });
  page.on('request', (request) => {
    const { origin, pathname } = new URL(request.url());
    if (origin !== baseURL) errors.push('Unexpected third-party request to ' + origin);
    if (pathname.endsWith('.mp4')) videos.add(pathname);
  });
  page.setDefaultTimeout(8000);

  await page.goto('/features/?card=s2');
  assert.equal(videos.size, 0, 'Clips should wait for a click');
  const playing = (section, time = 0) => page.waitForFunction(([section, time]) => {
    const video = document.querySelector(section + ' video');
    return !video.paused && video.readyState >= 2 && video.currentTime >= time && video.currentTime < time + 2;
  }, [section, time]);

  // The first action must also seek when the browser has no metadata yet.
  await page.locator('#boss-rush [data-start="48"]').click();
  await playing('#boss-rush', 48);
  await page.locator('#boss-rush [data-start="48"][aria-current]').waitFor();
  assert.equal(videos.size, 1);
  await page.locator('#rewind .start').press('Enter');
  await playing('#rewind');
  assert.ok(await page.locator('#boss-rush video').evaluate((v) => v.paused));
  assert.ok(await page.locator('#rewind video').evaluate((v) => v.controls && v === document.activeElement));
  await page.locator('#rewind video').evaluate((v) => { v.currentTime = v.duration - 0.1; });
  await page.locator('#rewind .start:focus').waitFor();
  assert.equal(await page.locator('#rewind [aria-current]').count(), 0);

  for (const section of ['disc', 'borrowing', 'sidekicks', 'heroes', 'competition', 'time-attack', 'mods', 'stageplay', 'accuracy']) {
    await page.locator('#' + section + ' .start').click();
    await playing('#' + section);
  }
  assert.equal(videos.size, 11);

  await page.locator('#width-800').press('ArrowLeft');
  await page.locator('[for="width-528"] + img:visible').waitFor();
  for (const width of [320, 400, 528, 800]) {
    await page.locator(`[for="width-${width}"]`).click();
    const image = page.locator('#widescreen img:visible');
    await image.evaluate((img) => img.decode());
    assert.equal(await image.evaluate((img) => img.naturalWidth), width);
  }

  await page.setViewportSize({ width: 320, height: 720 });
  for (const card of ['s1', 's2', 'scd', 's3k']) {
    await page.goto('/features/?card=' + card);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), card + ' overflows');
  }
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('#nav-more a[href="/#faq"]').click();
  await page.waitForURL('/#faq');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?card=s1');
  await page.waitForFunction(() => !document.querySelector('[data-variant="s1"] video').paused);
  await page.locator('#features .start').first().click();
  await playing('#features');
  await page.waitForFunction(() => document.querySelector('.rtc-pause').textContent === 'Play');
  assert.ok(await page.locator('.promo-video').evaluateAll((reels) => reels.every((v) => v.paused)));
  await page.locator('.rtc-pause').click();
  await page.waitForFunction(() => document.querySelector('#features video').paused);
  assert.deepEqual(errors, []);

  // Cloudflare Pages may return a whole file with status 200, even for a
  // byte-range request. Reproduce it independently of the preview server.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const release = Promise.withResolvers();
  let requests = 0;
  await page.route('**/boss-rush.*.mp4', async (route) => {
    requests++;
    await release.promise;
    const path = 'dist' + new URL(route.request().url()).pathname;
    await route.fulfill({ status: 200, path, contentType: 'video/mp4' });
  });
  await page.goto('/features/');
  const last = page.locator('#boss-rush [data-start="48"]');
  await last.click();
  await page.locator('#boss-rush .loading button').click();
  assert.ok(await page.locator('#boss-rush .start').isVisible());
  await last.click();
  await page.locator('#rewind .start').click();
  await playing('#rewind');
  assert.ok(await page.locator('#boss-rush .loading').isHidden());
  await page.locator('#boss-rush [data-start="18"]').click();
  await last.click();
  release.resolve();
  await playing('#boss-rush', 48);
  await page.locator('#boss-rush [data-start="18"]').click();
  await playing('#boss-rush', 18);
  assert.equal(requests, 3, 'A change of scene should reuse one download');
  assert.deepEqual(errors, []);

  const plain = await browser.newPage({ baseURL, javaScriptEnabled: false });
  await plain.goto('/features/');
  assert.equal(await plain.locator('video[controls]').count(), 11);
  assert.equal(await plain.locator('[data-clip] button:visible').count(), 0);
  await plain.locator('[for="width-320"]').click();
  assert.ok(await plain.locator('[for="width-320"] + img').isVisible());
  console.log('Feature tour playback, chapters, widths, mobile navigation and no-script controls passed.');
} finally {
  await browser?.close();
  await site.stop();
}
