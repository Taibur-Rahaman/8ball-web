// ============================================================
// NOWPAYMENTS IPN SIGNATURE (CP389)
// ============================================================
//
// Two claims are under test:
//
//   1. canonicalizeNowPaymentsPayload() produces the exact string
//      the provider signs - key-sorted, re-serialised.
//
//   2. verifyNowPaymentsIpn() accepts exactly that signature and
//      refuses everything else, and treats a missing secret as a
//      configuration fault rather than an authentication failure.
//
// ---- WHY A HARD-CODED VECTOR ----
//
// Section 11 of the brief requires a deterministic vector. A test
// that signs with the implementation and then verifies with the
// implementation proves only that the function is consistent with
// itself - it would pass just as happily over the raw body, or
// with SHA-256, or MD5.
//
// So the canonical string and its HMAC are written out as literals
// below, and four DRIFT SENTINELS assert that the three wrong
// algorithms and the wrong secret all produce something different.
// That is the same non-vacuity discipline the repository already
// applies in CommercialComplianceMonitoringTest: "A scanner that
// fires on its own safety rail is worse than none."
//
// ---- WHY THE PAYLOAD IS DECLARED OUT OF ORDER ----
//
// VECTOR_PAYLOAD's keys are deliberately NOT alphabetical. If they
// were, JSON.stringify(payload) would already equal the canonical
// form and the "unsorted JSON" sentinel would silently compare a
// value against itself and always pass. Declared out of order, the
// sentinel genuinely bites.
//
// ---- WHY THIS FILE IS IN server/tests ----
//
// scripts/run-tests.mjs discovers nine TEST_DIRS and neither
// server/payments nor server/providers is one of them. A test placed beside the
// implementation would never be executed by `npm test` - the
// "discovered but not run" gap recorded in CP368-R2. It lives here
// so the runner counts it.

import crypto from "node:crypto";

import {
    canonicalizeNowPaymentsPayload,
    createNowPaymentsIpnSignature,
    verifyNowPaymentsIpn
} from "../providers/nowpayments/signature.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

function threw(fn) {

    try {
        fn();
        return false;
    } catch {
        return true;
    }

}

console.log("\nNOWPAYMENTS IPN SIGNATURE\n");

const SECRET = "cp389-test-secret";

/** Keys deliberately out of alphabetical order. See header. */
const VECTOR_PAYLOAD = Object.freeze({
    payment_status: "finished",
    order_id: "deposit-1001",
    price_currency: "USDT",
    actually_paid: 10,
    payment_id: "CP389-1001",
    pay_currency: "usdttrc20",
    price_amount: 10,
    pay_amount: 10
});

/** The exact string the provider signs. */
const VECTOR_CANONICAL =
    '{"actually_paid":10,"order_id":"deposit-1001",' +
    '"pay_amount":10,"pay_currency":"usdttrc20",' +
    '"payment_id":"CP389-1001","payment_status":"finished",' +
    '"price_amount":10,"price_currency":"USDT"}';

/** HMAC-SHA512(VECTOR_CANONICAL, SECRET), lowercase hex. */
const VECTOR_SIGNATURE =
    "023218f94b27e978400bb59a455b0166b4fe247d7377f4913c988178" +
    "768ee60c35668e2116e9e114681ca2acdf0fb34adafe6945b11c46ae" +
    "0011ac5fa82fa378";

const hmac = (algorithm, message, secret = SECRET) =>
    crypto.createHmac(algorithm, secret)
        .update(message, "utf8")
        .digest("hex");

// ============================================================
section("A. canonicalisation");
// ============================================================

check("A1 the canonical form is key-sorted and re-serialised",
    canonicalizeNowPaymentsPayload(VECTOR_PAYLOAD) ===
        VECTOR_CANONICAL,
    canonicalizeNowPaymentsPayload(VECTOR_PAYLOAD));

check("A2 the declared order is NOT already canonical - the " +
    "sentinels below are therefore meaningful",
    JSON.stringify(VECTOR_PAYLOAD) !== VECTOR_CANONICAL);

check("A3 two different key orders canonicalise identically",
    canonicalizeNowPaymentsPayload({ b: 2, a: 1 }) ===
        canonicalizeNowPaymentsPayload({ a: 1, b: 2 }));

check("A4 nested objects are sorted too",
    canonicalizeNowPaymentsPayload({ z: { d: 1, c: 2 } }) ===
        '{"z":{"c":2,"d":1}}');

check("A5 array order is preserved - order is data, not formatting",
    canonicalizeNowPaymentsPayload({ a: [3, 1, 2] }) ===
        '{"a":[3,1,2]}');

check("A6 a non-object payload is refused",
    threw(() => canonicalizeNowPaymentsPayload(null)) &&
    threw(() => canonicalizeNowPaymentsPayload([1, 2])) &&
    threw(() => canonicalizeNowPaymentsPayload("x")));

// ============================================================
section("B. the deterministic vector");
// ============================================================

check("B1 the implementation reproduces the written vector",
    createNowPaymentsIpnSignature(VECTOR_PAYLOAD, SECRET) ===
        VECTOR_SIGNATURE,
    createNowPaymentsIpnSignature(VECTOR_PAYLOAD, SECRET));

check("B2 the vector verifies",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE, SECRET) === true);

check("B3 an equivalent payload in another key order verifies " +
    "against the same signature",
    verifyNowPaymentsIpn({
        actually_paid: 10,
        pay_amount: 10,
        pay_currency: "usdttrc20",
        order_id: "deposit-1001",
        payment_id: "CP389-1001",
        price_amount: 10,
        price_currency: "USDT",
        payment_status: "finished"
    }, VECTOR_SIGNATURE, SECRET) === true);

