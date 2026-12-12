-- 048: sign in with Google.
--
-- users.google_id   the subject id Google gives this player
--                   (the "sub" claim: opaque text, different for
--                   every Google account, and it says nothing
--                   outside this game). One account per Google id;
--                   null for players who never connected Google.
--
-- Unlike Facebook's id, a Google subject is NOT constrained to
-- digits: the spec calls it opaque, so no CHECK pattern is put
-- on it. The unique index is the only guarantee, exactly as
-- migration 043 does for facebook_id.
--
-- Nothing here touches a wallet, an escrow or the ledger.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS google_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id
    ON users (google_id)
    WHERE google_id IS NOT NULL;
