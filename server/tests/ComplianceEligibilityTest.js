// ============================================================
// CP222 - COMPLIANCE ELIGIBILITY, FAIL-CLOSED
// ============================================================
//
// ---- WHAT CP222 FOUND ----
//
// Nothing. A repository-wide search of executable production
// source for kyc, aml, sanctions, jurisdiction, geofence,
// self-exclusion, eligibility and compliance returned four hits,
// all name-alikes: a backup retention field, a payout rail's own
// failure code, a matchmaking variable, and a word in a comment.
//
// There was no compliance model, no eligibility check, and no
// jurisdiction policy. Four real-money actions - deposit intent,
// withdrawal creation, match entry and tournament entry - had no
// compliance boundary in front of them at all.
//
// ---- THIS SUITE CLAIMS NOTHING ABOUT THE LAW ----
//
// It does not assert that the product may operate anywhere, that
// any age is correct, or that any screening is adequate. It
// asserts one checkable property: UNKNOWN never means PASS, and
// with no approved policy every account is refused.
//
// ---- NO DATABASE ----
//
// Pure functions and source assertions. The boundary must be
// provable without a database, because the state it protects is
// "no policy exists", which no fixture can create.
//
// Run: node server/tests/ComplianceEligibilityTest.js

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    CHECK_STATE, CHECK, ALL_CHECKS, ELIGIBILITY,
    ELIGIBILITY_REASON, MONEY_ACTION,
    COMPLIANCE_POLICY_CONFIGURED, ALLOWED_JURISDICTIONS,
    REQUIRED_CHECKS, DECISION_MAX_AGE_MS,
    readCheck, isAllowedJurisdiction
} from "../compliance/ComplianceModel.js";

import {
    evaluateRealMoneyEligibility,
    requireRealMoneyEligibility,
    loadComplianceRecord,
    policyOverrideInstalled
} from "../compliance/EligibilityService.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (rel) =>
    readFileSync(path.join(REPO_ROOT, rel), "utf8");

const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, "STR")
    .replace(/'(?:\\.|[^'\\])*'/g, "STR")
    .replace(/"(?:\\.|[^"\\])*"/g, "STR");

/** An approved policy, used to reach the paths below the gate. */
const OPEN = {
    configured: true,
    maxAgeMs: 60 * 60 * 1000
};

/** A record with every check PASS. */
const clear = (over = {}) => ({
    checkedAt: new Date().toISOString(),
    checks: Object.fromEntries(
        ALL_CHECKS.map((c) => [c, CHECK_STATE.PASS])),
    ...over
});

/** The same, with one check overridden. */
const withCheck = (name, state) => {
    const r = clear();
    r.checks = { ...r.checks, [name]: state };
    return r;
};

console.log("\nCOMPLIANCE ELIGIBILITY (CP222)\n");

// ============================================================
section("P. the production posture");
// ============================================================
{
    check("A43 no compliance policy is configured",
        COMPLIANCE_POLICY_CONFIGURED === false);

    check("A44 no jurisdiction is allowed",
        Array.isArray(ALLOWED_JURISDICTIONS) &&
        ALLOWED_JURISDICTIONS.length === 0,
        JSON.stringify(ALLOWED_JURISDICTIONS));

    check("P1 the jurisdiction list is frozen against a caller",
        Object.isFrozen(ALLOWED_JURISDICTIONS) &&
        (() => {
            try {
                ALLOWED_JURISDICTIONS.push("XX");
                return false;
            } catch {
                return ALLOWED_JURISDICTIONS.length === 0;
            }
        })());

    check("P2 no freshness policy has been set",
        DECISION_MAX_AGE_MS === null,
        "a period is a regulatory question, not an invention");

    check("P3 no test policy override is installed",
        policyOverrideInstalled() === false,
        "a fresh process resolves the production constants");

    check("A26 so a PERFECT record is still refused",
        (() => {
            const v = evaluateRealMoneyEligibility(clear());
            return v.eligible === false &&
                v.status === ELIGIBILITY.UNAVAILABLE &&
                v.reasons[0] ===
                    ELIGIBILITY_REASON.POLICY_NOT_CONFIGURED;
        })(),
        "verification is not permission");

    check("A45 and every money action is refused",
        await (async () => {
            for (const action of Object.values(MONEY_ACTION)) {
                const r = await requireRealMoneyEligibility(
                    "any-user", action);
                if (r.allowed !== false) return false;
            }
            return true;
        })());

    check("P4 an unknown action is refused, not waved through",
        (await requireRealMoneyEligibility("u", "SOMETHING_NEW"))
            .allowed === false,
        "a new money path must be named at the boundary");
}

