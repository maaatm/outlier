/**
 * Tunable constants. Everything a designer might want to move lives here so it
 * can be changed without reading any logic.
 */

/** Upvotes an approved community question needs before it can take the Daily slot. */
export const PROMOTION_THRESHOLD = 10;

/** `error <= HIT_THRESHOLD` counts as reading the room correctly. */
export const HIT_THRESHOLD = 10;

/**
 * What every vote pays before any accuracy bonus. The bonus bands, and the words
 * for them, live in `points.ts`.
 */
export const POINTS_BASE = 10;

/** Your side is the minority when it holds less than this share of the vote. */
export const MINORITY_THRESHOLD = 35;

/*
 * ── The coin economy ──────────────────────────────────────────────────────
 *
 * Coins are not points. `points` is the leaderboard score: cumulative, never
 * decremented, never spent — a score that can be spent stops being a score,
 * because a player who buys three boxes drops fifty places and the board
 * quietly becomes a ranking of who bought the least. `coins` is the spendable
 * balance, and it is the only one of the two that ever goes down.
 *
 * Both live on the `user:{userId}` hash. Nothing in the economy reads, writes
 * or decrements `points`.
 */

/** The first vote of a UTC day. Turning up is what this one pays for. */
export const COINS_FIRST_VOTE = 5;

/** Paid on every `STREAK_BONUS_EVERY`th consecutive day — days 7, 14, 21. */
export const COINS_STREAK_BONUS = 20;
export const STREAK_BONUS_EVERY = 7;

/** Paid when a question is posted, whatever becomes of it afterwards. */
export const COINS_SUBMISSION = 10;

/** Paid to the *author* when their question takes the Daily slot. */
export const COINS_PROMOTION = 30;

/** Posting the generated comment. One per question, uncapped per day. */
export const COINS_COMMENT = 5;

/**
 * What a comment's upvotes pay, and the ceiling on one comment.
 *
 * The cap is what keeps a comment that reaches r/all from being worth more than
 * a fortnight of playing. `COMMENT_TRACK_HOURS` is how long a comment keeps
 * accruing: almost every upvote a Reddit comment will ever get arrives in the
 * first day, and tracking forever would mean an unbounded set of comments to
 * re-read on every sweep.
 */
export const COINS_PER_COMMENT_UPVOTE = 1;
export const COMMENT_UPVOTE_COIN_CAP = 10;
export const COMMENT_TRACK_HOURS = 48;

/** Comments re-read per sweep run, newest first. See `core/commentRewards.ts`. */
export const COMMENT_SWEEP_BATCH = 100;

/**
 * What a question pays its author for being played, and the ceiling per
 * question.
 *
 * The cap binds at 2,500 answers, which no question has yet reached — it is
 * there so that an old Daily cannot pay its author forever as the archive stays
 * playable, not to refuse anybody anything they are likely to earn.
 */
export const ROYALTY_VOTES_PER_COIN = 100;
export const ROYALTY_COIN_CAP = 25;

/** What joining the subreddit grants, once per account, ever. */
export const JOIN_FREE_ROLLS = 1;

/**
 * Reveals a player must have seen before the join offer appears on one.
 *
 * `1` is their first reveal: `totalPlayed` counts the vote that produced it,
 * because `recordPlay` runs before `buildReveal`. The floor stays a constant
 * rather than the offer becoming unconditional, so a reveal built for an
 * account with no plays banked at all is still never offered.
 */
export const JOIN_OFFER_MIN_PLAYS = 1;

/** Entries kept in a player's earnings ledger. A receipt, not a history. */
export const EARNINGS_LOG_SIZE = 8;

/**
 * How many submissions in a UTC day still pay coins. Submission itself is
 * uncapped — this caps only the reward, so a flood costs the farmer nothing
 * but earns them nothing either. `Infinity` disables it.
 */
export const COIN_ELIGIBLE_SUBMISSIONS_PER_DAY = Infinity;

