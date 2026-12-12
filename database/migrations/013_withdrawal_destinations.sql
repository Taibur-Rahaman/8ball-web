-- ============================================================
-- 013 - WITHDRAWAL DESTINATIONS
-- ============================================================
--
-- Where a payout would go, if one could be made.
--
-- 011 built the reservation and refused a destination, saying
-- why (011:17-27): "a destination's FORMAT is provider-specific,
-- no provider has been chosen, and an unvalidated string sitting
-- in a money table invites being trusted later by someone who
-- assumes it was checked when it was written."
--
-- 012 built the payout lifecycle and refused again (012:55-68),
-- adding that a destination_id column naming a table that did not
-- exist would be worse than an address: it would imply an
-- ownership model nobody had designed.
--
-- This migration designs that ownership model. It still chooses
-- no rail and still validates no address format, because neither
-- is knowable yet - but the QUESTIONS those refusals were really
-- about are answerable now, and they are the ones that matter:
--
--     whose destination is it            -> user_id, with a FK
--     can it change under a withdrawal   -> no: nothing updates it
--     which chain and which asset        -> named explicitly
--     may a caller name someone else's   -> no: checked by owner
--
-- No code in this repository yet writes a row this file adds, and
-- WITHDRAWAL_SEND_IMPLEMENTED remains false, so nothing here can
-- cause a payout. This is the schema a payout would need.
--
-- ---- WHAT IS DELIBERATELY ABSENT ----
--
-- No private key. No mnemonic or seed. No encrypted blob. No
-- provider credential. No API key. A destination is a PUBLIC
-- fact - an address on a chain is published by definition - and
-- the moment this table held a secret it would need a custody
-- model, key rotation and an HSM, none of which exist. Storing
-- nothing secret is what keeps that true.
--
-- No memo/tag column. Some chains need one and some forbid it,
-- and which is a property of the rail that has not been chosen.
-- Adding a nullable one now would be a guess that later code
-- would read as validated.
--
-- ---- WHY A TABLE AND NOT COLUMNS ON withdrawals ----
--
-- Copying an address onto each withdrawal would make it mutable
-- per row, duplicate it across every request to the same address,
-- and leave no place to record that a user has retired one. A
-- reference to an immutable row says instead: this withdrawal
-- points at THIS destination, and that destination has not
-- changed since - which is the property a payout has to rely on.

BEGIN;