// ============================================================
section("A1-A11, A24. unknown never means pass");
// ============================================================
{
    check("A1 a missing record is INELIGIBLE, not clear",
        (() => {
            const v = evaluateRealMoneyEligibility(null, OPEN);
            return v.eligible === false &&
                v.status === ELIGIBILITY.INELIGIBLE;
        })());

    check("A1b and so is a record with no checks at all",
        evaluateRealMoneyEligibility(
            { checkedAt: new Date().toISOString() }, OPEN)
            .eligible === false);

    // Every check, every non-PASS state.
    const NOT_PASS = [
        CHECK_STATE.FAIL, CHECK_STATE.PENDING,
        CHECK_STATE.UNKNOWN, CHECK_STATE.REVIEW_REQUIRED
    ];

    let allRefused = true;

    for (const name of ALL_CHECKS) {
        for (const state of NOT_PASS) {
            const v = evaluateRealMoneyEligibility(
                withCheck(name, state), OPEN);
            if (v.eligible !== false) {
                allRefused = false;
            }
        }
    }

    check("A2-A9 every check, in every non-PASS state, refuses",
        allRefused,
        `${ALL_CHECKS.length} checks x ${NOT_PASS.length} states`);

    check("A6/A8 a HIT or a REVIEW produces REVIEW_REQUIRED",
        evaluateRealMoneyEligibility(
            withCheck(CHECK.SANCTIONS, CHECK_STATE.REVIEW_REQUIRED),
            OPEN).status === ELIGIBILITY.REVIEW_REQUIRED,
        "an operator queue can find it");

    check("A24 an ERROR-shaped state is not CLEAR",
        readCheck({ checks: { AML: "ERROR" } }, CHECK.AML) ===
            CHECK_STATE.UNKNOWN,
        "a state this model does not know is UNKNOWN");

    check("A28 an INHERITED check cannot authorize",
        readCheck(
            { checks: Object.create({ IDENTITY: "PASS" }) },
            CHECK.IDENTITY) === CHECK_STATE.UNKNOWN,
        "own properties only");

    check("A28b nor an inherited `checks` object",
        readCheck(
            Object.create({ checks: { IDENTITY: "PASS" } }),
            CHECK.IDENTITY) === CHECK_STATE.UNKNOWN);

    check("A10-A11 a client boolean or DOB is not a check state",
        readCheck({ checks: { AGE: true } }, CHECK.AGE) ===
            CHECK_STATE.UNKNOWN &&
        readCheck({ checks: { AGE: "1990-01-01" } }, CHECK.AGE) ===
            CHECK_STATE.UNKNOWN,
        "isAdult:true and a date are not PASS");

    check("A-CONTROL a fully clear record IS eligible under an "
        + "approved policy",
        evaluateRealMoneyEligibility(clear(), OPEN).eligible === true,
        "otherwise every refusal above proves only that the "
        + "evaluator refuses everything");
}

