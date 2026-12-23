import { describe, it, expect } from 'vitest';
import { countWord, gamesFor, gameList } from '../../src/lib/games';

const ids = (v?: string) => gamesFor(v).map((g) => g.id);

describe('gamesFor', () => {
  it('leaves Sonic CD out until 0.8', () => {
    expect(ids('v0.7.20261105')).toEqual(['s1', 's2', 's3k']);
    expect(ids('v0.8.20261225')).toEqual(['s1', 's2', 'scd', 's3k']);
  });
  it('orders versions by number, not as decimals', () => {
    expect(ids('v0.10.1')).toContain('scd');
    expect(ids('v1.0')).toContain('scd');
  });
  it('keeps the base games when the version is unknown', () => {
    expect(ids(undefined)).toEqual(['s1', 's2', 's3k']);
    expect(ids('nightly')).toEqual(['s1', 's2', 's3k']);
    expect(ids('nightly-20261224')).toEqual(['s1', 's2', 's3k']);
  });
  it('counts them for the heading', () => expect(countWord(ids('v0.8').length)).toBe('Four'));
});

describe('gameList', () => {
  it('names the games of that release', () => {
    expect(gameList(gamesFor('v0.7'))).toBe('Sonic 1, Sonic 2 and Sonic 3 & Knuckles');
    expect(gameList(gamesFor('v0.8'))).toBe('Sonic 1, Sonic 2, Sonic CD and Sonic 3 & Knuckles');
  });
});