/**
 * What a gift box costs.
 *
 * Showing up pays 5 a day plus 20 every seventh, which averages a little under
 * 8 — so a box is about four days of turning up, or three questions asked. Fast
 * enough that a player who plays every day is never more than a few days from
 * the next one.
 *
 * This and the refund below were tuned when there were fourteen rollable items
 * and a season meant collecting them. The wardrobe pass took the pool to
 * thirty-eight, so the same price now buys about a third of the progress it did
 * — the odds of a *given* common fell from 15% a box to 5.5%, an uncommon from
 * 5% to 2.1%, a rare from 2% to 0.8%. The band odds are unchanged and still mean
 * what they say; what changed is how many items share a band. Whether a season
 * should still be a full set, or whether the price should come down, is a
 * decision nobody has made yet rather than one this number reflects.
 */
export const BOX_PRICE = 30;

/**
 * What a repeat pays back, as a share of the price.
 *
 * Without it a player holding most of the catalogue opens boxes for nothing and
 * stops opening them. With it, the last few items cost more per new item rather
 * than costing everything.
 */
export const DUPLICATE_REFUND_FRACTION = 0.4;

/**
 * A rare is guaranteed within this many boxes. Cheap to carry — one counter on
 * the user hash — and it turns the worst case from "I opened twelve and got
 * nothing" into a bounded promise.
 */
export const BOX_PITY_ROLLS = 8;

/**
 * The odds a box lands in each rarity band, before pity.
 *
 * The band is drawn first and the item uniformly inside it, so these numbers
 * mean what they say however many items each band happens to hold — adding
 * three commons later must not quietly make rares rarer.
 */
export const BOX_RARITY_ODDS = { common: 60, uncommon: 30, rare: 10 } as const;

/** The crowd is always drawn as this many dots, whatever the real vote count. */
export const CROWD_SIZE = 100;

/**
 * How many of the crowd's dots are drawn as real players, and how many recent
 * voters the reveal draws them from.
 *
 * The window is a small multiple of the count so that after the ineligible have
 * been filtered out there are still ten to choose from. It is capped at all
 * because a question with ten thousand voters must not grow a ten-thousand
 * member zset for a feature that shows ten — and because a cameo is only
 * interesting while it is recent.
 */
export const CAMEO_COUNT = 10;
export const RECENT_VOTER_CAP = 30;

/**
 * The sizes a blob is drawn at, in pixels, and the only ones it is tuned for.
 *
 * `crowd` is where a dot lands on a phone once the crowd has measured itself,
 * and is the size the accessory silhouettes have to survive; `inline` sits in
 * front of a community question's author line; `panel` is the player's own
 * record; `wardrobe` is the one the player is actually working on, which is the
 * only screen where the blob is the subject rather than a label.
 *
 * A short list rather than a scale, because an item that reads at 18 and at 40
 * reads everywhere in between.
 */
export const BLOB_SIZE = { crowd: 18, inline: 24, panel: 40, wardrobe: 72 } as const;

/**
 * How long an identical submission from the same player is refused.
 *
 * This is duplicate protection, not a rate limit: submission is uncapped, and a
 * player with two different questions may post both inside the window. It exists
 * because nothing in `submitOpenQuestion` is idempotent — a client retrying a
 * request that timed out halfway would otherwise create a second post and be
 * paid a second time.
 */
export const SUBMISSION_DEDUPE_SECONDS = 60;

/**
 * Questions one player may post in a UTC day.
 *
 * Submission used to be uncapped, which was defensible while the only way to
 * reach it was a subreddit menu item most players never open. The room in the
 * app puts it one tap from the front door — including the pinned menu post,
 * where somebody who has never played lands — so the rate moves by an order of
 * magnitude and `queue:pending` with it. This is the middle path: more than one
 * a day, still bounded.
 */
export const SUBMISSIONS_PER_DAY = 3;

/** How long the counter outlives its day. Only needs to exceed one day. */
export const SUBMISSION_COUNT_TTL_SECONDS = 48 * 60 * 60;

