// ============================================================
// NOWPAYMENTS PAYOUT SKELETON + INSTANT POLICY (Step 369)
// ============================================================
//
// Mocked fetch only - no live call, no real credential. Fake
// credential strings below are fixtures; the suite asserts
// they never appear in a posture or result.
//
// Proves: empty allowlist refuses with zero fetch even when
// credentials exist; no credentials refuses; policy min/max/
// threshold boundaries and fail-closed env handling; admin
// approval above threshold; self-approval ban; happy-path
// auth->payout shape; ambiguity -> UNKNOWN (never FAILED,
// never PAID on acceptance); status mapping incl. FINISHED
// without hash -> UNKNOWN; lookup honesty; 2FA verify gates.
//
// Run: node server/tests/NowPaymentsPayoutSkeletonTest.js

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

console.log("\nNOWPAYMENTS PAYOUT SKELETON\n");

const {
    PAYOUT_POLICY_DECISION,
    PAYOUT_POLICY_REASON,
    parseUsdtToUnits,
    readPayoutPolicy,
    evaluatePayoutPolicy,
    authorizePayout,
    PAYOUT_PROVIDER_ERROR,
    PayoutRefusalError,
    unitsToDecimalText,
    describePayoutPosture,
    createNowPaymentsPayoutProvider
} = await import("../providers/nowpayments-payout/index.js");

const {
    SUPPORTED_PAYOUT_NETWORKS,
    PAYOUT_OUTCOME,
    validateSubmissionResult,
    validateLookupResult,
    validateStatusResult,
    implementsContract
} = await import("../payments/PayoutProviderContract.js");

const OP = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const DEST = "44444444-4444-4444-8444-444444444444";
const FIXTURE_ADDRESS = "T" + "A".repeat(33);

// Step 406: the provider now also requires the enable flag
// + explicit mode. Fixture values only; fetch is mocked and
// no socket ever opens. Live mode here only pins the base
// URL shape the mocked handler asserts.
const ENV = Object.freeze({
    NOWPAYMENTS_PAYOUT_ENABLED: "true",
    NOWPAYMENTS_ENV: "live",
    NOWPAYMENTS_API_KEY: "fixture-api-key-not-real",
    NOWPAYMENTS_PAYOUT_EMAIL: "fixture@example.invalid",
    NOWPAYMENTS_PAYOUT_PASSWORD: "fixture-password-not-real",
    NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT: "50",
    NOWPAYMENTS_PAYOUT_MIN_USDT: "10",
    NOWPAYMENTS_PAYOUT_MAX_USDT: "1000"
});

const request = (amount) => ({
    operationId: OP,
    userId: USER,
    amount,
    currency: "USDT",
    destinationId: DEST,
    network: "USDT_TRON",
    asset: "USDT"
});

/** Recording mock fetch; handler(url, options) -> {status, body} | throw */
function mockFetch(handler) {
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
        calls.push({ url, options });
        const result = await handler(url, options, calls.length);
        return {
            status: result.status,
            json: async () => result.body
        };
    };
    return { calls, fetchImpl };
}

const happyHandler = (url) => {
    if (url.endsWith("/v1/auth")) {
        return { status: 200, body: { token: "fixture-jwt" } };
    }
    return {
        status: 200,
        body: {
            id: "batch-1",
            withdrawals: [{ id: "wd-1", status: "WAITING" }]
        }
    };
};

const makeProvider = (overrides = {}) =>
    createNowPaymentsPayoutProvider({
        env: ENV,
        networks: ["USDT_TRON"],
        resolveDestination: async () => ({ address: FIXTURE_ADDRESS }),
        now: () => "2026-12-24T00:00:00.000Z",
        ...overrides
    });

async function refusalCode(promise) {
    try {
        await promise;
        return null;
    } catch (error) {
        return error instanceof PayoutRefusalError
            ? `${error.code}:${error.detail ?? ""}` : `OTHER:${error}`;
    }
}

// ============================================================
section("A. posture: inert by default");

