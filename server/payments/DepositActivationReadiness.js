// ============================================================
// CP253 — DEPOSIT RAIL ACTIVATION READINESS
// ============================================================
//
// What must be true before a real USDT deposit can safely be
// production-enabled, and which of those things are true today.
//
// ---- THIS MODULE ENABLES NOTHING ----
//
// It is a read-only audit result expressed as data. It has no
// provider, no credential, no RPC, no network activation, and
// no ability to move money. Every claim in it is checked
// against the live repository by
// server/tests/DepositActivationReadinessTest.js, so a record
// here that stops matching the code fails a test rather than
// quietly becoming a lie on a dashboard.
//
// ---- WHY IT IMPORTS NOTHING ----
//
// CP251 established the pattern and CP252 gave it teeth: the
// gate test asserts that EXACTLY ONE production module imports
// the execution compliance gate, and that module is the credit
// processor. A readiness contract that imported the gate to
// "derive" its answer would break that invariant for the sake
// of a convenience.
//
// That scan reads RAW source, not executable source, so even
// naming the gate's module here — in a comment, as prose —
// would register this file as an importer. The name is
// therefore absent from this file entirely, and CP253's suite
// asserts its absence.
//
// So this file is pure. The cross-checking happens in the
// suite, which may import everything. The rule that follows
// from that, and which the suite enforces: a value recorded
// here must be checkable against something else. Nothing in
// this file is allowed to be the only witness to its own
// claim.
//
// ---- WHAT CP253 IS NOT ----
//
// Not an opinion about whether the project is ready. Not a
// legal determination. Not a claim that any jurisdiction
// permits this product. Not an approval, not an authority, and
// not an activation.


// ============================================================
// THE FROZEN PREDECESSOR POSTURE
// ============================================================

/**
 * What CP252 left behind, as CP253 measured it.
 *
 * Recorded so that a later reader can tell whether this audit
 * was performed against the system they are looking at. The
 * suite re-measures every one of these and fails if they have
 * moved.
 */
export const MEASURED_BASELINE = Object.freeze({
    executionGateStatus: "WIRED_RAIL_CLOSED",
    depositSeamWired: true,
    depositSeamReachable: false,
    payoutSeamNote: "PAYOUT_EXECUTION_PROVIDER_ABSENT",
    // 13 Dec 2026 RE-MEASUREMENT (coordinator, cluster C):
    // was false (the CP252 measurement). DEPOSIT_RAIL_IMPLEMENTED
    // is true in the pristine 11 Dec zip - an adapter exists
    // (CP390) - and passing pins B3/B4 (CommercialMoneyRail-
    // ReadinessTest) and W10 (this suite) already assert === true.
    // The rail is still NOT_ENABLED (no provider, no network,
    // no validator), which is the separate decision. Only A5
    // in this suite consumes this entry.
    depositRailImplemented: true,
    ingestionConfigured: false,
    knownNetworks: 6,
    supportedDepositNetworks: 0,
    monitoringPosture: "NOT_CONFIGURED",
    commerciallyMoneyRailReady: false
});


// ============================================================
// PHASE 1 — THE LIFECYCLE, STAGE BY STAGE
// ============================================================

/**
 * Presence vocabulary.
 *
 * `PRESENT` means the stage is implemented and exercised by
 * tests. `CONTRACT_ONLY` means the shape is defined but no
 * implementation exists — a distinction that matters enormously
 * and is the single easiest thing to blur in a readiness
 * review. `ABSENT` means nothing.
 */
export const PRESENCE = Object.freeze({
    PRESENT: "PRESENT",
    CONTRACT_ONLY: "CONTRACT_ONLY",
    ABSENT: "ABSENT"
});

/**
 * Every transition from intent to reconciliation.
 *
 * `module` and `fn` are asserted to exist. A stage claiming a
 * function the repository does not export fails the suite.
 */
