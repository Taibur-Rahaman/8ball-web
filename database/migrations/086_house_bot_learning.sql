-- 086: disclosed House Computer adaptive strength.
--
-- One global row (id = 1). The paid house fallback's AI starts at a
-- 70% target AI win strength; every completed house-bot vs human match
-- raises it by 5 percentage points on a house win and lowers it by 1
-- on a house loss (clamped 30..95 in code). Shared by every funded
-- house bot, so the training signal is aggregate across all players.
-- The percentage is an operating target for the next match, never a
-- pre-decided result: shots stay fully simulated and server-run.
--
-- Idempotent: IF NOT EXISTS / ON CONFLICT DO NOTHING. The server also
-- degrades to in-memory defaults if this table is absent.

CREATE TABLE IF NOT EXISTS house_bot_state (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    strength NUMERIC(5,2) NOT NULL DEFAULT 70,
    matches INTEGER NOT NULL DEFAULT 0,
    bot_wins INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

INSERT INTO house_bot_state (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;