check("A1 payout allowlist is still empty",
    Array.isArray(SUPPORTED_PAYOUT_NETWORKS) &&
    SUPPORTED_PAYOUT_NETWORKS.length === 0);

const barePosture = describePayoutPosture({ env: {} });
check("A2 no env -> cannot submit, all credentials missing",
    barePosture.canSubmit === false &&
    barePosture.credentialsConfigured === false &&
    barePosture.missing.length === 3 &&
    barePosture.supportedPayoutNetworks === 0 &&
    barePosture.implemented === false);

const fullPosture = describePayoutPosture({
    env: ENV, networks: ["USDT_TRON"] });
check("A3 fixture env + injected allowlist -> canSubmit shape",
    fullPosture.canSubmit === true &&
    fullPosture.policy.thresholdUnits === 50_000_000 &&
    fullPosture.policy.minUnits === 10_000_000 &&
    fullPosture.policy.maxUnits === 1_000_000_000);

check("A4 posture leaks no credential value",
    !JSON.stringify(fullPosture).includes(ENV.NOWPAYMENTS_API_KEY) &&
    !JSON.stringify(fullPosture).includes(ENV.NOWPAYMENTS_PAYOUT_PASSWORD));

// ============================================================
section("B. policy: parsing, boundaries, fail-closed env");

check("B1 decimal text parses exactly, no float",
    parseUsdtToUnits("10") === 10_000_000 &&
    parseUsdtToUnits("10.5") === 10_500_000 &&
    parseUsdtToUnits("0.000001") === 1 &&
    parseUsdtToUnits(" 50 ") === 50_000_000);

check("B2 unparseable / excess precision refused",
    parseUsdtToUnits("1.0000001") === null &&
    parseUsdtToUnits("-5") === null &&
    parseUsdtToUnits("1e3") === null &&
    parseUsdtToUnits("1,000") === null &&
    parseUsdtToUnits("") === null &&
    parseUsdtToUnits(10) === null);

check("B3 at threshold is instant, above needs approval",
    evaluatePayoutPolicy(50_000_000, ENV).decision ===
        PAYOUT_POLICY_DECISION.INSTANT &&
    evaluatePayoutPolicy(50_000_001, ENV).decision ===
        PAYOUT_POLICY_DECISION.ADMIN_APPROVAL_REQUIRED);

check("B4 min/max enforced server-side at exact boundaries",
    evaluatePayoutPolicy(9_999_999, ENV).reason ===
        PAYOUT_POLICY_REASON.BELOW_MINIMUM &&
    evaluatePayoutPolicy(10_000_000, ENV).decision ===
        PAYOUT_POLICY_DECISION.INSTANT &&
    evaluatePayoutPolicy(1_000_000_000, ENV).decision ===
        PAYOUT_POLICY_DECISION.ADMIN_APPROVAL_REQUIRED &&
    evaluatePayoutPolicy(1_000_000_001, ENV).reason ===
        PAYOUT_POLICY_REASON.ABOVE_MAXIMUM);

check("B5 invalid amounts rejected",
    evaluatePayoutPolicy(0, ENV).reason ===
        PAYOUT_POLICY_REASON.INVALID_AMOUNT &&
    evaluatePayoutPolicy(10.5, ENV).reason ===
        PAYOUT_POLICY_REASON.INVALID_AMOUNT &&
    evaluatePayoutPolicy("10000000", ENV).reason ===
        PAYOUT_POLICY_REASON.INVALID_AMOUNT);

const noThreshold = { ...ENV };
delete noThreshold.NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT;
check("B6 threshold unset -> nothing instant",
    evaluatePayoutPolicy(10_000_000, noThreshold).decision ===
        PAYOUT_POLICY_DECISION.ADMIN_APPROVAL_REQUIRED);

check("B7 threshold garbage -> instant disabled, problem named",
    readPayoutPolicy({
        ...ENV, NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT: "soon"
    }).thresholdUnits === 0 &&
    readPayoutPolicy({
        ...ENV, NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT: "soon"
    }).problems.includes("THRESHOLD_INVALID_INSTANT_DISABLED"));

