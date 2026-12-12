-- ============================================================
-- 034 - DEPOSIT INCIDENTS
-- ============================================================
--
-- Phase A of the deposit incident store. Two new REPORTING tables
-- and nothing else: no existing table is altered, migration 033
-- and the reconciliation_discrepancies vocabulary are untouched,
-- and no provider, rail, network, scheduler or route is involved.
--
--   deposit_incidents        one row per OCCURRENCE of one financial
--                            integrity incident
--   deposit_incident_audit   append-only record of every lifecycle
--                            transition of an incident
--
-- ---- WHY A NEW TABLE AND NOT reconciliation_discrepancies ----
-- 033 admitted exactly one deposit code, DEPOSIT_RETRY_EXHAUSTED,
-- because only it describes a situation whose correct next action is
-- human DISPOSITION. The six integrity findings DepositReconciliation
-- also raises are CRITICAL incidents - money may be wrong right now -
-- and 033 left them out on purpose: "A later checkpoint that builds
-- an incident path may admit them deliberately". This is that path,
-- and it leaves the disposition queue exactly as it was.
--
-- ---- WHAT THE STORE CAN NEVER DO ----
-- Nothing in this migration touches a balance. There is no column
-- that carries a correction, a refund, a reversal or a re-credit, and
-- no trigger that writes to any other table. An incident RECORDS that
-- two records disagree; it does not decide which one is right.
--
-- ---- THE SIX TYPES, AND THE SUBJECT EACH ONE NAMES ----
--
--   DEPOSIT_CREDITED_WITHOUT_LEDGER         PAYMENT_EVENT
--   DEPOSIT_AMOUNT_MISMATCH                 PAYMENT_EVENT
--   DEPOSIT_USER_MISMATCH                   PAYMENT_EVENT
--   DEPOSIT_LEDGER_WITHOUT_EVENT            LEDGER_ENTRY
--   DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT   DEPOSIT_INTENT
--   DEPOSIT_DOUBLE_CREDIT                   EXTERNAL_PAYMENT_IDENTITY
--
-- The subject is the thing that is WRONG, not the user it belongs to.
-- Keying a finding by wallet and type merges two distinct incidents
-- of one user into one row; keying it by the affected record keeps
-- them apart. A user id is EVIDENCE (affected_user_id, or the two
-- separate event/intent users of a user mismatch) and is never part
-- of an incident key.
--
-- ---- THE KEY ----
--
--     incident::<SUBJECT_KIND>::<SUBJECT_REF>::<INCIDENT_TYPE>
--
-- SUBJECT_REF is the record's own UUID for the three internal
-- subjects. For an external payment identity it is
--
--     EXT_PAYMENT::v1:<64 lowercase hex>
--
-- where the hex is SHA-256 over
--
--     4-byte big-endian length of the provider's UTF-8 bytes
--     || the provider's UTF-8 bytes
--     || the external id's UTF-8 bytes
--
-- The length prefix makes the encoding unambiguous without relying
-- on any byte being absent from either value: no delimiter is used,
-- so nothing about what a provider may put in an identifier can make
-- two different pairs encode alike. The "v1" is a version, so a
-- future encoding cannot collide with this one.
--
-- The database RECOMPUTES that hash from the raw provider and
-- external id (deposit_incidents_external_hash_matches) and checks the
-- key against the subject columns (deposit_incidents_key_matches_
-- subject), so a key that does not describe its own subject cannot be
-- stored. The raw pair is kept beside the hash because an operator
-- needs it; the key carries only the hash, so no raw provider id, user
-- id or amount ever appears in a key.
--
-- ---- RECURRENCE ----
--
-- A RESOLVED incident is terminal and never reopens. If the same
-- condition is detected again it is a NEW occurrence: a new row with
-- the same key, occurrence_number = predecessor + 1, and
-- previous_incident_id naming the resolved predecessor. The schema
-- enforces that chain:
--
--   * one LIVE (not resolved) row per key       idx_deposit_incidents_live
--   * one row per (key, occurrence number)      idx_deposit_incidents_occurrence
--   * successor carries the SAME key and the    deposit_incidents_previous_fk
--     predecessor's occurrence number            deposit_incidents_chain_shape
--   * a predecessor has at most ONE successor   idx_deposit_incidents_successor
--   * a predecessor must be RESOLVED            deposit_incidents_guard_insert
--
-- ---- EVIDENCE REFERENCES (decision D4, format only) ----
--
-- A resolution must carry an evidence reference: <SYSTEM>:<ID>.
-- The database enforces the FORMAT and nothing else:
--
--   SYSTEM   one upper-case token, 2 to 16 characters
--   ID       [A-Za-z0-9._-]{1,64}
--   whole    at most 80 characters, no URL, no free-form prose
--
-- It does NOT enforce a list of permitted systems: which evidence
-- systems are acceptable has not been decided, and a list written
-- here would be an invention. Nor does a well-formed reference prove
-- that the case it names exists - that is a property of whatever
-- system issues the identifier, which this schema cannot see.
--
-- ---- IMMUTABILITY (decision D3) ----
--
-- deposit_incident_audit is append-only: UPDATE, DELETE and TRUNCATE
-- are refused by trigger, as 018 and 022 do. deposit_incidents keeps
-- its identity, subject, context and detection snapshot immutable, a
-- RESOLVED row is wholly immutable, and no row can be deleted or the
-- table truncated.
--
-- These triggers stop the application's ordinary write paths. They do
-- not stop a role that owns the table from disabling them: no
-- migration in this repository grants or revokes anything, and the
-- application connects as the role that created its tables.
-- Separating those roles is a deliberate decision for a later phase;
-- a hash chain is deferred for the same reason, because under the
-- same role it could be recomputed.
--
-- ---- NOT DECIDED HERE ----
--
-- Retention: no row is ever deleted by anything in this migration,
-- and none may be. Any retention period is an owner and compliance
-- decision.
--
-- Evidence-system vocabulary: see above.
--
-- Whether a type 3 finding's single affected user is the whole story:
-- affected_user_id is nullable for that type and, where present, is
-- one of the users involved, not the full set.

