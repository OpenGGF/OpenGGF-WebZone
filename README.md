# OpenGGF WebZone

The marketing + documentation website for **[OpenGGF](https://github.com/OpenGGF/OpenGGF)** — an
community-made, open-source, OpenGL-accelerated Sonic engine written in Java. Live at
**[openggf.com](https://openggf.com)**.

It's a static site: an animated, Sonic-title-card-themed homepage, a docs section synced from the
engine repo, download/release data pulled from GitHub Releases, and full-text search.

## Tech stack

- **[Astro 6](https://astro.build)** — static site generator (zero JS shipped by default)
- **[GSAP](https://gsap.com)** + CSS keyframes — title-card animations
- **[Pagefind](https://pagefind.app)** — static, build-time full-text search
- **[Vitest 4](https://vitest.dev)** — component/unit tests (Astro Container API + `playwright-core` for screenshots)
- Self-hosted fonts, FontAwesome (free), YAML-driven data
- Hosted on **Cloudflare Pages**

## Quick start

Requires **Node 24** and npm.

```bash
npm install
npm run dev        # local dev server (http://localhost:4321)
```

| Script | Description |
|--------|-------------|
| `npm run dev` | Astro dev server with HMR. *(Search is inert here — Pagefind only indexes a real build.)* |
| `npm run build` | Production build to `dist/`, then runs Pagefind to generate the search index. |
| `npm run build:astro` | Astro build only (skips Pagefind). |
| `npm run preview` | Serve the built `dist/` locally — use this to test search. |
| `npm test` | Run the Vitest suite. |
| `npm run sync-docs` | Regenerate `src/content/docs/` from the engine repo (see below). |
| `npm run refresh-cache` | Refresh the cached GitHub Releases data. |

## Project structure

```
src/
  components/      UI components — title cards (S1/S2/S3&K), nav, sections, etc.
  layouts/         BaseLayout (random title-card selection, global head)
  pages/           index.astro, docs/, news/, rss.xml.ts
  content/         docs/ (synced from the engine — see below) and news/
  data/            YAML data + releases.cache.json (release fallback)
  lib/             releases.ts (GitHub Releases), platforms.ts, media.ts, motion.ts
  scripts/         client-side TS (animations, search)
  styles/          tokens.css (design tokens, @font-face)
scripts/           build-time Node scripts (sync-docs, refresh-cache)
test/              Vitest suite
public/            static assets — fonts, /media (promo videos), favicon
docs/DEPLOYMENT.md deployment + release-refresh wiring
```

## Title cards

The homepage shows **one of four Sonic title cards (Sonic 1, Sonic 2, Sonic CD, Sonic 3&K) at random**
per page load, each faithfully recreating its game's title screen. After the card animates in,
the background reveals a looping, muted **promo video** of the engine (dimmed by a scrim for
legibility). The clips are encoded at the game's native pixel-art resolution and upscaled
nearest-neighbour (`image-rendering: pixelated`) so they stay crisp and small.

Per-card video sources live in [`src/lib/media.ts`](src/lib/media.ts) — drop a clip in
`src/assets/media/` and import it in the relevant constant. The build gives it a
content-hashed URL under `/_astro`, which `public/_headers` caches for a year.

The card a visit draws also dresses the rest of the site. `html[data-titlecard]` is set before
first paint in `BaseLayout.astro`, `tokens.css` maps it to colours and lettering, and
`PageCard.astro` turns it into the banner on every inner page. The home page draws a new card
each load and the other pages keep it for the session. Add `?card=s1` (`s2`, `scd`, `s3k`) to
any URL to pick one.

The games themselves are listed in [`src/lib/games.ts`](src/lib/games.ts). **Sonic CD has
`since: 0.8`, so its card, panel and FAQ entry stay hidden until the latest stable release is 0.8
or newer** and appear with the first build after that. Until then `scripts/hold-sonic-cd.mjs` also
keeps its reel, poster, styles and mod menu entries out of the build. To see the site as it will look then:

```bash
SITE_PREVIEW_VERSION=v0.8.0 npm run dev
```

## Feature tour

The [feature tour](src/pages/features.astro) and home page use short, silent
gameplay clips that start on request. See [Feature tour maintenance](docs/FEATURES.md)
for the source takes, campaign films, export settings and browser checks.

## Content pipelines

**Docs** under `src/content/docs/` are **generated**, not hand-edited. `npm run sync-docs` reads
the engine repo's `docs/guide/` and selected root markdown files, rewrites cross-links, and writes
them here (the directory is wiped and regenerated each run). Images under `docs/guide/` are copied
beside their pages with the same layout, so relative image links keep working and Astro optimises
them; a relative image outside the synced guide is pointed at its raw file on GitHub. It expects an engine checkout at
`../sonic-engine` (override with `--engine-path` or `OPENGGF_ENGINE_PATH`). Links to other engine files
use `develop`; for a release, check out its tag and pass it too:
`npm run sync-docs -- --ref v0.8.20261225`. To change doc *prose*
links, edit them in the engine repo, not here.

**Releases** (download buttons, releases list) come from the GitHub Releases API for
`OpenGGF/OpenGGF` ([`src/lib/releases.ts`](src/lib/releases.ts)), with
[`src/data/releases.cache.json`](src/data/releases.cache.json) as a build-time fallback.
`npm run refresh-cache` updates that cache; a published engine release can trigger it automatically
(see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)).

## Deployment

Auto-deploys via **Cloudflare Pages** on push to the default branch.
Build command `npm run build`, output `dist`, `NODE_VERSION=24`. Full setup — including the
release-triggered cache refresh — is in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## License

See the [engine repository](https://github.com/OpenGGF/OpenGGF/blob/develop/LICENSE).
