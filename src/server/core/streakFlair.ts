/**
 * The streak flair, where it touches Reddit — and the only file in the app that
 * calls Reddit's user flair API, the way `core/push.ts` is the only file that
 * imports the notifications plugin.
 *
 * **Nothing in this file throws.** Every export wraps its Reddit and Redis calls
 * and answers with a value that means "no". The worst thing this feature can do
 * is not a missing label; it is a vote that fails because a label could not be
 * written, and the vote path calls in here on the first vote of every day.
 *
 * **The app only ever removes or overwrites a flair that is its own.** A player
 * cannot set their own flair through this app — `permissions.reddit.asUser` has
 * no flair scope — so every write here is the app account acting on somebody
 * who asked it to. Asking is not permission to destroy what a moderator gave
 * them or what they chose themselves, so every write is preceded by a read of
 * the flair they are wearing now, and `isStreakFlair` decides whether it is ours
 * to touch. A failed read is a write that does not happen. The reads are never
 * skipped to save a round trip: a write made blind is the one way this file can
 * delete something it had no right to.
 *
 * **On by default, and turning it off always lands.** There is no Reddit-side
 * ledger for "let an app label me", so `showFlair` is the only record of a
 * player's answer, and an absent field means on — the `showBlob` idiom, decided
 * after the prompt that specified this feature asked for the opposite. That makes
 * the off switch the whole of a player's control over it, so switching off
 * writes `"0"` before Reddit is asked to do anything, and whatever Reddit says next does not change that answer — a player
 * who said no must never be reported as having said yes because an API call
 * failed. A removal Reddit refuses is left in `flair:applied` for the nightly
 * sweep to retry.
 *
 * **It only works where the app account is a moderator with flair permission.**
 * Devvit 0.14.1 treats every app as `scope: "user"`, so on most subreddits every
 * call here would be refused. `isAvailable` checks first and caches the answer,
 * and the switch in Your record does not render until it is yes. Reddit's own
 * *Enable user flair in this community* setting cannot be read from here at all:
 * with it off the writes succeed and nothing shows. That one is in the README.
 *
 * **The flair index is scored by the player's last play day.** That is the day
 * the flair was last written for anybody who has played since opting in, and
 * it is the day their streak's lapse is measured from — so the sweep can ask
 * the zset for exactly the players who might have lapsed and nobody else.
 */

import { context, reddit, redis } from '@devvit/web/server';

import { daysSinceLaunch } from '../../shared/board.js';
import {
  FLAIR_AVAILABILITY_TTL_SECONDS,
  FLAIR_BACKGROUND,
  FLAIR_CSS_CLASS,
  FLAIR_ENABLED,
  FLAIR_SWEEP_MAX_PER_RUN,
  FLAIR_TEXT_COLOR,
} from '../../shared/config.js';
import { toDayKey } from '../../shared/day.js';
import {
  type FlairAction,
  flairAction,
  isStreakFlair,
  streakFlairText,
  wantsFlair,
} from '../../shared/streakFlair.js';
import { keys, userFields } from './keys.js';
import { type UserRecord, getUser, projectStats } from './users.js';

export type FlairState = {
  /** The feature is on and the app account may set flair here. False hides the switch. */
  available: boolean;
  /** The player wants it — on unless they turned it off; false whenever `available` is. */
  on: boolean;
};

export type FlairOptIn = {
  /** What the write achieved, not what was asked for. */
  on: boolean;
  /** They asked, and are already wearing a flair that is not ours, which was left alone. */
  blocked: boolean;
};

export type SweepResult = {
  checked: number;
  removed: number;
  refreshed: number;
  dropped: number;
  /** Candidates past `FLAIR_SWEEP_MAX_PER_RUN`, left for the next run. */
  left: number;
};

const OFF: FlairOptIn = { on: false, blocked: false };

/**
 * Whether this player wants the flair, and whether the switch should exist at all.
 *
 * Unavailable reports `on: false` regardless of what is stored: a switch that
 * does not render must not leave behind a setting that cannot take effect. The
 * stored answer is not touched, so the day the app is made a moderator, everyone
 * who did not say no is labelled again without anybody having to say anything.
 *
 * "On" is the preference, not a promise that the flair is showing: a player who
 * never touched the switch and wears a flair a moderator gave them reads as on,
 * and keeps the moderator's flair. Knowing which is which would cost two Reddit
 * calls on every open of Your record and the wardrobe.
 */
