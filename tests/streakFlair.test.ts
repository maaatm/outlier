/**
 * The streak flair: the pure rules, and the contract of the one file that calls
 * Reddit's user flair API.
 *
 * Named `streakFlair` because `flair.test.ts` already exists and is about post
 * flair, which is a different object and a different rule.
 *
 * The test that matters most here is that the app **never removes or overwrites
 * a flair that is not its own**. Everything else this feature can get wrong is a
 * label that is stale or missing; that one deletes something a moderator gave a
 * player, or that the player chose, and nobody can get it back.
 *
 * Reddit is a Map of username -> flair text, and Redis is the same Map-backed
 * stand-in `wipe.test.ts` uses, cut down to the commands this feature issues.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  hashes: new Map<string, Map<string, string>>(),
  zsets: new Map<string, Map<string, number>>(),
  strings: new Map<string, string>(),
  /** username -> flair text, as Reddit would hold it. Absent means no flair. */
  flairs: new Map<string, string>(),
  /** Usernames Reddit knows. */
  accounts: new Set<string>(),
  /** What the app account holds in the subreddit. */
  permissions: ['flair'] as string[],
  /** Set a field to make that call reject with it. */
  fail: {} as { set?: unknown; remove?: unknown; read?: unknown; permissions?: unknown },
  calls: { set: [] as { username: string; text?: string }[], remove: [] as string[] },
}));

vi.mock('@devvit/web/server', () => {
  const hash = (key: string): Map<string, string> => {
    const existing = store.hashes.get(key);
    if (existing) return existing;
    const created = new Map<string, string>();
    store.hashes.set(key, created);
    return created;
  };
  const zset = (key: string): Map<string, number> => {
    const existing = store.zsets.get(key);
    if (existing) return existing;
    const created = new Map<string, number>();
    store.zsets.set(key, created);
    return created;
  };

  return {
    redis: {
      get: async (key: string) => store.strings.get(key),
      set: async (key: string, value: string) => {
        store.strings.set(key, value);
        return 'OK';
      },
      hGet: async (key: string, field: string) => hash(key).get(field),
      hGetAll: async (key: string) => Object.fromEntries(hash(key)),
      hSet: async (key: string, values: Record<string, string>) => {
        for (const [field, value] of Object.entries(values)) hash(key).set(field, value);
        return Object.keys(values).length;
      },
      zAdd: async (key: string, ...entries: { member: string; score: number }[]) => {
        for (const { member, score } of entries) zset(key).set(member, score);
        return entries.length;
      },
      zRem: async (key: string, members: string[]) => {
        let removed = 0;
        for (const member of members) if (zset(key).delete(member)) removed++;
        return removed;
      },
      zScore: async (key: string, member: string) => zset(key).get(member),
      /** By score only, ascending, inclusive at both ends — all this feature asks. */
      zRange: async (key: string, min: number, max: number) =>
        [...zset(key)]
          .map(([member, score]) => ({ member, score }))
          .filter(({ score }) => score >= min && score <= max)
          .sort((a, b) => a.score - b.score),
    },
    reddit: {
      getAppUser: async () => ({
        getModPermissionsForSubreddit: async () => {
          if (store.fail.permissions !== undefined) throw store.fail.permissions;
          return store.permissions;
        },
      }),
      getUserByUsername: async (username: string) => {
        if (!store.accounts.has(username)) return undefined;
        return {
          username,
          getUserFlairBySubreddit: async () => {
            if (store.fail.read !== undefined) throw store.fail.read;
            const text = store.flairs.get(username);
            return text === undefined ? undefined : { user: username, flairText: text };
          },
        };
      },
      setUserFlair: async (options: { username: string; text?: string }) => {
        store.calls.set.push(options);
        if (store.fail.set !== undefined) throw store.fail.set;
        store.flairs.set(options.username, options.text ?? '');
      },
      removeUserFlair: async (_subreddit: string, username: string) => {
        store.calls.remove.push(username);
        if (store.fail.remove !== undefined) throw store.fail.remove;
        store.flairs.delete(username);
      },
      getCurrentUsername: async () => undefined,
      getCurrentSubreddit: async () => ({ name: 'playoutlier_dev' }),
    },
    context: { subredditName: 'playoutlier_dev', username: undefined, userId: undefined },
  };
});

