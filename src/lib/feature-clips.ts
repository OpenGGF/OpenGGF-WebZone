// All footage is local. The build fingerprints each clip and its matching poster.
// See docs/FEATURES.md for the source takes, timing and export settings.
import { PROMO_VIDEO_SCD } from './media';
import discPoster from '../assets/media/promo-scd-poster.webp';

const videos = import.meta.glob<string>('../assets/media/features/*.mp4', { eager: true, import: 'default' });
const posters = import.meta.glob<ImageMetadata>('../assets/media/features/*.webp', { eager: true, import: 'default' });

export interface Clip {
  title: string;
  description: string;
  duration: number;
  src: string;
  poster: ImageMetadata;
  chapters: { label: string; start: number }[];
}

function clip(name: string, title: string, duration: number, description: string, chapters: Clip['chapters'] = []): Clip {
  const path = '../assets/media/features/' + name;
  const src = videos[path + '.mp4'];
  const poster = posters[path + '.webp'];
  if (!src || !poster) throw new Error('Missing feature video or poster for ' + name);
  return { title, description, duration, src, poster, chapters };
}

export const clips = {
  rewind: clip('rewind', 'Live rewind', 16,
    'Sonic loses 124 rings in Flying Battery. The rings fly back as he rewinds, then he jumps on the turret. He tries again in Hill Top and Green Hill too.', [
      { label: 'Flying Battery', start: 0 },
      { label: 'Hill Top', start: 4.5 },
      { label: 'Green Hill', start: 11 },
    ]),
  bossRush: clip('boss-rush', 'Boss Rush', 67,
    'Sonic beats the wrecking ball, picks up rings with the clock stopped and runs straight into the drill car fight. He finishes in a burning Angel Island. The tally shows all three times.', [
      { label: 'Green Hill', start: 0 },
      { label: 'Emerald Hill', start: 18 },
      { label: 'Angel Island', start: 48 },
    ]),
  // Reuse the title reel. Only show it when Sonic CD is in the game list.
  disc: {
    title: 'Sonic CD',
    description: 'Sonic runs through Palmtree Panic, travels through time, chases UFOs in a special stage and takes on a boss.',
    duration: 54, src: PROMO_VIDEO_SCD, poster: discPoster,
    chapters: [
      { label: 'Palmtree Panic', start: 0 },
      { label: 'Time travel', start: 19 },
      { label: 'Special stage', start: 44 },
    ],
  },
  borrowing: clip('borrowing', 'Borrowed characters', 5,
    'Knuckles glides across Green Hill in Sonic 1, grabs the cliff and climbs onto the ledge.'),
  sidekicks: clip('sidekicks', 'Custom sidekicks', 5,
    'Knuckles leads a mixed team down Flying Battery’s sloping deck. One by one they jump after him.'),
  heroes: clip('heroes', 'Heroes mode', 11,
    'Control passes from Sonic to Tails to Knuckles, who breaks through a wall in Marble Garden. Tails flies over spikes and Knuckles climbs in IceCap.'),
  competition: clip('competition', 'Sonic 2 split screen', 5,
    'Sonic races on the top half of the screen and Tails on the bottom. Both go round the Emerald Hill loop.'),
  timeAttack: clip('time-attack', 'Time Attack', 9,
    'A player runs through Green Hill with 26 coloured ghosts replaying recorded inputs. The live standings change as they overtake one another.'),
  micaTalon: clip('mica-talon', 'Mica & Talon', 6,
    'Talon takes off, catches Mica in mid-air and carries Mica through the trees on Angel Island.'),
  stageplay: clip('stageplay', 'Stageplay', 12,
    'In the short film Day Off, Sonic meets a Motobug going the wrong way round Green Hill’s loop. The Motobug is taking the day off.'),
  trace: clip('trace', 'Comparing a replay', 12,
    'The original game and OpenGGF play The Doomsday Zone side by side. With identical inputs, the ring counters tick down together.'),
};