export async function readFlairState(userId: string): Promise<FlairState> {
  try {
    const [available, stored] = await Promise.all([
      isAvailable(),
      redis.hGet(keys.user(userId), userFields.showFlair),
    ]);
    return { available, on: available && wantsFlair(stored) };
  } catch (error) {
    console.error('streak-flair: could not read the opt-in', error);
    return { available: false, on: false };
  }
}

/**
 * Turn the flair on or off for one player, and answer with what actually
 * happened.
 *
 * Off is written first and unconditionally, for the reason in the header.
 * On is written only once the flair is either on their name or has a reason not
 * to be yet — a lapsed or brand new streak is not a refusal, and the flair
 * appears on their next first vote of a day. A flair that is not ours is a
 * refusal, and in that case nothing at all is written: they asked, the app
 * declined to destroy something that is not its own, and `blocked` says so.
 */
export async function setFlairOptIn(
  userId: string,
  username: string | undefined,
  on: boolean,
  today: string = toDayKey()
): Promise<FlairOptIn> {
  if (!on) {
    await optOut(userId, username);
    return OFF;
  }

  if (!(await isAvailable())) return OFF;

  try {
    const name = await nameFor(userId, username);
    if (!name) return OFF;

    const subredditName = await currentSubreddit();
    const [record, current] = await Promise.all([
      getUser(userId),
      readCurrentFlair(subredditName, name),
    ]);
    if (current === null) return OFF;

    const streak = projectStats(record, today).streak;
    const action = flairAction({ optedIn: true, streak, current });
    if (action === 'blocked') return { on: false, blocked: true };

    await apply(action, subredditName, name, streak);
    await redis.hSet(keys.user(userId), { [userFields.showFlair]: '1' });
    await index(userId, record, wearsOurs(action, current));

    return { on: true, blocked: false };
  } catch (error) {
    // Echo what the write achieved, the way the push switch does. Reddit may
    // have taken the flair and the preference not landed; in that case the
    // sweep never sees them, which leaves a flair on somebody reported off —
    // the price of not writing `showFlair` before the one check that can say no.
    console.error('streak-flair: could not turn it on', error);
    return OFF;
  }
}

/**
 * Put today's streak on a player's name. Called on the first vote of
 * the UTC day and never on a later one, because the streak cannot move twice in
 * a day and a second write would be an API call spent saying what the flair
 * already says.
 *
 * With the flair on by default this runs for nearly everybody, once a day: the
 * `hGet` at the top, an availability read (cached), and then — wherever the app
 * account is a moderator — a lookup of the account, a read of the flair they are
 * wearing, and, when the number moved, the write. Only a player who switched it
 * off stops at the `hGet`. The time it took is logged so the added latency on
 * the vote can be read straight off a playtest.
 */
export async function syncStreakFlair(
  userId: string,
  username: string | undefined,
  streak: number,
  today: string = toDayKey()
): Promise<void> {
  const started = Date.now();
  try {
    if (!wantsFlair(await redis.hGet(keys.user(userId), userFields.showFlair))) return;
    if (!(await isAvailable())) return;

    const name = await nameFor(userId, username);
    if (!name) return;

    const subredditName = await currentSubreddit();
    const current = await readCurrentFlair(subredditName, name);
    if (current === null) return;

    const action = flairAction({ optedIn: true, streak, current });
    await apply(action, subredditName, name, streak);

    // The record is not re-read for the score: this runs straight after
    // `recordPlay`, so the last play day is today by construction.
    if (wearsOurs(action, current)) {
      await redis.zAdd(keys.flairApplied, { member: userId, score: daysSinceLaunch(today) });
    } else {
      // They wear a flair that is not ours — a moderator's, or one they chose.
      // Theirs; ours is not on the name, so the sweep has nothing to watch. It
      // is read again on their next first vote, which is how ours appears if
      // the other one is ever taken off.
      await redis.zRem(keys.flairApplied, [userId]);
    }

    console.log(`streak-flair: ${action} for ${userId} in ${Date.now() - started}ms`);
  } catch (error) {
    console.error(`streak-flair: could not sync ${userId} after ${Date.now() - started}ms`, error);
  }
}

/**
 * Take the flair off everyone whose streak has lapsed, and catch up anyone a
 * failed write left behind.
 *
 * A lapsed streak takes the flair down rather than saying `🔥 0`: a flair that
 * says 12 on somebody who stopped a month ago is the one way this feature can
 * lie in public. The walk is only over players who have our flair on *and*
 * have not played for two days — with the flair on by default the first half is
 * most active players, so it is the second half, read straight off the zset's
 * score, that keeps this a bounded nightly job.
 *
 * Candidates are read by score: anybody whose last play day is two or more days
 * back. Everyone else played yesterday or today and their flair is current. One
 * bad player is one log line and the loop carries on.
 */
