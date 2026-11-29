/**
 * Player records: the streak, the points, the coins, and the lifetime totals.
 *
 * The streak is the habit metric — consecutive UTC days on which the player
 * submitted at least one vote. Every question counts toward it: the Daily, an
 * open question somebody submitted, or one played out of the archive. Missing a
 * day resets it to zero. `bestStreak` remembers how far it got and is never
 * reduced, so a lapse costs the run without erasing the record of it.
 *
 * Points are per vote rather than per day, so a second question answered the
 * same day still pays even though the streak has already moved.
 *
 * `weekPoints` is the same points counted again inside the current ISO week,
 * for the weekly leaderboard. It is a field on the record rather than a
 * `zIncrBy` on the board because the board score carries a tiebreak fraction
 * that increments cannot be trusted to add up — see `shared/board.ts`.
 *
 * Coins are a second ledger and not a second score. The day's first vote pays
 * them and every seventh consecutive day pays more, both hanging off the same
 * day boundary the streak already turns on. Nothing here spends them and
 * nothing here touches `points` on their behalf.
 *
 * Day boundaries are UTC, matching the post schedule. Local time is never
 * consulted, on either side of the wire.
 */

import { context, redis, reddit } from '@devvit/web/server';

import { boardScore, daysSinceLaunch } from '../../shared/board.js';
import { type DayAward, coinsForNewDay } from '../../shared/coins.js';
import { WEEK_BOARD_TTL_SECONDS } from '../../shared/config.js';
import { daysBetween, fromDayKey, toDayKey, toWeekKey } from '../../shared/day.js';
import type { PlayerStats } from '../../shared/types.js';
import { logEarning } from './earnings.js';
import { keys, userFields } from './keys.js';

export type UserRecord = {
  streak: number;
  bestStreak: number;
  lastPlayedDay: string;
  points: number;
  totalPlayed: number;
  totalHits: number;
  /** Points banked inside `weekKey`. Reset, not carried, when the week turns. */
  weekPoints: number;
  /** `YYYY-Www` the weekly total belongs to. Empty on a record that predates it. */
  weekKey: string;
  /**
   * The spendable balance. A different ledger from `points`, which is the score
   * and is never spent — see the note in `shared/coins.ts`.
   *
   * The only field on this record that ever goes down, and it goes down
   * somewhere else: `advance` can add to it and nothing here subtracts. A box is
   * the one thing that debits, and it does so under a `watch` in `boxes.ts`.
   */
  coins: number;
  /**
   * Coin events recorded, and how many of them this player has seen.
   *
   * Two counters rather than a flag, because the question is "has anything
   * arrived since you last looked" and a flag cannot answer it without somebody
   * remembering to set it. `logEarning` moves the first, opening the ledger sets
   * the second to it, and the difference is the dot on the menu.
   */
  earnSeq: number;
  earnSeen: number;
};

export const EMPTY_USER: UserRecord = {
  streak: 0,
  bestStreak: 0,
  lastPlayedDay: '',
  points: 0,
  totalPlayed: 0,
  totalHits: 0,
  weekPoints: 0,
  weekKey: '',
  coins: 0,
  earnSeq: 0,
  earnSeen: 0,
};

export async function getUser(userId: string): Promise<UserRecord> {
  const raw = await redis.hGetAll(keys.user(userId));
  if (!raw || Object.keys(raw).length === 0) return { ...EMPTY_USER };

  // `playStreak` is this field's old name, still on records written before
  // points existed. Read both, write only the new one.
  const streak = Number(raw.streak ?? raw.playStreak ?? 0) || 0;

  return {
    streak,
    // A record from before `bestStreak` existed still has a best: the run it is
    // on. Without the floor an old player's best would open at zero.
    bestStreak: Math.max(Number(raw.bestStreak ?? 0) || 0, streak),
    lastPlayedDay: raw.lastPlayedDay ?? '',
    points: Number(raw.points ?? 0) || 0,
    totalPlayed: Number(raw.totalPlayed ?? 0) || 0,
    totalHits: Number(raw.totalHits ?? 0) || 0,
    // A record written before the weekly board existed has no week on it. It
    // reads as a week that has since turned, so the next vote opens a fresh
    // one rather than back-dating a lifetime total into this week.
    weekPoints: Number(raw.weekPoints ?? 0) || 0,
    weekKey: raw.weekKey ?? '',
    // A record from before the economy has no balance, which is a balance of
    // zero rather than anything to back-fill.
    coins: Number(raw.coins ?? 0) || 0,
    // Both absent on every record written before the ledger existed, which
    // reads as an empty ledger fully seen — no dot on a player's first open,
    // and one on the next earning after it.
    earnSeq: Number(raw.earnSeq ?? 0) || 0,
    earnSeen: Number(raw.earnSeen ?? 0) || 0,
  };
}