const { flairAction, isStreakFlair, streakFlairText, wantsFlair } = await import(
  '../src/shared/streakFlair.js'
);
const { keys, userFields } = await import('../src/server/core/keys.js');
const { daysSinceLaunch } = await import('../src/shared/board.js');
const { readFlairState, setFlairOptIn, sweepStreakFlairs, syncStreakFlair, eraseStreakFlair } =
  await import('../src/server/core/streakFlair.js');

const TODAY = '2026-11-29';
const YESTERDAY = '2026-11-28';
const LONG_AGO = '2026-11-01';

const ADA = 't2_ada';

/** A player Reddit knows, with a record and optionally a flair already on. */
function seedPlayer(
  userId: string,
  username: string,
  record: { streak: number; lastPlayedDay: string; showFlair?: '1' | '0' },
  flair?: string
): void {
  store.accounts.add(username);
  store.hashes.set(keys.names, new Map([...(store.hashes.get(keys.names) ?? []), [userId, username]]));
  const fields = new Map<string, string>([
    ['streak', String(record.streak)],
    ['lastPlayedDay', record.lastPlayedDay],
  ]);
  if (record.showFlair) fields.set(userFields.showFlair, record.showFlair);
  store.hashes.set(keys.user(userId), fields);
  if (flair !== undefined) store.flairs.set(username, flair);
}

function showFlair(userId: string): string | undefined {
  return store.hashes.get(keys.user(userId))?.get(userFields.showFlair);
}

function indexed(userId: string): number | undefined {
  return store.zsets.get(keys.flairApplied)?.get(userId);
}