export const LIFECYCLE = Object.freeze([

    Object.freeze({
        stage: "DEPOSIT_INTENT",
        presence: PRESENCE.PRESENT,
        module: "server/payments/DepositIntentService.js",
        fn: "createIntent",
        table: "deposit_intents",
        transaction: "own transaction; INSERT with active-intent cap",
        externalDependency: null,
        authentication: "session authentication on the route",
        authorization: "own user only",
        idempotency: "reference_hash UNIQUE; MAX_ACTIVE_INTENTS caps",
        failure: "INTENT_ERROR vocabulary; nothing durable on refusal",
        recovery: "expiry by expires_at, evaluated in SQL"
    }),

    Object.freeze({
        stage: "PAYMENT_AUTHORIZATION",
        // There is no authorization step on the deposit side and
        // there should not be one: the platform does not
        // authorize an inbound transfer, it observes one. Recorded
        // as ABSENT rather than quietly omitted, because a reader
        // comparing deposits to card rails will look for it.
        presence: PRESENCE.ABSENT,
        module: null,
        fn: null,
        table: null,
        transaction: null,
        externalDependency: "a payment provider — none exists",
        authentication: null,
        authorization: null,
        idempotency: null,
        failure: null,
        recovery: null,
        note: "DEPOSITS_ARE_OBSERVED_NOT_AUTHORIZED"
    }),

    Object.freeze({
        stage: "EXTERNAL_PAYMENT_EVENT",
        presence: PRESENCE.ABSENT,
        module: null,
        fn: null,
        table: null,
        transaction: null,
        externalDependency: "a provider that emits deposit events",
        authentication: null,
        authorization: null,
        idempotency: null,
        failure: null,
        recovery: null,
        note: "NO_PROVIDER_EMITS_EVENTS_TODAY"
    }),

    Object.freeze({
        stage: "EVENT_AUTHENTICATION",
        presence: PRESENCE.PRESENT,
        module: "server/payments/signature.js",
        fn: "verifySignature",
        table: null,
        transaction: "none — runs before any write",
        externalDependency: "PAYMENT_WEBHOOK_SECRET (unset)",
        authentication: "HMAC-SHA256 over the exact raw bytes",
        authorization: "n/a",
        idempotency: "n/a",
        failure: "route 404s when the secret is unset",
        recovery: "n/a — an unauthenticated event is never written"
    }),

    Object.freeze({
        stage: "INGESTION",
        presence: PRESENCE.PRESENT,
        module: "server/payments/PaymentEventIngestion.js",
        fn: "ingestPaymentEvent",
        table: "payment_events",
        transaction: "own transaction; INSERT status RECEIVED",
        externalDependency: null,
        authentication: "signature_verified recorded on the row",
        authorization: "n/a",
        idempotency: "(provider, external_id) UNIQUE",
        failure: "REJECTION vocabulary; duplicate is not an error",
        recovery: "the row persists for the sweep"
    }),

    Object.freeze({
        stage: "OBSERVATION",
        presence: PRESENCE.PRESENT,
        module: "server/payments/DepositProviderContract.js",
        fn: "validateObservation",
        table: "payment_events (read)",
        transaction: "inside the sweep's transaction; takes no lock",
        externalDependency: null,
        authentication: "re-read from the STORED signature_verified",
        authorization: "n/a",
        idempotency: "n/a",
        failure: "CONTRACT_ERROR vocabulary, mapped to a refusal",
        recovery: "event left retryable"
    }),

    Object.freeze({
        stage: "IDENTITY_AND_IDEMPOTENCY",
        presence: PRESENCE.PRESENT,
        module: "server/payments/PaymentEventRecovery.js",
        fn: "reapPaymentEvents",
        table: "payment_events",
        transaction: "one transaction per event; FOR UPDATE SKIP LOCKED",
        externalDependency: null,
        authentication: "n/a",
        authorization: "n/a",
        idempotency: "claim lock + intent guarded on ACTIVE + unique ledger index",
        failure: "attempt_count increments to PAYMENT_EVENT_MAX_ATTEMPTS",
        recovery: "grace window then re-claim"
    }),

    Object.freeze({
        stage: "AMOUNT_VALIDATION",
        presence: PRESENCE.PRESENT,
        module: "server/payments/DepositProviderContract.js",
        fn: "checkAmountUnits",
        table: null,
        transaction: "inside the sweep's transaction",
        externalDependency: null,
        authentication: "n/a",
        authorization: "n/a",
        idempotency: "n/a",
        failure: "AMOUNT_* refusal before any credit",
        recovery: "n/a"
    }),

    Object.freeze({
        stage: "COMPLIANCE_EXECUTION_GATE",
        presence: PRESENCE.PRESENT,
        module: "server/payments/PaymentCreditProcessor.js",
        fn: "productionExecutionGate",
        table: null,
        transaction: "inside the sweep's transaction, step 4.5",
        externalDependency: "a compliance vendor — none exists",
        authentication: "n/a — authenticity strictly precedes it",
        authorization: "CP250 branded decision; WeakSet-checked",
        idempotency: "n/a — recomputed every attempt, never cached",
        failure: "COMPLIANCE_NOT_PERMITTED; nothing consumed",
        // CP253 measured this as "NONE — the event is REJECTED,
        // which is terminal", and recorded it as a blocker.
        // CP254 fixed it: a time-varying refusal now leaves the
        // event FAILED and the sweep re-evaluates it against
        // evidence current at that later instant.
        recovery:
            "the event is left FAILED and retried, up to the " +
            "sweep's existing attempt ceiling"
    }),

    Object.freeze({
        stage: "DURABLE_WALLET_CREDIT",
        presence: PRESENCE.PRESENT,
        module: "server/payments/PaymentCreditProcessor.js",
        fn: "creditPaymentEvent",
        table: "wallets, wallet_transactions, deposit_intents, payment_events",
        transaction: "the sweep's client; balance, ledger, intent and event together",
        externalDependency: null,
        authentication: "n/a",
        authorization: "CP250 must have permitted, immediately above",
        idempotency: "unique ledger index on (provider, external_id)",
        failure: "transaction rolls back whole",
        recovery: "re-claimed and re-evaluated from the stored row"
    }),

    Object.freeze({
        stage: "LEDGER",
        presence: PRESENCE.PRESENT,

        // ---- ATTRIBUTED TO THE DEPOSIT PATH, NOT ONE LAYER
        //      DEEPER ----
        //
        // This first named the wallet service directly. Two
        // reconciliation scanners assert that exactly ONE
        // payments module reaches a ledger-writing service, and
        // they match on the identifier in the source — so an
        // audit record naming it registered as a second reach.
        //
        // The scanners are right to be crude there, and the
        // record was over-reaching anyway: within the DEPOSIT
        // lifecycle the ledger row is written by the credit
        // processor, inside the credit transaction, through the
        // wallet service it calls. Attributing the stage to the
        // thing that is actually part of this lifecycle is both
        // more accurate and scanner-safe.
        module: "server/payments/PaymentCreditProcessor.js",
        fn: "creditPaymentEvent",
        table: "wallet_transactions",
        transaction: "the same transaction as the balance change",
        externalDependency: null,
        authentication: "n/a",
        authorization: "n/a",
        idempotency: "unique external identity index (migration 007)",
        failure: "constraint violation aborts the transaction",
        recovery: "n/a",
        note: "the row is written by the wallet service it calls"
    }),

    Object.freeze({
        stage: "RECONCILIATION",
        // PRESENT, but internal-only. See RECONCILIATION_LEGS.
        presence: PRESENCE.PRESENT,
        module: "server/reconciliation/DepositReconciliation.js",
        fn: "reconcileDeposits",
        table: "payment_events, wallet_transactions, deposit_intents",
        transaction: "read-only; findings persisted per finding",
        externalDependency: "a provider ledger to compare against — none exists",
        authentication: "n/a",
        authorization: "RECONCILIATION_OPERATOR for review",
        idempotency: "finding identity dedupes recurrence",
        failure: "discrepancy raised, severity classified",
        recovery: "operator review path"
    })

]);