/**
 * The house pool's own style bounds, and no longer a rule anybody is held to.
 *
 * A player's question and answers are checked for being *something* — not blank,
 * reads as words, no links — and not for being short. What the shipped pool in
 * `data/questions.json` is held to is a different question from what a player is
 * allowed to ask, and these are the first: `tests/pool.test.ts` measures our own
 * content against them so a 200-character house question cannot quietly ship.
 */
export const QUESTION_MIN_LENGTH = 10;
export const QUESTION_MAX_LENGTH = 120;
export const LABEL_MAX_LENGTH = 12;

/**
 * What a player may type, and the only length rule the submission path holds
 * anybody to.
 *
 * These are not the taste bounds above. They are what the screens are built to
 * hold: the question block is measured to fit 150 characters and the two answer
 * buttons to fit 30 each, at every size the app is checked at, down to a 320px
 * phone. Past that the layout is guessing, and a question nobody can read on
 * the screen it is asked from is not a question that got through — it is one
 * that got cut off.
 *
 * The house pool sits well inside both, so `data/questions.json` is unaffected.
 */
export const SUBMITTED_QUESTION_MAX_LENGTH = 150;
export const SUBMITTED_LABEL_MAX_LENGTH = 30;

/**
 * The longest a post title may be.
 *
 * This is Reddit's own cap rather than a taste judgement — a `submitCustomPost`
 * with a longer title is refused by Reddit, so it is the one length in the
 * submission path that has to stay enforced. The feed truncates long before it,
 * which is the player's business and not ours.
 */
export const TITLE_MAX_LENGTH = 300;

/** Optional note appended to the generated comment. Short on purpose. */
export const NOTE_MAX_LENGTH = 140;

/**
 * Below this many votes an open question's split is noise, so the reveal says
 * so rather than presenting a two-person sample as a finding. This never
 * exposes tallies before a vote — see the invariant in `votes.ts`.
 */
export const PROVISIONAL_VOTE_FLOOR = 20;

/** How many pending questions a moderator sees in one review pass. */
export const MOD_QUEUE_PAGE_SIZE = 20;

/** Questions on the most-misjudged leaderboard, and the sample each needs to qualify. */
export const LEADERBOARD_SIZE = 10;
export const LEADERBOARD_MIN_VOTES = 25;

/** Rows on each tab of the player leaderboard, above the viewer's own row. */
export const PLAYER_BOARD_SIZE = 10;

/**
 * How long a weekly board outlives the week it is for. Nine days rather than
 * seven, so a board is still readable for a day or two after its week closes —
 * and so old weeks expire themselves instead of needing a sweep job.
 */
export const WEEK_BOARD_TTL_SECONDS = 9 * 24 * 60 * 60;

/** Buckets in the guess-distribution histogram: 0-9, 10-19, ... 90-100. */
export const HISTOGRAM_BUCKETS = 10;

/**
 * Seed for the house-pool shuffle. Fixed so the draw order is reproducible
 * across restarts and across every installation of the app.
 */
export const POOL_SHUFFLE_SEED = 0x0dd1e5;

/**
 * TESTING ONLY — off, and it stays off now that the economy pays for things.
 *
 * When true the game forgets that you played: your answer is never written to
 * `voted:{questionId}`, so every time you open a post you get the question
 * again instead of the reveal you already earned.
 *
 * This deliberately disables the server-side dedupe guard, which is the only
 * thing stopping one account from voting a hundred times. Votes still count
 * toward the tallies, so a test subreddit builds up a real distribution to look
 * at — and a live subreddit would build up a fake one. The streak is untouched
 * and still works normally; points are not, since every replay pays again.
 *
 * Three of the incentives inflate under it — comment coins, royalties and
 * submission coins all sit on paths the flag opens up — which is why it was
 * turned off before any of them shipped. Nothing measured while it is on is
 * measuring the game. Turning it back on for an afternoon in the dev subreddit
 * is still the intended use; leaving it on is not.
 */
export const REPLAY_MODE = false;

/** Post flair applied to player-submitted questions. */
export const OPEN_QUESTION_FLAIR = 'Open question';
export const DAILY_FLAIR = 'Daily';