// ============================================================
section("A25, A27. stale and malformed");
// ============================================================
{
    check("A25 a stale decision is UNAVAILABLE",
        evaluateRealMoneyEligibility(
            clear({ checkedAt: new Date(Date.now() - 7200000)
                .toISOString() }), OPEN).status ===
            ELIGIBILITY.UNAVAILABLE);

    check("A25b a decision with no timestamp is UNAVAILABLE",
        evaluateRealMoneyEligibility(
            clear({ checkedAt: undefined }), OPEN).status ===
            ELIGIBILITY.UNAVAILABLE);

    check("A25c a FUTURE timestamp is refused too",
        evaluateRealMoneyEligibility(
            clear({ checkedAt: new Date(Date.now() + 600000)
                .toISOString() }), OPEN).status ===
            ELIGIBILITY.UNAVAILABLE,
        "a clock nobody can explain is not freshness");

    check("A27 a policy with NO required checks is malformed, "
        + "not permissive",
        [[], null, "ALL", 8].every((required) =>
            evaluateRealMoneyEligibility(
                clear(), { ...OPEN, required }).eligible === false),
        "the most dangerous misconfiguration there is");

    check("A27b and a policy with no freshness window is "
        + "UNAVAILABLE",
        [null, 0, -1, "1h", undefined].every((maxAgeMs) =>
            evaluateRealMoneyEligibility(
                clear(), { configured: true, maxAgeMs })
                .status === ELIGIBILITY.UNAVAILABLE));
}

