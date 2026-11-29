# 08 — Streak flair, opt-in

**Depends on:** 03 (the `Setting` switch in Your record), 07 (the gating pattern this copies). **Size:** small–medium.

Let a player choose to wear their current streak as their user flair in the
subreddit: `🔥 12` beside their name on every post and comment they make there.
Off by default. Reddit-native, public, and the only part of the game that
decorates somebody's identity outside the app — so consent is the whole design.

Read this whole file before writing anything. The house rules in
[`docs/prompts/README.md`](README.md) apply in full; the ones that bite hardest
here are **comments explain why**, **constants live in `src/shared/config.ts`**,
**pure logic is tested**, **UTC everywhere**, and **the invariant**.

---

## The API you are building on

All of it is already in `node_modules/@devvit/reddit` and reachable through
`@devvit/web/server`. No new dependency, no `package.json` change. Read the
declarations rather than trusting this list — it was written from them, but the
field names below are the ones to confirm.

```ts
reddit.setUserFlair({ subredditName, username, text?, cssClass?, backgroundColor?, textColor?, flairTemplateId? }): Promise<void>
reddit.removeUserFlair(subredditName, username): Promise<void>
reddit.getAppUser(): Promise<User | undefined>
reddit.getUserByUsername(username): Promise<User | undefined>
user.getModPermissionsForSubreddit(subredditName): Promise<ModeratorPermission[]>   // 'all' | 'flair' | …
user.getUserFlairBySubreddit(subreddit): Promise<UserFlair | undefined>
```

(`SetUserFlairOptions` is in `models/Flair.d.ts`; `ModeratorPermission` and
`getUserFlairBySubreddit` are in `models/User.d.ts`.)

Four facts about it that shape everything below.

1. **Setting user flair is a moderator action, and the app account is not a
   moderator by default.** Same situation as `core/flair.ts` for post flair, read
   its header first: Devvit 0.14.1 treats every app as `scope: "user"`. The
   feature works on a subreddit that has added the app account to its mod team
   with the **flair** permission (or **all**), and does nothing anywhere else.
   Which is why availability is a live check (step 3) and the switch simply does
   not render when it fails.

2. **A player cannot set their own flair through this app.** `permissions.reddit.asUser`
   only knows `SUBMIT_POST`, `SUBMIT_COMMENT` and `SUBSCRIBE_TO_SUBREDDIT`. There
   is no flair scope and no `runAs: 'USER'` route to one. Every write is the app
   account acting on a player who asked it to, and that is why the opt-in is ours
   to record and ours to honour.

3. **User flair also has to be switched on in the subreddit** (Mod Tools → Flair →
   *Enable user flair in this community*). If it is off, the call can succeed and
   nothing shows. That is a subreddit setting this code cannot read or change, so
   it goes in the docs (step 8) and in the manual verification, not in the code.

4. **Flair is shown on everything the player posts in that subreddit** — including
   the comment this game generates on the reveal. That is the point of the
   feature, and it is also why the switch's own copy has to say it is public.

---

## Decisions already made

These were settled before this prompt was written. Do not relitigate them in
code; if you think one is wrong, say so in the summary at the end and implement
it as written.

**Off by default, and a missing field is not consent.** Unlike `showBlob`, where
absent means *on*, this is the `pushAsked` end of the spectrum: absent means off.
Unlike push, Reddit does **not** hold this ledger — there is no Reddit-side
setting for "let an app label me" — so the answer is ours and is stored on the
`user:` hash. The default for decorating somebody's name in public is no.

**No first-run notice, no ask on the reveal.** The reveal is being cut down to
one end card with one next step (the subreddit join). A fifth interruption on it
is the opposite of that. The switch lives in Your record beside the other two
settings, and the sidebar copy tells people it exists. Discoverability is a cost
this feature accepts.

**The flair is the current streak and nothing else.** `🔥 12`. Not the badge, not
the read rate, not the points: a streak is the one number that is a habit rather
than a score, it is the one already public on nobody's profile, and `--sun` is
already "the streak and nothing else" — the flair's background reuses that colour
and carries no new meaning. It reveals **nothing about how anybody answered
anything**; the invariant is untouched.