-- ------------------------------------------------------------
-- 1. The destination
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS withdrawal_destinations (

    -- Same shape and default as withdrawals.id in 011 and
    -- deposit_intents.id in 010. Server-generated, so a caller
    -- can never propose an id that collides with another user's.
    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- THE OWNER, WITH A FOREIGN KEY ----
    --
    -- Same divergence from 002 that 010 and 011 both made, for
    -- the same reason: this row exists to prove an address
    -- belongs to a real user, and a column that can point at
    -- nobody defeats the one thing it is for.
    --
    -- No ON DELETE CASCADE, matching withdrawals. A deleted
    -- user's destination is evidence about where money was sent
    -- and must not vanish; deletion is refused instead.
    user_id UUID NOT NULL
        CONSTRAINT withdrawal_destinations_user_fk
        REFERENCES users (id),

    -- The chain. 'TRON', 'ETHEREUM' and so on - a NAME, never a
    -- credential and never an endpoint. VARCHAR(30) matches
    -- withdrawals.provider from 012 and
    -- wallet_transactions.provider from 007, because a rail name
    -- and a chain name are the same kind of short identifier and
    -- a future report should not have to cast.
    --
    -- No CHECK on the value. No rail has been chosen, so any list
    -- written here would be a guess, and a wrong list is worse
    -- than none: it would refuse the chain that is eventually
    -- picked. The application constrains this against the rail's
    -- own configuration when one exists.
    network VARCHAR(30) NOT NULL
        CONSTRAINT withdrawal_destinations_network_not_blank
        CHECK (length(btrim(network)) > 0),

    -- ---- ASSET IS CONSTRAINED, NETWORK IS NOT ----
    --
    -- The asymmetry is deliberate. Which chains this platform
    -- will support is an open product question; which ASSET it
    -- holds is not, and has not been since 000: "No coins/gems
    -- columns; USDT only, per GDD section 24."
    --
    -- Same CHECK that wallets (002:140), payment_events
    -- (008:124), deposit_intents (010:101) and withdrawals
    -- (011:87) all carry. A destination for an asset the wallet
    -- cannot hold could never be paid from it.
    asset VARCHAR(10) NOT NULL DEFAULT 'USDT'
        CONSTRAINT withdrawal_destinations_asset_check
        CHECK (asset = 'USDT'),

    -- The address itself. 128 is generous for every current
    -- chain - a TRON base58 address is 34 characters and an
    -- EVM one is 42 - and bounded because this column is
    -- caller-supplied and nothing else stands between an
    -- authenticated endpoint and an arbitrarily large string in
    -- a money table. The same reasoning bounded
    -- withdrawals.idempotency_key at 255.
    --
    -- NOT validated for format here. Validation is
    -- chain-specific, no chain is chosen, and a CHECK written
    -- now would be read later as proof the value is well formed.
    address VARCHAR(128) NOT NULL
        CONSTRAINT withdrawal_destinations_address_not_blank
        CHECK (length(btrim(address)) > 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- ---- ARCHIVE, NOT DELETE, AND NEVER EDIT ----
    --
    -- The only lifecycle operation. A destination referenced by a
    -- withdrawal must remain readable forever - it is the record
    -- of where a payout was aimed - so retiring one sets this
    -- rather than removing the row.
    --
    -- Immutability of address, network and asset is NOT enforced
    -- by a trigger. 002:75-79 records that this database has no
    -- triggers and every updated_at is set by its caller; adding
    -- one here would make this the single table whose rules live
    -- somewhere nobody reads. It is enforced the way this
    -- repository enforces everything else - by there being no
    -- writer - and pinned by a source scanner in
    -- WithdrawalDestinationTest.
    --
    -- There is deliberately no updated_at. Nothing updates these
    -- three columns, so a column recording when they last changed
    -- would be a column that is always NULL or always a lie.
    archived_at TIMESTAMPTZ

);


-- ------------------------------------------------------------
-- 2. One active destination per user, chain and address
-- ------------------------------------------------------------
--
-- Partial on archived_at IS NULL, so a user may retire an
-- address and later add it again - which is a real thing to want
-- and would be refused by a total unique constraint.
--
-- Index rather than a UNIQUE constraint, matching 007, 008, 010,
-- 011 and 012: ScratchDatabaseTest inventories 'idx_%' as an
-- exact list, and an auto-named constraint would escape that
-- drift check.
--
-- This is also the read path - "list my active destinations" is
-- a prefix scan on user_id - so it is one index serving both the
-- rule and the query, rather than a second one added
-- speculatively.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_withdrawal_destinations_active
    ON withdrawal_destinations (user_id, network, address)
    WHERE archived_at IS NULL;


-- ------------------------------------------------------------
-- 3. The withdrawal's reference to it
-- ------------------------------------------------------------
--
-- NULLABLE, and that is not a compromise: every withdrawal
-- created before this migration has no destination and never
-- could have had one. A NOT NULL would make historical rows
-- invalid and the migration unrunnable against real data.
--
-- The application - not the schema - requires one before a
-- withdrawal may leave RESERVED. That rule belongs where the
-- rail's configuration is known, and it arrives with the send
-- path in CP180.2. Writing NOT NULL now would assert a
-- requirement the reservation endpoint cannot yet satisfy.
--
-- No ON DELETE. A destination is never deleted, only archived,
-- so the cascade question does not arise; if one were ever
-- deleted, refusing is the safe direction.
--
-- No index. The access pattern is withdrawal -> destination, one
-- row by primary key, which the FK's target already serves. The
-- reverse - every withdrawal for a destination - is not a query
-- anything makes, and 012 set the standard of adding an index
-- only for a predicate that actually runs.

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS destination_id UUID;

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_destination_fk;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_destination_fk
    FOREIGN KEY (destination_id)
    REFERENCES withdrawal_destinations (id);


-- ------------------------------------------------------------
-- 4. A cancelled withdrawal never reached a destination
-- ------------------------------------------------------------
--
-- 012 section 10 already says a CANCELLED row can never have
-- reached a rail, by requiring provider_tx_id and submitted_at
-- to be NULL. This is the same statement for the destination:
-- cancellation is reachable only from RESERVED, and a RESERVED
-- row has not been aimed anywhere yet.
--
-- Deliberately NOT extended to the other states. A RESERVED row
-- may legitimately have a destination or not, depending on
-- whether it was created before or after the send path exists,
-- and a constraint that assumed either would be wrong for half
-- the table.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_cancelled_has_no_destination;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_cancelled_has_no_destination
    CHECK (
        status <> 'CANCELLED'
        OR destination_id IS NULL
    );


COMMENT ON TABLE withdrawal_destinations IS
    'Where a payout would be sent. Owned by exactly one user, '
    'immutable once written, archived rather than edited or '
    'deleted. Holds no secret: an address is public by '
    'definition. Phase 013 adds the ownership model; no rail is '
    'connected and no code writes these rows yet.';


COMMIT;
