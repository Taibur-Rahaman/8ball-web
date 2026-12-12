-- 043: sign in with Facebook, and Facebook friends who play
-- become friends here automatically.
--
-- users.facebook_id   the app-scoped id Facebook gives this player
--                     (it is different for every app, so it says
--                     nothing outside this game). One account per
--                     Facebook id; null for players who never
--                     connected Facebook.
--
-- friendships.source  how a friendship began: REQUEST (asked and
--                     answered here) or FACEBOOK (added because the
--                     two are friends on Facebook and both play).
--
-- friendship_dismissals
--                     a pair the player took apart on purpose
--                     (unfriended, or declined). Facebook sync
--                     never adds that pair again; asking by name
--                     still works and clears the record.
--
-- Nothing here touches a wallet, an escrow or the ledger.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS facebook_id TEXT
        CONSTRAINT users_facebook_id_check
        CHECK (facebook_id IS NULL OR facebook_id ~ '^[0-9]{1,32}$');

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_facebook_id
    ON users (facebook_id)
    WHERE facebook_id IS NOT NULL;

ALTER TABLE friendships
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'REQUEST'
        CONSTRAINT friendships_source_check
        CHECK (source IN ('REQUEST', 'FACEBOOK'));

CREATE TABLE IF NOT EXISTS friendship_dismissals (
    user_id UUID NOT NULL
        CONSTRAINT friendship_dismissals_user_fk
        REFERENCES users (id),

    other_id UUID NOT NULL
        CONSTRAINT friendship_dismissals_other_fk
        REFERENCES users (id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT friendship_dismissals_pkey
        PRIMARY KEY (user_id, other_id),

    CONSTRAINT friendship_dismissals_not_self
        CHECK (user_id <> other_id)
);