**Written on the first vote of the UTC day, not on every vote.** The streak
cannot change on a later vote the same day, so a write there is an API call
spent saying what the flair already says. This is the same day-boundary branch
that pays the daily coin, and `REPLAY_MODE` has no opinion about it.

**A lapsed streak takes the flair down; it never says `🔥 0`.** A flair that
says 12 on a player who stopped playing a month ago is the one way this feature
can lie in public. A nightly sweep (step 6) removes it. The sweep walks only the
players who have the flair on, which is a small population, and that is the whole
argument for affording it — compare 07's "no streak-at-risk reminder", which was
cut because it had to touch *everyone*.

**The app only ever removes or overwrites a flair that looks like its own.** A
moderator may have given somebody a flair; a player may have chosen one. Opting
in does not entitle the app to destroy it. If the existing flair is not ours, the
app leaves it alone and says so (step 5). "Ours" is an exact pattern match on
the text, not a prefix, so `🔥 12 mod` is somebody else's.

**Turning it off is honoured even when Reddit refuses.** The preference is ours,
so `showFlair: "0"` is written first and unconditionally. The removal is best
effort and the sweep retries it. A player who said no must never be shown as
having said yes because an API call failed.

---

## Step 0 — Find out whether this works at all, and throw it away

Before any of the code below exists. Add a temporary moderator menu item that, on
`playoutlier_dev`:

1. logs `(await (await reddit.getAppUser())?.getModPermissionsForSubreddit(sub))`,
2. calls `setUserFlair` on the *invoking moderator* with `text: '🔥 1'`,
3. reads it back with `getUserFlairBySubreddit` and logs it,
4. calls `removeUserFlair` and reads it back again.

You are answering two questions: does the app account need to be added as a
moderator for the call to succeed (expected: yes), and does the read-back return
what was written (this decides whether the "is it ours" guard in step 3 can work
at all). If the read-back does not return the flair text, **stop and report it**.

If you cannot run it — it needs `devvit playtest` with Reddit auth — commit the
probe on its own, remove it in the next commit, and say so in the summary, the
way 07 did. The rest of the prompt is built to be safe unverified: a failed
permission check hides the switch, and a failed write is reported, never thrown.

---

## Step 1 — Constants and the pure half

### `src/shared/config.ts`

Append a block in the register of the coin and push blocks above it.

```ts
/*
 * ── Streak flair ──────────────────────────────────────────────────────────
 *
 * Opt-in, off by default, and the only thing in this game that labels a player
 * in public. The app account does the writing, so it only works where the app
 * has been added to the mod team with the flair permission.
 */

/** The master switch. False: the switch never renders and nothing is written. */
export const FLAIR_ENABLED = true;

/** The lowest streak worth a flair. Below it there is no flair, never `🔥 0`. */
export const FLAIR_MIN_STREAK = 1;

/** CSS class on the flair, so a subreddit's own stylesheet can restyle it. */
export const FLAIR_CSS_CLASS = 'outlier-streak';

/**
 * Flair colours. Flair is drawn by Reddit, outside this app's stylesheet, so the
 * `--sun` hex has to be repeated here — read it out of `src/client/styles.css`
 * and say so in the comment, because this is the one place a CSS variable lives
 * twice and the two will drift if nobody is told.
 */
export const FLAIR_BACKGROUND = '#______';  // --sun
export const FLAIR_TEXT_COLOR = 'dark' as const;  // confirm the type in Flair.d.ts

/**
 * How long "the app is allowed to set flair here" is believed.
 *
 * A cache, which the push prompt argues against for a boolean somebody else can
 * change — and the difference is the cost of being wrong. A stale `true` makes a
 * write fail and be reported; a stale `false` hides a switch for five minutes.
 * Neither is a lie on a screen that matters, and the check is two API calls.
 */
export const FLAIR_AVAILABILITY_TTL_SECONDS = 300;

/**
 * The most players one sweep run will touch. The population is opt-in and
 * small, so this is a bound rather than a plan: past it the run logs what it
 * left, because a silent truncation reads as "everybody is up to date".
 */
export const FLAIR_SWEEP_MAX_PER_RUN = 500;
```