beforeEach(() => {
  store.hashes.clear();
  store.zsets.clear();
  store.strings.clear();
  store.flairs.clear();
  store.accounts.clear();
  store.permissions = ['flair'];
  store.fail = {};
  store.calls = { set: [], remove: [] };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ── The pure half ──────────────────────────────────────────────────────────

describe('streakFlairText', () => {
  it('writes the streak beside a flame', () => {
    expect(streakFlairText(1)).toBe('🔥 1');
    expect(streakFlairText(12)).toBe('🔥 12');
  });

  it('never says zero, or less', () => {
    expect(streakFlairText(0)).toBeNull();
    expect(streakFlairText(-3)).toBeNull();
    expect(streakFlairText(Number.NaN)).toBeNull();
  });

  it('floors a fraction rather than rounding a run up', () => {
    expect(streakFlairText(7.9)).toBe('🔥 7');
  });
});

describe('isStreakFlair', () => {
  it('recognises exactly what streakFlairText writes', () => {
    expect(isStreakFlair('🔥 12')).toBe(true);
    expect(isStreakFlair(streakFlairText(365) ?? '')).toBe(true);
  });

  it('rejects anything that only resembles it', () => {
    expect(isStreakFlair('🔥 12 mod')).toBe(false);
    expect(isStreakFlair('🔥12')).toBe(false);
    expect(isStreakFlair('Mod')).toBe(false);
    expect(isStreakFlair('')).toBe(false);
    expect(isStreakFlair(undefined)).toBe(false);
    expect(isStreakFlair('top 🔥 12')).toBe(false);
    expect(isStreakFlair('🔥 12\n')).toBe(false);
  });
});

describe('wantsFlair', () => {
  it('is on unless the player said no', () => {
    expect(wantsFlair(undefined)).toBe(true);
    expect(wantsFlair(null)).toBe(true);
    expect(wantsFlair('1')).toBe(true);
    expect(wantsFlair('0')).toBe(false);
  });
});

describe('flairAction', () => {
  const on = { optedIn: true, streak: 12 };
  const off = { optedIn: false, streak: 12 };

  it.each([
    ['wants one, wears none', { ...on, current: undefined }, 'set'],
    ['wants one, wears a cleared one', { ...on, current: '' }, 'set'],
    ['wants one, wears ours already', { ...on, current: '🔥 12' }, 'leave'],
    ['wants one, wears ours from another day', { ...on, current: '🔥 11' }, 'set'],
    ['wants one, wears somebody else’s', { ...on, current: 'Mod' }, 'blocked'],
    ['wants one, wears a near miss', { ...on, current: '🔥 12 mod' }, 'blocked'],
    ['wants none, wears ours', { ...off, current: '🔥 12' }, 'remove'],
    ['wants none, wears none', { ...off, current: undefined }, 'leave'],
    ['wants none, wears somebody else’s', { ...off, current: 'Mod' }, 'leave'],
  ] as const)('%s → %s', (_name, input, expected) => {
    expect(flairAction(input)).toBe(expected);
  });

  it('treats a lapsed streak with the opt-in on as wanting nothing', () => {
    expect(flairAction({ optedIn: true, streak: 0, current: '🔥 12' })).toBe('remove');
    expect(flairAction({ optedIn: true, streak: 0, current: undefined })).toBe('leave');
    expect(flairAction({ optedIn: true, streak: 0, current: 'Mod' })).toBe('leave');
  });
});

// ── The contract of core/streakFlair.ts ────────────────────────────────────

describe('never touching a flair that is not ours', () => {
  it('opting in over a foreign flair writes neither the flair nor the opt-in', async () => {
    seedPlayer(ADA, 'ada', { streak: 5, lastPlayedDay: TODAY }, 'Verified chef');

    expect(await setFlairOptIn(ADA, 'ada', true, TODAY)).toEqual({ on: false, blocked: true });
    expect(store.calls.set).toEqual([]);
    expect(store.calls.remove).toEqual([]);
    expect(store.flairs.get('ada')).toBe('Verified chef');
    expect(showFlair(ADA)).toBeUndefined();
    expect(indexed(ADA)).toBeUndefined();
  });

  it('opting out leaves a foreign flair on', async () => {
    seedPlayer(ADA, 'ada', { streak: 5, lastPlayedDay: TODAY, showFlair: '1' }, 'Verified chef');

    await setFlairOptIn(ADA, 'ada', false, TODAY);
    expect(store.calls.remove).toEqual([]);
    expect(store.flairs.get('ada')).toBe('Verified chef');
  });

  it('a first vote of the day leaves a flair a moderator gave since, and stops watching it', async () => {
    seedPlayer(ADA, 'ada', { streak: 5, lastPlayedDay: TODAY, showFlair: '1' }, 'Mod pick');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(YESTERDAY)]]));

    await syncStreakFlair(ADA, 'ada', 5, TODAY);
    expect(store.calls.set).toEqual([]);
    expect(store.flairs.get('ada')).toBe('Mod pick');
    expect(indexed(ADA)).toBeUndefined();
  });

  it('the sweep leaves a foreign flair alone', async () => {
    seedPlayer(ADA, 'ada', { streak: 5, lastPlayedDay: LONG_AGO, showFlair: '1' }, '🔥 5 mod');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(LONG_AGO)]]));

    await sweepStreakFlairs(TODAY);
    expect(store.calls.remove).toEqual([]);
    expect(store.calls.set).toEqual([]);
    expect(store.flairs.get('ada')).toBe('🔥 5 mod');
  });

  it('nothing is written when the current flair cannot be read', async () => {
    seedPlayer(ADA, 'ada', { streak: 5, lastPlayedDay: TODAY, showFlair: '1' }, 'Mod pick');
    store.fail.read = new Error('500');

    expect(await setFlairOptIn(ADA, 'ada', true, TODAY)).toEqual({ on: false, blocked: false });
    await syncStreakFlair(ADA, 'ada', 5, TODAY);
    expect(store.calls.set).toEqual([]);
    expect(store.calls.remove).toEqual([]);
  });

  it('the wipe takes our flair off and leaves anybody else’s', async () => {
    seedPlayer(ADA, 'ada', { streak: 5, lastPlayedDay: TODAY, showFlair: '1' }, '🔥 5');
    seedPlayer('t2_bo', 'bo', { streak: 5, lastPlayedDay: TODAY }, 'Mod pick');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(TODAY)]]));

    expect(await eraseStreakFlair(ADA, 'ada', false)).toBe(true);
    expect(store.calls.remove).toEqual([]);
    expect(indexed(ADA)).toBeDefined();

    expect(await eraseStreakFlair(ADA, 'ada', true)).toBe(true);
    expect(store.flairs.has('ada')).toBe(false);
    expect(indexed(ADA)).toBeUndefined();

    expect(await eraseStreakFlair('t2_bo', 'bo', true)).toBe(false);
    expect(store.flairs.get('bo')).toBe('Mod pick');
  });
});