// ============================================================
// PHASE 2 — WHAT THE ARCHITECTURE ACTUALLY MODELS
// ============================================================

/**
 * The concept census.
 *
 * This is the table that decides whether the deposit rail is a
 * payments rail or a blockchain rail, and the answer is not the
 * one a reader assumes from "USDT". Four concepts a chain-native
 * deposit needs are simply not modelled, and one — the
 * transaction hash — is *validated in flight and then dropped*,
 * which is worse than absent because it looks present.
 */
export const CONCEPTS = Object.freeze([

    Object.freeze({
        concept: "deposit intent",
        exists: true,
        where: "deposit_intents",
        identity: "reference_hash",
        status: "IMPLEMENTED"
    }),

    Object.freeze({
        concept: "provider event",
        exists: true,
        where: "payment_events.provider_event_id",
        identity: "(provider, external_id) UNIQUE",
        status: "IMPLEMENTED"
    }),

    Object.freeze({
        concept: "blockchain transaction",
        exists: false,
        where: null,
        identity: null,
        status: "ABSENT"
    }),

    Object.freeze({
        concept: "payment order",
        exists: false,
        where: null,
        identity: null,
        status: "ABSENT"
    }),

    Object.freeze({
        concept: "transaction hash",
        // The sharpest finding in this table. The observation
        // contract REQUIRES externalTransactionId, and
        // observationFromEvent supplies it by aliasing
        // external_id, because no column holds a hash. So the
        // field is present in the type and absent in the world.
        exists: false,
        where: "aliased from payment_events.external_id",
        identity: null,
        status: "VALIDATED_IN_FLIGHT_NOT_PERSISTED"
    }),

    Object.freeze({
        concept: "external provider ID",
        exists: true,
        where: "payment_events.provider_event_id",
        identity: "falls back to external_id when absent",
        status: "IMPLEMENTED"
    }),

    Object.freeze({
        concept: "asset",
        exists: true,
        where: "payment_events.currency; SUPPORTED_DEPOSIT_ASSET",
        identity: "the single string USDT",
        status: "IMPLEMENTED_SINGLE_ASSET"
    }),

    Object.freeze({
        concept: "network",
        exists: true,
        where: "payment_events.network; NetworkRegistry",
        identity: "one of six canonical names",
        status: "IMPLEMENTED_NONE_SUPPORTED"
    }),

    Object.freeze({
        concept: "token contract",
        exists: false,
        where: "TOKEN_STANDARD names the standard, not the address",
        identity: null,
        status: "ABSENT"
    }),

    Object.freeze({
        concept: "destination wallet",
        exists: false,
        where: null,
        identity: null,
        status: "ABSENT"
    }),

    Object.freeze({
        concept: "confirmation count",
        // EXTERNAL_FIELDS names `confirmations`; nothing reads
        // it, nothing validates it, no column stores it.
        exists: false,
        where: "named in EXTERNAL_FIELDS, never read or stored",
        identity: null,
        status: "ABSENT"
    }),

    Object.freeze({
        concept: "settlement / finality",
        exists: true,
        where: "payment_events.finalised",
        identity: "a provider-asserted boolean",
        status: "PROVIDER_ASSERTED_BOOLEAN_ONLY"
    })

]);


// ============================================================
// PHASE 6 — WHICH IDENTITY ACTUALLY PREVENTS DOUBLE CREDIT
// ============================================================

/**
 * Three layers, and only one of them is the backstop.
 *
 * The question the brief asks — "which identity actually
 * prevents double credit" — has exactly one correct answer, and
 * it is not the one a reader would guess from the sweep's
 * locking. Locks serialise; they do not prevent. The unique
 * index is what makes a second credit impossible.
 */