export async function sweepStreakFlairs(today: string = toDayKey()): Promise<SweepResult> {
  const result: SweepResult = { checked: 0, removed: 0, refreshed: 0, dropped: 0, left: 0 };

  try {
    if (!(await isAvailable())) {
      console.log('streak-flair: sweep skipped, the app may not set flair here');
      return result;
    }

    const subredditName = await currentSubreddit();
    const candidates = await redis.zRange(keys.flairApplied, 0, daysSinceLaunch(today) - 2, {
      by: 'score',
    });
    const batch = candidates.slice(0, FLAIR_SWEEP_MAX_PER_RUN);
    result.left = candidates.length - batch.length;

    for (const { member: userId } of batch) {
      result.checked++;
      try {
        await sweepOne(userId, subredditName, today, result);
      } catch (error) {
        // Left in the index, so the next run tries again.
        console.error(`streak-flair: sweep could not settle ${userId}`, error);
      }
    }

    if (result.left > 0) {
      console.warn(
        `streak-flair: sweep stopped at ${FLAIR_SWEEP_MAX_PER_RUN}, ${result.left} left for the next run`
      );
    }
  } catch (error) {
    console.error('streak-flair: sweep failed', error);
  }

  return result;
}

async function sweepOne(
  userId: string,
  subredditName: string,
  today: string,
  result: SweepResult
): Promise<void> {
  const [name, stored, record] = await Promise.all([
    redis.hGet(keys.names, userId),
    redis.hGet(keys.user(userId), userFields.showFlair),
    getUser(userId),
  ]);

  // Nobody to address the call to, and nothing will ever supply one — the name
  // is written on a vote, and a player with a flair and no stored name has been
  // wiped or predates the names hash. Kept, they would be read every night
  // forever. Reddit no longer knowing the name is the same case.
  const current = name ? await readCurrentFlair(subredditName, name) : null;
  if (!name || current === null) {
    await redis.zRem(keys.flairApplied, [userId]);
    result.dropped++;
    console.log(`streak-flair: sweep dropped ${userId}, no account to address`);
    return;
  }

  const streak = projectStats(record, today).streak;
  const action = flairAction({ optedIn: wantsFlair(stored), streak, current });
  await apply(action, subredditName, name, streak);

  if (action === 'remove') result.removed++;
  if (action === 'set') result.refreshed++;

  await index(userId, record, wearsOurs(action, current));
}

/**
 * What the wipe tool needs: whether this player is wearing our flair or is in
 * the index, and — when `erase` — take both away.
 *
 * Only a flair of ours is removed, by the same rule as everywhere else in this
 * file: a moderator who gave a player a flair did not ask for it to go when the
 * player's game data does. Never throws; an answer of false on a failed read
 * makes the preview under-report a flair rather than the wipe fall over.
 */
export async function eraseStreakFlair(
  userId: string,
  username: string,
  erase: boolean
): Promise<boolean> {
  try {
    const indexed = (await redis.zScore(keys.flairApplied, userId)) !== undefined;

    let ours = false;
    try {
      const subredditName = await currentSubreddit();
      ours = isStreakFlair((await readCurrentFlair(subredditName, username)) ?? undefined);
      if (erase && ours) await reddit.removeUserFlair(subredditName, username);
    } catch (error) {
      // The index row still goes below. A flair Reddit would not let us read or
      // remove is one a moderator can clear by hand, and the wipe has no way to
      // retry it once the record behind it is gone.
      console.error(`streak-flair: wipe could not read or remove ${username}'s flair`, error);
    }

    if (erase) await redis.zRem(keys.flairApplied, [userId]);
    return indexed || ours;
  } catch (error) {
    console.error(`streak-flair: wipe could not check ${userId}`, error);
    return false;
  }
}

/**
 * Switch off: the preference first, then the flair, then the index.
 *
 * A removal Reddit refuses keeps the player in the index at score 0, which is
 * the oldest score there can be, so the very next sweep picks them up instead of
 * the one two days after their last play.
 */