### `src/shared/streakFlair.ts` — new, pure, tested

No imports from `@devvit/*`. The name is `streakFlair`, not `flair`:
`core/flair.ts` and `tests/flair.test.ts` already exist and are about post flair.

- `streakFlairText(streak: number): string | null` — `🔥 ${streak}`, or `null`
  below `FLAIR_MIN_STREAK`. Integers only; floor anything else.
- `isStreakFlair(text: string | undefined): boolean` — an **exact** match on
  `^🔥 \d+$`. Rejects `🔥 12 mod`, `🔥12`, an empty string, `undefined`. This is
  the whole of "is it ours" and it is deliberately narrow: a false negative leaves
  a stale flair of ours in place (the sweep cannot fix it, and a moderator can); a
  false positive deletes somebody's real flair.
- `flairAction(input: { optedIn: boolean; streak: number; current: string | undefined }): 'set' | 'remove' | 'leave' | 'blocked'`
  — every decision in one pure function, so the server code is a switch over its
  answer and not a condition nobody can read:

  | wants a flair? | current flair | answer |
  |---|---|---|
  | yes | none | `set` |
  | yes | ours, same text | `leave` |
  | yes | ours, different text | `set` |
  | yes | not ours | `blocked` |
  | no | ours | `remove` |
  | no | none or not ours | `leave` |

  "Wants" is `optedIn && streakFlairText(streak) !== null`.

---

## Step 2 — Keys

`src/server/core/keys.ts`.

```ts
// userFields
/**
 * `"1" | "0"` — does this player want their streak as their flair?
 *
 * Absent means **off**, and that is the opposite of `showBlob` above it: that
 * one defaults on because a drawing inside an app somebody opened is cheap to
 * show. This labels a name in public, so a missing field is not consent. There
 * is no "told" state because there is no first-run notice.
 */
showFlair: 'showFlair',

// keys
/**
 * zset `userId -> daysSinceLaunch(day the flair was last written)`.
 *
 * Every player who currently has our flair on, and the index the sweep walks.
 * A sorted set rather than a set because Devvit's Redis has no sets — and the
 * score is what lets the sweep ask for only the players whose flair has not
 * been touched since before yesterday, instead of everybody every night.
 */
flairApplied: 'flair:applied',

/** `"1" | "0"`, with a TTL: whether the app account may set flair here. */
flairAvailable: 'flair:available',
```

Add `showFlair` to the field list in the `user:{userId}` doc comment at the top of
that block (it names every field).

---

## Step 3 — `src/server/core/streakFlair.ts`

The only file that touches Reddit's flair calls, the way `core/push.ts` is the
only file that imports the notifications plugin. Open it with the same kind of
header: why it never throws, why the app only touches flair that is its own, why
the preference is written before the Reddit call.

**Nothing in this file throws.** Every export wraps its Reddit and Redis calls and
answers with a value that means "no". A vote that fails because a label could not
be written is the worst possible outcome of this feature.

Exports:

```ts
readFlairState(userId): Promise<{ available: boolean; on: boolean }>
setFlairOptIn(userId, username, on): Promise<{ on: boolean; blocked: boolean }>
syncStreakFlair(userId, username, streak, today): Promise<void>
sweepStreakFlairs(today): Promise<{ checked: number; removed: number; refreshed: number; dropped: number; left: number }>
```

**`readFlairState`**
- `available` = `FLAIR_ENABLED` **and** the app account holds `flair` or `all` in
  the current subreddit. Read the subreddit as `mod.ts` does
  (`context.subredditName ?? (await reddit.getCurrentSubreddit()).name`). Cache the
  boolean at `keys.flairAvailable` with `FLAIR_AVAILABILITY_TTL_SECONDS`. Any
  throw means `false`.
- `on` = `showFlair === '1'`. When not `available`, report `on: false` regardless
  of what is stored: a switch that cannot render must not show a setting that
  cannot take effect. The stored value is left alone, so it comes back by itself
  on the day the app is made a moderator.