describe('setFlairOptIn', () => {
  it('turns it on with a live streak: flair, opt-in and index', async () => {
    seedPlayer(ADA, 'ada', { streak: 12, lastPlayedDay: YESTERDAY });

    expect(await setFlairOptIn(ADA, 'ada', true, TODAY)).toEqual({ on: true, blocked: false });
    expect(store.flairs.get('ada')).toBe('🔥 12');
    expect(store.calls.set[0]).toMatchObject({ username: 'ada', text: '🔥 12' });
    expect(showFlair(ADA)).toBe('1');
    // Scored by the last play day, which is what the sweep measures a lapse from.
    expect(indexed(ADA)).toBe(daysSinceLaunch(YESTERDAY));
  });

  it('turns it on with a lapsed streak: the opt-in lands, the flair waits', async () => {
    seedPlayer(ADA, 'ada', { streak: 12, lastPlayedDay: LONG_AGO });

    expect(await setFlairOptIn(ADA, 'ada', true, TODAY)).toEqual({ on: true, blocked: false });
    expect(store.calls.set).toEqual([]);
    expect(showFlair(ADA)).toBe('1');
    expect(indexed(ADA)).toBeUndefined();
  });

  it('reports what the write achieved when Reddit refuses it', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY });
    store.fail.set = new Error('403 forbidden');

    expect(await setFlairOptIn(ADA, 'ada', true, TODAY)).toEqual({ on: false, blocked: false });
    expect(showFlair(ADA)).toBeUndefined();
  });

  it('writes the opt-out even when the removal is refused, and leaves it for the sweep', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '1' }, '🔥 3');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(TODAY)]]));
    store.fail.remove = new Error('403 forbidden');

    expect(await setFlairOptIn(ADA, 'ada', false, TODAY)).toEqual({ on: false, blocked: false });
    expect(showFlair(ADA)).toBe('0');
    // Rescored to the oldest day there is, so the very next sweep retries it.
    expect(indexed(ADA)).toBe(0);
  });

  it('opting out takes our flair off and the player out of the index', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '1' }, '🔥 3');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(TODAY)]]));

    await setFlairOptIn(ADA, 'ada', false, TODAY);
    expect(store.flairs.has('ada')).toBe(false);
    expect(indexed(ADA)).toBeUndefined();
  });
});