BEGIN;


-- ------------------------------------------------------------
-- 1. deposit_incidents
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS deposit_incidents (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- IDENTITY (immutable) ----

    incident_key TEXT NOT NULL,

    occurrence_number INTEGER NOT NULL
        CONSTRAINT deposit_incidents_occurrence_positive
        CHECK (occurrence_number >= 1),

    previous_incident_id UUID,

    previous_occurrence_number INTEGER,

    incident_type VARCHAR(40) NOT NULL
        CONSTRAINT deposit_incidents_type_check
        CHECK (incident_type IN (
            'DEPOSIT_CREDITED_WITHOUT_LEDGER',
            'DEPOSIT_LEDGER_WITHOUT_EVENT',
            'DEPOSIT_DOUBLE_CREDIT',
            'DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT',
            'DEPOSIT_AMOUNT_MISMATCH',
            'DEPOSIT_USER_MISMATCH'
        )),

    incident_class VARCHAR(12) NOT NULL
        CONSTRAINT deposit_incidents_class_check
        CHECK (incident_class IN ('MONEY', 'INTEGRITY')),

    severity VARCHAR(10) NOT NULL
        CONSTRAINT deposit_incidents_severity_check
        CHECK (severity IN ('INFO', 'WARNING', 'HIGH', 'CRITICAL')),

    -- ---- STATE ----
    --
    --   OPEN          detected, nobody has taken it
    --   ACKNOWLEDGED  an operator owns it; it is STILL unresolved
    --   RESOLVED      closed by an operator with a reason and an
    --                 evidence reference. TERMINAL.
    --
    -- No investigation state: acknowledging already records
    -- ownership, and "the evidence was wrong" is RESOLVED with the
    -- reason FALSE_POSITIVE.
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN'
        CONSTRAINT deposit_incidents_status_check
        CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),

    -- ---- THE SUBJECT: ONE OF FOUR, NEVER MORE ----
    --
    -- Foreign keys, none with a cascade: an incident is evidence, and
    -- deleting the record it is about must not erase it. Provider
    -- observation and provider payment subjects are not modelled -
    -- those tables do not exist and are not part of this phase.
    --
    -- The external identity is a (provider, external_id) pair, never
    -- a foreign key: a ledger row can carry an external identity
    -- that no event row carries, which is exactly what the double
    -- credit detector is looking at. It is NOT an order reference
    -- and is never compared with one.
    subject_kind VARCHAR(30) NOT NULL
        CONSTRAINT deposit_incidents_subject_kind_check
        CHECK (subject_kind IN (
            'PAYMENT_EVENT',
            'LEDGER_ENTRY',
            'DEPOSIT_INTENT',
            'EXTERNAL_PAYMENT_IDENTITY'
        )),

    subject_payment_event_id UUID
        CONSTRAINT deposit_incidents_event_fk
        REFERENCES payment_events (id),

    subject_ledger_entry_id UUID
        CONSTRAINT deposit_incidents_ledger_fk
        REFERENCES wallet_transactions (id),

    subject_deposit_intent_id UUID
        CONSTRAINT deposit_incidents_intent_fk
        REFERENCES deposit_intents (id),

    -- Bounds copied from payment_events (VARCHAR(30) / VARCHAR(255)),
    -- so a pair a payment event can hold is a pair an incident can
    -- hold.
    subject_external_provider VARCHAR(30)
        CONSTRAINT deposit_incidents_external_provider_not_blank
        CHECK (subject_external_provider IS NULL
            OR subject_external_provider <> ''),

    subject_external_id VARCHAR(255)
        CONSTRAINT deposit_incidents_external_id_not_blank
        CHECK (subject_external_id IS NULL
            OR subject_external_id <> ''),

    subject_external_hash CHAR(64)
        CONSTRAINT deposit_incidents_external_hash_is_hex
        CHECK (subject_external_hash IS NULL
            OR subject_external_hash ~ '^[0-9a-f]{64}$'),

    -- ---- USER EVIDENCE (decision D5) ----
    --
    -- Evidence, not identity: never part of the key. A user mismatch
    -- keeps the event's user and the intent's user SEPARATELY, because
    -- the whole finding is that they differ. Every other type may
    -- carry one affected user. Foreign keys without a cascade, as
    -- 016's subject_user_id.
    affected_user_id UUID
        CONSTRAINT deposit_incidents_affected_user_fk
        REFERENCES users (id),

    event_user_id UUID
        CONSTRAINT deposit_incidents_event_user_fk
        REFERENCES users (id),

    intent_user_id UUID
        CONSTRAINT deposit_incidents_intent_user_fk
        REFERENCES users (id),

    -- ---- THE DETECTION SNAPSHOT (immutable, bounded) ----
    --
    -- Amounts are EXACT: decimal digit strings of the integer minor
    -- units the money tables hold (1 USDT = 1,000,000). BIGINT is at
    -- most nineteen digits. There is no floating point anywhere here.
    --
    -- No payload, signature, token, secret or reference is stored.
    detected_event_amount VARCHAR(24)
        CONSTRAINT deposit_incidents_event_amount_digits
        CHECK (detected_event_amount IS NULL
            OR detected_event_amount ~ '^[0-9]{1,19}$'),

    detected_ledger_amount VARCHAR(24)
        CONSTRAINT deposit_incidents_ledger_amount_digits
        CHECK (detected_ledger_amount IS NULL
            OR detected_ledger_amount ~ '^[0-9]{1,19}$'),

    detected_row_count INTEGER,

    detected_detail VARCHAR(200),

    source VARCHAR(60) NOT NULL
        CONSTRAINT deposit_incidents_source_not_blank
        CHECK (btrim(source) <> ''),

    correlation_id VARCHAR(80),

    -- ---- OBSERVATION (the only fields detection may move) ----
    --
    -- A repeated detection of a live incident moves these two
    -- counters and nothing else. It never changes the status, so an
    -- acknowledged incident stays acknowledged.
    observation_count INTEGER NOT NULL DEFAULT 1
        CONSTRAINT deposit_incidents_observation_count_check
        CHECK (observation_count >= 1),

    last_observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    last_observed_detail VARCHAR(200),

    -- ---- LIFECYCLE STAMPS ----

    acknowledged_at TIMESTAMPTZ,

    acknowledged_by UUID
        CONSTRAINT deposit_incidents_acknowledged_by_fk
        REFERENCES users (id),

    acknowledgement_note VARCHAR(500),

    resolved_at TIMESTAMPTZ,

    resolved_by UUID
        CONSTRAINT deposit_incidents_resolved_by_fk
        REFERENCES users (id),

    resolution_note VARCHAR(500),

    -- The closed vocabulary of ReviewIntegrityContract. None of these
    -- words means "approved", and none may be added that does.
    resolution_reason VARCHAR(40)
        CONSTRAINT deposit_incidents_resolution_reason_check
        CHECK (resolution_reason IS NULL OR resolution_reason IN (
            'FALSE_POSITIVE',
            'REMEDIATED_EXTERNALLY',
            'SUPERSEDED',
            'DUPLICATE'
        )),

    evidence_reference VARCHAR(80)
        CONSTRAINT deposit_incidents_evidence_reference_format
        CHECK (evidence_reference IS NULL OR (
            char_length(evidence_reference) <= 80
            AND evidence_reference
                ~ '^[A-Z][A-Z0-9_]{1,15}:[A-Za-z0-9._-]{1,64}$'
        )),

    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),


    -- ========================================================
    -- TABLE CONSTRAINTS
    -- ========================================================

    -- ---- the subject columns agree with the subject kind ----
    CONSTRAINT deposit_incidents_subject_shape
    CHECK (
        (
            subject_kind = 'PAYMENT_EVENT'
            AND subject_payment_event_id IS NOT NULL
            AND subject_ledger_entry_id IS NULL
            AND subject_deposit_intent_id IS NULL
            AND subject_external_provider IS NULL
            AND subject_external_id IS NULL
            AND subject_external_hash IS NULL
        )
        OR (
            subject_kind = 'LEDGER_ENTRY'
            AND subject_ledger_entry_id IS NOT NULL
            AND subject_payment_event_id IS NULL
            AND subject_deposit_intent_id IS NULL
            AND subject_external_provider IS NULL
            AND subject_external_id IS NULL
            AND subject_external_hash IS NULL
        )
        OR (
            subject_kind = 'DEPOSIT_INTENT'
            AND subject_deposit_intent_id IS NOT NULL
            AND subject_payment_event_id IS NULL
            AND subject_ledger_entry_id IS NULL
            AND subject_external_provider IS NULL
            AND subject_external_id IS NULL
            AND subject_external_hash IS NULL
        )
        OR (
            subject_kind = 'EXTERNAL_PAYMENT_IDENTITY'
            AND subject_external_provider IS NOT NULL
            AND subject_external_id IS NOT NULL
            AND subject_external_hash IS NOT NULL
            AND subject_payment_event_id IS NULL
            AND subject_ledger_entry_id IS NULL
            AND subject_deposit_intent_id IS NULL
        )
    ),

    -- ---- each type names the subject its detector actually reads ----
    CONSTRAINT deposit_incidents_type_subject_pairing
    CHECK (
        (
            incident_type IN (
                'DEPOSIT_CREDITED_WITHOUT_LEDGER',
                'DEPOSIT_AMOUNT_MISMATCH',
                'DEPOSIT_USER_MISMATCH'
            )
            AND subject_kind = 'PAYMENT_EVENT'
        )
        OR (
            incident_type = 'DEPOSIT_LEDGER_WITHOUT_EVENT'
            AND subject_kind = 'LEDGER_ENTRY'
        )
        OR (
            incident_type = 'DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT'
            AND subject_kind = 'DEPOSIT_INTENT'
        )
        OR (
            incident_type = 'DEPOSIT_DOUBLE_CREDIT'
            AND subject_kind = 'EXTERNAL_PAYMENT_IDENTITY'
        )
    ),

    -- ---- the class is a function of the type, never a free choice ----
    CONSTRAINT deposit_incidents_class_matches_type
    CHECK ((
        incident_class = CASE incident_type
            WHEN 'DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT'
                THEN 'INTEGRITY'
            ELSE 'MONEY'
        END
    ) IS TRUE),

    -- ---- the key describes its own subject, byte for byte ----
    CONSTRAINT deposit_incidents_key_matches_subject
    CHECK ((
        incident_key = 'incident::' || subject_kind || '::' ||
            CASE subject_kind
                WHEN 'PAYMENT_EVENT'
                    THEN subject_payment_event_id::text
                WHEN 'LEDGER_ENTRY'
                    THEN subject_ledger_entry_id::text
                WHEN 'DEPOSIT_INTENT'
                    THEN subject_deposit_intent_id::text
                WHEN 'EXTERNAL_PAYMENT_IDENTITY'
                    THEN 'EXT_PAYMENT::v1:' || subject_external_hash
            END
            || '::' || incident_type
    ) IS TRUE),

    -- ---- the hash is the length-prefixed SHA-256 of the raw pair ----
    --
    -- 4-byte big-endian length of the provider's UTF-8 bytes, then
    -- the provider's UTF-8 bytes, then the external id's UTF-8 bytes.
    -- convert_to makes the bytes independent of the database's own
    -- encoding.
    CONSTRAINT deposit_incidents_external_hash_matches
    CHECK (
        subject_external_hash IS NULL
        OR (subject_external_hash::text = encode(sha256(
                int4send(octet_length(
                    convert_to(subject_external_provider, 'UTF8')))
                || convert_to(subject_external_provider, 'UTF8')
                || convert_to(subject_external_id, 'UTF8')
            ), 'hex')) IS TRUE
    ),

    -- ---- user evidence (decision D5) ----
    CONSTRAINT deposit_incidents_user_evidence_shape
    CHECK (
        (
            incident_type = 'DEPOSIT_USER_MISMATCH'
            AND event_user_id IS NOT NULL
            AND intent_user_id IS NOT NULL
            AND affected_user_id IS NULL
        )
        OR (
            incident_type <> 'DEPOSIT_USER_MISMATCH'
            AND event_user_id IS NULL
            AND intent_user_id IS NULL
        )
    ),

    -- ---- only a double credit counts rows, and always more than one ----
    CONSTRAINT deposit_incidents_row_count_shape
    CHECK (
        (
            incident_type = 'DEPOSIT_DOUBLE_CREDIT'
            AND detected_row_count IS NOT NULL
            AND detected_row_count >= 2
        )
        OR (
            incident_type <> 'DEPOSIT_DOUBLE_CREDIT'
            AND detected_row_count IS NULL
        )
    ),

    -- ---- the recurrence chain ----
    CONSTRAINT deposit_incidents_chain_shape
    CHECK (
        (
            occurrence_number = 1
            AND previous_incident_id IS NULL
            AND previous_occurrence_number IS NULL
        )
        OR (
            occurrence_number > 1
            AND previous_incident_id IS NOT NULL
            AND previous_occurrence_number IS NOT NULL
            AND occurrence_number = previous_occurrence_number + 1
        )
    ),

    -- ---- the lifecycle stamps ----
    CONSTRAINT deposit_incidents_open_is_unstamped
    CHECK (
        status <> 'OPEN'
        OR (
            acknowledged_at IS NULL AND acknowledged_by IS NULL
            AND resolved_at IS NULL AND resolved_by IS NULL
            AND resolution_reason IS NULL
            AND evidence_reference IS NULL
        )
    ),

    CONSTRAINT deposit_incidents_ack_is_stamped
    CHECK (
        status <> 'ACKNOWLEDGED'
        OR (
            acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL
            AND resolved_at IS NULL AND resolved_by IS NULL
            AND resolution_reason IS NULL
            AND evidence_reference IS NULL
        )
    ),

    CONSTRAINT deposit_incidents_resolved_is_stamped
    CHECK (
        status <> 'RESOLVED'
        OR (
            resolved_at IS NOT NULL AND resolved_by IS NOT NULL
            AND resolution_reason IS NOT NULL
            AND evidence_reference IS NOT NULL
        )
    ),

    CONSTRAINT deposit_incidents_stamps_are_paired
    CHECK (
        (acknowledged_at IS NULL) = (acknowledged_by IS NULL)
        AND (resolved_at IS NULL) = (resolved_by IS NULL)
    ),

    CONSTRAINT deposit_incidents_notes_are_earned
    CHECK (
        (acknowledgement_note IS NULL OR acknowledged_at IS NOT NULL)
        AND (resolution_note IS NULL OR resolved_at IS NOT NULL)
    )

);


