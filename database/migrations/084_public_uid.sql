-- ============================================================
-- 084: public UID - 8 hexadecimal digits, ALL CAPITAL
-- (Step452H, Sir 2026-12-28)
-- ============================================================
-- users.id stays the internal UUID primary key; every FK,
-- wallet row, match seat and token keeps keying off it.
-- public_uid is the player-facing mapping only: shown on the
-- profile / drawer / profile popup (where the UID already
-- lived), copyable, and searchable in Add Friend.
--
-- Backfill: seed = first 8 hex digits of the UUID, capital -
-- the head of the old UID, so it stays recognisable. On the
-- rare seed collision the later row (created_at, id order)
-- probes md5(id || ':' || attempt) deterministically until
-- free. Deterministic = re-running on the same data yields
-- the same mapping; the unique index is the hard guarantee.
--
-- New accounts: BEFORE INSERT trigger assigns a UID on every
-- signup path (email / Google / Facebook / fixtures), so no
-- insert site can forget it. An explicitly supplied value is
-- kept (upper-cased) and still unique-checked by the index.
--
-- Old-UID lookup is a read path, not data: friend search
-- accepts the full UUID / 32-hex form against users.id, so
-- nothing old needs storing here.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS public_uid CHAR(8);

-- Backfill in a stable order so collision probing is
-- deterministic across re-runs on the same snapshot.
DO $$
DECLARE
    r RECORD;
    candidate TEXT;
    attempt INTEGER;
BEGIN
    FOR r IN
        SELECT id FROM users
        WHERE public_uid IS NULL
        ORDER BY created_at ASC, id ASC
    LOOP
        candidate := upper(substr(replace(r.id::text, '-', ''), 1, 8));
        attempt := 0;
        WHILE EXISTS (
            SELECT 1 FROM users WHERE public_uid = candidate
        ) LOOP
            attempt := attempt + 1;
            candidate := upper(substr(
                md5(r.id::text || ':' || attempt::text), 1, 8));
        END LOOP;
        UPDATE users SET public_uid = candidate WHERE id = r.id;
    END LOOP;
END $$;

ALTER TABLE users
    ALTER COLUMN public_uid SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'users_public_uid_hex'
    ) THEN
        ALTER TABLE users
            ADD CONSTRAINT users_public_uid_hex
            CHECK (public_uid ~ '^[0-9A-F]{8}$');
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_uid
    ON users (public_uid);

CREATE OR REPLACE FUNCTION assign_public_uid()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    candidate TEXT;
    attempt INTEGER;
BEGIN
    IF NEW.public_uid IS NOT NULL THEN
        NEW.public_uid := upper(NEW.public_uid);
        RETURN NEW;
    END IF;
    -- NEW.id already carries its gen_random_uuid() default:
    -- column defaults are applied before BEFORE triggers run.
    candidate := upper(substr(replace(NEW.id::text, '-', ''), 1, 8));
    attempt := 0;
    WHILE EXISTS (
        SELECT 1 FROM users WHERE public_uid = candidate
    ) LOOP
        attempt := attempt + 1;
        candidate := upper(substr(
            md5(NEW.id::text || ':' || attempt::text), 1, 8));
    END LOOP;
    NEW.public_uid := candidate;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_public_uid ON users;
CREATE TRIGGER trg_users_public_uid
    BEFORE INSERT ON users
    FOR EACH ROW
    EXECUTE FUNCTION assign_public_uid();