**`setFlairOptIn`**
- *Turning off:* write `showFlair: "0"` first, always. Then, best effort, read the
  current flair; if `isStreakFlair` says it is ours, `removeUserFlair`; `zRem` from
  `flairApplied`. Answer `{ on: false, blocked: false }` whatever Reddit did.
- *Turning on:* if not `available`, answer `{ on: false, blocked: false }` and
  write nothing. Otherwise read the player's **effective** streak (below), read the
  current flair, and ask `flairAction`.
  - `set` / `leave` → apply it (if `set`), write `showFlair: "1"`, `zAdd` to
    `flairApplied`, answer `{ on: true, blocked: false }`.
  - `blocked` → write **nothing**, answer `{ on: false, blocked: true }`. The player
    asked, the app declined to destroy a flair that is not its own, and the
    response says so (step 5).
  - A streak below `FLAIR_MIN_STREAK` (lapsed or brand new) is not a refusal:
    write `showFlair: "1"`, apply nothing, answer `{ on: true, blocked: false }`.
    The flair appears on their next first vote of a day.
  - If the Reddit call throws, answer `{ on: false, blocked: false }` and write
    nothing. Echo what the write *achieved*, not what was asked, exactly as the
    push route does.

**Effective streak.** `getUser` returns the stored streak, which does not know the
player lapsed. `projectStats` in `core/users.ts` already turns a record into what
the player should be told, lapse included. Reuse it. Do not write a second
definition of "lapsed" — there is one, in `users.ts`, and it is
`daysBetween(lastPlayedDay, today) > 1`.

**`syncStreakFlair`** — called on the first vote of a day.
- Read `showFlair`; if not `"1"`, return. This is the only cost non-opted-in
  players pay, and it is paid once a day.
- Read the current flair, `flairAction`, apply. On `set`, `zAdd` with today's
  `daysSinceLaunch`. On `blocked` (a mod gave them a flair since they opted in),
  leave it and `zRem` — they are no longer wearing ours.
- Correctness over latency: this adds Reddit round trips to the vote response on
  the first vote of the day for opted-in players only. Measure it and report it in
  the summary. Do not skip the read of the current flair to save a call.

**`sweepStreakFlairs`** — see step 6.

Username for Reddit calls: `context.username` on a request; the sweep reads it
from `keys.names` (maintained by `rememberName` in `users.ts`). A player with no
stored name is `dropped`: `zRem` them and log it, rather than looping on them
forever.

---

## Step 4 — The vote path

`src/server/routes/api.ts`, after `recordPlay` in `POST /api/vote`, before the
reveal is built.

`recordPlay` already holds `record.lastPlayedDay` and `today`, so
`record.lastPlayedDay !== today` **is** "this is the first vote of the day" — the
same boundary `advance()` turns the daily coin on. Surface it without adding a
field to the client-facing `PlayerStats` (that type is on the wire and this is not
a fact the client needs). Having `recordPlay` return `{ stats, startedDay }` and
updating its call sites and tests is the clean way; choose another if it is
smaller, but:

- No extra Redis read for anyone on a vote that is not the first of the day.
- `syncStreakFlair` is awaited inside its own `try` and its failure never reaches
  the response. A vote that was recorded is a vote that was recorded.

---

## Step 5 — The switch

### Shapes

`src/shared/types.ts`:
- `AvatarResponse` gains `flair: boolean`, `flairAvailable: boolean`,
  `flairBlocked: boolean`. Same reasoning as `push`/`pushAvailable` in the comment
  already there: this is a setting about you on the page about you, and a third
  endpoint is a third thing to keep in step.
- `AvatarRequest` gains `flair?: boolean`.

### Server — `routes/api.ts`

- `GET /api/avatar`: add `readFlairState(userId)` to the existing `Promise.all`.
  The signed-out response is `flair: false, flairAvailable: false, flairBlocked: false`.
