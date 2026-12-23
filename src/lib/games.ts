// The games OpenGGF plays, and the title card each lends the site. A visit picks one
// card at random; tokens.css then dresses every page in that card's colours and type.
import {
  PROMO_POSTER_S1, PROMO_POSTER_S2, PROMO_POSTER_S3K, PROMO_POSTER_SCD,
} from './media';

export interface Game {
  id: 's1' | 's2' | 's3k' | 'scd';
  name: string;
  /** Lettering for the game's panel; lower case where the title font's look needs it. */
  card: string;
  status: string;
  detail: string;
  poster: string;
  /** First OpenGGF version that plays it. The site leaves the game out until then. */
  since?: number;
}

export const GAMES: Game[] = [
  { id: 's1', name: 'Sonic the Hedgehog', card: 'Sonic 1', poster: PROMO_POSTER_S1,
    status: 'Playable start to finish',
    detail: 'Every zone and boss, the special stages, Labyrinth’s water, the ending and the demos.' },
  { id: 's2', name: 'Sonic the Hedgehog 2', card: 'Sonic 2', poster: PROMO_POSTER_S2,
    status: 'Playable start to finish',
    detail: 'Every zone and boss, with Tails, Super Sonic, the special stages and Knuckles in Sonic 2.' },
  { id: 'scd', name: 'Sonic CD', card: 'Sonic CD', poster: PROMO_POSTER_SCD, since: 0.8,
    status: 'Development preview',
    detail: 'All seven zones, time travel, the special stages and both endings, from your own USA disc image.' },
  { id: 's3k', name: 'Sonic 3 & Knuckles', card: 'Sonic 3 & K', poster: PROMO_POSTER_S3K,
    status: 'Beta',
    detail: 'Sonic, Tails and Knuckles from Angel Island to the endings, with every route still in testing.' },
];

/** Games in this release line, e.g. "v0.8.20261225" → 0.8 and up includes Sonic CD. */
export function gamesFor(version: string | undefined, all: Game[] = GAMES): Game[] {
  const m = version?.match(/(\d+)\.(\d+)/);
  // Compare as major*1000+minor: 0.10 is newer than 0.8.
  const rank = m ? Number(m[1]) * 1000 + Number(m[2]) : 0;
  return all.filter(({ since }) => {
    if (since === undefined) return true;
    const [major, minor = '0'] = String(since).split('.');
    return rank >= Number(major) * 1000 + Number(minor);
  });
}

/** "Sonic 1, Sonic 2 and Sonic 3 & Knuckles", for sentences. */
export function gameList(games: Game[]): string {
  const names = games.map((g) => (g.id === 's3k' ? g.name : g.card));
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export const countWord = (n: number) => ['No', 'One', 'Two', 'Three', 'Four', 'Five'][n] ?? String(n);