export const IDENTITY_MODEL = Object.freeze({

    layers: Object.freeze([
        Object.freeze({
            layer: "claim lock",
            mechanism: "FOR UPDATE SKIP LOCKED on payment_events",
            prevents: "concurrent processing of one event",
            isBackstop: false
        }),
        Object.freeze({
            layer: "intent consumption",
            mechanism: "UPDATE deposit_intents ... WHERE status = 'ACTIVE'",
            prevents: "a second credit against the same intent",
            isBackstop: false
        }),
        Object.freeze({
            layer: "ledger identity",
            mechanism:
                "UNIQUE index on wallet_transactions (provider, external_id)",
            prevents: "a second durable credit, unconditionally",
            isBackstop: true
        })
    ]),

    /**
     * The backstop key, and the property that matters about it:
     * both columns are written once at ingestion and never
     * updated. A mutable field as the sole duplicate key is the
     * failure the brief names, and this is the check that it is
     * not happening.
     */
    backstopKey: Object.freeze(["provider", "external_id"]),
    backstopIsImmutable: true,

    /**
     * What is NOT a duplicate key, and must never become one.
     * `amount` and `network` are the tempting ones: including
     * them would make "same event, different amount" a distinct
     * row rather than a conflict.
     */
    mustNeverKeyOn: Object.freeze([
        "amount", "network", "currency", "status", "user_id",
        "finalised", "attempt_count", "updated_at"
    ])

});


// ============================================================
// PHASE 8 — CONFIRMATION AND FINALITY
// ============================================================

/**
 * CONFIRMATION_POLICY_ABSENT.
 *
 * Stated in the brief's own vocabulary because the finding is
 * exactly what the brief anticipated. There is one boolean,
 * `finalised`, and the provider asserts it. The platform does
 * not count confirmations, does not know a chain head, and has
 * no concept of a reorganisation.
 *
 * No confirmation count is invented here. Per-network finality
 * requirements are a property of the chain and the provider,
 * and both are absent, so the honest per-network answer is
 * NOT_IMPLEMENTED rather than a number somebody remembered.
 */
export const CONFIRMATION_POLICY = Object.freeze({
    status: "CONFIRMATION_POLICY_ABSENT",

    modelled: Object.freeze({
        seen: false,
        confirmed: false,
        final: true,
        credited: true,
        reorgOrReversal: false
    }),

    finalitySource: "provider-defined",
    finalityMechanism: "a single boolean column, payment_events.finalised",

    // ---- ONE ANSWER, NOT SIX ----
    //
    // This first restated the six canonical network names with
    // "not implemented" beside each. CP205's payment-layer
    // scanner fired on it, and it was right to: naming chains in
    // executable payment-layer source is how a provider
    // selection gets made by accident, and an exemption for a
    // table that merely repeats the registry would have been an
    // exemption bought with nothing.
    //
    // The restatement was duplication anyway. The finding is
    // singular — no network has an implemented finality model —
    // so it is recorded once, and CP253's suite enumerates the
    // canonical registry to prove the claim covers all of them.
    perNetworkFinality: "not implemented",
    appliesToEveryCanonicalNetwork: true,

    /**
     * The consequence, stated so it cannot be discovered late:
     * a credited deposit cannot be un-credited by this system.
     * `finalised` is trusted absolutely, so a provider that sets
     * it before a chain reorganisation would produce an
     * irreversible credit against a transaction that no longer
     * exists.
     */
    reorgExposure: "UNMITIGATED_PROVIDER_TRUST"
});


// ============================================================
// PHASE 10 — HOW A DEPOSIT REACHES A USER
// ============================================================

/**
 * Attribution is by shared secret, not by address.
 *
 * The user creates an intent, receives a 32-byte reference, and
 * the provider is expected to echo it back on the event. The
 * platform stores only the SHA-256 hash, and resolves the event
 * to a user by hashing the quoted reference and looking it up
 * under a row lock.
 *
 * This is a sound design for a provider-mediated rail. It is
 * not a design that works for a raw on-chain transfer, and that
 * distinction is the most consequential architectural fact in
 * this audit: a bare USDT transfer on TRON carries no field in
 * which a platform-generated reference could travel. So the
 * current model constrains which providers are even viable —
 * it requires one that assigns and echoes a reference, or one
 * that assigns per-user deposit addresses, which would need the
 * address model below that does not exist.
 */
export const DESTINATION_MODEL = Object.freeze({
    status: "DEPOSIT_DESTINATION_OWNERSHIP_OR_MAPPING_ABSENT",

    mechanism: "SHARED_SECRET_REFERENCE",
    referenceBytes: 32,
    storedAs: "sha256 hash in deposit_intents.reference_hash",
    resolvedUnder: "FOR UPDATE on the intent row",

    architecturesNotImplemented: Object.freeze([
        "platform-owned omnibus with per-user memo or tag",
        "user-specific deposit address",
        "provider-managed address assignment"
    ]),

    /**
     * Explicit, because CP248 built an ownership contract for
     * the OTHER direction and reusing it here would be a
     * confused-authority bug: proving a user controls a
     * withdrawal destination says nothing about who sent an
     * inbound transfer.
     */
    withdrawalOwnershipIsNotASubstitute: true,

    chainNativeDepositSupported: false
});