/**
 * What the header shows before today's vote.
 *
 * A streak that has already lapsed is reported as zero rather than as its stale
 * value: if you last played three days ago, your streak is gone, and the header
 * should not keep advertising it until you play again. Yesterday still counts —
 * today is not over yet. `bestStreak` and `points` are banked and are never
 * projected away.
 */
export function projectStats(record: UserRecord, today: string = toDayKey()): PlayerStats {
  const lapsed = record.lastPlayedDay !== '' && daysBetween(record.lastPlayedDay, today) > 1;
  return {
    streak: lapsed ? 0 : record.streak,
    bestStreak: record.bestStreak,
    points: record.points,
    coins: record.coins,
    totalPlayed: record.totalPlayed,
    totalHits: record.totalHits,
    extendedToday: record.lastPlayedDay === today,
    // Derived from two fields on the record this function was already handed,
    // so the dot on the menu costs no read on the vote path, the state path, or
    // anywhere else.
    unseenEarnings: record.earnSeq > record.earnSeen,
  };
}

/** What one vote did, as far as the record is concerned. */
export type Play = {
  /** `error <= HIT_THRESHOLD`. Feeds the read rate, not the streak. */
  hit: boolean;
  points: number;
};

/**
 * A record after one vote, plus what that vote paid in coins.
 *
 * The coins are reported alongside rather than folded silently into `coins`,
 * because the caller has something to say about them — and because a function
 * that quietly moved a balance would be a worse place to put the rule than one
 * that hands the number back.
 */
export type Advanced = UserRecord & {
  /** The day's first vote pays; the second one pays nothing. */
  coinsEarned: number;
  /**
   * The same coins, split by what paid them.
   *
   * The balance only needs the sum, and the ledger needs the halves: turning up
   * and a seventh day in a row are two different lines on the receipt, and a
   * caller handed one number cannot tell them apart afterwards.
   */
  earned: DayAward;
};

/**
 * Fold one vote into a record. Pure, so every rule is testable without Redis.
 *
 * Three rules now, deliberately different: points and the lifetime totals move
 * on every vote, the streak moves once per day, and the coins hang off that
 * same day boundary — `record.lastPlayedDay === today` is the whole test, and it
 * was already here.
 *
 * `points` is not touched by anything coin-related. It is the leaderboard score,
 * it only ever increases, and a score that can be spent stops being a score.
 */
export function advance(record: UserRecord, play: Play, today: string): Advanced {
  // The week is derived from the day rather than passed in, so there is one
  // clock in this function and the weekly total cannot drift out of step with
  // the daily one.
  const weekKey = toWeekKey(fromDayKey(today));

  const banked = {
    points: record.points + play.points,
    totalPlayed: record.totalPlayed + 1,
    totalHits: record.totalHits + (play.hit ? 1 : 0),
    weekKey,
    // A new week starts at this vote, not at the total carried into it: the
    // weekly board is points banked *this week*, which is the whole reason it
    // bounds the archive.
    weekPoints: (record.weekKey === weekKey ? record.weekPoints : 0) + play.points,
  };

  // Nothing paid, on either of the two branches below that pay nothing.
  const unpaid: DayAward = { daily: 0, streak: 0 };

  // Already counted today. The second question of the day pays points, but one
  // day is one day however many questions are in it — and the coins are a
  // daily award, so they pay nothing the second time either.
  if (record.lastPlayedDay === today) {
    return { ...record, ...banked, coinsEarned: 0, earned: unpaid };
  }

  const gap = record.lastPlayedDay === '' ? Infinity : daysBetween(record.lastPlayedDay, today);

  // A vote dated before the last one counted. Only reachable through a clock
  // that went backwards, since the caller always passes today — but if it
  // happens it must not rewind `lastPlayedDay`, or the next real day would read
  // as a gap and destroy a live streak.
  if (gap < 0) return { ...record, ...banked, coinsEarned: 0, earned: unpaid };

  const streak = gap === 1 ? record.streak + 1 : 1;

  // Keyed on the streak this vote moved *to*, so the seven-day bonus pays on the
  // day the run reaches seven rather than the day after — and a run that reset
  // to 1 counts toward the next one from there.
  const earned = coinsForNewDay(streak);
  const coinsEarned = earned.daily + earned.streak;

  return {
    ...record,
    ...banked,
    streak,
    bestStreak: Math.max(record.bestStreak, streak),
    lastPlayedDay: today,
    coins: record.coins + coinsEarned,
    coinsEarned,
    earned,
  };
}

/**
 * What `recordPlay` hands back: the stats the reveal shows, and one fact the
 * client never needs.
 *
 * `startedDay` is "this was the player's first vote of the UTC day" — the same
 * boundary `advance` pays the daily coin on, read off the same comparison. It
 * lives beside `PlayerStats` rather than inside it because that type is on the
 * wire, and this is a fact for the server's own follow-up work (the streak flair)
 * rather than something any screen renders.
 */
