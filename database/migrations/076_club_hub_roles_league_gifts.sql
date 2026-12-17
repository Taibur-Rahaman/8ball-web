-- 076: club hub - roles, weekly league, gift requests
-- (Wave 24-B, 2026-12-17).
--
-- Sir's club-hub direction: chat-first hub with roles
-- Leader / Co-Leader / Officer / Member, a weekly club
-- league whose prize is Coins (never USDT), and Coins gift
-- requests in the club feed.
--
--   club_members.role   'owner' is the Leader (unchanged
--                       value, display label only); adds
--                       'co_leader' and 'officer'.
--   club_weekly_points  one row per club per UTC week;
--                       points from club-vs-club results
--                       (winner 100, loser 25 - playing
--                       counts, winning counts more).
--   club_league_claims  one Coins prize claim per player
--                       per finished week (top-3 clubs).
--   club_gift_requests  open/fulfilled Coins gift asks;
--                       donating transfers Coins donor ->
--                       requester via CoinsService (052),
--                       never USDT, never withdrawable.
--
-- Nothing here touches wallets/escrow/ledger. Idempotent.

ALTER TABLE club_members
    DROP CONSTRAINT IF EXISTS club_members_role_check;
ALTER TABLE club_members
    ADD CONSTRAINT club_members_role_check
    CHECK (role IN ('owner', 'co_leader', 'officer', 'member'));

CREATE TABLE IF NOT EXISTS club_weekly_points (
    club_id UUID NOT NULL
        REFERENCES clubs (id) ON DELETE CASCADE,
    week_start DATE NOT NULL,
    points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
    wins INTEGER NOT NULL DEFAULT 0 CHECK (wins >= 0),
    matches INTEGER NOT NULL DEFAULT 0 CHECK (matches >= 0),
    PRIMARY KEY (club_id, week_start)
);

CREATE INDEX IF NOT EXISTS idx_club_weekly_points_week
    ON club_weekly_points (week_start, points DESC, wins DESC);

CREATE TABLE IF NOT EXISTS club_league_claims (
    week_start DATE NOT NULL,
    user_id UUID NOT NULL
        REFERENCES users (id) ON DELETE CASCADE,
    club_id UUID NOT NULL
        REFERENCES clubs (id) ON DELETE CASCADE,
    place INTEGER NOT NULL CHECK (place BETWEEN 1 AND 3),
    coins INTEGER NOT NULL CHECK (coins > 0),
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (week_start, user_id)
);

CREATE TABLE IF NOT EXISTS club_gift_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id UUID NOT NULL
        REFERENCES clubs (id) ON DELETE CASCADE,
    user_id UUID NOT NULL
        REFERENCES users (id) ON DELETE CASCADE,
    coins INTEGER NOT NULL CHECK (coins > 0),
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'fulfilled')),
    fulfilled_by UUID
        REFERENCES users (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    fulfilled_at TIMESTAMPTZ
);

-- At most one open ask per player.
CREATE UNIQUE INDEX IF NOT EXISTS idx_club_gift_open_per_user
    ON club_gift_requests (user_id) WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_club_gift_club_open
    ON club_gift_requests (club_id, status, created_at DESC);

-- Friend Coins gifts (friends as a play mode): one gift per
-- pair per UTC day, 50 Coins transferred, never USDT.
CREATE TABLE IF NOT EXISTS friend_gifts (
    sender_id UUID NOT NULL
        REFERENCES users (id) ON DELETE CASCADE,
    recipient_id UUID NOT NULL
        REFERENCES users (id) ON DELETE CASCADE,
    gift_day DATE NOT NULL,
    coins INTEGER NOT NULL CHECK (coins > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (sender_id, recipient_id, gift_day),
    CHECK (sender_id <> recipient_id)
);