// ============================================================
// PHASE 12 — FEES
// ============================================================

/**
 * DEPOSIT_FEE_POLICY_NOT_CONFIGURED.
 *
 * No platform fee, no network fee, no gross-versus-net
 * distinction. The credited amount is the observed amount,
 * exactly, and `matchesIntent` requires it to equal the
 * intent's amount.
 *
 * No percentage is invented. The thing worth recording is the
 * consequence: because credit requires an EXACT amount match, a
 * provider that deducts a fee in transit would produce an
 * amount mismatch and the deposit would be refused rather than
 * silently short-credited. That is the safe failure direction,
 * and it is a constraint on provider selection rather than a
 * gap to fill.
 */
export const FEE_POLICY = Object.freeze({
    status: "DEPOSIT_FEE_POLICY_NOT_CONFIGURED",
    platformFee: null,
    networkFee: null,
    grossVersusNetModelled: false,
    creditedAmountEqualsObservedAmount: true,
    consequence: "A fee deducted in transit causes AMOUNT_MISMATCH, not a short credit."
});


// ============================================================
// PHASE 13 — RECONCILIATION LEGS
// ============================================================

/**
 * Which discrepancies can actually be detected today.
 *
 * The internal triangle — event, ledger, intent — is fully
 * reconciled. Every leg that requires asking a PROVIDER what it
 * thinks happened is undetectable, because there is no provider
 * and no stored transaction hash to ask about.
 *
 * This is the difference between "reconciliation exists" and
 * "reconciliation would catch a real incident", and a readiness
 * review that records only the former is the kind that gets
 * believed.
 */
export const RECONCILIATION_LEGS = Object.freeze([

    Object.freeze({
        leg: "event CREDITED but no ledger row",
        detectable: true,
        code: "DEPOSIT_CREDITED_WITHOUT_LEDGER"
    }),
    Object.freeze({
        leg: "ledger DEPOSIT row with no event",
        detectable: true,
        code: "DEPOSIT_LEDGER_WITHOUT_EVENT"
    }),
    Object.freeze({
        leg: "two ledger rows, one external identity",
        detectable: true,
        code: "DEPOSIT_DOUBLE_CREDIT"
    }),
    Object.freeze({
        leg: "amount mismatch between event and ledger",
        detectable: true,
        code: "DEPOSIT_AMOUNT_MISMATCH"
    }),
    Object.freeze({
        leg: "user mismatch between event and ledger",
        detectable: true,
        code: "DEPOSIT_USER_MISMATCH"
    }),
    Object.freeze({
        leg: "intent CONSUMED with no event",
        detectable: true,
        code: "DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT"
    }),

    Object.freeze({
        leg: "provider says received, internal event missing",
        detectable: false,
        code: null,
        blockedBy: "NO_PROVIDER_LEDGER_TO_COMPARE"
    }),
    Object.freeze({
        leg: "chain says received, internal event missing",
        detectable: false,
        code: null,
        blockedBy: "NO_CHAIN_ACCESS_AND_NO_STORED_TX_HASH"
    }),
    Object.freeze({
        leg: "asset mismatch against the chain",
        detectable: false,
        code: null,
        blockedBy: "NO_TOKEN_CONTRACT_MODELLED"
    }),
    Object.freeze({
        leg: "destination mismatch",
        detectable: false,
        code: null,
        blockedBy: "NO_DESTINATION_MODELLED"
    })

]);


// ============================================================
// PHASE 23 — BLOCKERS, CLASSIFIED
// ============================================================

/**
 * Five classes, because "not ready" is not actionable.
 *
 * The distinction that matters most is CODE_COMPLETE versus
 * EXTERNAL_DEPENDENCY. Writing more code cannot satisfy an
 * external dependency, and a roadmap that mixes them produces
 * an estimate that is wrong by the length of a commercial
 * negotiation.
 */
export const BLOCKER_CLASS = Object.freeze({
    CODE: "CODE_COMPLETE",
    EXTERNAL: "EXTERNAL_DEPENDENCY",
    POLICY: "POLICY_COMPLIANCE_DEPENDENCY",
    CONFIG: "PRODUCTION_CONFIGURATION",
    OPERATIONAL: "OPERATIONAL_DEPENDENCY"
});