- `POST /api/avatar`: `typeof flair === 'boolean'` joins `wantsPair` /
  `wantsVisibility` / `wantsPush` in the "asked for nothing" check and in the write
  wave. Echo what `setFlairOptIn` **answered**, not what was asked — the same
  rule, and the same long comment, as the push line. `flairBlocked` is only ever
  true on the response to the write that was blocked.

### Client

- `src/client/api.ts`: `saveFlair(flair: boolean)` beside `saveShowBlob`.
- `src/client/components/Menu.tsx`, in `Record`'s `record__settings`, a third
  `Setting`, rendered only when `avatar.flairAvailable`:
  - `label`: `My streak beside my name here`
  - `name` (spoken): `Show my streak as my flair in this community`
  - handler: mirror `onPush` exactly, including how it reverts on failure and how
    it takes the response as the truth rather than the request.
  - When `flairBlocked`, one line of `notice notice--quiet` under the switch:
    `You already have a flair here, so we left it alone.` It clears the next time
    the switch is touched.
- The label says it is shown where other people can see it. A comment next to it
  says why: this is the one setting whose consequence is public.
- **Fit.** The settings column was drawn for two switches. Measure the Record room
  at 320/360/430 wide by 512/560/640 tall with all three switches present and
  without scrolling, the way prompt 06 measured the compose room. If it does not
  fit, **do not shrink anything to make it**: report which sizes break and what you
  would cut. Two accents per screen, one meaning each, and no new colour.

---

## Step 6 — The nightly sweep

`devvit.json`, `scheduler.tasks`:

```json
"sweep-flair": { "endpoint": "/internal/tasks/sweep-flair", "cron": "30 0 * * *" }
```

Half past midnight UTC, so it runs after `post-daily` and `summarize-daily` have
had their minute and can never delay the Daily. Add its row to the header table in
`routes/tasks.ts`, and a route beside `sweep-comments` that logs its counts.

`sweepStreakFlairs(today)`:

1. A player is lapsed on day D when their last play was on or before D−2. The
   score in `flairApplied` is the day the flair was *written*, which for a player
   who has played ever since is their last play day. So the candidates are exactly
   `zRange(keys.flairApplied, 0, daysSinceLaunch(today) - 2, { by: 'score' })` —
   everyone else has played yesterday or today and their flair is current. Bound
   it at `FLAIR_SWEEP_MAX_PER_RUN` and report `left`.
2. For each candidate, read their record and compute the effective streak with
   `projectStats`:
   - **lapsed** (effective streak below `FLAIR_MIN_STREAK`) → if the current flair
     `isStreakFlair`, `removeUserFlair`; `zRem`. `removed++`.
   - **not lapsed** (their score was stale because an earlier write failed) →
     `flairAction` and apply. `refreshed++`.
   - **`showFlair` is not `"1"`** (a removal failed when they turned it off) →
     remove if ours; `zRem`.
3. Never throw. One bad player is one log line and the loop carries on.

---

## Step 7 — Wipe

`core/wipe.ts` takes a player apart tier by tier and has a preview mode that lists
what it would do. Read its header first. Add, in the tier it belongs to, removal of
the player's flair **if it is ours** and a `zRem` from `flairApplied`; `showFlair`
goes with the `user:` hash. The preview must name it, because a preview that omits
something the real run does is the one bug that tool cannot have.

---

## Step 8 — Docs

- `README.md`: a **Streak flair, opt-in** section after *Push notifications,
  opt-in*, in the same voice — what is stored, why consent is ours, why only our own
  flair is touched, the moderator requirement and the *Enable user flair* subreddit
  setting. Add `sweep-flair` to the Scheduler section and the `flair`/`flairAvailable`/
  `flairBlocked` fields to the `/api/avatar` entry. Add a fourth row to **The app
  account is not a moderator**: user flair, `core/streakFlair.ts`, "the switch does
  not render".
- `docs/subreddit-copy.md`: a short paragraph for the sidebar — the flair exists,
  it is a switch in Your record, it is off until you turn it on. It is the only place
  most players will learn it exists.
- `docs/prompts/README.md`: add the row for 08 to the table.

---

