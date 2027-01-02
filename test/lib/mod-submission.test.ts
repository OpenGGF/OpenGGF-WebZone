import { expect, it } from 'vitest';
import { foldOld, oldCheck, sentOn, type State } from '../../src/lib/mod-submission';

const day = 86400;
const now = Date.UTC(2026, 11, 30, 12) / 1000;
const item = (ref: string, state: State, age: number, mod = 'my-mod') => ({ ref, mod, state, created: now - age * day });
const fold = (...items: ReturnType<typeof item>[]) => {
  const { current, old } = foldOld(items);
  return [current.map(each => each.ref), old.map(each => each.ref)];
};

it('says when a mod was sent, with the year', () => {
  expect(sentOn(now - day, 'en-GB')).toBe('Sent 29 December 2026');
});

it('asks for an old failed mod again without any packaging advice', () => {
  expect(oldCheck(true)).toBe('This one didn’t make it through our old check. Send it again just as it is, and we’ll sort out the packaging.');
  // There is no button to press while Java mods are switched off.
  expect(oldCheck(false)).toBe('This one didn’t make it through our old check.');
});

it('folds a failed try away only when the same mod is waiting or out since then', () => {
  for (const state of ['checking', 'review', 'approved', 'superseded'] as State[])
    expect(fold(item('new', state, 0), item('old', 'invalid', 1), item('older', 'invalid', 2))).toEqual([['new'], ['old', 'older']]);
  for (const state of ['uploading', 'cancelled', 'expired', 'invalid', 'changes', 'rejected', 'withdrawn'] as State[])
    expect(fold(item('new', state, 0), item('old', 'invalid', 1))).toEqual([['new', 'old'], []]);
  expect(fold(item('new', 'review', 0, 'other-mod'), item('old', 'invalid', 1))).toEqual([['new', 'old'], []]);
  // An update that failed after an approval is news.
  expect(fold(item('update', 'invalid', 0), item('out', 'approved', 9))).toEqual([['update', 'out'], []]);
  // A reviewer's answer always stays in view.
  expect(fold(item('new', 'review', 0), item('asked', 'changes', 1))).toEqual([['new', 'asked'], []]);
});