export const BLOCKERS = Object.freeze([

    // ---- CODE ----
    Object.freeze({
        id: "NO_DEPOSIT_ADAPTER",
        class: BLOCKER_CLASS.CODE,
        detail:
            "DEPOSIT_ADAPTER_INTERFACE names verify, normalise and " +
            "capability. No implementation exists and none is imported.",
        evidence: "server/payments/DepositProviderContract.js"
    }),
    Object.freeze({
        id: "NO_TRANSACTION_HASH_COLUMN",
        class: BLOCKER_CLASS.CODE,
        detail:
            "externalTransactionId is required by the observation " +
            "contract and aliased from external_id, because no column " +
            "stores a chain transaction hash. Reconciliation against a " +
            "chain or a provider cannot key on it.",
        evidence: "payment_events has 20 columns, none a tx hash"
    }),
    Object.freeze({
        id: "NO_CONFIRMATION_MODEL",
        class: BLOCKER_CLASS.CODE,
        detail:
            "confirmations is named in EXTERNAL_FIELDS and never read, " +
            "validated or stored. Finality is one provider-asserted " +
            "boolean, so a reorganisation is unmitigated.",
        evidence: "CONFIRMATION_POLICY_ABSENT"
    }),
    Object.freeze({
        id: "NO_DESTINATION_MAPPING",
        class: BLOCKER_CLASS.CODE,
        detail:
            "Attribution is by shared secret reference only. No " +
            "address, memo or tag model exists, so a chain-native " +
            "deposit cannot be attributed to a user.",
        evidence: "DEPOSIT_DESTINATION_OWNERSHIP_OR_MAPPING_ABSENT"
    }),
    Object.freeze({
        id: "COMPLIANCE_REFUSAL_IS_TERMINAL",
        class: BLOCKER_CLASS.CODE,
        detail:
            "The credit processor has ten refusal paths and every one " +
            "returns OUTCOME.REJECT, which the sweep writes as status " +
            "REJECTED — a terminal state that is never selected again. " +
            "For the nine pre-CP252 refusals that is correct: an " +
            "unsigned event, a wrong network, an unknown reference and " +
            "an amount mismatch are permanent properties of the stored " +
            "row, and retrying cannot change them. CP252's compliance " +
            "refusal is categorically different — it is a statement " +
            "about an INSTANT, not about the row, and the evidence " +
            "that was missing may exist tomorrow. So a deposit refused " +
            "during a compliance outage is dead permanently, with the " +
            "money received, nothing consumed, and no path back.",
        evidence:
            "was: 10 OUTCOME.REJECT returns, with RETRYABLE_STATUSES " +
            "[RECEIVED, FAILED] and REJECTED terminal",
        foundBy: "CP253 Phase 14",
        notFixedHere: "CP253 is a read-only audit",

        // ---- RESOLVED ----
        //
        // CP254 derived the outcome from the decision's own
        // refusal reasons. A time-varying compliance refusal now
        // returns OUTCOME.FAIL, leaving the event FAILED, which
        // the sweep already re-selects and which the state
        // machine already allowed to reach CREDITED. The nine
        // permanent refusals are unchanged.
        //
        // Kept in the table rather than deleted: a blocker that
        // vanishes on being fixed leaves no record that the
        // system ever had the defect, and this one is worth
        // remembering.
        resolvedBy: "CP254",
        resolution:
            "outcome derived per refusal reason; temporary -> FAIL " +
            "(retryable), permanent -> REJECT (terminal)"
    }),

    Object.freeze({
        id: "NO_PROVIDER_SIDE_RECONCILIATION",
        class: BLOCKER_CLASS.CODE,
        detail:
            "The internal triangle reconciles. Every leg needing a " +
            "provider or chain answer is undetectable.",
        evidence: "RECONCILIATION_LEGS, four legs detectable: false"
    }),

    // ---- EXTERNAL ----
    Object.freeze({
        id: "NO_DEPOSIT_PROVIDER",
        class: BLOCKER_CLASS.EXTERNAL,
        detail:
            "No provider is selected, contracted or integrated. This " +
            "cannot be satisfied by writing code.",
        evidence: "depositProvider() === null"
    }),
    Object.freeze({
        id: "NO_REGISTERED_VALIDATOR",
        class: BLOCKER_CLASS.EXTERNAL,
        detail:
            "All six networks sit at rung 1 of 8, KNOWN, blocked on " +
            "VALIDATOR_NOT_REGISTERED.",
        evidence: "evaluateNetworkActivation, every canonical network"
    }),
    Object.freeze({
        id: "NO_COMPLIANCE_VENDOR",
        class: BLOCKER_CLASS.EXTERNAL,
        detail:
            // "or higher", not "or str-onger": that word contains a
            // chain name as a substring, and CP205's payment-layer
            // scanner is deliberately substring-based rather than
            // word-bounded. Loosening a security scanner to
            // accommodate an adjective is the wrong trade.
            "CP249 requires VENDOR_VERIFICATION or higher provenance " +
            "for every dimension. No vendor exists, so the gate CP252 " +
            "wired refuses every deposit by construction.",
        evidence: "productionExecutionGate supplies evidence: []"
    }),
    Object.freeze({
        id: "NO_TRANSACTION_MONITORING_ENGINE",
        class: BLOCKER_CLASS.EXTERNAL,
        detail: "MONITORING_POSTURE is NOT_CONFIGURED.",
        evidence: "server/compliance/TransactionMonitoringContract.js"
    }),

    // ---- POLICY / COMPLIANCE ----
    Object.freeze({
        id: "NO_JURISDICTION_DETERMINATION",
        class: BLOCKER_CLASS.POLICY,
        detail:
            "CP249 requires LEGAL_DETERMINATION provenance for the " +
            "JURISDICTION dimension. No such determination exists and " +
            "none is made here.",
        evidence: "REQUIRED_PROVENANCE.JURISDICTION"
    }),
    Object.freeze({
        id: "NO_LICENSING_EVIDENCE",
        class: BLOCKER_CLASS.POLICY,
        detail:
            "14 commercial legal requirements are enumerated and none " +
            "is satisfied. CP253 makes no legal determination.",
        evidence: "describeApprovalPosture().commercialLegalRequirements"
    }),
    Object.freeze({
        id: "NO_DEPOSIT_FEE_POLICY",
        class: BLOCKER_CLASS.POLICY,
        detail:
            "No fee policy exists. Exact-amount matching means a fee " +
            "deducted in transit refuses the deposit rather than " +
            "short-crediting it.",
        evidence: "DEPOSIT_FEE_POLICY_NOT_CONFIGURED"
    }),

    // ---- PRODUCTION CONFIGURATION ----
    Object.freeze({
        id: "WEBHOOK_SECRET_NOT_CONFIGURED",
        class: BLOCKER_CLASS.CONFIG,
        detail:
            "PAYMENT_WEBHOOK_SECRET is unset, so the ingestion route " +
            "404s and no event can exist. One of the two barriers " +
            "keeping the rail closed.",
        evidence: "isIngestionConfigured() === false"
    }),
    Object.freeze({
        id: "NO_SUPPORTED_NETWORK",
        class: BLOCKER_CLASS.CONFIG,
        detail:
            "SUPPORTED_DEPOSIT_NETWORKS is empty, so a perfect " +
            "observation is refused NETWORK_UNSUPPORTED. The second " +
            "barrier.",
        evidence: "SUPPORTED_DEPOSIT_NETWORKS.length === 0"
    }),
    Object.freeze({
        id: "NO_PRODUCTION_APPROVAL",
        class: BLOCKER_CLASS.CONFIG,
        detail:
            "depositState is NOT_READY and no approval decision, " +
            "authority or activation handoff exists. None is created " +
            "by this checkpoint.",
        evidence: "describeApprovalPosture().depositState"
    }),
    Object.freeze({
        id: "NO_PROVIDER_CREDENTIALS",
        class: BLOCKER_CLASS.CONFIG,
        detail:
            "No provider API key, signing secret or custody credential " +
            "is present. Names and types only; no values anywhere.",
        evidence: "SECRET_REQUIREMENTS"
    }),

    // ---- OPERATIONAL ----
    Object.freeze({
        id: "NO_PROVIDER_OUTAGE_MONITORING",
        class: BLOCKER_CLASS.OPERATIONAL,
        detail:
            "There is no provider to monitor. Alert infrastructure " +
            "from CP209-CP211 exists and would be reused.",
        evidence: "server/reconciliation/OperationalAlertContract.js"
    }),
    Object.freeze({
        id: "NO_DEPOSIT_EVENT_ALERTING",
        class: BLOCKER_CLASS.OPERATIONAL,
        detail:
            "Stuck-event and duplicate-event alerting is not wired for " +
            "deposits specifically, though the sweep records attempts " +
            "and the discrepancy store raises findings.",
        evidence: "PAYMENT_EVENT_MAX_ATTEMPTS with no alert sink"
    })

]);