/*
 * ── Push notifications ────────────────────────────────────────────────────
 *
 * Opt-in, off by default, and the only part of this game that reaches a
 * player who is not currently looking at it. Reddit holds the opt-in ledger;
 * everything here is about what we do with it once somebody has said yes.
 */

/**
 * The master switch. `@devvit/notifications` ships marked experimental, so
 * this exists to turn the whole feature off without unpicking it: false means
 * the switch never renders, the ask never fires, and nothing is ever enqueued.
 */
export const PUSH_ENABLED = true;

/**
 * The streak at which a player is asked, once, whether they want this.
 *
 * Not their first answer — `blobNotice` has that moment, and two consent
 * questions on one reveal is a permissions wizard. Two days running is the
 * first point at which "want to be told when the next one is up" is a
 * description of what they are already doing rather than a guess.
 */
export const PUSH_ASK_AFTER_STREAK = 2;

/** `enqueue` takes at most this many recipients. Reddit's cap, not a taste call. */
export const PUSH_BATCH_SIZE = 1000;

/**
 * The most recipients one broadcast will walk before it stops and says so.
 *
 * A bound rather than a plan: at fifty batches this is already a scheduler run
 * doing nothing else, and a run that times out halfway leaves an unknown
 * fraction notified. If the subreddit ever gets near this the fan-out needs a
 * resumable cursor, which is a different prompt. Until then the cap logs what
 * it dropped — a silent truncation reads as "everybody got it".
 */
export const PUSH_MAX_RECIPIENTS_PER_RUN = 50_000;

/** How much of a question fits in a notification body before it is trimmed. */
export const PUSH_BODY_MAX_LENGTH = 120;

/**
 * How many questions the wipe tool reads in one wave.
 *
 * Erasing a player means walking every question they might have answered, and
 * Devvit's Redis has no `SCAN` — so the walk is over an index (see
 * `core/wipe.ts`) and costs two reads per question. Batched with the same
 * `chunk` the push fan-out uses: a hundred parallel reads per wave, and one
 * wave after another rather than ten thousand promises at once.
 */
export const WIPE_SCAN_BATCH = 50;

/**
 * How far back the wipe looks for keys that expire on their own.
 *
 * `sub:count:` and `lb:points:{week}` are the only player keys with a TTL, and
 * neither can be found by scanning. So the wipe reconstructs their names from
 * the calendar instead, going back far enough that nothing still alive is
 * missed — which is the TTL plus one, so the arithmetic follows the TTL rather
 * than a number somebody has to remember to change beside it.
 */
export const WIPE_DAY_LOOKBACK = Math.ceil(SUBMISSION_COUNT_TTL_SECONDS / (24 * 60 * 60)) + 1;
export const WIPE_WEEK_LOOKBACK = Math.ceil(WEEK_BOARD_TTL_SECONDS / (7 * 24 * 60 * 60)) + 1;

/*
 * ── Streak flair ──────────────────────────────────────────────────────────
 *
 * On by default, off with one switch, and the only thing in this game that
 * labels a player in public. The app account does the writing, so it only works where the app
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
 * streak's colour has to be repeated here — and this is the one place a CSS
 * variable lives twice, so the two will drift unless whoever changes one is told
 * about the other. The source is `--yellow` in `src/client/styles.css`, which is
 * what `.stat--live` paints a live streak with: the prompt that specified this
 * called it `--sun`, the stylesheet's name for it before the Blocks redesign.
 *
 * Dark text, because that is what the app itself puts on yellow (`--ink`).
 */
export const FLAIR_BACKGROUND = '#ffc93c'; // --yellow in styles.css
export const FLAIR_TEXT_COLOR = 'dark' as const; // `FlairTextColor` is 'light' | 'dark'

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
 * The most players one sweep run will touch. It only reads players whose flair
 * is on and who have not played for two days, so this is a bound rather than a
 * plan: past it the run logs what it left, because a silent truncation reads as
 * "everybody is up to date" — and the rest are picked up the next night.
 */
export const FLAIR_SWEEP_MAX_PER_RUN = 500;
