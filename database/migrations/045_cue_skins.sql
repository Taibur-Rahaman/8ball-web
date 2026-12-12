-- 045: cue skins a player has bought, and the one they play with.
--
-- A cue skin is a look for the cue stick and nothing else: it does
-- not change aim, power, spin or any rule, and the game server
-- never reads these tables when it simulates or judges a shot.
--
-- cue_skin_purchases
--   One row per skin a player owns. The pair (user_id, skin_id) is
--   unique, and that index is what makes a purchase happen once: a
--   second request for the same skin meets it and is refused before
--   any balance moves (CueSkinService.purchase, one transaction with
--   the wallet debit and its ledger row). price_units is what was
--   charged at the time, in the wallet's minor units, so a later
--   price change does not rewrite history. The free skin is never
--   stored here.
--
-- users.cue_skin
--   The skin the player has chosen to play with. NULL means the free
--   one. Written only by CueSkinService.equip, which checks ownership
--   first.

CREATE TABLE IF NOT EXISTS cue_skin_purchases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT cue_skin_purchases_user_fk
        REFERENCES users (id),

    skin_id TEXT NOT NULL
        CONSTRAINT cue_skin_purchases_skin_check
        CHECK (skin_id ~ '^[a-z0-9-]{1,24}$'),

    price_units BIGINT NOT NULL
        CONSTRAINT cue_skin_purchases_price_check
        CHECK (price_units > 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT cue_skin_purchases_once
        UNIQUE (user_id, skin_id)
);

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS cue_skin TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'users_cue_skin_check'
    ) THEN
        ALTER TABLE users
            ADD CONSTRAINT users_cue_skin_check
            CHECK (cue_skin IS NULL OR cue_skin ~ '^[a-z0-9-]{1,24}$');
    END IF;
END $$;