describe('availability', () => {
  it('without flair permission the switch reads off and nothing is written', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '1' });
    store.permissions = ['posts'];

    expect(await readFlairState(ADA)).toEqual({ available: false, on: false });
    expect(await setFlairOptIn(ADA, 'ada', true, TODAY)).toEqual({ on: false, blocked: false });
    await syncStreakFlair(ADA, 'ada', 3, TODAY);
    expect(store.calls.set).toEqual([]);
    // The stored answer survives, so it comes back on the day the app is modded.
    expect(showFlair(ADA)).toBe('1');
  });

  it('reads a player who never touched the switch as on', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY });
    expect(await readFlairState(ADA)).toEqual({ available: true, on: true });

    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '0' });
    expect(await readFlairState(ADA)).toEqual({ available: true, on: false });
  });

  it('`all` counts as flair permission', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '1' });
    store.permissions = ['all'];

    expect(await readFlairState(ADA)).toEqual({ available: true, on: true });
  });

  it('a permission check that throws is a no, and is cached', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '1' });
    store.fail.permissions = 'not an Error';

    expect(await readFlairState(ADA)).toEqual({ available: false, on: false });
    expect(store.strings.get(keys.flairAvailable)).toBe('0');
  });
});

describe('syncStreakFlair', () => {
  it('moves the number on the first vote of a new day', async () => {
    seedPlayer(ADA, 'ada', { streak: 4, lastPlayedDay: TODAY, showFlair: '1' }, '🔥 3');

    await syncStreakFlair(ADA, 'ada', 4, TODAY);
    expect(store.flairs.get('ada')).toBe('🔥 4');
    expect(indexed(ADA)).toBe(daysSinceLaunch(TODAY));
  });

  it('makes no Reddit call when the flair already says it', async () => {
    seedPlayer(ADA, 'ada', { streak: 4, lastPlayedDay: TODAY, showFlair: '1' }, '🔥 4');

    await syncStreakFlair(ADA, 'ada', 4, TODAY);
    expect(store.calls.set).toEqual([]);
  });

  it('labels a player who never touched the switch — on is the default', async () => {
    seedPlayer(ADA, 'ada', { streak: 4, lastPlayedDay: TODAY });

    await syncStreakFlair(ADA, 'ada', 4, TODAY);
    expect(store.flairs.get('ada')).toBe('🔥 4');
    expect(indexed(ADA)).toBe(daysSinceLaunch(TODAY));
  });

  it('does nothing at all for a player who turned it off', async () => {
    seedPlayer(ADA, 'ada', { streak: 4, lastPlayedDay: TODAY, showFlair: '0' });

    await syncStreakFlair(ADA, 'ada', 4, TODAY);
    expect(store.calls.set).toEqual([]);
    expect(store.strings.has(keys.flairAvailable)).toBe(false);
  });

  it('still leaves a foreign flair alone on a player who never touched the switch', async () => {
    seedPlayer(ADA, 'ada', { streak: 4, lastPlayedDay: TODAY }, 'Mod pick');

    await syncStreakFlair(ADA, 'ada', 4, TODAY);
    expect(store.calls.set).toEqual([]);
    expect(store.flairs.get('ada')).toBe('Mod pick');
  });

  it('falls back to the stored name when the request carries none', async () => {
    seedPlayer(ADA, 'ada', { streak: 2, lastPlayedDay: TODAY, showFlair: '1' });

    await syncStreakFlair(ADA, undefined, 2, TODAY);
    expect(store.flairs.get('ada')).toBe('🔥 2');
  });
});