const noMax = { ...ENV };
delete noMax.NOWPAYMENTS_PAYOUT_MAX_USDT;
check("B8 max unset -> nothing submittable (fail closed)",
    evaluatePayoutPolicy(10_000_000, noMax).reason ===
        PAYOUT_POLICY_REASON.MAX_NOT_CONFIGURED);

check("B9 incoherent config refuses everything",
    evaluatePayoutPolicy(10_000_000, {
        ...ENV, NOWPAYMENTS_PAYOUT_MIN_USDT: "2000"
    }).reason === PAYOUT_POLICY_REASON.CONFIG_INVALID &&
    evaluatePayoutPolicy(10_000_000, {
        ...ENV, NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT: "2000"
    }).reason === PAYOUT_POLICY_REASON.CONFIG_INVALID);

check("B10 units -> decimal text exact",
    unitsToDecimalText(10_500_000) === "10.5" &&
    unitsToDecimalText(10_000_000) === "10" &&
    unitsToDecimalText(1) === "0.000001");

// ============================================================
section("C. approval: admin above threshold, self-approval ban");

check("C1 instant needs no approver",
    authorizePayout({
        amountUnits: 10_000_000, requesterId: USER, env: ENV
    }).authorized === true);

check("C2 above threshold without approver denied",
    authorizePayout({
        amountUnits: 100_000_000, requesterId: USER, env: ENV
    }).reason === PAYOUT_POLICY_REASON.APPROVER_REQUIRED);

check("C3 above threshold with distinct admin authorized",
    authorizePayout({
        amountUnits: 100_000_000, requesterId: USER,
        approverId: ADMIN, approverIsAdmin: true, env: ENV
    }).authorized === true);

check("C4 self-approval banned even for an admin requester",
    authorizePayout({
        amountUnits: 100_000_000, requesterId: USER,
        approverId: USER, approverIsAdmin: true, env: ENV
    }).reason === PAYOUT_POLICY_REASON.SELF_APPROVAL_FORBIDDEN);

check("C5 non-admin approver denied",
    authorizePayout({
        amountUnits: 100_000_000, requesterId: USER,
        approverId: ADMIN, approverIsAdmin: false, env: ENV
    }).reason === PAYOUT_POLICY_REASON.APPROVER_NOT_ADMIN);

// ============================================================
section("D. submit gates: zero fetch while closed");

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl, networks: [] });
    const code = await refusalCode(provider.submit(request(10_000_000)));
    check("D1 empty allowlist refuses, zero fetch (creds present)",
        code.startsWith(PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED) &&
        calls.length === 0, String(code));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl, env: {
        NOWPAYMENTS_PAYOUT_ENABLED: "true",
        NOWPAYMENTS_ENV: "live",
        NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT: "50",
        NOWPAYMENTS_PAYOUT_MAX_USDT: "1000"
    } });
    const code = await refusalCode(provider.submit(request(10_000_000)));
    check("D2 no credentials refuses, zero fetch",
        code.startsWith(PAYOUT_PROVIDER_ERROR.NOT_CONFIGURED) &&
        calls.length === 0, String(code));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    const code = await refusalCode(provider.submit(request(5_000_000)));
    check("D3 below minimum refuses, zero fetch",
        code.includes(PAYOUT_POLICY_REASON.BELOW_MINIMUM) &&
        calls.length === 0, String(code));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    const code = await refusalCode(provider.submit(request(100_000_000)));
    check("D4 above threshold, no approval: refuses, zero fetch",
        code.includes(PAYOUT_POLICY_REASON.APPROVER_REQUIRED) &&
        calls.length === 0, String(code));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    const code = await refusalCode(provider.submit(
        request(100_000_000),
        { approverId: USER, approverIsAdmin: true }));
    check("D5 self-approval at submit: refuses, zero fetch",
        code.includes(PAYOUT_POLICY_REASON.SELF_APPROVAL_FORBIDDEN) &&
        calls.length === 0, String(code));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({
        fetchImpl, resolveDestination: async () => null });
    const code = await refusalCode(provider.submit(request(10_000_000)));
    check("D6 unresolved destination refuses, zero fetch",
        code.startsWith(PAYOUT_PROVIDER_ERROR.DESTINATION_UNRESOLVED) &&
        calls.length === 0, String(code));
}

