// ============================================================
// NOWPAYMENTS PAYOUT PROVIDER - SKELETON (Step 369)
// ============================================================
//
// The sending counterpart to the deposit adapter, built to the
// PayoutProviderContract shapes (submit / lookup / status) and
// gated by the instant policy in ./policy.js.
//
// ---- WIRED STEP 406, INERT UNTIL EVERY GATE IS SET ----
//   * payments/payoutProvider.js resolveProvider() returns
//     this provider ONLY when NOWPAYMENTS_PAYOUT_ENABLED=true
//     with an explicit NOWPAYMENTS_ENV; otherwise the Null
//     provider. This module re-checks the flag itself.
//   * SUPPORTED_PAYOUT_NETWORKS (live) is Object.freeze([]);
//     sandbox networks come from the sandbox env list only
//     in sandbox mode (config/moneyRails.js).
//   * No credentials configured -> NOT_CONFIGURED, no socket.
//   * `implemented` is true only when flag + allowlist +
//     credentials + a valid policy with a maximum all hold.
//     The API shape below is still claimed, not sandbox-
//     verified; the sandbox run verifies it.
//
// ---- UNVERIFIED PROVIDER FACTS (payout side) ----
// From NOWPayments' published API description (read
// 2026-12-24), NOT from a live call - no live call was made:
//   POST /v1/auth    {email, password} -> {token} (JWT, 5 min)
//   POST /v1/payout  Bearer JWT + x-api-key,
//                    {withdrawals:[{address, currency, amount}]}
//   POST /v1/payout/:batchId/verify {verification_code} (2FA)
//   Statuses: NEW CREATING WAITING PROCESSING FINISHED
//             REJECTED REJECTED_NOT_CHECKED
//   GET  /v1/payout/:id for one payout's status is CLAIMED by
//   third-party SDKs; the response field carrying the on-chain
//   hash (`hash` / `tx_hash`) is likewise unverified. Both are
//   read defensively and fail toward UNKNOWN, never PAID.
//
// ---- AMBIGUITY RULES (from PayoutProviderContract) ----
//   * Create accepted (2xx, readable batch id) -> SUBMITTED.
//     Never PAID: acceptance is not settlement.
//   * Timeout / network error / 5xx / unreadable 2xx ->
//     UNKNOWN. The payout may exist; funds stay locked and a
//     human/lookup resolves it. NEVER auto-resubmit.
//   * Deterministic 4xx refusal -> FAILED.
//   * 401/403/429 (refused at the door) -> UNKNOWN, retryable
//     by a later attempt, not terminal.
//   * lookup(operationId) cannot be answered: NOWPayments
//     documents no lookup by our id, so it returns UNKNOWN
//     with a named code. Recovery uses the stored
//     providerReference + status().
//   * status FINISHED without a tx hash -> UNKNOWN, because
//     the contract requires providerTxId as PAID evidence.
//
// ---- SECRETS ----
// Credentials are read from env at call time, placed only in
// the auth body / headers, and never logged, returned, or
// included in an error or posture. Posture reports presence
// booleans only - no values, prefixes, or lengths.
//
// ---- DESTINATION ----
// The contract request carries destinationId, never an
// address. Resolving it is injected (`resolveDestination`)
// so this skeleton reads no database; the wiring layer must
// resolve from the immutable destination record, server-side.

import {
    PAYOUT_OUTCOME,
    PAYOUT_FAILURE,
    SUPPORTED_PAYOUT_NETWORKS,
    buildPayoutRequest,
    isLiveSubmittable
} from "../../payments/PayoutProviderContract.js";
import { UNITS_PER_USDT } from "../../config/stakes.js";
import {
    authorizePayout,
    readPayoutPolicy
} from "./policy.js";
import { payoutRailEnabled }
    from "../../config/moneyRails.js";

export const PROVIDER_NAME = "NOWPAYMENTS_PAYOUT";

export const PAYOUT_API = Object.freeze({
    BASE_URL: "https://api.nowpayments.io",
    SANDBOX_BASE_URL: "https://api-sandbox.nowpayments.io",
    AUTH_PATH: "/v1/auth",
    PAYOUT_PATH: "/v1/payout",
    API_KEY_HEADER: "x-api-key"
});

