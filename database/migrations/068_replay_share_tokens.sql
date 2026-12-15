-- 068: persistent replay share tokens (Wave 6, 2026-12-15).
--
-- Share tokens were an in-memory Map in ReplayService: a link
-- minted before a restart died with the process, had no expiry
-- and could not be revoked. This table is the durable form.
--
--   * Only the SHA-256 HASH of the token is stored
--     (token_hash, 64 lowercase hex chars). The token itself
--     (32 random bytes, base64url) is shown to the minter once
--     and never written anywhere, so a database leak does not
--     hand out working share links - the same reason a
--     password is hashed, applied to a bearer link.
--   * match_id / created_by name the match shared and the
--     seated player who minted the link. Minting is
--     seated-only (enforced in ReplayService / the routes);
--     the foreign keys only guarantee the rows exist, and
--     ON DELETE CASCADE removes a match's (or a deleted
--     account's) links with it rather than leaving a link
--     pointing at nothing.
--   * expires_at is the link's death date (30 days from mint,
--     set by ReplayService): resolve refuses an expired row
--     exactly as it refuses an unknown token, so expiry leaks
--     nothing about which tokens ever existed.
--   * revoked_at is the kill switch: a seated player can
--     revoke one link, or every live link for the match, and
--     resolve refuses a revoked row the same way. The row is
--     kept (not deleted) so "revoked" stays distinguishable
--     from "never existed" in the data, even though the wire
--     answer is identical.
--
-- No money column exists here and none is read through it:
-- resolving a token loads the replay from match_shot_records
-- (ensureReplay), which selects no entry_fee / pot_amount.
-- A share link shows shots, names and result - never a stake,
-- balance or payout.
--
-- Numbering: 066 (broadcast-delay CHECK) and 067 (private
-- challenge) are reserved by parallel Wave 5/6 items; this is
-- 068 as assigned. The migration-pin suites are re-baselined
-- by the coordinator at merge, in the same batch.
--
-- Idempotent, no INSERTs (chain invariant). matches and users
-- exist since 002/000, long before replays, so the foreign
-- keys need no existence guard.

CREATE TABLE IF NOT EXISTS replay_share_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    token_hash TEXT NOT NULL
        CONSTRAINT replay_share_tokens_hash_check
        CHECK (token_hash ~ '^[0-9a-f]{64}$'),

    match_id UUID NOT NULL
        CONSTRAINT replay_share_tokens_match_fk
        REFERENCES matches (id) ON DELETE CASCADE,

    created_by UUID NOT NULL
        CONSTRAINT replay_share_tokens_creator_fk
        REFERENCES users (id) ON DELETE CASCADE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    expires_at TIMESTAMPTZ NOT NULL,

    revoked_at TIMESTAMPTZ,

    CONSTRAINT replay_share_tokens_expiry_check
        CHECK (expires_at > created_at),

    CONSTRAINT replay_share_tokens_revoke_check
        CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

-- Resolve is by hash alone: one row, or none.
CREATE UNIQUE INDEX IF NOT EXISTS
    replay_share_tokens_hash_uidx
    ON replay_share_tokens (token_hash);

-- "Stop sharing this match" revokes every live link for it.
CREATE INDEX IF NOT EXISTS replay_share_tokens_match_idx
    ON replay_share_tokens (match_id)
    WHERE revoked_at IS NULL;

-- A minter's own links, newest first (audit / future list).
CREATE INDEX IF NOT EXISTS replay_share_tokens_creator_idx
    ON replay_share_tokens (created_by, created_at DESC);

-- Expired-row cleanup, when a sweeper is ever added: resolve
-- already refuses expired rows, so this is housekeeping only.
CREATE INDEX IF NOT EXISTS replay_share_tokens_expiry_idx
    ON replay_share_tokens (expires_at)
    WHERE revoked_at IS NULL;

COMMENT ON TABLE replay_share_tokens IS
    'Replay share links: SHA-256 hash only, 30-day expiry, revocable. Resolve loads the replay from match_shot_records; no money is stored or selected.';