{
    // Step 406: flag OFF refuses even with credentials +
    // injected allowlist, zero fetch.
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({
        fetchImpl,
        env: { ...ENV, NOWPAYMENTS_PAYOUT_ENABLED: "" }
    });
    const code = await refusalCode(
        provider.submit(request(10_000_000)));
    check("D7 enable flag OFF refuses, zero fetch",
        code.startsWith(PAYOUT_PROVIDER_ERROR.DISABLED) &&
        calls.length === 0 &&
        provider.implemented === false, String(code));
}

// ============================================================
section("E. submit happy path (mocked fetch)");

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    check("E0 provider presents the contract shape; implemented only with every gate set",
        implementsContract(provider) && provider.implemented === true);

    const result = await provider.submit(request(10_500_000));
    check("E1 accepted -> SUBMITTED (never PAID), contract-valid",
        result.outcome === PAYOUT_OUTCOME.SUBMITTED &&
        result.providerReference === "batch-1" && // Step504 batch id
        validateSubmissionResult(result) === true);

    check("E2 auth then payout, correct endpoints",
        calls.length === 2 &&
        calls[0].url === "https://api.nowpayments.io/v1/auth" &&
        calls[1].url === "https://api.nowpayments.io/v1/payout");

    const payoutBody = JSON.parse(calls[1].options.body);
    check("E3 payout body: address, currency code, exact amount",
        payoutBody.withdrawals.length === 1 &&
        payoutBody.withdrawals[0].address === FIXTURE_ADDRESS &&
        payoutBody.withdrawals[0].currency === "usdttrc20" &&
        payoutBody.withdrawals[0].amount === 10.5 &&
        calls[1].options.body.includes('"amount":10.5'));

    check("E4 headers carry api key + bearer JWT",
        calls[1].options.headers["x-api-key"] ===
            ENV.NOWPAYMENTS_API_KEY &&
        calls[1].options.headers.authorization === "Bearer fixture-jwt");

    check("E5 result leaks no credential",
        !JSON.stringify(result).includes(ENV.NOWPAYMENTS_API_KEY) &&
        !JSON.stringify(result).includes(ENV.NOWPAYMENTS_PAYOUT_PASSWORD));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    const result = await provider.submit(
        request(100_000_000),
        { approverId: ADMIN, approverIsAdmin: true });
    check("E6 above threshold with admin approval proceeds",
        result.outcome === PAYOUT_OUTCOME.SUBMITTED && calls.length === 2);
}

// ============================================================
section("F. ambiguity: UNKNOWN, never fabricated terminal");

const outcomeWith = async (handler) => {
    const { fetchImpl } = mockFetch(handler);
    const provider = makeProvider({ fetchImpl });
    return provider.submit(request(10_000_000));
};

check("F1 transport throw on payout -> UNKNOWN",
    (await outcomeWith((url) => {
        if (url.endsWith("/v1/auth")) {
            return { status: 200, body: { token: "fixture-jwt" } };
        }
        throw new Error("socket hang up");
    })).outcome === PAYOUT_OUTCOME.UNKNOWN);

check("F2 500 on payout -> UNKNOWN",
    (await outcomeWith((url) => url.endsWith("/v1/auth")
        ? { status: 200, body: { token: "fixture-jwt" } }
        : { status: 500, body: { message: "boom" } }
    )).outcome === PAYOUT_OUTCOME.UNKNOWN);

check("F3 unreadable 2xx -> UNKNOWN (may exist)",
    (await outcomeWith((url) => url.endsWith("/v1/auth")
        ? { status: 200, body: { token: "fixture-jwt" } }
        : { status: 200, body: { unexpected: true } }
    )).outcome === PAYOUT_OUTCOME.UNKNOWN);

