import pool from "../config/database.js";

// ============================================================
// PAYMENT EVENT INGESTION - PROVIDER NEUTRAL, NO CREDITING
// ============================================================
//
// Turns an already-authenticated event envelope into exactly one
// durable payment_events row with status RECEIVED, and nothing
// else. It is the second half of the trusted boundary:
//
//     raw bytes -> signature verified -> HERE -> RECEIVED row
//
// ---- IT CANNOT MOVE MONEY, BY CONSTRUCTION ----
// This file imports no wallet module. It contains no UPDATE
// against wallets, writes no ledger row, touches no escrow and
// calls no WalletService method. Its only writable table is
// payment_events, and the only status it can ever write is
// RECEIVED - it has no code path to CREDITED at all. Crediting
// belongs to the transaction that actually moves the balance, and
// that transaction does not exist yet.
//
// ---- SIGNATURE VERIFICATION IS NOT DONE HERE ----
// This service takes a decoded envelope and trusts that the
// caller has already proved authenticity over the raw bytes. That
// split is deliberate: authenticity is a property of the BYTES,
// and a service that accepted bytes would have to re-decode them
// and could disagree with whatever the route decoded. The route
// owns verification; this owns validity.
//
// "Authenticated" also does not mean "true". A valid signature
// proves the provider sent these fields. It does not prove the
// amount is right, the funds cleared, or that they will not be
// reversed - see the column comment on payment_events.amount.

/**
 * Outcomes. Deterministic and exhaustive - a caller may switch on
 * these without a default that guesses.
 */
export const INGESTION = Object.freeze({
    ACCEPTED: "ACCEPTED",
    DUPLICATE: "DUPLICATE",
    INVALID: "INVALID"
});

/** Rejection reasons. Stable codes, safe to return to a caller. */
export const REJECTION = Object.freeze({
    MISSING_PROVIDER: "MISSING_PROVIDER",
    MISSING_EXTERNAL_ID: "MISSING_EXTERNAL_ID",
    PROVIDER_TOO_LONG: "PROVIDER_TOO_LONG",
    EXTERNAL_ID_TOO_LONG: "EXTERNAL_ID_TOO_LONG",
    INVALID_AMOUNT: "INVALID_AMOUNT",
    UNSUPPORTED_CURRENCY: "UNSUPPORTED_CURRENCY",
    MISSING_REFERENCE: "MISSING_REFERENCE",
    REFERENCE_TOO_LONG: "REFERENCE_TOO_LONG"
});

/**
 * Bounds copied from the columns in 008, not invented here.
 * provider is VARCHAR(30); external_id is VARCHAR(255).
 *
 * Checked in JavaScript as well as by PostgreSQL so an
 * over-long value comes back as a named 400 rather than a 22001
 * that would surface as an opaque 500.
 */
const PROVIDER_MAX = 30;
const EXTERNAL_ID_MAX = 255;

/**
 * Bound for the claimed deposit reference.
 *
 * payment_events.reference is TEXT and imposes no limit of its
 * own, so this is the only thing standing between an
 * unauthenticated-by-user endpoint and a 64kb string in a column.
 * 255 is not invented: it is exactly the bound external_id
 * already carries in this same table, which is the repository's
 * existing answer to "how long may a provider-supplied opaque
 * token be".
 *
 * The references this server mints are 64 hex characters
 * (DepositIntentService.generateReference), comfortably inside
 * it - so the bound refuses abuse without refusing anything
 * legitimate.
 */
const REFERENCE_MAX = 255;

/** The single asset this platform holds. Matches wallets. */
const SUPPORTED_CURRENCY = "USDT";

/** PostgreSQL unique violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * What the credit sweep writes on an event it refused only because
 * it was not final yet (PaymentCreditProcessor's contractRefusal of
 * the contract's NOT_FINALISED). Written out here, not imported:
 * ingestion must not depend on the module that moves money.
 * MoneyIngressProviderDispatchTest pins the two together.
 */
export const NOT_FINALISED_REFUSAL = "OBSERVATION_REJECTED:NOT_FINALISED";

/**
 * The states a final notice may promote a row out of: still
 * waiting for the sweep, or refused (and then only for
 * NOT_FINALISED_REFUSAL). The only status this module ever WRITES
 * is RECEIVED.
 */
const STILL_WAITING = Object.freeze(["RECEIVED", "FAILED"]);
const REFUSED = "REJECTED";

/**
 * The index 008 created. Checked by name so a DIFFERENT unique
 * violation - one from some future constraint - is not silently
 * reported as an idempotent duplicate.
 */
