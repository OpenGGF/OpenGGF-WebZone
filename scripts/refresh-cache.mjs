// Writes src/data/releases.cache.json from the live API. Run by the webzone
// refresh workflow (scripts/refresh-releases.sh) or locally via `npm run refresh-cache`. Never run in the Pages build.
import { writeFileSync } from 'node:fs';
const API = process.env.RELEASES_API ?? 'https://api.github.com/repos/OpenGGF/OpenGGF/releases?per_page=20';
const headers = { Accept: 'application/vnd.github+json' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
const res = await fetch(API, { headers });
if (!res.ok) { console.error(`refresh-cache: GitHub API ${res.status}`); process.exit(1); }
const data = await res.json();
// Multiplayer racing-server builds (rolling `multi-*` tags) are not game releases.
const norm = data.filter((r) => !/^multi-/i.test(r.tag_name)).map((r) => ({
  tag: r.tag_name, name: r.name || r.tag_name, url: r.html_url, prerelease: !!r.prerelease,
  publishedAt: r.published_at, body: r.body || '',
  assets: (r.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url })),
}));
writeFileSync(new URL('../src/data/releases.cache.json', import.meta.url), JSON.stringify(norm, null, 2) + '\n');
const newest = norm.find((r) => !r.prerelease);
const android = newest?.assets.some((a) => /^OpenGGF-android[\w.-]*\.apk$/i.test(a.name));
console.log(`refresh-cache: wrote ${norm.length} releases. Newest: ${newest?.tag}. Android app: ${android ? 'yes' : 'no'}`);