check("F4 deterministic 400 -> FAILED",
    (await outcomeWith((url) => url.endsWith("/v1/auth")
        ? { status: 200, body: { token: "fixture-jwt" } }
        : { status: 400, body: { message: "bad address" } }
    )).outcome === PAYOUT_OUTCOME.FAILED);

check("F5 auth refused -> UNKNOWN, payout never attempted", await (async () => {
    const { calls, fetchImpl } = mockFetch(() =>
        ({ status: 401, body: { message: "no" } }));
    const provider = makeProvider({ fetchImpl });
    const result = await provider.submit(request(10_000_000));
    return result.outcome === PAYOUT_OUTCOME.UNKNOWN &&
        calls.length === 1;
})());

// ============================================================
section("G. lookup / status / verify");

{
    const { fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    const result = await provider.lookup(OP);
    check("G1 lookup by operation id is honestly UNKNOWN",
        result.outcome === PAYOUT_OUTCOME.UNKNOWN &&
        result.failureCode ===
            PAYOUT_PROVIDER_ERROR.LOOKUP_UNSUPPORTED &&
        validateLookupResult(result) === true);
}

const statusWith = async (body, statusCode = 200) => {
    const { fetchImpl } = mockFetch((url) => url.endsWith("/v1/auth")
        ? { status: 200, body: { token: "fixture-jwt" } }
        : { status: statusCode, body });
    return makeProvider({ fetchImpl }).status("wd-1");
};

check("G2 PROCESSING -> SUBMITTED",
    (await statusWith({ status: "PROCESSING" })).outcome ===
        PAYOUT_OUTCOME.SUBMITTED);

{
    const paid = await statusWith(
        { status: "FINISHED", hash: "fixture-tx-hash" });
    check("G3 FINISHED + hash -> PAID, contract-valid",
        paid.outcome === PAYOUT_OUTCOME.PAID &&
        paid.providerTxId === "fixture-tx-hash" &&
        validateStatusResult(paid) === true);
}

check("G4 FINISHED without hash -> UNKNOWN (no PAID evidence)",
    (await statusWith({ status: "FINISHED" })).outcome ===
        PAYOUT_OUTCOME.UNKNOWN);

check("G5 REJECTED -> FAILED; garbage status -> UNKNOWN",
    (await statusWith({ status: "REJECTED" })).outcome ===
        PAYOUT_OUTCOME.FAILED &&
    (await statusWith({ status: "SOMETHING_NEW" })).outcome ===
        PAYOUT_OUTCOME.UNKNOWN);

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl, networks: [] });
    const result = await provider.status("wd-1");
    check("G6 status behind empty allowlist: UNKNOWN, zero fetch",
        result.outcome === PAYOUT_OUTCOME.UNKNOWN && calls.length === 0);
}

{
    const { calls, fetchImpl } = mockFetch((url) => url.endsWith("/v1/auth")
        ? { status: 200, body: { token: "fixture-jwt" } }
        : { status: 200, body: { verified: true } });
    const provider = makeProvider({ fetchImpl });
    const result = await provider.verifyBatch("batch-1", "123456");
    check("G7 verifyBatch happy path hits verify endpoint once",
        result.verified === true && calls.length === 2 &&
        calls[1].url ===
            "https://api.nowpayments.io/v1/payout/batch-1/verify" &&
        JSON.parse(calls[1].options.body).verification_code === "123456");
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl });
    const code = await refusalCode(provider.verifyBatch("batch-1", "12ab"));
    check("G8 malformed 2FA code refused, zero fetch",
        code.startsWith(PAYOUT_PROVIDER_ERROR.VERIFY_CODE_INVALID) &&
        calls.length === 0, String(code));
}

{
    const { calls, fetchImpl } = mockFetch(happyHandler);
    const provider = makeProvider({ fetchImpl, networks: [] });
    const code = await refusalCode(provider.verifyBatch("batch-1", "123456"));
    check("G9 verify behind empty allowlist refused, zero fetch",
        code.startsWith(PAYOUT_PROVIDER_ERROR.NETWORK_UNSUPPORTED) &&
        calls.length === 0, String(code));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