-- ------------------------------------------------------------
-- 2. Indexes on deposit_incidents
-- ------------------------------------------------------------
--
-- Indexes rather than UNIQUE constraints, matching 007, 008, 010,
-- 016 and 018: ScratchDatabaseTest inventories 'idx_%' as an exact
-- list, and an auto-named constraint would escape that drift check.

-- One LIVE incident per key. A resolved row does not occupy the slot,
-- so a recurrence after resolution can open a new occurrence.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_incidents_live
    ON deposit_incidents (incident_key)
    WHERE status <> 'RESOLVED';

-- One row per (key, occurrence number).
CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_incidents_occurrence
    ON deposit_incidents (incident_key, occurrence_number);

-- The target of the recurrence foreign key. A foreign key must
-- reference a non-partial unique index, and this one is what forces a
-- successor to carry its predecessor's own key and occurrence number.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_incidents_chain
    ON deposit_incidents (id, incident_key, occurrence_number);

-- A predecessor has at most one successor: no branching.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_incidents_successor
    ON deposit_incidents (previous_incident_id)
    WHERE previous_incident_id IS NOT NULL;

-- The operator's queue.
CREATE INDEX IF NOT EXISTS idx_deposit_incidents_queue
    ON deposit_incidents (status, severity, created_at DESC, id DESC);