export type RecordedPlay = {
  stats: PlayerStats;
  startedDay: boolean;
};

/**
 * Record a vote against a player. Every vote calls this — the Daily, an open
 * question, or one played out of the archive, all on the day it was cast.
 *
 * This is the only place either leaderboard is written. It is already the one
 * function that knows the new totals, and a second writer would be a second
 * chance for a board to disagree with the record behind it.
 */
export async function recordPlay(
  userId: string,
  play: Play,
  today: string = toDayKey()
): Promise<RecordedPlay> {
  const record = await getUser(userId);
  const next = advance(record, play, today);

  await redis.hSet(keys.user(userId), {
    streak: String(next.streak),
    bestStreak: String(next.bestStreak),
    lastPlayedDay: next.lastPlayedDay,
    points: String(next.points),
    totalPlayed: String(next.totalPlayed),
    totalHits: String(next.totalHits),
    weekPoints: String(next.weekPoints),
    weekKey: next.weekKey,
  });

  // Every total above is banked by assignment, because this function is the
  // only writer of any of them. The balance is not: a box being opened in the
  // same breath as a vote debits it between the read at the top of this
  // function and the write here, and an assignment would hand back the coins
  // the box just took. So it moves by increment, and the increment's own answer
  // is the balance reported — which is also why nothing is written at all on
  // the votes that pay nothing.
  const coins =
    next.coinsEarned > 0
      ? await redis.hIncrBy(keys.user(userId), userFields.coins, next.coinsEarned)
      : record.coins;

  // Two lines rather than one on a seventh day, because "turned up today" and
  // "7 days in a row" are two different answers to where a coin came from. The
  // streak line carries the run it was paid for as its detail.
  if (next.earned.daily > 0) await logEarning(userId, 'daily', next.earned.daily);
  if (next.earned.streak > 0) {
    await logEarning(userId, 'streak', next.earned.streak, next.streak);
  }

  await writeBoards(userId, next, record.weekKey !== next.weekKey, today);
  await rememberName(userId);

  const stats: PlayerStats = {
    streak: next.streak,
    bestStreak: next.bestStreak,
    points: next.points,
    coins,
    totalPlayed: next.totalPlayed,
    totalHits: next.totalHits,
    extendedToday: next.lastPlayedDay === today,
    // Anything logged a moment ago is by definition unseen, and the record read
    // at the top of this function predates it — so a vote that paid lights the
    // dot without re-reading the counters it just moved.
    unseenEarnings: next.earnSeq > next.earnSeen || next.coinsEarned > 0,
  };

  // Read off the record fetched at the top, so knowing it costs nothing. A clock
  // that went backwards (`advance`'s `gap < 0` branch) leaves `lastPlayedDay`
  // ahead of today, which is not today, which reads as a new day here — and that
  // only costs an opted-in player one flair read that changes nothing.
  return { stats, startedDay: record.lastPlayedDay !== today };
}

/**
 * Put the new totals on both boards.
 *
 * Both are `zAdd` rather than `zIncrBy`, because the score is not the points —
 * it is the points with a tiebreak fraction under them, and an increment cannot
 * carry that fraction correctly. The record above is what the totals are read
 * off, so the boards are always set to a value rather than nudged toward one.
 *
 * `openedWeek` is this player's first vote of the week, which is necessarily
 * also the first write to a brand new week key by *somebody*. That is where the
 * TTL is set, so a closed week expires without a sweep job.
 */
async function writeBoards(
  userId: string,
  next: UserRecord,
  openedWeek: boolean,
  today: string
): Promise<void> {
  const age = daysSinceLaunch(today);
  const weekKey = keys.pointsWeek(next.weekKey);

  await redis.zAdd(weekKey, { member: userId, score: boardScore(next.weekPoints, age) });
  if (openedWeek) await redis.expire(weekKey, WEEK_BOARD_TTL_SECONDS);

  await redis.zAdd(keys.pointsAll, { member: userId, score: boardScore(next.points, age) });
}

/**
 * Once per player, forever. One extra `hGet` on the vote path buys one API call
 * in a player's entire lifetime.
 *
 * Reddit usernames change rarely and a stale name on a board is cosmetic, so
 * nothing here ever refreshes one. Deleted and suspended accounts are handled
 * lazily at render time instead — see the read path in `routes/api.ts`.
 */
async function rememberName(userId: string): Promise<void> {
  if (await redis.hGet(keys.names, userId)) return;

  // `context.username` is already there on a vote; the API call is the fallback
  // for the paths where it is not.
  const name = context.username ?? (await reddit.getCurrentUsername());
  if (name) await redis.hSet(keys.names, { [userId]: name });
}