// ============================================================
section("C. drift sentinels - the wrong scheme must not match");
// ============================================================

check("C1 raw/unsorted JSON + SHA-512 does NOT match the vector",
    hmac("sha512", JSON.stringify(VECTOR_PAYLOAD)) !==
        VECTOR_SIGNATURE);

check("C2 canonical + SHA-256 does NOT match the vector",
    hmac("sha256", VECTOR_CANONICAL) !== VECTOR_SIGNATURE);

check("C3 canonical + MD5 does NOT match the vector",
    hmac("md5", VECTOR_CANONICAL) !== VECTOR_SIGNATURE);

check("C4 canonical + SHA-512 + wrong secret does NOT match",
    hmac("sha512", VECTOR_CANONICAL, "wrong-secret") !==
        VECTOR_SIGNATURE);

check("C5 and the vector is SHA-512 over the canonical form",
    hmac("sha512", VECTOR_CANONICAL) === VECTOR_SIGNATURE);

// ============================================================
section("D. refusals");
// ============================================================

check("D1 a modified amount does not verify",
    verifyNowPaymentsIpn(
        { ...VECTOR_PAYLOAD, actually_paid: 9.999999 },
        VECTOR_SIGNATURE, SECRET) === false);

check("D2 a modified status does not verify",
    verifyNowPaymentsIpn(
        { ...VECTOR_PAYLOAD, payment_status: "waiting" },
        VECTOR_SIGNATURE, SECRET) === false);

check("D3 an added field does not verify",
    verifyNowPaymentsIpn(
        { ...VECTOR_PAYLOAD, injected: true },
        VECTOR_SIGNATURE, SECRET) === false);

check("D4 a removed field does not verify",
    (() => {
        const short = { ...VECTOR_PAYLOAD };
        delete short.actually_paid;
        return verifyNowPaymentsIpn(
            short, VECTOR_SIGNATURE, SECRET) === false;
    })());

check("D5 a lengthened signature does not verify",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, `${VECTOR_SIGNATURE}00`, SECRET) === false);

check("D6 a truncated signature does not verify",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE.slice(0, -2),
        SECRET) === false);

check("D7 a non-hex signature of the right length does not verify",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, "z".repeat(VECTOR_SIGNATURE.length),
        SECRET) === false);

check("D8 the wrong secret does not verify",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE, "wrong-secret") === false);

check("D9 absent, empty and non-string signatures do not verify",
    [undefined, null, "", 12345, {}, []].every((value) =>
        verifyNowPaymentsIpn(
            VECTOR_PAYLOAD, value, SECRET) === false));

check("D10 a non-object payload does not verify",
    verifyNowPaymentsIpn(null, VECTOR_SIGNATURE, SECRET) === false &&
    verifyNowPaymentsIpn([], VECTOR_SIGNATURE, SECRET) === false &&
    verifyNowPaymentsIpn("x", VECTOR_SIGNATURE, SECRET) === false);

// ============================================================
section("E. header tolerance");
// ============================================================

check("E1 surrounding whitespace is tolerated",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, `  ${VECTOR_SIGNATURE}\n`,
        SECRET) === true);

check("E2 uppercase hex is tolerated",
    verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE.toUpperCase(),
        SECRET) === true);

// ============================================================
section("F. a missing secret is a CONFIGURATION fault");
// ============================================================

// signature.js:152 takes the same position. A deployment with the
// secret unset would otherwise reject every genuine IPN and look
// like an attack, when the fault is one absent variable.

check("F1 verify THROWS on a missing secret rather than " +
    "returning false",
    threw(() => verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE, undefined)) &&
    threw(() => verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE, "")) &&
    threw(() => verifyNowPaymentsIpn(
        VECTOR_PAYLOAD, VECTOR_SIGNATURE, null)));

check("F2 the secret is checked BEFORE the signature, so a " +
    "malformed header cannot mask a misconfigured deployment",
    threw(() => verifyNowPaymentsIpn(VECTOR_PAYLOAD, "", "")));

check("F3 signing THROWS on a missing secret",
    threw(() => createNowPaymentsIpnSignature(
        VECTOR_PAYLOAD, "")));

check("F4 the throw names the fault and never the value",
    (() => {
        try {
            verifyNowPaymentsIpn(VECTOR_PAYLOAD, "ab", "");
            return false;
        } catch (e) {
            return /Missing NOWPayments IPN secret/.test(e.message) &&
                !/cp389-test-secret/.test(e.message);
        }
    })());

// ============================================================
section("G. isolation from the shared raw-byte verifier");
// ============================================================

const moduleSource = await import("node:fs")
    .then((fs) => fs.readFileSync(
        "server/providers/nowpayments/signature.js", "utf8"));

check("G1 this module does not import signature.js",
    !/from\s+["']\.\/signature\.js["']/.test(moduleSource) &&
    !/require\(["']\.\/signature\.js["']\)/.test(moduleSource));

check("G2 this module uses sha512, never md5 or sha256",
    /createHmac\(\s*["']sha512["']/.test(moduleSource) &&
    !/createHmac\(\s*["']md5["']/.test(moduleSource) &&
    !/createHmac\(\s*["']sha256["']/.test(moduleSource));

check("G3 comparison is constant-time",
    /timingSafeEqual/.test(moduleSource));

// ============================================================

console.log(
    `\n  ${passed} passed, ${failed} failed\n`
);

process.exitCode = failed === 0 ? 0 : 1;
