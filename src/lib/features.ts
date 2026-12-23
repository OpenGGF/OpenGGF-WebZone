// What the engine adds to the originals. Each links to the post or guide that explains it.
const ART = '/news-assets';
export const WIDESCREEN = {
  narrow: `${ART}/2026-12-03-one-engine-three-games/ehz-320.png`,
  wide: `${ART}/2026-12-03-one-engine-three-games/ehz-400.png`,
  href: '/news/2026-12-03-one-engine-three-games',
};
export const FEATURES = [
  { title: 'Rewind', href: '/news/2026-12-04-how-rewind-works',
    art: `${ART}/2026-12-04-how-rewind-works/masher-hit.png`,
    alt: 'Sonic knocked back by a Masher on an Emerald Hill bridge, his rings scattering',
    text: 'Hold a key and the game and its music run backwards. Let go and play on.' },
  { title: 'Borrowed characters', href: '/news/2026-12-06-feature-donation', tag: 'Experimental',
    art: `${ART}/2026-12-06-feature-donation/knuckles-climb.png`,
    alt: 'Knuckles climbing a cliff in Sonic 1’s Green Hill Zone',
    text: 'Put Tails or Knuckles in Sonic 1, or run Sonic 2 with Sonic 3’s save screen.' },
  { title: 'Mods', href: '/news/2026-12-07-mods-without-rom-hacking',
    art: `${ART}/2026-12-07-mods-without-rom-hacking/act-practice-ghost.png`,
    alt: 'Sonic racing a grey ghost of his last attempt in Green Hill Zone',
    text: 'Written in plain Java, with no ROM hacking and no Sega files inside.' },
  { title: 'Stageplay', href: '/news/2026-12-10-stageplay', tag: 'Experimental',
    art: `${ART}/2026-12-10-stageplay/long-drive.png`,
    alt: 'A Motobug saying “Long drive” to Tails in Emerald Hill Zone',
    text: 'Direct short films with the games’ own cast, levels and physics.' },
];
export const FEATURE_ART = [WIDESCREEN.narrow, WIDESCREEN.wide, ...FEATURES.map((f) => f.art)];
