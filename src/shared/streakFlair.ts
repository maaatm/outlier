/**
 * The streak flair's rules, with nothing in them that talks to Reddit.
 *
 * Everything the server decides about somebody's flair is decided here, so that
 * `core/streakFlair.ts` is a switch over an answer rather than a nest of
 * conditions — and so the one rule that must never break, *only ever touch a
 * flair that is ours*, is a pure function with a test beside it rather than a
 * branch buried under three awaits.
 *
 * Named `streakFlair` rather than `flair` because `core/flair.ts` already exists
 * and is about post flair, which is a different thing on a different object.
 */

import { FLAIR_MIN_STREAK } from './config.js';

/**
 * What a streak looks like beside somebody's name, or nothing.
 *
 * Below the minimum there is no flair at all rather than `🔥 0`: a zero says
 * "this person stopped", which is not something this app should be announcing
 * about anybody in public. Fractions are floored because a streak is a count of
 * days and nothing upstream should be producing one — but if something does,
 * the flair shows the days completed rather than rounding a run up.
 */
export function streakFlairText(streak: number): string | null {
  const days = Math.floor(streak);
  if (!Number.isFinite(days) || days < FLAIR_MIN_STREAK) return null;
  return `🔥 ${days}`;
}

/**
 * The exact shape `streakFlairText` writes, and nothing looser.
 *
 * This is the whole of "is it ours", and it is deliberately narrow. The two ways
 * it can be wrong are not equally bad: a false negative leaves a stale flair of
 * ours in place, which a moderator can clear; a false positive deletes a flair a
 * moderator gave somebody, or one they chose, which nobody can get back. So
 * `🔥 12 mod` is not ours, `🔥12` is not ours, and anything that merely
 * contains the pattern is not ours.
 */
const OURS = /^🔥 \d+$/u;

export function isStreakFlair(text: string | undefined): boolean {
  return typeof text === 'string' && OURS.test(text);
}

/**
 * Does the stored `showFlair` field mean this player wants the flair?
 *
 * On unless they said no: absent is a yes, the way `showBlob`'s is, so every
 * player who was already playing before the flair existed gets it on their next
 * first vote of a day without anything being back-filled. Only an explicit `"0"`
 * — the switch turned off — keeps it away. Anything else that is not `"0"` is
 * read as on, because the only writers are this feature's own two values.
 */
export function wantsFlair(stored: string | null | undefined): boolean {
  return stored !== '0';
}

/** What to do about one player's flair. See `flairAction`. */
export type FlairAction = 'set' | 'remove' | 'leave' | 'blocked';

/**
 * Every decision about one player's flair, in one place.
 *
 * | wants a flair? | current flair        | answer    |
 * |----------------|----------------------|-----------|
 * | yes            | none                 | `set`     |
 * | yes            | ours, same text      | `leave`   |
 * | yes            | ours, different text | `set`     |
 * | yes            | not ours             | `blocked` |
 * | no             | ours                 | `remove`  |
 * | no             | none or not ours     | `leave`   |
 *
 * "Wants" is opted in *and* a streak worth showing, so an opted-in player whose
 * run has lapsed is a player whose flair of ours comes down — the same answer as
 * one who opted out. `blocked` is only ever an answer to a player who wants one:
 * somebody who wants nothing is never blocked by somebody else's flair, they
 * just have it.
 *
 * An empty string is "none", because that is what Reddit hands back for a
 * player whose flair was cleared rather than never set.
 */
export function flairAction(input: {
  optedIn: boolean;
  streak: number;
  current: string | undefined;
}): FlairAction {
  const wanted = input.optedIn ? streakFlairText(input.streak) : null;
  const current = input.current ?? '';
  const ours = isStreakFlair(current);

  if (wanted === null) return ours ? 'remove' : 'leave';
  if (current === '') return 'set';
  if (!ours) return 'blocked';
  return current === wanted ? 'leave' : 'set';
}