-- "What is open against this record", per subject.
CREATE INDEX IF NOT EXISTS idx_deposit_incidents_subject_event
    ON deposit_incidents (subject_payment_event_id)
    WHERE subject_payment_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deposit_incidents_subject_ledger
    ON deposit_incidents (subject_ledger_entry_id)
    WHERE subject_ledger_entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deposit_incidents_subject_intent
    ON deposit_incidents (subject_deposit_intent_id)
    WHERE subject_deposit_intent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_deposit_incidents_subject_external
    ON deposit_incidents (subject_external_hash)
    WHERE subject_external_hash IS NOT NULL;


-- ------------------------------------------------------------
-- 3. The recurrence foreign key
-- ------------------------------------------------------------
--
-- (previous_incident_id, incident_key, previous_occurrence_number)
-- must match a real row's (id, incident_key, occurrence_number): the
-- predecessor exists, has the SAME key, and is the occurrence the
-- successor says it follows. Together with deposit_incidents_chain_
-- shape (occurrence = predecessor + 1) that makes the chain
-- sequential and same-keyed by construction. No cascade.

ALTER TABLE deposit_incidents
    DROP CONSTRAINT IF EXISTS deposit_incidents_previous_fk;

ALTER TABLE deposit_incidents
    ADD CONSTRAINT deposit_incidents_previous_fk
    FOREIGN KEY (previous_incident_id, incident_key,
                 previous_occurrence_number)
    REFERENCES deposit_incidents (id, incident_key, occurrence_number);


