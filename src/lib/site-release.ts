// Release data shared by every page of one build. The layout needs the version on all of
// them (it decides which games exist), so the API is asked once, not once per page.
import { getReleaseData, selectHeroVersion, type Release } from './releases';
import { gamesFor } from './games';
import cache from '../data/releases.cache.json';

// Build-time-injected (set SITE_FALLBACK_VERSION in the Pages env / .env); the literal
// is the documented default for local/dev builds only.
const FALLBACK = import.meta.env.SITE_FALLBACK_VERSION ?? 'v0.5';

let once: ReturnType<typeof load> | undefined;
async function load() {
  const { releases, source } = await getReleaseData({ token: import.meta.env.GITHUB_TOKEN, cache: cache as Release[] });
  // SITE_PREVIEW_VERSION shows the site as it will look once that version is out.
  const preview: string | undefined = import.meta.env.SITE_PREVIEW_VERSION;
  const version = preview ? { label: preview, isPre: false } : selectHeroVersion(releases, FALLBACK);
  return { releases, hasData: source !== 'none', version,
    // The build decides once whether Sonic CD's files are in it (scripts/hold-sonic-cd.mjs).
    games: gamesFor(version?.label).filter((g) => g.id !== 'scd' || __SONIC_CD_OUT__) };
}
export const getSiteRelease = () => (once ??= load());