const EXTERNAL_IDENTITY_INDEX =
    "idx_payment_events_external_identity";


/**
 * Normalises and validates the envelope.
 *
 * Pure: no database, no clock, no randomness, so every branch is
 * testable without standing anything up.
 *
 * ---- WHY user_id IS NOT ACCEPTED ----
 * There is no safe provider-to-user mapping in this repository,
 * and this function deliberately does not invent one. A payer
 * reference arriving in the envelope is IGNORED, not stored:
 * anyone able to produce a valid signature could otherwise
 * nominate the payee, and an event that names its own beneficiary
 * is one credit path away from being a way to mint money into a
 * chosen account.
 *
 * user_id therefore stays NULL, which 008 permits precisely for
 * this case, and 008's payment_event_credited_needs_user CHECK
 * guarantees such a row can never be marked CREDITED while it
 * stays that way.
 *
 * @param {object} envelope
 * @returns {{valid: boolean, reason?: string, event?: object}}
 */
export function validateEnvelope(envelope) {

    if (!envelope || typeof envelope !== "object" ||
        Array.isArray(envelope)) {

        return {
            valid: false,
            reason: REJECTION.MISSING_PROVIDER
        };

    }

    // ---- provider ----
    const provider =
        typeof envelope.provider === "string"
            ? envelope.provider.trim().toUpperCase()
            : "";

    if (provider === "") {
        return { valid: false, reason: REJECTION.MISSING_PROVIDER };
    }

    if (provider.length > PROVIDER_MAX) {
        return {
            valid: false, reason: REJECTION.PROVIDER_TOO_LONG
        };
    }

    // ---- external id ----
    //
    // Trimmed but NOT case-folded. A provider's transaction id is
    // an opaque token and some rails are case-sensitive; folding
    // it could collapse two distinct payments into one identity
    // and silently discard the second.
    const externalId =
        typeof envelope.externalId === "string"
            ? envelope.externalId.trim()
            : "";

    if (externalId === "") {
        return {
            valid: false, reason: REJECTION.MISSING_EXTERNAL_ID
        };
    }

    if (externalId.length > EXTERNAL_ID_MAX) {
        return {
            valid: false, reason: REJECTION.EXTERNAL_ID_TOO_LONG
        };
    }

    // ---- amount ----
    //
    // Integer minor units, matching wallets exactly. A string, a
    // float, a negative, a zero, NaN, Infinity and 1e21 are all
    // refused here rather than left for the CHECK constraint,
    // because a named 400 is a better answer than a 500.
    //
    // Number.isSafeInteger rather than isInteger: beyond 2^53 the
    // value has already lost precision before this function ever
    // sees it, so accepting it would store a number nobody sent.
    const { amount } = envelope;

    if (typeof amount !== "number" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0) {

        return { valid: false, reason: REJECTION.INVALID_AMOUNT };

    }

    // ---- currency ----
    //
    // Defaulted rather than required: 008 defaults the column to
    // USDT, and an envelope that omits it is not making a
    // conflicting claim. Anything else is refused at the door.
    const currency =
        envelope.currency === undefined ||
        envelope.currency === null
            ? SUPPORTED_CURRENCY
            : String(envelope.currency).trim().toUpperCase();

    if (currency !== SUPPORTED_CURRENCY) {
        return {
            valid: false, reason: REJECTION.UNSUPPORTED_CURRENCY
        };
    }

    // ---- deposit reference ----
    //
    // The provider's CLAIMED correlation token, and the only
    // beneficiary selector this system will ever accept. It is
    // validated for SHAPE here and for nothing else.
    //
    // ---- WHAT IS DELIBERATELY NOT CHECKED ----
    // Not resolved, not hashed, not looked up, and not matched
    // against any format. Three separate reasons:
    //
    //   1. Resolution belongs to the credit transaction, which
    //      must read the intent under a row lock. Doing it here
    //      would be a check whose answer could change before the
    //      money moved.
    //
    //   2. An UNKNOWN reference must still be recorded. It is
    //      the single most useful row an auditor can have when
    //      asking why a payment was never credited, and refusing
    //      it at the door would destroy that evidence.
    //
    //   3. Enforcing "64 hex characters" would couple ingestion
    //      to the current reference format, so changing that
    //      format later would start silently rejecting real
    //      payments at the boundary.
    //
    // Trimmed but not case-folded, exactly as externalId is
    // above: transport whitespace is not part of an identifier,
    // but case might be.
    const reference =
        typeof envelope.reference === "string"
            ? envelope.reference.trim()
            : "";

    if (reference === "") {
        return { valid: false, reason: REJECTION.MISSING_REFERENCE };
    }

    if (reference.length > REFERENCE_MAX) {
        return {
            valid: false, reason: REJECTION.REFERENCE_TOO_LONG
        };
    }

    // ---- CP218: THE PROVIDER'S OBSERVED FACTS ----
    //
    // network, finalised and the provider's own event id are read
    // here and stored, NOT validated here. That split is
    // deliberate: this function's job is to get an authenticated
    // claim durably onto disk before anything can be lost, and the
    // contract's job is to decide whether the claim is creditable.
    // Judging the network at ingestion would discard the evidence
    // an operator needs to see what the rail actually sent.
    //
    // They are normalised only in shape - a string or null, never
    // coerced, never defaulted to something permissive. `finalised`
    // is `=== true` so nothing truthy can assert finality.
    //
    // NOTE what is NOT here: signatureVerified. It is not a field
    // of the envelope and never may be, because the envelope is
    // what the sender controls. It arrives as an argument from the
    // route that actually verified the bytes.
    const network = typeof envelope.network === "string" &&
        envelope.network.trim() !== ""
        ? envelope.network.trim().toUpperCase().slice(0, 30)
        : null;

    const providerEventId =
        typeof envelope.providerEventId === "string" &&
        envelope.providerEventId.trim() !== ""
            ? envelope.providerEventId.trim().slice(0, 255)
            : null;

    const finalised = envelope.finalised === true;

    return {
        valid: true,
        event: {
            provider, externalId, amount, currency, reference,
            network, providerEventId, finalised
        }
    };

}