-- ------------------------------------------------------------
-- 4. deposit_incident_audit
-- ------------------------------------------------------------
--
-- One row per lifecycle event of an incident, written in the same
-- transaction as the change it records (by the store; Phase B).
-- Append-only: see the triggers below.
--
-- The creation of an incident is itself an event - action OPEN, by
-- the SYSTEM, with no previous status - so the history is complete
-- from the first row.

CREATE TABLE IF NOT EXISTS deposit_incident_audit (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- audit::<incident id>::<ACTION>. Each action happens at most
    -- once to an incident (an incident is opened once, acknowledged
    -- at most once, resolved once), so the key is deterministic and
    -- a repeated write collides with the unique index instead of
    -- duplicating the record.
    audit_key TEXT NOT NULL,

    incident_id UUID NOT NULL
        CONSTRAINT deposit_incident_audit_incident_fk
        REFERENCES deposit_incidents (id),

    action VARCHAR(20) NOT NULL
        CONSTRAINT deposit_incident_audit_action_check
        CHECK (action IN ('OPEN', 'ACKNOWLEDGE', 'RESOLVE')),

    previous_status VARCHAR(20)
        CONSTRAINT deposit_incident_audit_previous_check
        CHECK (previous_status IS NULL OR previous_status IN
            ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),

    new_status VARCHAR(20) NOT NULL
        CONSTRAINT deposit_incident_audit_new_check
        CHECK (new_status IN
            ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),

    -- Who acted. The actor of an operator action comes from the
    -- authenticated server context and nowhere else; the schema only
    -- guarantees that an operator action names a user and a system
    -- action names none.
    actor_type VARCHAR(10) NOT NULL
        CONSTRAINT deposit_incident_audit_actor_type_check
        CHECK (actor_type IN ('SYSTEM', 'OPERATOR')),

    actor_id UUID
        CONSTRAINT deposit_incident_audit_actor_fk
        REFERENCES users (id),

    reason VARCHAR(40)
        CONSTRAINT deposit_incident_audit_reason_check
        CHECK (reason IS NULL OR reason IN (
            'FALSE_POSITIVE',
            'REMEDIATED_EXTERNALLY',
            'SUPERSEDED',
            'DUPLICATE'
        )),

    evidence_reference VARCHAR(80)
        CONSTRAINT deposit_incident_audit_evidence_reference_format
        CHECK (evidence_reference IS NULL OR (
            char_length(evidence_reference) <= 80
            AND evidence_reference
                ~ '^[A-Z][A-Z0-9_]{1,15}:[A-Za-z0-9._-]{1,64}$'
        )),

    note VARCHAR(500),

    correlation_id VARCHAR(80),

    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- The key is the incident and the action, nothing else.
    CONSTRAINT deposit_incident_audit_key_matches
    CHECK ((
        audit_key = 'audit::' || incident_id::text || '::' || action
    ) IS TRUE),

    -- Each action is one specific move, by one specific kind of actor.
    CONSTRAINT deposit_incident_audit_action_shape
    CHECK (
        (
            action = 'OPEN'
            AND previous_status IS NULL
            AND new_status = 'OPEN'
            AND actor_type = 'SYSTEM'
            AND actor_id IS NULL
            AND reason IS NULL
            AND evidence_reference IS NULL
        )
        OR (
            action = 'ACKNOWLEDGE'
            AND previous_status = 'OPEN'
            AND new_status = 'ACKNOWLEDGED'
            AND actor_type = 'OPERATOR'
            AND actor_id IS NOT NULL
            AND reason IS NULL
            AND evidence_reference IS NULL
        )
        OR (
            action = 'RESOLVE'
            AND previous_status IN ('OPEN', 'ACKNOWLEDGED')
            AND new_status = 'RESOLVED'
            AND actor_type = 'OPERATOR'
            AND actor_id IS NOT NULL
            AND reason IS NOT NULL
            AND evidence_reference IS NOT NULL
        )
    )

);

CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_incident_audit_key
    ON deposit_incident_audit (audit_key);

CREATE INDEX IF NOT EXISTS idx_deposit_incident_audit_incident
    ON deposit_incident_audit (incident_id, occurred_at ASC, id ASC);


-- ------------------------------------------------------------
-- 5. Triggers: deposit_incident_audit is append-only
-- ------------------------------------------------------------
--
-- Same shape as 018's and 022's: a row-level trigger for UPDATE and
-- DELETE, a statement-level trigger for TRUNCATE (which a row-level
-- trigger would never see), all raising restrict_violation.

CREATE OR REPLACE FUNCTION deposit_incident_audit_is_append_only()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'deposit_incident_audit is append-only: % is refused',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS deposit_incident_audit_no_update
    ON deposit_incident_audit;

CREATE TRIGGER deposit_incident_audit_no_update
    BEFORE UPDATE ON deposit_incident_audit
    FOR EACH ROW
    EXECUTE FUNCTION deposit_incident_audit_is_append_only();


DROP TRIGGER IF EXISTS deposit_incident_audit_no_delete
    ON deposit_incident_audit;

CREATE TRIGGER deposit_incident_audit_no_delete
    BEFORE DELETE ON deposit_incident_audit
    FOR EACH ROW
    EXECUTE FUNCTION deposit_incident_audit_is_append_only();