async function optOut(userId: string, username: string | undefined): Promise<void> {
  try {
    await redis.hSet(keys.user(userId), { [userFields.showFlair]: '0' });
  } catch (error) {
    console.error('streak-flair: could not record the opt-out', error);
  }

  try {
    const name = await nameFor(userId, username);
    if (!name) return;
    const subredditName = await currentSubreddit();
    const current = await readCurrentFlair(subredditName, name);
    if (current === null) return;
    if (isStreakFlair(current)) await reddit.removeUserFlair(subredditName, name);
    await redis.zRem(keys.flairApplied, [userId]);
  } catch (error) {
    console.error('streak-flair: could not take the flair off, the sweep will retry', error);
    try {
      await redis.zAdd(keys.flairApplied, { member: userId, score: 0 });
    } catch {
      // Nothing left to try. The preference is off, which is what counts.
    }
  }
}

/** Do what `flairAction` said. `leave` and `blocked` touch nothing. */
async function apply(
  action: FlairAction,
  subredditName: string,
  username: string,
  streak: number
): Promise<void> {
  if (action === 'remove') {
    await reddit.removeUserFlair(subredditName, username);
    return;
  }
  if (action !== 'set') return;

  const text = streakFlairText(streak);
  // `flairAction` only answers `set` with a streak worth showing, so this is a
  // guard against the two drifting apart rather than a case that happens.
  if (text === null) return;

  await reddit.setUserFlair({
    subredditName,
    username,
    text,
    cssClass: FLAIR_CSS_CLASS,
    backgroundColor: FLAIR_BACKGROUND,
    textColor: FLAIR_TEXT_COLOR,
  });
}

/** After `action`, is our flair the one on their name? */
function wearsOurs(action: FlairAction, current: string): boolean {
  return action === 'set' || (action === 'leave' && isStreakFlair(current));
}

/** Keep the index in step with what is on their name. */
async function index(userId: string, record: UserRecord, wearing: boolean): Promise<void> {
  if (!wearing) {
    await redis.zRem(keys.flairApplied, [userId]);
    return;
  }
  // A record with no play day has no streak and cannot be wearing ours; the
  // fallback is for the type, not a case.
  const day = record.lastPlayedDay || toDayKey();
  await redis.zAdd(keys.flairApplied, { member: userId, score: daysSinceLaunch(day) });
}

/**
 * The flair text a player is wearing here now: `''` for none, `null` when Reddit
 * does not know the account. A throw is left to the caller, every one of which
 * treats it as a reason to write nothing.
 */
async function readCurrentFlair(subredditName: string, username: string): Promise<string | null> {
  const user = await reddit.getUserByUsername(username);
  if (!user) return null;
  const flair = await user.getUserFlairBySubreddit(subredditName);
  return flair?.flairText ?? '';
}

/**
 * Whether the app account may set flair here, believed for
 * `FLAIR_AVAILABILITY_TTL_SECONDS`. Any failure is a no, and a no is cached as
 * readily as a yes — a refused check retried on every open of Your record would
 * be two API calls a page view to learn the same thing.
 */
async function isAvailable(): Promise<boolean> {
  if (!FLAIR_ENABLED) return false;

  try {
    const cached = await redis.get(keys.flairAvailable);
    if (cached === '1' || cached === '0') return cached === '1';
  } catch {
    // No cache is a slower answer, not a different one.
  }

  let available = false;
  try {
    const subredditName = await currentSubreddit();
    const app = await reddit.getAppUser();
    const permissions = app ? await app.getModPermissionsForSubreddit(subredditName) : [];
    available = permissions.includes('all') || permissions.includes('flair');
  } catch (error) {
    console.error('streak-flair: could not read the app account permissions', error);
  }

  try {
    await redis.set(keys.flairAvailable, available ? '1' : '0', {
      expiration: new Date(Date.now() + FLAIR_AVAILABILITY_TTL_SECONDS * 1000),
    });
  } catch {
    // Asked again next time, which is the right way round for this to break.
  }

  return available;
}

/** The subreddit the request is in, read the way `mod.ts` reads it. */
async function currentSubreddit(): Promise<string> {
  return context.subredditName ?? (await reddit.getCurrentSubreddit()).name;
}

/**
 * The name to address the flair to. `context.username` on a request, then the
 * name the vote path stored — which `recordPlay` writes before anything here
 * runs — and only then Reddit.
 */
async function nameFor(userId: string, username: string | undefined): Promise<string | undefined> {
  if (username) return username;
  const stored = await redis.hGet(keys.names, userId);
  if (stored) return stored;
  return (await reddit.getCurrentUsername()) ?? undefined;
}
