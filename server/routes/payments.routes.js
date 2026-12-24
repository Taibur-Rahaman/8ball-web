import express from "express";

import { getRawBody } from "../middleware/rawBody.js";
import { verifySignature } from "../payments/signature.js";
import {
    ingestPaymentEvent,
    validateEnvelope,
    INGESTION
} from "../payments/PaymentEventIngestion.js";
import {
    webhookSecret,
    SIGNATURE_HEADER
} from "../config/payments.js";
import { describeDepositPosture } from "../config/deposits.js";

// ---- CP391: THE SECOND RAIL, EXPLICITLY ----
//
// Two named imports, NOT a lookup table. The route asks one
// provider's verifier a direct question; it does not hold a map
// from a provider name to a secret, and it has no generic
// "verifier mode". Those shapes are forbidden on purpose - a
// function whose job is "verify with whatever scheme the caller
// implies" is no longer a security control, and a secret chosen
// by a key the sender influences is worse.
//
// The two schemes are genuinely different and stay visibly
// different: the legacy rail signs the EXACT WIRE BYTES, and
// NOWPayments signs key-sorted re-serialised JSON. Merging them
// into one parameterised verifier would make "what exactly is
// signed" configurable, which is the property this repository
// deliberately refuses.
import {
    IPN_SIGNATURE_HEADER,
    PROVIDER_ID,
    ipnSecret
} from "../providers/nowpayments/config.js";
import {
    nowPaymentsDepositAdapter
} from "../providers/nowpayments/adapter.js";