export const PAYOUT_PROVIDER_ERROR = Object.freeze({
    NOT_CONFIGURED: "NOWPAYMENTS_PAYOUT_NOT_CONFIGURED",
    DISABLED: "NOWPAYMENTS_PAYOUT_DISABLED",
    NETWORK_UNSUPPORTED: "PAYOUT_NETWORK_UNSUPPORTED",
    POLICY_REFUSED: "PAYOUT_POLICY_REFUSED",
    DESTINATION_UNRESOLVED: "PAYOUT_DESTINATION_UNRESOLVED",
    INVALID_REQUEST: PAYOUT_FAILURE.INVALID_REQUEST,
    LOOKUP_UNSUPPORTED: "PAYOUT_LOOKUP_BY_OPERATION_UNSUPPORTED",
    VERIFY_CODE_INVALID: "PAYOUT_VERIFY_CODE_INVALID",
    BATCH_ID_REQUIRED: "PAYOUT_BATCH_ID_REQUIRED"
});

/**
 * Canonical network -> NOWPayments currency code.
 * Deliberately a local table (not imported from the deposit
 * adapter) so payout work stays disjoint from deposit files.
 * Naming a code activates nothing: the allowlist decides.
 */
export const PAYOUT_CURRENCY_CODES = Object.freeze({
    USDT_TRON: "usdttrc20",
    USDT_ETHEREUM: "usdterc20",
    USDT_BSC: "usdtbsc",
    USDT_POLYGON: "usdtmatic",
    USDT_SOLANA: "usdtsol",
    USDT_ARBITRUM: "usdtarb"
});

export const REQUEST_TIMEOUT_MS = 10_000;

/** Deterministic pre-send refusal. Safe to log `code`. */
export class PayoutRefusalError extends Error {
    constructor(code, detail = null) {
        super(`NOWPayments payout refused: ${code}`);
        this.name = "PayoutRefusalError";
        this.code = code;
        this.detail = detail;
    }
}

const present = (env, name) =>
    typeof env?.[name] === "string" && env[name].trim() !== "";

export function payoutCredentialsPresent(env = process.env) {
    return Object.freeze({
        hasApiKey: present(env, "NOWPAYMENTS_API_KEY"),
        hasPayoutEmail: present(env, "NOWPAYMENTS_PAYOUT_EMAIL"),
        hasPayoutPassword: present(env, "NOWPAYMENTS_PAYOUT_PASSWORD")
    });
}

function baseUrl(env) {
    const value = typeof env?.NOWPAYMENTS_ENV === "string"
        ? env.NOWPAYMENTS_ENV.trim().toLowerCase() : "";
    return value === "sandbox"
        ? PAYOUT_API.SANDBOX_BASE_URL : PAYOUT_API.BASE_URL;
}

/** Integer units -> exact decimal USDT text ("10500000" -> "10.5"). */
export function unitsToDecimalText(units) {
    const whole = Math.trunc(units / UNITS_PER_USDT);
    const fraction = String(units % UNITS_PER_USDT)
        .padStart(String(UNITS_PER_USDT).length - 1, "0")
        .replace(/0+$/, "");
    return fraction === "" ? String(whole) : `${whole}.${fraction}`;
}

/**
 * Presence-only posture. Safe for logs/evidence/responses.
 * `canSubmit` is false while the allowlist is empty or any
 * credential is absent - which is the current posture.
 */
export function describePayoutPosture({
    env = process.env,
    networks = SUPPORTED_PAYOUT_NETWORKS
} = {}) {
    const credentials = payoutCredentialsPresent(env);
    const policy = readPayoutPolicy(env);
    const missing = [];
    if (!credentials.hasApiKey) missing.push("NOWPAYMENTS_API_KEY");
    if (!credentials.hasPayoutEmail) {
        missing.push("NOWPAYMENTS_PAYOUT_EMAIL");
    }
    if (!credentials.hasPayoutPassword) {
        missing.push("NOWPAYMENTS_PAYOUT_PASSWORD");
    }
    const allowlist = Array.isArray(networks) ? networks : [];
    const enabled = payoutRailEnabled(env);
    return Object.freeze({
        provider: PROVIDER_NAME,
        enabled,
        implemented: enabled && missing.length === 0 &&
            allowlist.length > 0 && policy.configValid &&
            policy.maxUnits !== null,
        ...credentials,
        credentialsConfigured: missing.length === 0,
        missing: Object.freeze(missing),
        supportedPayoutNetworks: allowlist.length,
        policy: Object.freeze({
            thresholdUnits: policy.thresholdUnits,
            minUnits: policy.minUnits,
            maxUnits: policy.maxUnits,
            configValid: policy.configValid,
            problems: policy.problems
        }),
        canSubmit: enabled && missing.length === 0 &&
            allowlist.length > 0 &&
            policy.configValid && policy.maxUnits !== null
    });
}

