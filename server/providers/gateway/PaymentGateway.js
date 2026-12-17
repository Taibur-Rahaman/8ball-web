// ============================================================
// PAYMENT GATEWAY INTERFACE - Wave24-C
// ============================================================
//
// The one shape every topup gateway implements, so swapping the
// demo gateway for NOWPayments later is a config change plus the
// small, named list in the Wave24-C summary - not a rewrite of
// the route, the table, the webhook handler or the ledger credit.
//
//   createTopup({ userId, amountUnits, idempotencyKey })
//       -> { ok, topup } | { ok: false, reason }
//       Opens a topup in status "waiting". Moves NO money.
//
//   getStatus(topup)
//       -> { ok, status } | { ok: false, reason }
//       The provider's current word for one topup.
//
//   verifyWebhook(payload, headers)
//       -> boolean   (throws only on OUR misconfiguration,
//                     e.g. a missing secret - never on theirs)
//
//   parseWebhook(payload)
//       -> { externalId, status, amountUnits|null, orderId }
//          | null    (null = not a shape we can act on)
//
// ---- THE CREDIT RULE, STATED ONCE ----
//
// Only "finished" credits. This reuses the existing NOWPayments
// status disposition (providers/nowpayments/status.js, CP388):
// "confirmed" means the chain confirmed to the PROVIDER, the
// lifecycle continues through "sending", and crediting there
// would credit an intermediate state. The demo gateway therefore
// confirms straight to "finished" - the same final state a real
// NOWPayments payment ends in - and every earlier status
// (waiting/confirming/confirmed/sending) records and waits.
// failed / expired / refunded never credit. Unknown statuses
// hold for review and never credit.

import {
    dispositionFor,
    DISPOSITION
} from "../nowpayments/status.js";

/** Provider names as stored on gateway_topups / the ledger. */
export const GATEWAY_PROVIDER = Object.freeze({
    DEMO: "DEMO",
    NOWPAYMENTS: "NOWPAYMENTS"
});

/** Ledger type per provider. Demo is visibly demo forever. */
export const GATEWAY_LEDGER_TYPE = Object.freeze({
    DEMO: "DEMO_TOPUP",
    NOWPAYMENTS: "DEPOSIT"
});

/** Normalised topup statuses (NOWPayments vocabulary). */
export const TOPUP_STATUS = Object.freeze({
    WAITING: "waiting",
    CONFIRMING: "confirming",
    CONFIRMED: "confirmed",
    SENDING: "sending",
    PARTIALLY_PAID: "partially_paid",
    FINISHED: "finished",
    FAILED: "failed",
    REFUNDED: "refunded",
    EXPIRED: "expired"
});

/** Terminal statuses: no later event may change the outcome. */
export const TERMINAL_STATUSES = Object.freeze([
    TOPUP_STATUS.FINISHED,
    TOPUP_STATUS.FAILED,
    TOPUP_STATUS.REFUNDED,
    TOPUP_STATUS.EXPIRED
]);

/** The single creditable status. See header. */
export function isCreditableStatus(status) {
    return dispositionFor(status) === DISPOSITION.CREDITABLE;
}

export function isTerminalStatus(status) {
    return TERMINAL_STATUSES.includes(
        typeof status === "string"
            ? status.trim().toLowerCase()
            : status);
}

/**
 * Shape-check a gateway implementation. Used by the factory and
 * by tests, so a future gateway that is missing a method fails
 * at wiring time, not at webhook time.
 */
export function assertGatewayShape(gateway) {
    const required = [
        "provider", "createTopup", "getStatus",
        "verifyWebhook", "parseWebhook"
    ];
    const missing = required.filter((key) =>
        key === "provider"
            ? typeof gateway?.provider !== "string" ||
              gateway.provider === ""
            : typeof gateway?.[key] !== "function");
    if (missing.length > 0) {
        throw new TypeError(
            "PaymentGateway implementation is missing: " +
            missing.join(", "));
    }
    return gateway;
}

/**
 * Validate a client-supplied idempotency key. The key is scoped
 * per provider in the database (unique index), so a retried
 * create returns the SAME topup instead of opening a second one.
 */
export function isValidIdempotencyKey(value) {
    return typeof value === "string" &&
        /^[A-Za-z0-9_-]{8,128}$/.test(value.trim());
}
