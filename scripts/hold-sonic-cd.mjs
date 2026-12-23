// Keeps Sonic CD out of the built site until the release that plays it is out: no reel,
// poster, styles or menu entries. The rebuild that follows the 0.8 release adds them.
//
// This filters what goes into the build rather than the finished files, so the
// stylesheets get new names when Sonic CD arrives (public/_headers caches them for a year).
import { readFileSync } from 'node:fs';
import { getReleaseData, hasReached, selectHeroVersion, SONIC_CD_SINCE } from '../src/lib/releases.ts';

const HELD = /\bscd\b|-scd\b/;
const MEDIA = /promo-scd(-poster)?\.(mp4|webp)$/;

/** Drops every rule, custom property and font that only the Sonic CD style uses. */
export const dropSonicCdStyles = {
  postcssPlugin: 'hold-sonic-cd',
  OnceExit(root) {
    root.walkRules((rule) => {
      const kept = rule.selectors.filter((s) => !HELD.test(s));
      if (!kept.length) rule.remove();
      else if (kept.length < rule.selectors.length) rule.selectors = kept;
    });
    root.walkDecls((decl) => { if (decl.prop.startsWith('--') && HELD.test(decl.prop)) decl.remove(); });
    root.walkAtRules((at) => {
      if ((at.name.endsWith('keyframes') && HELD.test(at.params))
        || (at.name === 'font-face' && /Squada One/.test(at.toString()))) at.remove();
    });
  },
};

async function isOut(mode) {
  if (mode === 'test') return true; // component tests render every card
  try { process.loadEnvFile(); } catch { /* no .env file */ }
  const { env } = process;
  if (env.SITE_PREVIEW_VERSION) return hasReached(env.SITE_PREVIEW_VERSION, SONIC_CD_SINCE);
  const cache = JSON.parse(readFileSync(new URL('../src/data/releases.cache.json', import.meta.url), 'utf8'));
  const { releases } = await getReleaseData({ token: env.GITHUB_TOKEN, cache });
  return hasReached(selectHeroVersion(releases)?.label, SONIC_CD_SINCE);
}

export function holdSonicCd() {
  let out;
  return {
    name: 'hold-sonic-cd',
    enforce: 'pre',
    async config(_, { mode }) {
      out ??= await isOut(mode);
      return {
        define: { __SONIC_CD_OUT__: JSON.stringify(out) },
        ...(out ? {} : { css: { postcss: { plugins: [dropSonicCdStyles] } } }),
      };
    },
    resolveId(source) {
      if (!out && MEDIA.test(source)) return '\0held-sonic-cd';
    },
    load(id) {
      if (id === '\0held-sonic-cd') return "export default { src: '' };";
    },
  };
}