// ============================================================
// PHASE 18 — SECRETS, BY NAME AND TYPE ONLY
// ============================================================

/**
 * Names and types. Never values, and nothing here is read.
 *
 * `PAYMENT_WEBHOOK_SECRET` is the only one the repository knows
 * about at all; the rest are what a provider integration would
 * require and are listed so the gap is explicit rather than
 * discovered during an integration.
 */
export const SECRET_REQUIREMENTS = Object.freeze([
    Object.freeze({
        name: "PAYMENT_WEBHOOK_SECRET",
        type: "HMAC signing secret",
        referencedInCode: true,
        present: false,
        configured: false,
        verified: false
    }),
    Object.freeze({
        name: "provider API key",
        type: "provider credential",
        referencedInCode: false,
        present: false,
        configured: false,
        verified: false
    }),
    Object.freeze({
        name: "provider webhook signing secret",
        type: "provider credential",
        referencedInCode: false,
        present: false,
        configured: false,
        verified: false
    }),
    Object.freeze({
        name: "custody credential",
        type: "custody credential",
        referencedInCode: false,
        present: false,
        configured: false,
        verified: false
    }),
    Object.freeze({
        name: "network RPC credential",
        type: "chain access credential",
        referencedInCode: false,
        present: false,
        configured: false,
        verified: false
    })
]);


// ============================================================
// PHASE 21 — THE READINESS MATRIX
// ============================================================

export const READINESS = Object.freeze({
    IMPLEMENTED: "IMPLEMENTED",
    PARTIAL: "PARTIAL",
    ABSENT: "ABSENT",
    NOT_CONFIGURED: "NOT_CONFIGURED"
});

/**
 * Every row carries its blocking status separately from its
 * implementation status, because they are different questions.
 * A row can be IMPLEMENTED and still blocking — the compliance
 * gate is exactly that: fully implemented, and it refuses every
 * deposit, which blocks activation until a vendor exists.
 */