## Files

| File | Change |
|---|---|
| `src/shared/config.ts` | the flair block |
| `src/shared/streakFlair.ts` | new — text, `isStreakFlair`, `flairAction` |
| `src/shared/types.ts` | `AvatarResponse`, `AvatarRequest` fields |
| `src/server/core/keys.ts` | `showFlair`, `flairApplied`, `flairAvailable` |
| `src/server/core/streakFlair.ts` | new — the only file that calls flair APIs |
| `src/server/core/users.ts` | `recordPlay` reports the first vote of the day |
| `src/server/core/wipe.ts` | remove our flair, `zRem` |
| `src/server/routes/api.ts` | vote path call; `GET`/`POST /api/avatar` |
| `src/server/routes/tasks.ts` | `sweep-flair` route and header row |
| `devvit.json` | the scheduler task |
| `src/client/api.ts` | `saveFlair` |
| `src/client/components/Menu.tsx` | the third `Setting`, the blocked line |
| `tests/streakFlair.test.ts` | new |
| `README.md`, `docs/subreddit-copy.md`, `docs/prompts/README.md` | step 8 |

No change to `permissions` in `devvit.json`: the writes are the app account's own,
and there is no flair scope to request.

---

## Tests

`tests/streakFlair.test.ts`. The name matters: `tests/flair.test.ts` is post flair.

**Pure** (`src/shared/streakFlair.ts`)
- `streakFlairText`: `1` → `🔥 1`, `12` → `🔥 12`, `0` and negatives → `null`,
  `7.9` → `🔥 7`.
- `isStreakFlair`: accepts `🔥 12`; rejects `🔥 12 mod`, `🔥12`, `Mod`, `''`,
  `undefined`, and a flair that merely contains `🔥 12`.
- `flairAction`: every row of the table in step 1, plus "streak 0 with opt-in on is
  `remove` when ours and `leave` when absent".

**The contract of `core/streakFlair.ts`**, using the mocking pattern in
`tests/flair.test.ts` (hoisted mock of `@devvit/web/server`) and whichever Redis
stand-in `tests/join.test.ts` or `tests/coins.test.ts` already uses:
- never throws, whatever Reddit does, including a rejection that is not an `Error`;
- **never removes or overwrites a flair that is not ours** — the test that matters
  most in this file;
- opting in over a foreign flair writes neither the flair nor `showFlair`, and
  answers `blocked: true`;
- opting out writes `showFlair: "0"` even when `removeUserFlair` rejects;
- `flairAvailable` false → switch state reports `on: false` and nothing is written;
- the sweep removes a lapsed flair of ours, refreshes a stale-but-current one,
  leaves a foreign one alone, and drops a player with no stored name.

Redis-facing glue beyond that is not tested, per the house rules.

---

## Verification

`npm run verify` — typecheck, tests, build — must pass.

Then, by hand, on `playoutlier_dev`:

1. **Before modding the app:** Your record shows two switches, not three.
2. **Add the app account as a moderator with the flair permission**, and turn on
   *Enable user flair in this community*. After the availability cache expires
   (`FLAIR_AVAILABILITY_TTL_SECONDS`) the third switch appears. No redeploy.
3. Switch on with a live streak → your next comment in the subreddit carries
   `🔥 N`. The generated reveal comment does too.
4. On a second account that a moderator has given a different flair: the switch is
   refused, the notice appears, the flair is untouched.
5. Switch off → the flair is gone, and `showFlair` reads `"0"` in Redis.
6. The first vote of the next UTC day moves the number. A second vote the same day
   makes no flair call (check the logs).
7. Read the first `sweep-flair` run in the logs. A player who has not played for
   two days loses the flair; one who played yesterday keeps it.
8. Run **Outlier: wipe a player** in preview on an account with the flair on, and
   confirm the preview names the flair.

---

## When you are done

Say in the summary:

- what step 0 returned, or that it was committed unrun;
- the measured added latency on the first vote of the day;
- which sizes the third switch fits and, if any did not, what you would cut;
- anything above you disagreed with and implemented as written anyway.