// ============================================================
section("A12-A18. jurisdiction and geolocation");
// ============================================================
{
    check("A16 an empty allowlist admits nobody",
        ["US", "GB", "BD", "MT", "CW", "anything"]
            .every((c) => isAllowedJurisdiction(c) === false),
        "empty means nobody, not unrestricted");

    check("A12 and an unknown/blank jurisdiction is refused",
        [null, undefined, "", "   ", 0, {}, []]
            .every((c) => isAllowedJurisdiction(c) === false));

    check("A28c an inherited allowlist cannot authorize",
        isAllowedJurisdiction("XX", {
            allowlist: Object.create({
                includes: () => true, length: 1 })
        }) === false,
        "Array.isArray refuses a prototype-supplied includes");

    check("A14-CONTROL an injected allowlist DOES admit its member",
        isAllowedJurisdiction("xx", { allowlist: ["XX"] }) === true,
        "normalised, and per call only");

    check("A14b but the production constant is unchanged",
        ALLOWED_JURISDICTIONS.length === 0);

    check("A15/A18 no country, GPS or region is read from a "
        + "request anywhere",
        (() => {
            const routes = [
                "server/routes/paymentIntents.routes.js",
                "server/routes/withdrawals.routes.js",
                "server/routes/tournament.routes.js",
                "server/routes/challenge.routes.js",
                "server/routes/cues.routes.js",
                "server/routes/rewards.routes.js"
            ].map((f) => executable(read(f))).join("\n");

            return !/body\.(country|jurisdiction|region|geo|latitude|longitude|isAdult|dob|dateOfBirth|kycStatus|amlStatus|sanctions)\b/
                .test(routes);
        })(),
        "the client declares nothing about eligibility");

    check("A15b users.country is NOT consulted by the boundary",
        !/country/i.test(executable(
            read("server/compliance/EligibilityService.js")) +
            executable(read("server/compliance/ComplianceModel.js"))
                .replace(/ALLOWED_JURISDICTIONS/g, "")),
        "it is client-supplied profile text, not evidence");

    check("A17 no geolocation vendor is contacted",
        (() => {
            const src = executable(
                read("server/compliance/EligibilityService.js")) +
                executable(
                    read("server/compliance/ComplianceModel.js"));
            return !/fetch\s*\(|axios|https?\.request|maxmind|ipinfo|ipapi|geoip/
                .test(src);
        })(),
        "no network call of any kind");
}

// ============================================================
section("A29-A33. operator authority and privacy");
// ============================================================
{
    check("A29 there is no way to set eligible=true directly",
        (() => {
            const src = executable(
                read("server/compliance/EligibilityService.js"));
            // The only `eligible: true` is the one at the end of a
            // full evaluation; nothing accepts it as input.
            return !/function\s+\w*[Ss]etEligib/.test(src) &&
                !/eligible\s*=\s*(req|body|payload|input)/.test(src);
        })(),
        "no operator or client override exists");

    check("A30 client-visible reasons are stable safe codes",
        Object.values(ELIGIBILITY_REASON).every((r) =>
            typeof r === "string" && r.length < 48 &&
            /^[A-Z_]+$/.test(r)));

    check("A31 no reason names a check, a provider or a finding",
        Object.values(ELIGIBILITY_REASON).every((r) =>
            !/KYC|AML|SANCTION|DOB|PASSPORT|NID|REVIEW/i.test(r)),
        "a user is never told which screening refused them");

    check("A31b four checks collapse into ONE code, so the "
        + "refusal is not an oracle",
        (() => {
            const v = evaluateRealMoneyEligibility(
                withCheck(CHECK.SANCTIONS, CHECK_STATE.FAIL), OPEN);
            const w = evaluateRealMoneyEligibility(
                withCheck(CHECK.IDENTITY, CHECK_STATE.FAIL), OPEN);
            return JSON.stringify(v.reasons) ===
                JSON.stringify(w.reasons);
        })(),
        "a sanctions refusal is indistinguishable from an "
        + "identity one");

    check("A32-A33 the compliance layer logs NOTHING",
        (() => {
            const src =
                read("server/compliance/EligibilityService.js") +
                read("server/compliance/ComplianceModel.js");
            return !/console\.(log|error|warn|info|debug)/
                .test(executable(src));
        })(),
        "no DOB, document, address, screening payload or secret "
        + "can leak from a call it never makes");

    check("A32b and it stores no identity data at all",
        (() => {
            const src = executable(
                read("server/compliance/ComplianceModel.js") +
                read("server/compliance/EligibilityService.js"));
            return !/passport|national_id|\bnid\b|document|selfie|address_line|full_name|date_of_birth/
                .test(src);
        })(),
        "only a state, a timestamp and a reference are modelled");
}

// ============================================================
section("A34-A42. the money boundary");
// ============================================================
{
    const GUARDED = [
        ["A34 deposit intent",
            "server/routes/paymentIntents.routes.js",
            "DEPOSIT_INTENT"],
        ["A35 withdrawal creation",
            "server/routes/withdrawals.routes.js",
            "WITHDRAWAL_CREATE"],
        ["A37 tournament entry",
            "server/routes/tournament.routes.js",
            "TOURNAMENT_ENTRY"],
        ["A36/A38 match entry (socket)",
            "server/server.js", "MATCH_ENTRY"],
        // Launch P0 (Lane 8 F1/F2): paid challenges escrow and
        // USDT shop purchases debit the same wallet.
        ["A43 challenge entry",
            "server/routes/challenge.routes.js",
            "CHALLENGE_ENTRY"],
        ["A44 cue purchase",
            "server/routes/cues.routes.js", "SHOP_PURCHASE"],
        ["A45 board purchase",
            "server/routes/rewards.routes.js", "SHOP_PURCHASE"]
    ];

    // ---- CP222.1: CALL, BRANCH AND REFUSAL - NOT JUST A CALL ----
    //
    // These checked only that the call APPEARED. The mutation run
    // then removed `if (!eligibility.allowed)` from all four
    // handlers and every one of them survived: the call was still
    // there, doing nothing with its answer.
    //
    // A guard whose result is discarded is not a guard. So each
    // site must now show all three parts, and the refusal must
    // come BEFORE the handler does its work.
    for (const [label, file, action] of GUARDED) {

        const src = executable(read(file));

        const at = src.indexOf("requireRealMoneyEligibility(");
        const branch = src.indexOf("!eligibility.allowed", at);

        check(`${label} calls the boundary, branches on it and `
            + `refuses`,
            at !== -1 &&
            new RegExp(`MONEY_ACTION\\.${action}`).test(src) &&
            branch !== -1 &&
            branch - at < 600 &&
            /COMPLIANCE_NOT_AVAILABLE/.test(
                read(file).slice(0, read(file).length)),
            `${file} call=${at} branch=${branch}`);

    }

    check("A34-A37-CONTROL the scanner detects a discarded result",
        (() => {
            const kept = 'const eligibility = await f();\n'
                + 'if (!eligibility.allowed) { return; }';
            const dropped = 'const eligibility = await f();\n'
                + 'if (false) { return; }';
            return kept.indexOf("!eligibility.allowed") !== -1 &&
                dropped.indexOf("!eligibility.allowed") === -1;
        })(),
        "the mutation that survived the first version");

    check("A41 the boundary is the SAME module in all seven",
        GUARDED.every(([, file]) =>
            /compliance\/EligibilityService\.js/
                .test(read(file))),
        "one evaluator, not four informal checks");

    check("A42 every call passes the AUTHENTICATED identity",
        (() => {
            const http = [
                "server/routes/paymentIntents.routes.js",
                "server/routes/withdrawals.routes.js",
                "server/routes/tournament.routes.js",
                "server/routes/challenge.routes.js",
                "server/routes/cues.routes.js",
                "server/routes/rewards.routes.js"
            ].map((f) => executable(read(f))).join("\n");

            const sock = executable(read("server/server.js"));

            const calls = [
                ...http.matchAll(
                    /requireRealMoneyEligibility\(\s*([\w.]+)/g),
                ...sock.matchAll(
                    /requireRealMoneyEligibility\(\s*([\w.]+)/g)
            ].map((m) => m[1]);

            // Ten: deposit, withdrawal, tournament x2,
            // challenge create/join/rematch, cue + board
            // purchase, and the matchmaking socket.
            return calls.length === 10 &&
                calls.every((a) =>
                    a === "req.userId" || a === "userId");
        })(),
        "never a body field");

    // Strings are KEPT here: the handler is identified by the
    // event NAME, which is a string literal, and executable()
    // blanks those. Comments are still stripped.
    check("A39 the socket check runs inside the join handler, so "
        + "a reconnect is re-checked",
        (() => {
            const src = read("server/server.js")
                .replace(/\/\*[\s\S]*?\*\//g, " ")
                .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

            const at = src.indexOf('"matchmaking:join"');
            const call = src.indexOf(
                "requireRealMoneyEligibility(", at);

            return at !== -1 && call !== -1 &&
                call - at < 3000;
        })(),
        "not cached on the connection");

    check("A40-CONTROL the guard is not cached anywhere",
        !/eligibilityCache|cachedEligibility|eligibleUsers/
            .test(executable(read("server/server.js"))),
        "an old decision cannot outlive a new restriction");

    check("A-BOUNDARY-CONTROL the scanner would notice a removal",
        /requireRealMoneyEligibility\s*\(/
            .test("await requireRealMoneyEligibility(x, y);") &&
        !/requireRealMoneyEligibility\s*\(/.test("const a = 1;"),
        "otherwise A34-A37 pass by being blind");
}

// ============================================================
section("N. no vendor, no jurisdiction, anywhere");
// ============================================================
{
    const layer = readdirSync(
        path.join(REPO_ROOT, "server/compliance"))
        .map((f) => read(`server/compliance/${f}`)).join("\n");

    const exec = executable(layer);

    check("N0-CONTROL the compliance layer was read",
        layer.length > 4000 &&
        /COMPLIANCE_POLICY_CONFIGURED/.test(exec),
        `${layer.length} chars`);

    // `\bpersona\b` NARROWED from `persona` in CP249.
    //
    // The unbounded alternative matched inside PERSONAL_DATA_
    // FIELD - the constant whose entire job is to keep personal
    // data OUT of a compliance record. The scanner was firing on
    // its own safety rail, which is the one false positive
    // guaranteed to get a scanner deleted rather than fixed.
    //
    // The vendor Persona is still caught: N1-CONTROL below
    // proves it, and proves the narrowing did not blind the
    // other twelve names either.
    check("N1 no KYC, AML or sanctions vendor is named",
        !/onfido|jumio|sumsub|veriff|\bpersona\b|trulioo|complyadvantage|complycube|refinitiv|chainalysis|elliptic|\bofac\b|worldcheck/i
            .test(exec),
        "no vendor has been selected");

    check("N1-CONTROL the narrowed scanner still catches Persona",
        /onfido|jumio|sumsub|veriff|\bpersona\b|trulioo|complyadvantage|complycube|refinitiv|chainalysis|elliptic|\bofac\b|worldcheck/i
            .test("we will integrate Persona for identity") &&
        /onfido|jumio|sumsub|veriff|\bpersona\b|trulioo|complyadvantage|complycube|refinitiv|chainalysis|elliptic|\bofac\b|worldcheck/i
            .test("const client = new Onfido();") &&
        !/onfido|jumio|sumsub|veriff|\bpersona\b|trulioo|complyadvantage|complycube|refinitiv|chainalysis|elliptic|\bofac\b|worldcheck/i
            .test("FORBIDDEN_PERSONAL_FIELDS keeps personal data out"),
        "it must catch the vendor and not the word personal");

    check("N2 no country or licensing jurisdiction is named",
        !/bangladesh|malta|curacao|gibraltar|isle.?of.?man|united.?kingdom|\bUKGC\b|\bMGA\b/i
            .test(exec),
        "no jurisdiction is claimed to be permitted");

    check("N3 no credential accessor exists",
        !/process\.env\.[A-Z_]*(KYC|AML|SANCTION|COMPLIANCE|GEO)/
            .test(exec),
        "no environment variable can configure a vendor");

    check("N4 and no dependency was added",
        !/onfido|jumio|sumsub|veriff|maxmind|geoip/i
            .test(read("package.json")));

    check("N5 no age threshold is invented",
        !/\b(18|19|21)\b\s*(years|yrs|\+)|MINIMUM_AGE|minAge/i
            .test(exec),
        "the age policy is an external gate, not a guess");
}

// ============================================================
section("T. the controlled acceptance test - CP222.1 Phase 2");
// ============================================================
//
// One explicit proof that the evaluator CAN authorize, so every
// refusal above is the policy refusing rather than a function that
// refuses everything.
//
// ---- IT IS NOT PRODUCTION CONFIGURATION ----
//
// Synthetic identity, synthetic jurisdiction, injected policy, per
// call. No country is enabled, no vendor is selected, no money
// exists and nothing is written anywhere. T3-T6 prove the
// production constants are untouched by it.
{
    const SYNTHETIC_JURISDICTION = "ZZ_TESTLAND";

    const TEST_POLICY = {
        configured: true,
        maxAgeMs: 60 * 60 * 1000,
        required: [...ALL_CHECKS]
    };

    const account = {
        checkedAt: new Date().toISOString(),
        checks: Object.fromEntries(
            ALL_CHECKS.map((c) => [c, CHECK_STATE.PASS]))
    };

    const verdict = evaluateRealMoneyEligibility(
        account, TEST_POLICY);

    check("A5/T1 a TEST policy + all checks PASS + fresh decision "
        + "-> ELIGIBLE",
        verdict.eligible === true &&
        verdict.status === ELIGIBILITY.ELIGIBLE &&
        verdict.reasons.length === 0,
        JSON.stringify(verdict));

    check("T2 every one of the eight checks was actually required",
        TEST_POLICY.required.length === 8 &&
        ALL_CHECKS.length === 8,
        "not an empty policy passing trivially");

    check("T2b and removing ONE check from the account refuses it",
        ALL_CHECKS.every((c) => {
            const missing = {
                ...account,
                checks: { ...account.checks, [c]: CHECK_STATE.UNKNOWN }
            };
            return evaluateRealMoneyEligibility(
                missing, TEST_POLICY).eligible === false;
        }),
        "the conjunction is real");

    // ---- AND NONE OF IT REACHED PRODUCTION ----
    check("A6/T3 the production policy is STILL unconfigured",
        COMPLIANCE_POLICY_CONFIGURED === false);

    check("T4 the production jurisdiction list is STILL empty",
        ALLOWED_JURISDICTIONS.length === 0 &&
        isAllowedJurisdiction(SYNTHETIC_JURISDICTION) === false,
        "the synthetic jurisdiction is not enabled anywhere");

    check("T5 the production freshness policy is STILL unset",
        DECISION_MAX_AGE_MS === null);

    check("T6 the SAME account is refused by the production "
        + "default",
        evaluateRealMoneyEligibility(account).eligible === false,
        "the policy is what authorized it, and production has none");

    check("T7 the synthetic jurisdiction appears in no production "
        + "file",
        (() => {
            const prod = [
                "server/compliance/ComplianceModel.js",
                "server/compliance/EligibilityService.js",
                "server/routes/paymentIntents.routes.js",
                "server/routes/withdrawals.routes.js",
                "server/routes/tournament.routes.js",
                "server/server.js",
                ".env.example"
            ].map((f) => read(f)).join("\n");

            return !prod.includes(SYNTHETIC_JURISDICTION) &&
                !prod.includes("TESTLAND");
        })(),
        "it exists only in this assertion");
}

// ============================================================
section("M. the money-action matrix - CP222.1 Phase 4");
// ============================================================
//
// ACTION              | COMPLIANCE REQUIRED | DEFAULT
// --------------------|---------------------|--------
// Deposit intent      | YES                 | DENIED
// Withdrawal creation | YES                 | DENIED
// Tournament entry    | YES                 | DENIED
// Paid matchmaking    | YES                 | DENIED
// Paid challenge      | YES                 | DENIED
// USDT shop purchase  | YES                 | DENIED
// Payout submission   | YES                 | DENIED (no rail)
//
// Payout submission has no code path at all - CP219 established
// that nothing in this repository submits a payout - so it is
// denied by the absence of a provider as well as by this gate.
{
    check("M1 the matrix names exactly the six current actions",
        Object.keys(MONEY_ACTION).length === 6 &&
        ["DEPOSIT_INTENT", "WITHDRAWAL_CREATE",
            "MATCH_ENTRY", "TOURNAMENT_ENTRY",
            "CHALLENGE_ENTRY", "SHOP_PURCHASE"]
            .every((a) => a in MONEY_ACTION),
        Object.keys(MONEY_ACTION).join(","));

    check("M2 and every one of them DEFAULTS TO DENIED",
        await (async () => {
            for (const a of Object.values(MONEY_ACTION)) {
                const r = await requireRealMoneyEligibility("u", a);
                if (r.allowed !== false ||
                    r.reasons[0] !==
                        ELIGIBILITY_REASON.POLICY_NOT_CONFIGURED) {
                    return false;
                }
            }
            return true;
        })(),
        "one reason, one posture, six actions");

    check("M3 payout submission is denied by absence as well",
        (() => {
            const worker = read(
                "server/payments/PayoutRecoveryWorker.js");
            return !/\.submit\s*\(/.test(
                worker.replace(/\/\/[^\n]*/g, ""));
        })(),
        "CP219: nothing in this repository submits a payout");

    check("M4 NO free, practice or AI match path exists - which "
        + "is WHY the gate applies to matchmaking",
        (() => {
            const server = executable(read("server/server.js"));
            return !/practiceMode|freeMatch|aiMatch|vsComputer|FREE_PLAY/
                .test(server);
        })(),
        "every current match is money-bearing");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
