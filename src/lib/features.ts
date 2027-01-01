import { clips } from './feature-clips';
import { countWord, gameList, type Game } from './games';

// Use the same game set as the title cards, including in older release previews.
export function highlights(games: Game[]) {
  const cd = games.some((game) => game.id === 'scd');
  return [
    {
      id: 'rewind',
      clip: clips.rewind,
      scope: 'All ' + countWord(games.length).toLowerCase() + ' games',
      text: 'Hold R or the left bumper to wind back the game, sound and all. Let go to try that jump again in ' + gameList(games) + '.',
      link: 'Rewind controls',
    },
    ...(cd ? [{
      id: 'boss-rush',
      clip: clips.bossRush,
      scope: 'Three cartridges',
      text: 'Run straight from one boss to the next in Sonic 1, Sonic 2 and Sonic 3 & Knuckles. Pick your own order or take on all 49 fights as Sonic. Sonic CD support is still to be confirmed.',
      link: 'How to set up a run',
    }] : []),
  ];
}

export const moreFeatures = [
  { id: 'teams', clip: clips.borrowing, text: 'Lend Knuckles to Sonic 1 or give Sonic 2 the save screen from Sonic 3 & Knuckles.' },
  { id: 'racing', clip: clips.timeAttack, text: 'Race your best ghost or join a room with other players on desktop.' },
  { id: 'mods', clip: clips.micaTalon, title: 'Mods', text: 'Try Mica and Talon, then see what else you can play from the mod browser.' },
  { id: 'create', clip: clips.stageplay, text: 'Direct a film with the games’ own cast and physics in this experimental tool.' },
];