export function createPaymentsRouter({
    onFinalisedIngest = null
} = {}) {

const router = express.Router();

// ---- CP618: THE LEGACY RAIL CANNOT SPEAK FOR AN ADAPTER RAIL ----
//
// The legacy rail takes its provider name from the body it signs, so
// the route - which knows which verifier accepted the request - has
// to decide which names that rail may not use. A rail with its own
// verifier owns its provider identity; the legacy rail may not
// record events under it, or it could occupy that identity before
// the genuine rail delivers and make the genuine delivery look like
// a duplicate.
//
// The list is built from the imported constant, never a literal, so
// it cannot drift from the identity the adapter writes. Entries are
// compared against the NORMALISED provider that validateEnvelope
// returns (trimmed and upper-cased) - the form that is stored.
// Exact match only: no folding of look-alike characters is defined
// anywhere in this system, and this check does not invent one.
const LEGACY_RESERVED_PROVIDERS = Object.freeze([PROVIDER_ID]);

// ============================================================
// PAYMENT WEBHOOK - THE TRUSTED BOUNDARY
// ============================================================
//
//     raw bytes -> signature -> JSON -> envelope -> RECEIVED row
//
// Every arrow is one-way and ordered. Nothing downstream of a
// step runs if that step refuses.
//
// ---- THIS ROUTE MOVES NO MONEY ITSELF ----
// It imports no wallet module. It cannot update a balance, write
// a ledger row, touch an escrow, or mark an event CREDITED - the
// ingestion service it calls has no code path to any of those.
//
// Step 369: after a FINALISED event is durably recorded, the
// route invokes an optional injected onFinalisedIngest callback
// so the server can attempt the claim/credit immediately instead
// of waiting for the recovery sweep's grace period. The callback
// is supplied by server.js (attemptPaymentEventCredit with
// creditPaymentEvent - the exact claim/processor the reaper
// uses); this file still imports neither, so its closure stays
// money-free. With no callback injected (the default export)
// behaviour is ingest-only, as before. A callback failure never
// fails the webhook: the event is already recorded, the provider
// is acknowledged, and the reaper remains the backstop.
//
// ---- WHY IT IS NOT devOnly ----
// A webhook that only exists in development is not a webhook. The
// gate here is the SECRET, not the environment: with none
// configured the route answers 404 and nothing can be ingested;
// with one configured every request must carry a valid signature
// over the exact raw bytes. See config/payments.js.
//
// ---- WHY THERE IS NO authenticate MIDDLEWARE ----
// A provider has no bearer token and no session. Its identity IS
// the signature, which is why the signature check is not optional
// and why a missing one is refused rather than treated as
// anonymous. Nothing here reads req.userId, and nothing here
// accepts a user id from the body - see validateEnvelope().
//
// ---- WHAT THIS ENDPOINT NEVER SAYS ----
// No response contains the raw body, the signature, the secret,
// or a PostgreSQL error string. A caller learns only whether the
// event was accepted, already known, or refused, and refusals are
// stable codes rather than messages.

/**
 * Statuses, chosen to match the router conventions already in
 * this repository - { success, error: "CODE" } shapes, and the
 * same codes tournament.routes.js uses for the same meanings.
 *
 *   201 the event is now recorded, first time
 *   200 already recorded - idempotent success, NOT an error
 *   400 the envelope is malformed, or its amount or currency
 *       cannot become a payment here
 *   401 signature missing, malformed or wrong
 *   404 ingestion is not configured on this deployment
 *   500 anything else, with the detail kept server-side
 *
 * A duplicate is deliberately 200 rather than 409. A provider
 * redelivering an event it already sent has done nothing wrong,
 * and answering with an error invites it to keep retrying an
 * event that is already safely recorded.
 */

// Mounted at RAW_BODY_PATH in server.js, so this "/" IS
// /api/payments/webhook. Declared relative so the route and the
// raw-body parser can never be pointed at different paths.
router.post("/", async (req, res) => {

    // ---- 1. IS THIS ENDPOINT CONFIGURED AT ALL ----
    //
    // Read per request rather than at module load so a
    // deployment that adds the secret does not need a code
    // change to be reflected, and so tests can exercise both
    // states without re-importing the router.
    const secret = webhookSecret();
    const ipnSigningSecret = ipnSecret();

    // ---- CP391: UNCONFIGURED MEANS NEITHER RAIL ----
    //
    // Still "the secret is the gate, not the environment", and
    // still a 404 that tells a caller nothing. The conjunction
    // changed because there are now two rails: a deployment that
    // has configured EITHER one has configured this endpoint, and
    // the provider's OWN secret is checked again inside its branch
    // below. So a legacy request still gets 404 when the legacy
    // secret is absent, whatever NOWPayments is doing, and vice
    // versa.
    if (secret === null && ipnSigningSecret === null) {

        return res.status(404).json({
            success: false, error: "NOT_FOUND"
        });

    }

    // ---- 1b. CP217: IS A REAL RAIL BEHIND THIS ENDPOINT ----
    //
    // A signing secret alone used to arm the entire
    // ingestion-to-credit path. That is one environment variable
    // between a deployment template and a live money-receiving
    // endpoint with NO provider selected and NO network chosen -
    // and the credit processor downstream would happily turn a
    // signed envelope into balance.
    //
    // ---- WHY IT IS HERE AND NOT DEEPER ----
    //
    // Before the signature check and before ingestion, so a
    // refused deployment writes no payment_events row. A row
    // written now is a row the recovery sweep would later find and
    // try to credit; refusing at the door leaves nothing behind.
    //
    // ---- WHY 404 AND NOT 503 ----
    //
    // Deliberately the SAME answer as an unconfigured endpoint. A
    // caller that has not been told this deployment takes deposits
    // learns nothing about whether a secret is set, which of the
    // prerequisites are missing, or that the path exists at all.
    // The intent route answers 503 with the detail because its
    // caller is an authenticated player of ours; this one's caller
    // is whoever found the URL.
    const posture = describeDepositPosture();

    if (!posture.ingestionAllowed) {

        return res.status(404).json({
            success: false, error: "NOT_FOUND"
        });

    }

    // ---- 2. THE EXACT BYTES ----
    //
    // Captured by rawBody() above express.json(). null means
    // nothing was captured - a body-less request, or a path this
    // middleware is not mounted on. Either way there is nothing
    // to verify, and "cannot verify" is a refusal, never an
    // empty body that might be signed.
    const raw = getRawBody(req);

    if (raw === null) {

        return res.status(400).json({
            success: false, error: "MISSING_BODY"
        });

    }

    // ============================================================
    // 3. PROVIDER DISPATCH - CP391
    // ============================================================
    //
    // This endpoint is the SOLE money ingress for the platform.
    // There is one of it, on one path, behind one raw-body
    // capture, and CP391 keeps it that way: a second rail is a
    // branch INSIDE this boundary, never a second door.
    //
    // ---- THE DISCRIMINATOR IS THE SIGNATURE HEADER ----
    //
    // Not a body field. A body field would mean the SENDER picks
    // which verifier judges it, which is the whole attack: supply
    // a payload claiming to be the rail whose signature you can
    // forge. The header that carries the signature IS the claim
    // about which scheme signed it, so the choice of verifier and
    // the thing being verified arrive together and cannot be
    // played off against each other.
    //
    // Dispatch reads headers and nothing else. It does not parse
    // the body, it does not touch the bytes, and it reaches no
    // verifier until exactly one provider has been established.
    //
    // ---- AMBIGUOUS AND UNKNOWN BOTH REFUSE ----
    //
    // Two signature headers is not two chances to authenticate -
    // it is an attempt to have the request judged by whichever
    // scheme happens to accept it. Zero headers is no claim at
    // all. Neither falls back to a default provider in either
    // direction, because a default here is a free pass to the
    // weaker of the two verifiers.
    const signature = req.get(SIGNATURE_HEADER);
    const ipnSignature = req.get(IPN_SIGNATURE_HEADER);

    const claimsLegacy =
        typeof signature === "string" && signature.trim() !== "";

    const claimsIpn =
        typeof ipnSignature === "string" &&
        ipnSignature.trim() !== "";

    if (claimsLegacy && claimsIpn) {

        return res.status(401).json({
            success: false, error: "PROVIDER_AMBIGUOUS"
        });

    }

    if (!claimsLegacy && !claimsIpn) {

        return res.status(401).json({
            success: false, error: "SIGNATURE_REQUIRED"
        });

    }

    // Set by exactly one branch below, and read ONCE at the
    // single ingestion call. Declared here so there is visibly
    // one verdict and one envelope for the whole request.
    let authentic = false;
    let envelope;

    if (claimsLegacy) {

        // ---- 4. LEGACY RAIL: SIGNATURE BEFORE CONTENT ----
        //
        // Unchanged, deliberately, down to the order of the lines.
        //
        // Deliberately ahead of JSON.parse. Parsing first would mean
        // running a parser over bytes nobody has vouched for, and
        // would make the PARSED form the thing in hand at the moment
        // of the decision - which is how a server ends up verifying
        // something other than what it received.
        if (secret === null) {

            return res.status(404).json({
                success: false, error: "NOT_FOUND"
            });

        }

        try {

            authentic = verifySignature(raw, signature, secret);

        } catch (error) {

            // A missing secret throws, but that was ruled out in
            // step 1; anything reaching here is a configuration
            // fault such as an unsupported digest name.
            //
            // ---- WHY THE LOG NAMES A CODE, NOT THE STEP ----
            // The previous text read "signature verification
            // failed", which logged no VALUE - error.message here can
            // only be one of two strings this repository controls,
            // and WebhookSignatureTest E2 proves neither carries
            // secret material.
            //
            // It still had to go. A log line inside a payment route
            // that names the signature, the secret or the body is one
            // careless edit away from interpolating the thing it
            // names, and the whole point of the J14 scanner is to
            // refuse that shape rather than to audit each instance.
            //
            // Logging the response code instead is also plainly
            // better: the log line and the body the caller received
            // are now the same string, so one grep finds both sides
            // of an incident.
            console.error(
                "[payments] VERIFICATION_UNAVAILABLE:",
                error.message
            );

            return res.status(500).json({
                success: false, error: "VERIFICATION_UNAVAILABLE"
            });

        }

        if (!authentic) {

            return res.status(401).json({
                success: false, error: "INVALID_SIGNATURE"
            });

        }

        // ---- ONLY NOW IS THE BODY READ ----
        try {

            envelope = JSON.parse(raw.toString("utf8"));

        } catch {

            // Authentic but unparseable. That is a payload fault, not
            // an authentication one, and it is reported as such - the
            // sender is who they claim to be and deserves to know
            // what was actually wrong.
            return res.status(400).json({
                success: false, error: "MALFORMED_JSON"
            });

        }

        // ---- CP618: A SIGNED BODY MAY NOT NAME AN ADAPTER RAIL ----
        //
        // Reached only after the signature verified and the body
        // parsed, so authentication always comes first and a request
        // that is unsigned or wrongly signed never learns which names
        // are reserved.
        //
        // validateEnvelope is the same pure function ingestion runs,
        // so the provider compared here is the provider that would be
        // stored. An envelope that is invalid for any OTHER reason is
        // not answered here: it falls through and ingestion refuses it
        // with its own named reason, exactly as before. An invalid
        // envelope is never stored, so it cannot occupy an identity.
        //
        // The answer names no provider and carries no event id, no
        // duplicate flag and no stored status: it returns before
        // ingestion, so nothing about an existing row is read.
        const claimed = validateEnvelope(envelope);

        if (claimed.valid &&
            LEGACY_RESERVED_PROVIDERS.includes(claimed.event.provider)) {

            return res.status(400).json({
                success: false, error: "RESERVED_PROVIDER"
            });

        }

    } else {

        // ========================================================
        // 4b. NOWPAYMENTS RAIL - CP391
        // ========================================================
        //
        // ---- WHY THIS BRANCH PARSES NOTHING ITSELF ----
        //
        // NOWPayments signs key-SORTED, RE-SERIALISED JSON, so
        // reproducing its signed message REQUIRES parsing the
        // body. That is the provider's design, not a shortcut -
        // CP184 and CP388 agree on the scheme - and it is the
        // exact opposite of the legacy rail's raw-byte guarantee.
        //
        // So the parsing lives inside the provider module, where
        // it is isolated, and this route never holds a parsed
        // NOWPayments object at all. Both calls below take the
        // SAME immutable raw Buffer that arrived on the wire:
        // the bytes are never replaced by a re-serialisation, and
        // there is no parsed form sitting between verification
        // and mapping that could be substituted for it.
        //
        // That also keeps the legacy guarantee legible above: the
        // only JSON.parse in this file belongs to the rail whose
        // signature covers the exact bytes it parses.
        if (ipnSigningSecret === null) {

            return res.status(404).json({
                success: false, error: "NOT_FOUND"
            });

        }

        try {

            authentic = nowPaymentsDepositAdapter
                .verify(raw, req.headers);

        } catch (error) {

            // A missing secret throws rather than returning
            // false, so a deployment with the variable unset is
            // a configuration fault and not a silent flood of
            // rejected genuine deliveries. Ruled out directly
            // above, so anything here is a digest or runtime
            // fault - reported as a code, never a value.
            console.error(
                "[payments] VERIFICATION_UNAVAILABLE:",
                error.message
            );

            return res.status(500).json({
                success: false, error: "VERIFICATION_UNAVAILABLE"
            });

        }

        if (!authentic) {

            return res.status(401).json({
                success: false, error: "INVALID_SIGNATURE"
            });

        }

        // ---- THE PROVIDER-NEUTRAL ENVELOPE ----
        //
        // The adapter translates. NOT ONE NOWPayments field name
        // travels past this line: `payment_id` becomes
        // `externalId`, `actually_paid` becomes an integer
        // `amount` in minor units read from the raw literal, and
        // `order_id` - OUR identifier, minted when the deposit
        // intent was opened - becomes `reference`.
        //
        // Nothing in the IPN selects a beneficiary. Not a user
        // id, not an email, not metadata. The reference is
        // RECORDED here and RESOLVED later under a row lock, for
        // the reason validateEnvelope states: a check made here
        // is one whose answer could change before the money
        // moved.
        const mapped = nowPaymentsDepositAdapter.toEnvelope(raw);

        if (!mapped.valid) {

            return res.status(400).json({
                success: false, error: mapped.reason
            });

        }

        envelope = mapped.envelope;

    }

    // ---- 5. RECORD IT ----
    try {

        // ---- CP218: THE ROUTE ATTESTS THE VERIFICATION ----
        //
        // `authentic` is this route's own variable, set only by
        // verifySignature over the raw bytes a few lines above and
        // already proved true by the guard that returns 401. It is
        // passed as an ARGUMENT so the fact is recorded on the
        // event row and can be re-read at the credit boundary,
        // long after this request is gone.
        //
        // Deliberately not read from `envelope`: a sender must not
        // be able to assert that its own message was authentic.
        const result = await ingestPaymentEvent(envelope, {
            signatureVerified: authentic === true
        });

        if (result.outcome === INGESTION.INVALID) {

            return res.status(400).json({
                success: false, error: result.reason
            });

        }

        // ---- 6. INLINE CREDIT ATTEMPT (Step 369) ----
        //
        // Only a finalised notice triggers it: a pending status
        // must never reach the credit processor from here. It
        // runs for a fresh ingest AND for a duplicate finalised
        // redelivery (including one that just promoted a
        // not-final row), because redelivery after a crash
        // between ingest and credit is exactly the retry the
        // claim is built to absorb - terminal or locked rows
        // are a claimed=false no-op inside the attempt.
        //
        // Best-effort by design: the event is durably recorded
        // before this runs, so a throw here is logged and the
        // provider is still acknowledged; the recovery reaper
        // retries the same claim later.
        let status = result.status;
        let creditOutcome = null;

        if (envelope.finalised === true &&
            result.eventId &&
            typeof onFinalisedIngest === "function") {

            try {

                const attempt = await onFinalisedIngest(result);

                creditOutcome =
                    attempt && typeof attempt.outcome === "string"
                        ? attempt.outcome
                        : null;

                status = {
                    CREDIT: "CREDITED",
                    REJECT: "REJECTED",
                    FAIL: "FAILED"
                }[creditOutcome] ?? status;

            } catch (error) {

                console.error(
                    "[payments] inline credit attempt failed; " +
                    "recovery sweep will retry:",
                    error.message);

            }

        }

        const credit = creditOutcome === null
            ? {}
            : { creditOutcome };

        if (result.outcome === INGESTION.DUPLICATE) {

            return res.status(200).json({
                success: true,
                duplicate: true,
                eventId: result.eventId,
                status,
                ...credit
            });

        }

        return res.status(201).json({
            success: true,
            duplicate: false,
            eventId: result.eventId,
            status,
            ...credit
        });

    } catch (error) {

        // The PostgreSQL error stays server-side. A client that
        // could read it would learn the schema.
        console.error(
            "[payments] ingestion failed:", error.message);

        return res.status(500).json({
            success: false, error: "INGESTION_FAILED"
        });

    }

});

return router;

}


export default createPaymentsRouter();
