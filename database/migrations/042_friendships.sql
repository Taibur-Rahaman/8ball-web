-- 042: friends.
--
-- One row per pair of players with a relationship:
--
--   PENDING   one of them asked (requester_id) and the other
--             (addressee_id) has not answered yet.
--   ACCEPTED  both agreed. accepted_at says when.
--
-- Declining a request, cancelling one you sent and unfriending all
-- DELETE the row, so there is no third state to reason about and
-- either player can ask again later.
--
-- The pair is unique in either direction (LEAST/GREATEST over the
-- two ids), so two requests crossing in flight cannot make two
-- rows: the second insert meets the index and FriendshipService
-- turns it into an accept.
--
-- Read by FriendshipService only. Nothing here touches a wallet,
-- an escrow or the ledger, and no match or stake depends on it.

CREATE TABLE IF NOT EXISTS friendships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    requester_id UUID NOT NULL
        CONSTRAINT friendships_requester_fk
        REFERENCES users (id),

    addressee_id UUID NOT NULL
        CONSTRAINT friendships_addressee_fk
        REFERENCES users (id),

    status TEXT NOT NULL DEFAULT 'PENDING'
        CONSTRAINT friendships_status_check
        CHECK (status IN ('PENDING', 'ACCEPTED')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    accepted_at TIMESTAMPTZ,

    CONSTRAINT friendships_not_self
        CHECK (requester_id <> addressee_id),

    -- An accepted friendship always says when; a pending one never
    -- pretends it was accepted.
    CONSTRAINT friendships_accepted_at_check
        CHECK ((status = 'ACCEPTED') = (accepted_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_friendships_pair
    ON friendships (
        LEAST(requester_id, addressee_id),
        GREATEST(requester_id, addressee_id)
    );

CREATE INDEX IF NOT EXISTS idx_friendships_requester
    ON friendships (requester_id, status);

CREATE INDEX IF NOT EXISTS idx_friendships_addressee
    ON friendships (addressee_id, status);
