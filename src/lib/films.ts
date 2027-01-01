// Published films from the OpenGGF campaign. Ordinary links keep YouTube off the
// page until the visitor explicitly follows one.
export const films = {
  overview: 'Ipaud2lDObk',
  trace: 'RJNYfgkgjxQ',
  widescreen: 'dVH_4t1qYUU',
  rewind: 'yirBhgGUHwk',
  sidekicks: 'sfclzd_oQAQ',
  borrowing: 'rvijzkHdH-M',
  mods: 'mNeqSnqJWt4',
  stageplay: 'uT_rbKQKhIQ',
  heroes: '2TmdICyoXmE',
  extras: 'zkAkMyEWNVg',
  bossRush: 'LexTFhh9T_8',
  timeAttack: 'na5CuSnQz0c',
  eggmansSky: 'nWO4m-zYkiI',
  release: 'kSGWFHe0zXA',
};

export const watch = (video: string) => 'https://www.youtube.com/watch?v=' + video;

export const modFilms = [
  { day: '08', video: 'N8YvBOKYWB0', name: 'Flappy Tails', text: 'One button to fly Tails through five Sonic 3 & Knuckles zones.' },
  { day: '09', video: 'YCbZ3B_ABYc', name: 'Starfall Frontier', text: 'Dig into Angel Island, gather materials and build a base.' },
  { day: '11', video: 'FEf3Q8ThVMs', name: 'Infinite Sonic', text: 'See how far you can get on an endless course made from Sonic 1.' },
  { day: '13', video: 'vEzzA8iS_NM', name: 'Starpost Valley', text: 'The credits have rolled. Time to plant some crops.' },
  { day: '16', video: '13hVRdXB078', name: 'Sonic3K Chaos Mode', text: 'A random effect changes the rules every time the clock runs down.' },
  { day: '18', video: 'NbmCubniX2Y', name: 'Typing of the Hedgehog', text: 'Type the word over each badnik to knock it out.' },
  { day: '19', video: 'WUsVmBo0-IU', name: 'Sonic Survivors', text: 'Fight off waves of badniks in Sonic 2 and pick upgrades as you go.' },
  { day: '20', video: 'twhcAuBgSzU', name: 'Slay the Robotnik', text: 'Build a deck of cards for a turn-based fight through Sonic 3 & Knuckles.' },
  { day: '21', video: 'Hh36l3oLApA', name: 'Three Islands', text: 'Take a party of heroes on a role-playing adventure across three cartridges.' },
  { day: '22', video: 'PKzarfOj-2Q', name: 'Super Sonic Bros.', text: 'Up to four players try to knock each other off the stage.' },
  { day: '23', video: 'FkpHO2FdC9w', name: 'Sitar Hero', text: 'Play along with the music in your ROMs, together or head to head.' },
  { day: '24', video: films.eggmansSky, name: 'Eggman’s Sky', text: 'Fly from planet to planet, each built out of a zone from your games.' },
];

// The original articles pre-date the tour. Keep their historical text and
// publication dates intact, and surface the film mentioned in each one.
export const articleFilms: Record<string, { video: string; section: string; label: string }> = {
  '2026-12-01-advent-what-is-openggf': { video: films.overview, section: 'contents', label: 'Explore the features' },
  '2026-12-02-inside-the-trace-system': { video: films.trace, section: 'accuracy', label: 'Compare two runs' },
  '2026-12-03-one-engine-three-games': { video: films.widescreen, section: 'widescreen', label: 'Switch screen widths' },
  '2026-12-04-how-rewind-works': { video: films.rewind, section: 'rewind', label: 'See rewind in action' },
  '2026-12-06-feature-donation': { video: films.borrowing, section: 'teams', label: 'Build a team' },
  '2026-12-07-mods-without-rom-hacking': { video: films.mods, section: 'mods', label: 'Find a mod to play' },
  '2026-12-10-stageplay': { video: films.stageplay, section: 'stageplay', label: 'Watch a scene from Day Off' },
  '2026-12-24-eggmans-sky': { video: films.eggmansSky, section: 'film-title', label: 'See the other mods' },
  '2026-12-25-openggf-0-8-beta': { video: films.release, section: 'contents', label: 'Explore the features' },
};