DROP TRIGGER IF EXISTS deposit_incident_audit_no_truncate
    ON deposit_incident_audit;

CREATE TRIGGER deposit_incident_audit_no_truncate
    BEFORE TRUNCATE ON deposit_incident_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION deposit_incident_audit_is_append_only();


-- ------------------------------------------------------------
-- 6. Triggers: deposit_incidents keeps its evidence
-- ------------------------------------------------------------

-- ---- INSERT: always OPEN, and a recurrence follows a RESOLVED row ----
--
-- A new incident, and every new occurrence, starts OPEN. A successor
-- may only follow a predecessor that is RESOLVED: a live incident is
-- never "recurred", it is observed again. A RESOLVED row is
-- immutable (below), so the check cannot be invalidated afterwards.
CREATE OR REPLACE FUNCTION deposit_incidents_guard_insert()
RETURNS TRIGGER AS $$
DECLARE
    predecessor_status VARCHAR(20);
BEGIN

    IF NEW.status <> 'OPEN' THEN

        RAISE EXCEPTION
            'deposit_incidents: a new incident must start OPEN, not %',
            NEW.status
            USING ERRCODE = 'restrict_violation';

    END IF;

    IF NEW.previous_incident_id IS NOT NULL THEN

        SELECT status
        INTO predecessor_status
        FROM deposit_incidents
        WHERE id = NEW.previous_incident_id;

        IF predecessor_status IS DISTINCT FROM 'RESOLVED' THEN

            RAISE EXCEPTION
                'deposit_incidents: a recurrence must follow a RESOLVED incident'
                USING ERRCODE = 'restrict_violation';

        END IF;

    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS deposit_incidents_guard_insert
    ON deposit_incidents;

CREATE TRIGGER deposit_incidents_guard_insert
    BEFORE INSERT ON deposit_incidents
    FOR EACH ROW
    EXECUTE FUNCTION deposit_incidents_guard_insert();


-- ---- UPDATE: identity and snapshot are immutable; RESOLVED is final ----
--
-- Only the lifecycle and observation columns may change: status, the
-- acknowledge and resolve stamps and notes, the resolution reason and
-- evidence reference, observation_count, last_observed_at,
-- last_observed_detail and updated_at. Everything else - the key, the
-- occurrence chain, the type, class, severity, the subject, the user
-- evidence, the detection snapshot, source and correlation id, and the
-- creation times - is fixed for the life of the row.
--
-- A RESOLVED row is wholly immutable: it cannot leave RESOLVED, be
-- edited, or have a counter bumped. An acknowledgement, once made,
-- cannot be undone or rewritten.
CREATE OR REPLACE FUNCTION deposit_incidents_guard_update()
RETURNS TRIGGER AS $$
BEGIN

    IF OLD.status = 'RESOLVED' THEN

        RAISE EXCEPTION
            'deposit_incidents: a RESOLVED incident is terminal and immutable'
            USING ERRCODE = 'restrict_violation';

    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
        OR NEW.incident_key IS DISTINCT FROM OLD.incident_key
        OR NEW.occurrence_number IS DISTINCT FROM OLD.occurrence_number
        OR NEW.previous_incident_id
            IS DISTINCT FROM OLD.previous_incident_id
        OR NEW.previous_occurrence_number
            IS DISTINCT FROM OLD.previous_occurrence_number
        OR NEW.incident_type IS DISTINCT FROM OLD.incident_type
        OR NEW.incident_class IS DISTINCT FROM OLD.incident_class
        OR NEW.severity IS DISTINCT FROM OLD.severity
        OR NEW.subject_kind IS DISTINCT FROM OLD.subject_kind
        OR NEW.subject_payment_event_id
            IS DISTINCT FROM OLD.subject_payment_event_id
        OR NEW.subject_ledger_entry_id
            IS DISTINCT FROM OLD.subject_ledger_entry_id
        OR NEW.subject_deposit_intent_id
            IS DISTINCT FROM OLD.subject_deposit_intent_id
        OR NEW.subject_external_provider
            IS DISTINCT FROM OLD.subject_external_provider
        OR NEW.subject_external_id
            IS DISTINCT FROM OLD.subject_external_id
        OR NEW.subject_external_hash
            IS DISTINCT FROM OLD.subject_external_hash
        OR NEW.affected_user_id IS DISTINCT FROM OLD.affected_user_id
        OR NEW.event_user_id IS DISTINCT FROM OLD.event_user_id
        OR NEW.intent_user_id IS DISTINCT FROM OLD.intent_user_id
        OR NEW.detected_event_amount
            IS DISTINCT FROM OLD.detected_event_amount
        OR NEW.detected_ledger_amount
            IS DISTINCT FROM OLD.detected_ledger_amount
        OR NEW.detected_row_count IS DISTINCT FROM OLD.detected_row_count
        OR NEW.detected_detail IS DISTINCT FROM OLD.detected_detail
        OR NEW.source IS DISTINCT FROM OLD.source
        OR NEW.correlation_id IS DISTINCT FROM OLD.correlation_id
        OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN

        RAISE EXCEPTION
            'deposit_incidents: identity, subject and detection snapshot are immutable'
            USING ERRCODE = 'restrict_violation';

    END IF;

    IF OLD.status = 'ACKNOWLEDGED' AND NEW.status = 'OPEN' THEN

        RAISE EXCEPTION
            'deposit_incidents: an acknowledged incident cannot return to OPEN'
            USING ERRCODE = 'restrict_violation';

    END IF;

    IF OLD.acknowledged_at IS NOT NULL AND (
        NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at
        OR NEW.acknowledged_by IS DISTINCT FROM OLD.acknowledged_by
        OR NEW.acknowledgement_note
            IS DISTINCT FROM OLD.acknowledgement_note
    ) THEN

        RAISE EXCEPTION
            'deposit_incidents: an acknowledgement cannot be rewritten'
            USING ERRCODE = 'restrict_violation';

    END IF;

    IF NEW.observation_count < OLD.observation_count THEN

        RAISE EXCEPTION
            'deposit_incidents: observation_count never decreases'
            USING ERRCODE = 'restrict_violation';

    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS deposit_incidents_guard_update
    ON deposit_incidents;