export const READINESS_MATRIX = Object.freeze([

    Object.freeze({
        row: "event identity",
        status: READINESS.IMPLEMENTED,
        blocking: false,
        evidence: "(provider, external_id) UNIQUE; provider_event_id stored"
    }),
    Object.freeze({
        row: "idempotency",
        status: READINESS.IMPLEMENTED,
        blocking: false,
        evidence: "three layers; unique ledger index is the backstop"
    }),
    Object.freeze({
        row: "amount",
        status: READINESS.IMPLEMENTED,
        blocking: false,
        evidence: "readAmountUnits via BigInt; integer units only"
    }),
    Object.freeze({
        row: "asset",
        status: READINESS.PARTIAL,
        blocking: false,
        evidence: "single asset USDT; no token contract modelled"
    }),
    Object.freeze({
        row: "network",
        status: READINESS.NOT_CONFIGURED,
        blocking: true,
        evidence: "6 known, 0 supported, all at rung KNOWN"
    }),
    Object.freeze({
        row: "destination mapping",
        status: READINESS.PARTIAL,
        blocking: true,
        evidence: "shared-secret reference only; no chain-native path"
    }),
    Object.freeze({
        row: "confirmation",
        status: READINESS.ABSENT,
        blocking: true,
        evidence: "CONFIRMATION_POLICY_ABSENT; one provider boolean"
    }),
    Object.freeze({
        row: "compliance",
        status: READINESS.IMPLEMENTED,
        blocking: true,
        evidence: "CP252 gate wired at step 4.5; refuses with no vendor"
    }),
    Object.freeze({
        row: "monitoring",
        status: READINESS.NOT_CONFIGURED,
        blocking: true,
        evidence: "MONITORING_POSTURE NOT_CONFIGURED"
    }),
    Object.freeze({
        row: "provider",
        status: READINESS.ABSENT,
        blocking: true,
        evidence: "DEPOSIT_ADAPTER_INTERFACE defined; no implementation"
    }),
    Object.freeze({
        row: "credentials",
        status: READINESS.NOT_CONFIGURED,
        blocking: true,
        evidence: "SECRET_REQUIREMENTS, none present"
    }),
    Object.freeze({
        row: "production approval",
        status: READINESS.NOT_CONFIGURED,
        blocking: true,
        evidence: "depositState NOT_READY"
    }),
    Object.freeze({
        row: "reconciliation",
        status: READINESS.PARTIAL,
        blocking: true,
        evidence: "internal triangle only; no provider or chain leg"
    }),
    Object.freeze({
        row: "recovery",
        // CP253 recorded this PARTIAL and blocking, because a
        // compliance refusal was permanently terminal. CP254
        // corrected the disposition, so the row moves — and it
        // moves because the system changed, not because the
        // matrix was rewritten to look better.
        status: READINESS.IMPLEMENTED,
        blocking: false,
        evidence:
            "reapPaymentEvents recovers FAILED and RECEIVED; CP254 " +
            "leaves a time-varying compliance refusal FAILED, so it " +
            "is re-evaluated against current evidence"
    }),
    Object.freeze({
        row: "observability",
        status: READINESS.PARTIAL,
        blocking: false,
        evidence: "discrepancy store and alert sink exist; no deposit alerts"
    })

]);


// ============================================================
// THE ANSWER
// ============================================================

export const DEPOSIT_RAIL_STATUS = "NOT_ENABLED";

/**
 * Derived, not asserted.
 *
 * Every count comes from the tables above rather than from a
 * literal, because CP252 learned what a literal zero does when
 * the world changes underneath it.
 */
export function describeDepositActivationReadiness() {

    const byClass = {};

    for (const name of Object.values(BLOCKER_CLASS)) {
        byClass[name] = BLOCKERS
            .filter((b) => b.class === name)
            .map((b) => b.id);
    }

    return Object.freeze({

        depositRailStatus: DEPOSIT_RAIL_STATUS,

        lifecycleStages: LIFECYCLE.length,
        stagesPresent: LIFECYCLE
            .filter((s) => s.presence === PRESENCE.PRESENT).length,
        stagesAbsent: LIFECYCLE
            .filter((s) => s.presence === PRESENCE.ABSENT).length,

        conceptsModelled: CONCEPTS.filter((c) => c.exists).length,
        conceptsAbsent: CONCEPTS.filter((c) => !c.exists).length,

        reconciliationLegsDetectable:
            RECONCILIATION_LEGS.filter((l) => l.detectable).length,
        reconciliationLegsUndetectable:
            RECONCILIATION_LEGS.filter((l) => !l.detectable).length,

        blockers: BLOCKERS.length,
        blockersByClass: Object.freeze(byClass),

        matrixRows: READINESS_MATRIX.length,
        blockingRows:
            READINESS_MATRIX.filter((r) => r.blocking).length,

        secretsRequired: SECRET_REQUIREMENTS.length,
        secretsPresent:
            SECRET_REQUIREMENTS.filter((s) => s.present).length,

        confirmationPolicy: CONFIRMATION_POLICY.status,
        destinationModel: DESTINATION_MODEL.status,
        feePolicy: FEE_POLICY.status,

        // What this audit is not, restated where a dashboard
        // would read it.
        railEnabled: false,
        providerSelected: false,
        approvalCreated: false,
        networkActivated: false,
        legalDeterminationMade: false,
        moneyMoved: false
    });

}

export default describeDepositActivationReadiness;
