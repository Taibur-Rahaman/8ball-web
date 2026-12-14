-- 065: durable winning-card chat kind (Wave 4, 2026-12-15).
--
-- Wave 2 (§6) posted the winner's card as kind 'system' with a
-- "WINNER: " body prefix, because chat_messages_kind_check
-- (051) allowed only message/system/challenge, and its
-- 1-per-match limit was an in-process Set: a restart forgot
-- it, and a second instance never knew it. This migration is
-- the durable form that summary flagged:
--
--   * kind 'winning' joins the CHECK - the row's kind, not a
--     body prefix, is now how a card is recognised. Old
--     system/WINNER rows stay valid and the client still
--     renders them as cards (24h retention bounds them).
--   * match_id names the match the card announces. It is
--     server-internal: the public chat shape never carries it
--     (see ChatService.publicMessage), exactly as it never
--     carries a user id.
--   * A UNIQUE PARTIAL index on match_id for kind 'winning'
--     is the 1-per-match limit, enforced by the database
--     across restarts and instances. The insert uses
--     ON CONFLICT ... DO NOTHING against this index, so a
--     repeat post is refused ALREADY_POSTED, never a 500.
--   * The equivalence CHECK keeps the two in step: a winning
--     row always names its match, and no other kind may carry
--     a match_id (a player message must not be able to squat
--     a match's card slot). ON DELETE CASCADE matches it:
--     deleting the match deletes its card rather than
--     leaving a winning row the CHECK would refuse.
--
-- Retention is unchanged: winning rows are pruned with the
-- rest of Global Chat after 24 hours (ChatService), so the
-- dedupe is durable for the life of the card - a winner
-- could re-post a day later, when the original card has
-- already left every client's history. That bound is the
-- same one Wave 2 flagged, now stated on the schema.
--
-- Idempotent and safe pre-051, following 059/064's pattern:
-- every statement is guarded on chat_messages existing.
-- matches exists since 002, long before chat (051), so the
-- foreign key needs no separate guard inside that block.

DO $$
BEGIN
    IF to_regclass('public.chat_messages') IS NOT NULL THEN
        ALTER TABLE chat_messages
            DROP CONSTRAINT IF EXISTS chat_messages_kind_check;
        ALTER TABLE chat_messages
            ADD CONSTRAINT chat_messages_kind_check
            CHECK (kind IN ('message', 'system', 'challenge',
                            'winning'));

        ALTER TABLE chat_messages
            ADD COLUMN IF NOT EXISTS match_id UUID
                REFERENCES matches (id) ON DELETE CASCADE;

        ALTER TABLE chat_messages
            DROP CONSTRAINT IF EXISTS
                chat_messages_winning_match_check;
        ALTER TABLE chat_messages
            ADD CONSTRAINT chat_messages_winning_match_check
            CHECK ((kind = 'winning') = (match_id IS NOT NULL));

        CREATE UNIQUE INDEX IF NOT EXISTS
            chat_messages_winning_match_uidx
            ON chat_messages (match_id)
            WHERE kind = 'winning' AND match_id IS NOT NULL;
    END IF;
END $$;