CREATE TRIGGER deposit_incidents_guard_update
    BEFORE UPDATE ON deposit_incidents
    FOR EACH ROW
    EXECUTE FUNCTION deposit_incidents_guard_update();


-- ---- DELETE and TRUNCATE: refused ----
--
-- An incident is evidence. Nothing deletes one and nothing empties
-- the table; any retention rule is a compliance decision that does not
-- exist yet, and would be its own migration.
CREATE OR REPLACE FUNCTION deposit_incidents_refuse_removal()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'deposit_incidents keeps its evidence: % is refused',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS deposit_incidents_no_delete
    ON deposit_incidents;

CREATE TRIGGER deposit_incidents_no_delete
    BEFORE DELETE ON deposit_incidents
    FOR EACH ROW
    EXECUTE FUNCTION deposit_incidents_refuse_removal();


DROP TRIGGER IF EXISTS deposit_incidents_no_truncate
    ON deposit_incidents;

CREATE TRIGGER deposit_incidents_no_truncate
    BEFORE TRUNCATE ON deposit_incidents
    FOR EACH STATEMENT
    EXECUTE FUNCTION deposit_incidents_refuse_removal();


-- ------------------------------------------------------------
-- 7. Comments
-- ------------------------------------------------------------

COMMENT ON TABLE deposit_incidents IS
    'Phase A of the deposit incident store: one row per occurrence '
    'of one deposit integrity incident, keyed by the affected record '
    'and never by user. A REPORTING table - it carries no balance, '
    'correction, refund, reversal or re-credit, and nothing in the '
    'schema can change a wallet or a ledger row. RESOLVED is '
    'terminal; a recurrence is a new occurrence linked to the '
    'resolved one.';

COMMENT ON COLUMN deposit_incidents.incident_key IS
    'incident::<SUBJECT_KIND>::<SUBJECT_REF>::<INCIDENT_TYPE>. The '
    'database checks it against the subject columns. An external '
    'identity is EXT_PAYMENT::v1:<sha256 hex of a 4-byte big-endian '
    'provider length, the provider UTF-8 bytes and the external id '
    'UTF-8 bytes>. No raw provider id, user id or amount appears in '
    'a key.';

COMMENT ON COLUMN deposit_incidents.evidence_reference IS
    '<SYSTEM>:<ID>. FORMAT only: one upper-case system token, an ID '
    'of [A-Za-z0-9._-]{1,64}, at most 80 characters. The set of '
    'permitted systems is NOT decided and not enforced here, and a '
    'well-formed reference does not prove that the case it names '
    'exists.';

COMMENT ON COLUMN deposit_incidents.affected_user_id IS
    'Evidence, never identity. For a double credit it is at most one '
    'of the users involved (a sample), not the full set.';

COMMENT ON TABLE deposit_incident_audit IS
    'Append-only record of every deposit incident lifecycle event. '
    'UPDATE, DELETE and TRUNCATE are refused by trigger. The triggers '
    'stop ordinary application paths, not a role that owns the table; '
    'no hash chain exists, and no retention policy has been decided.';


COMMIT;
