-- 074: drills persistence (Wave 15, 2026-12-15).
--
-- The audit (P2) found DrillService holding its active
-- drills, its hidden-point feed and its anti-farming limits
-- (batch 2) in in-memory Maps. Every restart or deploy
-- therefore reset the 250 Coins/day cap
-- (DRILL_DAILY_COIN_CAP) and the 60s cooldown, wiped the
-- feed/history, and lost any drill in progress - the guards
-- existed but did not survive a restart. This migration
-- gives that state tables:
--
--   drill_completions
--                  one row per SCORED completion (pass or
--                  fail): the feed record, durably. The
--                  anti-farming limits are DERIVED from this
--                  table, never stored separately, so they
--                  cannot drift from the history they limit:
--                  lastCompletedAt = max(completed_at) sets
--                  the cooldown, and coinsToday =
--                  sum(reward_coins) over the UTC day sets
--                  the daily cap. A capped pass is recorded
--                  with reward_coins 0, exactly as it paid.
--                  Expired or invalid completions write NO
--                  row (no score, no Coins, no feed - the
--                  batch-2 rule), so they start no cooldown.
--   drill_active   one row per drill in progress, so a
--                  restart mid-drill neither loses it nor
--                  frees the slot: UNIQUE(user_id) is the
--                  one-active-drill-per-player rule, enforced
--                  by the database. Completing consumes the
--                  row (delete), even on expiry/invalid -
--                  the in-memory consume-always rule.
--
-- Coins themselves stay in the Coins ledger
-- (coin_balances / coin_transactions); reward_coins here is
-- only what this completion paid, for the cap derivation.
-- Nothing here touches a wallet, an escrow or USDT.
--
-- Idempotent: every CREATE is IF NOT EXISTS, no INSERTs
-- (chain invariant), so a re-run is a no-op.
--
-- Deploy order: migrate before or with the code. Before
-- this migration runs, DrillService (wired with the pool in
-- server.js) fails closed: its queries meet 42P01 and the
-- /api/drills routes answer 503 UNAVAILABLE rather than
-- silently falling back to memory - a memory fallback would
-- re-open exactly the restart-reset farming hole this
-- migration closes.

CREATE TABLE IF NOT EXISTS drill_completions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT drill_completions_user_fk
        REFERENCES users (id) ON DELETE CASCADE,

    kind TEXT NOT NULL
        CONSTRAINT drill_completions_kind_check
        CHECK (kind IN ('break', 'long-pot', 'safety')),

    score INTEGER NOT NULL
        CONSTRAINT drill_completions_score_check
        CHECK (score BETWEEN 0 AND 100),

    passed BOOLEAN NOT NULL,

    -- The feed sub-scores { pot, control, safety, break },
    -- null where the drill does not measure that sub-skill.
    sub_scores JSONB NOT NULL,

    attempts INTEGER NOT NULL
        CONSTRAINT drill_completions_attempts_check
        CHECK (attempts >= 0),

    pots INTEGER NOT NULL
        CONSTRAINT drill_completions_pots_check
        CHECK (pots >= 0),

    safeties INTEGER NOT NULL
        CONSTRAINT drill_completions_safeties_check
        CHECK (safeties >= 0),

    duration_ms INTEGER NOT NULL
        CONSTRAINT drill_completions_duration_check
        CHECK (duration_ms >= 0),

    -- What this completion actually paid (0 for a fail and
    -- for a capped pass). The daily cap sums this column.
    reward_coins INTEGER NOT NULL DEFAULT 0
        CONSTRAINT drill_completions_reward_check
        CHECK (reward_coins >= 0),

    completed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Feed/history reads and both limit derivations (latest
-- completion, today's reward sum) are per-player, newest
-- first.
CREATE INDEX IF NOT EXISTS idx_drill_completions_user_completed
    ON drill_completions (user_id, completed_at DESC);

CREATE TABLE IF NOT EXISTS drill_active (
    -- The service-minted drill id ("drill-<ms>-<rand>"), the
    -- same id the client completes against.
    drill_id TEXT PRIMARY KEY,

    -- One active drill per player: the unique constraint
    -- below on user_id alone is that rule.
    user_id UUID NOT NULL
        CONSTRAINT drill_active_user_fk
        REFERENCES users (id) ON DELETE CASCADE,

    kind TEXT NOT NULL
        CONSTRAINT drill_active_kind_check
        CHECK (kind IN ('break', 'long-pot', 'safety')),

    started_at TIMESTAMPTZ NOT NULL,

    ends_at TIMESTAMPTZ NOT NULL,

    CONSTRAINT drill_active_one_per_player
        UNIQUE (user_id)
);