const STATUS_MAP = new Map([
    ["NEW", PAYOUT_OUTCOME.SUBMITTED],
    ["CREATING", PAYOUT_OUTCOME.SUBMITTED],
    ["WAITING", PAYOUT_OUTCOME.SUBMITTED],
    ["PROCESSING", PAYOUT_OUTCOME.SUBMITTED],
    ["FINISHED", PAYOUT_OUTCOME.PAID],
    ["REJECTED", PAYOUT_OUTCOME.FAILED],
    ["REJECTED_NOT_CHECKED", PAYOUT_OUTCOME.FAILED]
]);

/**
 * Build the provider. Every external effect is injected:
 * fetch, env, allowlist, destination resolver, clock.
 * Defaults are the inert production posture.
 */
export function createNowPaymentsPayoutProvider({
    env = process.env,
    fetchImpl = globalThis.fetch,
    networks = SUPPORTED_PAYOUT_NETWORKS,
    resolveDestination = null,
    now = () => new Date().toISOString(),
    timeoutMs = REQUEST_TIMEOUT_MS
} = {}) {

    const allowlist = Array.isArray(networks) ? networks : [];

    function requireEnabled() {
        if (!payoutRailEnabled(env)) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.DISABLED);
        }
    }

    function requireCredentials() {
        const { hasApiKey, hasPayoutEmail, hasPayoutPassword } =
            payoutCredentialsPresent(env);
        if (!hasApiKey || !hasPayoutEmail || !hasPayoutPassword) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.NOT_CONFIGURED);
        }
    }

    async function callApi(path, { method = "GET", token = null, body } = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const headers = {
                "content-type": "application/json",
                [PAYOUT_API.API_KEY_HEADER]: env.NOWPAYMENTS_API_KEY.trim()
            };
            if (token) headers.authorization = `Bearer ${token}`;
            const response = await fetchImpl(baseUrl(env) + path, {
                method,
                headers,
                body: body === undefined ? undefined : JSON.stringify(body),
                signal: controller.signal
            });
            let parsed = null;
            try {
                parsed = await response.json();
            } catch {
                parsed = null;
            }
            return { status: response.status, body: parsed };
        } finally {
            clearTimeout(timer);
        }
    }

    /** JWT for payout calls. Token never leaves this closure. */
    async function authenticate() {
        const { status, body } = await callApi(PAYOUT_API.AUTH_PATH, {
            method: "POST",
            body: {
                email: env.NOWPAYMENTS_PAYOUT_EMAIL.trim(),
                password: env.NOWPAYMENTS_PAYOUT_PASSWORD
            }
        });
        if (status < 200 || status >= 300 ||
            typeof body?.token !== "string" || body.token === "") {
            return null;
        }
        return body.token;
    }

    const unknownSubmission = (operationId) => Object.freeze({
        outcome: PAYOUT_OUTCOME.UNKNOWN,
        operationId,
        provider: PROVIDER_NAME,
        providerReference: null,
        submittedAt: null
    });

    /**
     * submit(request, approval)
     * request: PayoutProviderContract fields (destinationId,
     * never an address). approval: {approverId,
     * approverIsAdmin} server-side facts for above-threshold
     * amounts; requester is request.userId.
     *
     * Throws PayoutRefusalError for deterministic pre-send
     * refusals (allowlist, credentials, policy, destination).
     * Returns a contract submission result otherwise.
     */
    async function submit(input, approval = {}) {

        const built = buildPayoutRequest(input);
        if (!built.valid) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.INVALID_REQUEST, built.reason);
        }
        const request = built.request;

        // Gate 0: the enable flag (Step 406). OFF by default;
        // even injected credentials + allowlist cannot submit
        // while it is unset.
        requireEnabled();

        // Gate 1: the allowlist. Empty today -> always refuses,
        // before credentials are even read.
        if (!isLiveSubmittable(request, allowlist)) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED,
                request.network);
        }

        const currency = PAYOUT_CURRENCY_CODES[request.network];
        if (!currency) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED,
                request.network);
        }

        // Gate 2: instant policy + approval (incl. self-approval
        // ban). Refused here means no socket was opened.
        const authorization = authorizePayout({
            amountUnits: request.amount,
            requesterId: request.userId,
            approverId: approval?.approverId ?? null,
            approverIsAdmin: approval?.approverIsAdmin === true,
            env
        });
        if (!authorization.authorized) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.POLICY_REFUSED,
                authorization.reason);
        }

        // Gate 3: credentials presence.
        requireCredentials();

        // Gate 4: destination resolution (injected, server-side).
        if (typeof resolveDestination !== "function") {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.DESTINATION_UNRESOLVED);
        }
        const destination = await resolveDestination(request.destinationId);
        const address = typeof destination === "string"
            ? destination : destination?.address;
        if (typeof address !== "string" || address.trim() === "") {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.DESTINATION_UNRESOLVED);
        }
        // Step 406: a destination registered for another
        // network must never receive this payout, even if
        // the address string looks plausible.
        const destinationNetwork =
            typeof destination === "object" && destination
                ? destination.network
                : null;
        if (typeof destinationNetwork === "string" &&
            destinationNetwork.trim() !== "" &&
            destinationNetwork.trim().toUpperCase() !==
                request.network) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED,
                "DESTINATION_NETWORK_MISMATCH");
        }

        // From here a request may reach the provider: every
        // failure that is not a deterministic refusal is UNKNOWN.
        let token;
        try {
            token = await authenticate();
        } catch {
            return unknownSubmission(request.operationId);
        }
        if (token === null) {
            // Refused at the door; nothing was submitted.
            return unknownSubmission(request.operationId);
        }

        let result;
        try {
            result = await callApi(PAYOUT_API.PAYOUT_PATH, {
                method: "POST",
                token,
                body: {
                    withdrawals: [{
                        address: address.trim(),
                        currency,
                        // Exact decimal via text; JSON.stringify of
                        // this Number prints the same decimal for
                        // <=6dp values in safe range.
                        amount: Number(unitsToDecimalText(request.amount))
                        // Step504: extra_id omitted, not null.
                    }]
                }
            });
        } catch {
            // Timeout / transport: may have been created.
            return unknownSubmission(request.operationId);
        }

        if (result.status >= 200 && result.status < 300) {
            const batchId = result.body?.id;
            const first = Array.isArray(result.body?.withdrawals)
                ? result.body.withdrawals[0] : null;
            // Step504: reference is the BATCH id - status() and
            // verifyBatch() address /v1/payout/<batchId>.
            const reference = batchId ?? first?.id;
            if (reference === undefined || reference === null ||
                String(reference) === "") {
                // Accepted but unreadable: it may exist.
                return unknownSubmission(request.operationId);
            }
            return Object.freeze({
                outcome: PAYOUT_OUTCOME.SUBMITTED,
                operationId: request.operationId,
                provider: PROVIDER_NAME,
                providerReference: String(reference),
                // Step 406: the batch the 2FA verify call
                // addresses. Stored beside the reference
                // (migration 083), never a credential.
                providerBatchId:
                    batchId === undefined || batchId === null
                        ? null
                        : String(batchId),
                submittedAt: now()
            });
        }

        if (result.status === 400 || result.status === 404 ||
            result.status === 422) {
            return Object.freeze({
                outcome: PAYOUT_OUTCOME.FAILED,
                operationId: request.operationId,
                provider: PROVIDER_NAME,
                providerReference: null,
                submittedAt: null
            });
        }

        // 401/403/429/5xx/anything else: not terminal evidence.
        return unknownSubmission(request.operationId);

    }

    /**
     * lookup(operationId): no provider lookup by our id exists,
     * so this is honestly UNKNOWN - never a fabricated answer.
     */
    async function lookup(operationId) {
        return Object.freeze({
            outcome: PAYOUT_OUTCOME.UNKNOWN,
            operationId,
            providerReference: null,
            providerTxId: null,
            observedAt: now(),
            failureCode: PAYOUT_PROVIDER_ERROR.LOOKUP_UNSUPPORTED
        });
    }

    /** status(providerReference): reconciliation primitive. */
    async function status(providerReference) {

        const observedAt = now();
        const unknown = (failureCode) => Object.freeze({
            outcome: PAYOUT_OUTCOME.UNKNOWN,
            providerReference: String(providerReference ?? ""),
            providerTxId: null,
            observedAt,
            failureCode
        });

        if (typeof providerReference !== "string" ||
            providerReference.trim() === "") {
            return unknown(PAYOUT_FAILURE.INVALID_REQUEST);
        }
        if (!payoutRailEnabled(env)) {
            return unknown(PAYOUT_PROVIDER_ERROR.DISABLED);
        }
        if (allowlist.length === 0) {
            return unknown(PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED);
        }
        try {
            requireCredentials();
        } catch {
            return unknown(PAYOUT_PROVIDER_ERROR.NOT_CONFIGURED);
        }

        let result;
        try {
            const token = await authenticate();
            if (token === null) {
                return unknown(PAYOUT_FAILURE.AUTH_FAILED);
            }
            result = await callApi(
                `${PAYOUT_API.PAYOUT_PATH}/` +
                encodeURIComponent(providerReference.trim()),
                { token });
        } catch {
            return unknown(PAYOUT_FAILURE.TIMEOUT);
        }

        if (result.status < 200 || result.status >= 300 ||
            !result.body || typeof result.body !== "object") {
            return unknown(PAYOUT_FAILURE.UNKNOWN);
        }

        const raw = result.body.withdrawals?.[0] ?? result.body;
        const mapped = STATUS_MAP.get(
            String(raw?.status ?? "").trim().toUpperCase());
        if (!mapped) {
            return unknown(PAYOUT_FAILURE.UNKNOWN);
        }

        const txId = raw?.hash ?? raw?.tx_hash ?? null;
        if (mapped === PAYOUT_OUTCOME.PAID &&
            (typeof txId !== "string" || txId.trim() === "")) {
            // FINISHED with no hash is not PAID evidence.
            return unknown(PAYOUT_FAILURE.UNKNOWN);
        }

        return Object.freeze({
            outcome: mapped,
            providerReference: providerReference.trim(),
            providerTxId: mapped === PAYOUT_OUTCOME.PAID
                ? txId.trim() : null,
            observedAt,
            failureCode: mapped === PAYOUT_OUTCOME.FAILED
                ? PAYOUT_FAILURE.DESTINATION_REJECTED : null
        });

    }

    /**
     * verifyBatch(batchId, code): the provider 2FA step.
     * The code is validated for shape, sent once, and never
     * stored or returned. Skeleton only - who may supply the
     * code (operator, never automation with a stored TOTP
     * secret) is a wiring decision for live approval.
     */
    async function verifyBatch(batchId, verificationCode) {

        if (typeof batchId !== "string" || batchId.trim() === "") {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.BATCH_ID_REQUIRED);
        }
        if (typeof verificationCode !== "string" ||
            !/^\d{6}$/.test(verificationCode.trim())) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.VERIFY_CODE_INVALID);
        }
        requireEnabled();
        if (allowlist.length === 0) {
            throw new PayoutRefusalError(
                PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED);
        }
        requireCredentials();

        let token;
        try {
            token = await authenticate();
        } catch {
            return Object.freeze({ verified: false, outcome: "UNKNOWN" });
        }
        if (token === null) {
            return Object.freeze({ verified: false, outcome: "UNKNOWN" });
        }

        try {
            const result = await callApi(
                `${PAYOUT_API.PAYOUT_PATH}/` +
                encodeURIComponent(batchId.trim()) + "/verify",
                {
                    method: "POST",
                    token,
                    body: { verification_code: verificationCode.trim() }
                });
            if (result.status >= 200 && result.status < 300) {
                return Object.freeze({
                    verified: true, outcome: PAYOUT_OUTCOME.SUBMITTED });
            }
            if (result.status === 400 || result.status === 422) {
                return Object.freeze({
                    verified: false, outcome: PAYOUT_OUTCOME.FAILED });
            }
            return Object.freeze({ verified: false, outcome: "UNKNOWN" });
        } catch {
            return Object.freeze({ verified: false, outcome: "UNKNOWN" });
        }

    }

    return Object.freeze({
        name: PROVIDER_NAME,
        // Step 406: true only when every gate holds (flag,
        // allowlist, credentials, valid policy + maximum).
        // The recovery worker claims nothing while false.
        implemented: describePayoutPosture({
            env, networks: allowlist }).implemented,
        submit,
        lookup,
        status,
        verifyBatch,
        describePosture: () =>
            describePayoutPosture({ env, networks: allowlist })
    });

}

export default createNowPaymentsPayoutProvider;