describe('sweepStreakFlairs', () => {
  it('removes a lapsed flair of ours', async () => {
    seedPlayer(ADA, 'ada', { streak: 9, lastPlayedDay: LONG_AGO, showFlair: '1' }, '🔥 9');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(LONG_AGO)]]));

    const result = await sweepStreakFlairs(TODAY);
    expect(result).toMatchObject({ checked: 1, removed: 1, refreshed: 0, dropped: 0, left: 0 });
    expect(store.flairs.has('ada')).toBe(false);
    expect(indexed(ADA)).toBeUndefined();
  });

  it('removes a lapsed flair from a player who never touched the switch', async () => {
    seedPlayer(ADA, 'ada', { streak: 9, lastPlayedDay: LONG_AGO }, '🔥 9');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(LONG_AGO)]]));

    expect((await sweepStreakFlairs(TODAY)).removed).toBe(1);
    expect(store.flairs.has('ada')).toBe(false);
  });

  it('refreshes a stale score whose streak is still alive', async () => {
    // An earlier write failed: the index says long ago, the record says yesterday.
    seedPlayer(ADA, 'ada', { streak: 9, lastPlayedDay: YESTERDAY, showFlair: '1' }, '🔥 7');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(LONG_AGO)]]));

    const result = await sweepStreakFlairs(TODAY);
    expect(result).toMatchObject({ checked: 1, refreshed: 1, removed: 0 });
    expect(store.flairs.get('ada')).toBe('🔥 9');
    expect(indexed(ADA)).toBe(daysSinceLaunch(YESTERDAY));
  });

  it('retries a removal that failed when the player opted out', async () => {
    seedPlayer(ADA, 'ada', { streak: 9, lastPlayedDay: TODAY, showFlair: '0' }, '🔥 9');
    store.zsets.set(keys.flairApplied, new Map([[ADA, 0]]));

    const result = await sweepStreakFlairs(TODAY);
    expect(result.removed).toBe(1);
    expect(store.flairs.has('ada')).toBe(false);
    expect(indexed(ADA)).toBeUndefined();
  });

  it('only reads players who have not played since the day before yesterday', async () => {
    seedPlayer(ADA, 'ada', { streak: 9, lastPlayedDay: YESTERDAY, showFlair: '1' }, '🔥 9');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(YESTERDAY)]]));

    const result = await sweepStreakFlairs(TODAY);
    expect(result.checked).toBe(0);
    expect(store.flairs.get('ada')).toBe('🔥 9');
  });

  it('drops a player with no stored name rather than reading them forever', async () => {
    store.hashes.set(keys.user(ADA), new Map([['showFlair', '1']]));
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(LONG_AGO)]]));

    const result = await sweepStreakFlairs(TODAY);
    expect(result).toMatchObject({ checked: 1, dropped: 1 });
    expect(indexed(ADA)).toBeUndefined();
  });

  it('carries on past a player Reddit refuses, and keeps them for the next run', async () => {
    seedPlayer(ADA, 'ada', { streak: 9, lastPlayedDay: LONG_AGO, showFlair: '1' }, '🔥 9');
    store.zsets.set(keys.flairApplied, new Map([[ADA, daysSinceLaunch(LONG_AGO)]]));
    store.fail.remove = 'not an Error';

    const result = await sweepStreakFlairs(TODAY);
    expect(result.checked).toBe(1);
    expect(result.removed).toBe(0);
    expect(indexed(ADA)).toBeDefined();
  });
});

describe('never throws', () => {
  it('whatever Reddit does, including rejecting with something that is not an Error', async () => {
    seedPlayer(ADA, 'ada', { streak: 3, lastPlayedDay: TODAY, showFlair: '1' }, '🔥 2');
    store.zsets.set(keys.flairApplied, new Map([[ADA, 0]]));
    store.fail = { set: 'nope', remove: 'nope', read: 'nope' };

    await expect(readFlairState(ADA)).resolves.toBeDefined();
    await expect(setFlairOptIn(ADA, 'ada', true, TODAY)).resolves.toEqual({
      on: false,
      blocked: false,
    });
    await expect(setFlairOptIn(ADA, 'ada', false, TODAY)).resolves.toEqual({
      on: false,
      blocked: false,
    });
    await expect(syncStreakFlair(ADA, 'ada', 3, TODAY)).resolves.toBeUndefined();
    await expect(sweepStreakFlairs(TODAY)).resolves.toBeDefined();
    await expect(eraseStreakFlair(ADA, 'ada', true)).resolves.toBeTypeOf('boolean');

    store.fail = { permissions: 'nope' };
    store.strings.clear();
    await expect(readFlairState(ADA)).resolves.toEqual({ available: false, on: false });
  });
});
