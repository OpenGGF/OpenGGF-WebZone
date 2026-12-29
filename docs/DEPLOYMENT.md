# Deployment

## Cloudflare Pages
1. Create a Pages project connected to `OpenGGF/OpenGGF-WebZone`. Build command:
   `npm run build`. Output dir: `dist`. Set `NODE_VERSION=24`.
   Pages auto-deploys on push to `master`.
2. Add custom domain `openggf.com` (Cloudflare DNS preferred; otherwise CNAME to `*.pages.dev`).

## Vanity redirects
`/discord` → the Discord invite is a **302 Redirect Rule configured in the Cloudflare
dashboard** (zone level), not a file in this repo. The nav and footer link to `/discord` so the
invite can be rotated in the dashboard without a site rebuild.

Two consequences: the rule is not honoured by `astro dev` or `astro preview`, so `/discord`
404s locally — that is expected, verify against production. And don't add a `public/_redirects`
entry for it; keeping the target in one place is the point.

## Release-triggered refresh (the "latest" promise)
The engine release workflow must notify the website directly after successful
publication. A separate workflow listening for `release: published` will not run
for a release created with the engine's `GITHUB_TOKEN`.
The engine's `notify-website` job belongs in `.github/workflows/release.yml`:

```yaml
jobs:
  # Other jobs, including release, are defined in the engine workflow.
  notify-website:
    needs: release
    runs-on: ubuntu-latest
    permissions: {}
    steps:
      - name: Notify website
        env:
          GH_TOKEN: ${{ secrets.WEBZONE_DISPATCH_PAT }}
        run: |
          if [ -z "$GH_TOKEN" ]; then
            echo "::error ::WEBZONE_DISPATCH_PAT is missing. Configure it and rerun this failed job."
            exit 1
          fi
          gh api --method POST repos/OpenGGF/OpenGGF-WebZone/dispatches \
            -H 'Accept: application/vnd.github+json' \
            -f event_type=engine-release
```

Store `WEBZONE_DISPATCH_PAT` as an Actions secret in **`OpenGGF/OpenGGF`**.
Use a fine-grained PAT with resource owner `OpenGGF`, scoped to
`OpenGGF-WebZone` with **Contents: write** and **Metadata: read**. Complete any
organization approval required for the token. GitHub's "Create a repository dispatch event"
REST endpoint requires *Contents: write* for fine-grained tokens — `contents: read` is not
sufficient and the dispatch call will 403. The webzone `refresh-on-release.yml` then refreshes
the cache, commits, and pushes — which triggers the Pages build. The engine job
becomes active when its workflow change reaches the release branch, `master`.

The Android app is signed and uploaded by hand after the release is public, and GitHub sends no
event for that. So a run started by a release keeps checking each minute, for about an hour, until
the newest release has its APK, and pushes again when it arrives. If it never does, the run fails.
Until then the Android button links to the releases page.

If notification fails, the engine release is already published. Fix the secret
and rerun only the failed notification job; rerunning publication would collide
with the existing release tag. For an immediate website refresh, run:

```bash
gh workflow run refresh-on-release.yml --repo OpenGGF/OpenGGF-WebZone
```

The website workflow also runs hourly as a backstop, which picks up any file added or
removed later. GitHub can start scheduled runs hours late, so after a late upload run
the command above instead of waiting. Verify its run, the resulting cache commit's Cloudflare Pages check,
and the version and download links on `https://openggf.com`.

## Day-of news publishing

Advent posts are pushed on their publish day, never committed early (including
in public PRs). Put each post in `src/content/news/<slug>.md` and its images in
`public/news-assets/<slug>/`; use `image: "/news-assets/<slug>/hero.png"` in front
matter and the same root-relative convention in Markdown. Relative images under
`src/content/news/` also remain supported through Astro's image pipeline.

The shared `getPublishedNews()` build-time filter includes only dates at or
before the build cutoff, across home, news, article routes and RSS. Date-only
values such as `2026-12-01` mean midnight UTC, not a scheduled afternoon release;
the day-of push controls publication. The filter is a backstop, not a publishing
scheduler, and a new build is needed to make a held post visible. It does not
hide committed source or files copied from `public/`.

`src/pages/404.astro` emits `dist/404.html`, disabling Cloudflare Pages' default
SPA fallback so missing post URLs return HTTP 404 instead of the home page with
200. After deployment, check both a real post and an unknown URL before sharing.
Run `npm test` and `npm run build` before pushing; pushing to `master` deploys.

## Mod gallery

The static page at `/mods/` describes the submission requirements.
The optional [creator portal](MOD_PORTAL.md) accepts uploads independently
of the public feed. It is off by default. When enabled, its link takes
precedence over the external submission guide.

To connect the signed gallery, set the URL and public key together and
rebuild WebZone. This also enables the Mods link in the navigation.

| Variable | Value |
| --- | --- |
| `PUBLIC_MOD_CATALOGUE_URL` | HTTPS directory containing `catalogue.json`, `catalogue.sig` and `previews/` |
| `PUBLIC_MOD_CATALOGUE_KEY` | Base64 of the engine's pinned Ed25519 X.509 SubjectPublicKeyInfo DER public key |
| `PUBLIC_MOD_SUBMISSIONS_URL` | Optional HTTPS link to the moderated submission guide |

Get the public key from the maintainer independently of the catalogue host.
Never put the signing key in the website project. The host needs to serve
these static files directly with GET and allow CORS from the website origin.
Keep the metadata pair uncached or revalidated. Preview filenames are
content hashes and can be cached indefinitely.

The browser checks the format 2 signature, expiry, revision and withdrawals,
using its last verified copy for offline visits until expiry. Visitors can
search immediately after a catalogue update without another site deployment.
The page fetches a preview only when requested. It never requests a package.
Use a browser with Ed25519 Web Crypto, Web Locks and local storage enabled.
Tabs share a lock while checking and saving a revision. Network requests
run outside it. Clearing site data also clears the saved revision. Changing
the key starts a new trust history and requires coordinated engine and site builds.

Use Node 24.5.0 or later for `npm test` and the offline checker. Both use
[Web Locks](https://nodejs.org/api/globals.html#navigatorlocks). To check an
unpublished engine export offline, run
`node scripts/check-mod-catalogue.mjs <repo> <public-key.der>`.
The script runs the gallery reader against local files without serving them.
