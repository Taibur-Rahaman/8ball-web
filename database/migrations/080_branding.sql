-- 080: admin branding - replaceable images + theme colours
-- (Step 214B, 2026-12-20).
--
-- Sir's order: the platform admin can upload/replace ALL images
-- himself (the 8BallX logo and every design/art slot used by the
-- Final screens, including future ChatGPT images) and change the
-- icon/accent colours from the admin panel.
--
-- The slot registry itself is code, not data:
-- shared/branding/brandingSlots.js declares the 47 slots (logo +
-- the 46 imported Final design assets) with their default
-- /assets/design/... paths, and the six theme tokens with their
-- Arena-palette defaults. These tables store only OVERRIDES:
--
--   branding_asset_overrides  one row per slot the admin has
--                    replaced. The image bytes live on disk
--                    OUTSIDE the release directory
--                    (BRANDING_DATA_DIR, default
--                    /var/www/8ball-web/branding-data in
--                    production) because deploys are file copies
--                    of a release tree and must not wipe uploads.
--                    This row is the index: which file, what type,
--                    size, dimensions, sha256, and the branding
--                    version at upload (the ?v= cache-buster in
--                    the served URL). Deleting the row IS the
--                    reset-to-default; the service also removes
--                    the file.
--   branding_theme   one row per colour token the admin changed.
--                    Absent row = the registry default, so zero
--                    rows renders byte-identical to the design.
--   branding_state   single-row monotonic version, bumped on
--                    every upload / reset / colour save. It is
--                    the ETag basis for GET /api/branding and the
--                    version stamped on each override row.
--
-- slot_key / token_key are deliberately NOT foreign keys to a
-- registry table: the registry is code, and an override for a
-- slot a later release removes must not block that release's
-- migration. The service validates keys against the registry on
-- every write and ignores unknown keys on read. The CHECKs here
-- are the second line: shape, type allowlist (PNG/JPEG/WebP -
-- SVG uploads are rejected by the service, never stored), the
-- 5 MB size cap and the 4096px dimension cap all hold even if a
-- future writer forgets to check.
--
-- Nothing here touches a wallet, an escrow, a match or the
-- ledger. updated_by is an audit reference only (SET NULL if the
-- admin account is ever deleted; the override stands).
--
-- Idempotent: every statement is IF NOT EXISTS / ON CONFLICT DO
-- NOTHING, so a re-run is a no-op.

CREATE TABLE IF NOT EXISTS branding_state (
    id INTEGER PRIMARY KEY
        CONSTRAINT branding_state_singleton_check CHECK (id = 1),
    version BIGINT NOT NULL DEFAULT 1
        CONSTRAINT branding_state_version_check CHECK (version >= 1),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO branding_state (id, version)
VALUES (1, 1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS branding_asset_overrides (
    slot_key TEXT PRIMARY KEY
        CONSTRAINT branding_override_slot_shape_check
        CHECK (slot_key ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
    file_name TEXT NOT NULL
        CONSTRAINT branding_override_file_shape_check
        CHECK (file_name ~ '^[a-z0-9][a-z0-9-]{0,63}\.(png|jpg|webp)$'),
    content_type TEXT NOT NULL
        CONSTRAINT branding_override_type_check
        CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    byte_size INTEGER NOT NULL
        CONSTRAINT branding_override_size_check
        CHECK (byte_size > 0 AND byte_size <= 5242880),
    width INTEGER NOT NULL
        CONSTRAINT branding_override_width_check
        CHECK (width BETWEEN 1 AND 4096),
    height INTEGER NOT NULL
        CONSTRAINT branding_override_height_check
        CHECK (height BETWEEN 1 AND 4096),
    sha256 TEXT NOT NULL
        CONSTRAINT branding_override_sha_check
        CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    version BIGINT NOT NULL
        CONSTRAINT branding_override_version_check CHECK (version >= 1),
    updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branding_theme (
    token_key TEXT PRIMARY KEY
        CONSTRAINT branding_theme_token_shape_check
        CHECK (token_key ~ '^[a-z][a-z0-9-]{0,31}$'),
    colour TEXT NOT NULL
        CONSTRAINT branding_theme_colour_check
        CHECK (colour ~ '^#[0-9A-F]{6}$'),
    updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