/**
 * Records an external payment event.
 *
 * ---- THE INSERT IS THE IDEMPOTENCY CHECK ----
 * There is deliberately no "have we seen this?" SELECT. Two
 * concurrent deliveries would both read "no" before either wrote,
 * and the second would then insert a duplicate. The unique index
 * idx_payment_events_external_identity is the only thing that can
 * resolve that race, because it is resolved by PostgreSQL rather
 * than by two racing readers.
 *
 * So the duplicate path here is an ERROR HANDLER, not a branch
 * taken in advance, and a 23505 from that specific index is a
 * normal, expected, successful outcome - not a failure.
 *
 * ---- THE TRANSACTION HOLDS ONE STATEMENT ----
 * BEGIN, INSERT, COMMIT. Nothing else belongs in it yet. When a
 * credit path exists it will run in its OWN later transaction,
 * started by the recovery sweep with the event row already
 * claimed - see PaymentEventRecovery.js.
 *
 * @param {object} envelope
 * @param {object} [options]
 * @param {object} [options.db]
 * @returns {Promise<{
 *   outcome: string,
 *   reason?: string,
 *   eventId?: string,
 *   status?: string
 * }>}
 */
export async function ingestPaymentEvent(envelope, {
    db = pool,

    // ---- CP218: AUTHENTICATION IS AN ARGUMENT ----
    //
    // Passed by the route that verified the raw bytes, never read
    // from the envelope. A sender cannot assert that its own
    // message was authentic, and the shape of this parameter is
    // what makes that impossible rather than merely unlikely:
    // there is no envelope field to forget to ignore.
    //
    // Defaults to FALSE. A caller that does not say it verified is
    // taken not to have, and the credit boundary refuses the
    // stored row. Fail-closed on the argument as well as on the
    // column.
    signatureVerified = false
} = {}) {

    const validation = validateEnvelope(envelope);

    if (!validation.valid) {

        return {
            outcome: INGESTION.INVALID,
            reason: validation.reason
        };

    }

    const {
        provider, externalId, amount, currency, reference,
        network, providerEventId, finalised
    } = validation.event;

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // deposit_intent_id is deliberately ABSENT from this
        // statement and therefore defaults to NULL. It records
        // what the server RESOLVED the reference to, and nothing
        // has been resolved yet - setting it here would claim a
        // beneficiary that no locked transaction has verified.
        const inserted = await client.query(
            `
            INSERT INTO payment_events (
                provider,
                external_id,
                user_id,
                amount,
                currency,
                status,
                reference,
                provider_event_id,
                network,
                finalised,
                signature_verified
            )
            VALUES ($1, $2, NULL, $3, $4, 'RECEIVED', $5,
                    $6, $7, $8, $9)
            RETURNING id, status
            `,
            [
                provider, externalId, amount, currency, reference,
                providerEventId, network, finalised,
                signatureVerified === true
            ]
        );

        await client.query("COMMIT");

        return {
            outcome: INGESTION.ACCEPTED,
            eventId: inserted.rows[0].id,
            status: inserted.rows[0].status
        };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        if (error.code === UNIQUE_VIOLATION &&
            error.constraint === EXTERNAL_IDENTITY_INDEX) {

            // Already recorded. The existing row is read back
            // OUTSIDE the failed transaction and is not modified
            // in any way - no attempt_count, no updated_at, no
            // status change. A redelivery must be inert.
            //
            // ---- WHY THIS USES `client` AND NOT `db` (CP265) ----
            //
            // It read `db.query(...)` until CP265. That asked the
            // POOL for a SECOND connection while this function was
            // still holding the first - the `finally` below does
            // not release it until after this await returns.
            //
            // Every concurrent duplicate therefore held one
            // connection and waited for another. Once N concurrent
            // duplicates reached the pool size, every connection
            // was held by a caller waiting for a connection that
            // could never be freed: a permanent deadlock, not
            // slowness. CP264 reproduced it at max=2/conc=2 and
            // max=5/conc=5 - the threshold is exactly the pool
            // size, so a bigger pool only moves it.
            //
            // The ROLLBACK above already ended the transaction, so
            // this statement runs on an idle connection in its own
            // implicit transaction. Under READ COMMITTED that sees
            // exactly what a separate connection would see - CP265
            // measured both and they return the same id and the
            // same status. The comment above stays true: the read
            // is still OUTSIDE the failed transaction.
            //
            // This costs the duplicate path zero extra
            // connections, which is what makes it safe at any pool
            // size.
            //
            // ---- THE ONE EXCEPTION: A FINAL NOTICE (2026-12-07) ----
            //
            // A provider reports one payment several times as it
            // moves: NOWPayments sends `confirming`, then
            // `finished`, with the same payment id. The first is
            // recorded with finalised = false, and every later one
            // landed here and was dropped as a redelivery - so the
            // row never became final, the credit sweep refused it
            // (NOT_FINALISED) and the deposit was never credited.
            // MoneyIngressProviderDispatchTest R13e is the
            // regression test that found it.
            //
            // So a notice that is FINAL and whose signature THIS
            // request verified promotes the row it duplicates: the
            // row takes the final notice's finality, amount, network
            // and provider event id, and goes back to RECEIVED for
            // the credit sweep. One guarded statement, so it is
            // atomic and waits its turn behind a sweep holding the
            // row. It touches a row only when ALL of these hold:
            //
            //   - the row is not final yet (a final row is never
            //     rewritten: a second `finished` stays inert);
            //   - the row was itself recorded from a verified
            //     notice, for the same reference and currency
            //     (a notice can never re-point a payment at
            //     another deposit);
            //   - the row is still waiting (RECEIVED / FAILED), or
            //     was REJECTED for exactly one reason: not final
            //     yet. A row rejected for any other reason, and a
            //     CREDITED row, are never reopened.
            //
            // No money moves here. The credit is still made later,
            // by the sweep, in its own transaction, after every
            // check in PaymentCreditProcessor - against the locked
            // intent, for the exact amount.
            let promoted = false;

            if (finalised === true && signatureVerified === true) {

                const promotion = await client.query(
                    `
                    UPDATE payment_events
                    SET finalised = TRUE,
                        amount = $3,
                        network = $4,
                        provider_event_id = $5,
                        status = 'RECEIVED',
                        processed_at = NULL,
                        failure_reason = NULL,
                        attempt_count = 0,
                        updated_at = NOW()
                    WHERE provider = $1
                    AND external_id = $2
                    AND finalised = FALSE
                    AND signature_verified = TRUE
                    AND currency = $6
                    AND reference IS NOT DISTINCT FROM $7
                    AND (
                        status = ANY($9::text[])
                        OR (status = $10
                            AND failure_reason = $8)
                    )
                    `,
                    [
                        provider, externalId, amount, network,
                        providerEventId, currency, reference,
                        NOT_FINALISED_REFUSAL,
                        STILL_WAITING, REFUSED
                    ]
                );

                promoted = promotion.rowCount === 1;

            }

            const existing = await client.query(
                `
                SELECT id, status
                FROM payment_events
                WHERE provider = $1 AND external_id = $2
                `,
                [provider, externalId]
            );

            return {
                outcome: INGESTION.DUPLICATE,
                promoted,
                eventId: existing.rows[0]
                    ? existing.rows[0].id
                    : null,
                status: existing.rows[0]
                    ? existing.rows[0].status
                    : null
            };

        }

        throw error;

    } finally {

        client.release();

    }

}


export default ingestPaymentEvent;
