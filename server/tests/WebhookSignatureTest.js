// ============================================================
// WEBHOOK SIGNATURE + RAW BODY CAPTURE
// ============================================================
//
// Two claims are under test:
//
//   1. verifySignature() answers "were these exact bytes signed
//      with this secret?" correctly, and fails safe when it
//      cannot answer.
//
//   2. The reserved path really does hand a handler the bytes
//      that arrived on the wire - not a re-serialisation of the
//      parsed body - while every other route still receives a
//      normally parsed JSON object.
//
// ---- WHY THE EXPECTED DIGESTS ARE COMPUTED HERE ----
// This file builds its signatures with crypto.createHmac
// directly rather than calling a sign() helper from the module
// under test. A shared helper would cancel out its own bug: if
// the digest were computed wrongly, signing and verifying would
// agree and every assertion would pass. An independent oracle is
// the point.
//
// ---- NO DATABASE ----
// The subject imports nothing from this repository and touches
// no wallet, so there is nothing to stand up and nothing to
// protect. This suite never connects to PostgreSQL and can never
// reach pool_platform.
//
// Run: node server/tests/WebhookSignatureTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import express from "express";

import {
    verifySignature,
    DEFAULT_ALGORITHM
} from "../payments/signature.js";

import {
    rawBody,
    getRawBody,
    RAW_BODY_PATH,
    RAW_BODY_PROPERTY,
    RAW_BODY_LIMIT
} from "../middleware/rawBody.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

/**
 * Strips comments so a scanner tests what EXECUTES rather than
 * what is documented. String literals are deliberately kept: the
 * SQL these modules run lives inside template literals, and
 * stripping those would blind every check below.
 *
 * Same helper as PaymentEventRecoveryTest, for the same reason -
 * the M6 false positive, where prose describing "INSERT INTO
 * wallet_transactions" was flagged as executable SQL.
 */
function executableSource(source) {

    return source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

}

// Not a real secret and not read from the environment - naming an
// environment variable would mean naming a provider, and there
// is no provider yet.
const SECRET = "test-only-shared-secret-not-from-env";

const sign = (bytes, secret = SECRET, algorithm = DEFAULT_ALGORITHM) =>
    crypto.createHmac(algorithm, secret)
        .update(bytes)
        .digest("hex");

const threw = (fn) => {
    try {
        fn();
        return null;
    } catch (error) {
        return error;
    }
};

console.log("\nWEBHOOK SIGNATURE + RAW BODY\n");

let server = null;

try {

    // ========================================================
    section("A. a correct signature over the exact bytes");
    // ========================================================

    const body = Buffer.from('{"event":"test","amount":"1000000"}');
    const good = sign(body);

    check("A1 a valid signature verifies",
        verifySignature(body, good, SECRET) === true);

    check("A2 it verifies repeatedly - no consumed state",
        verifySignature(body, good, SECRET) === true &&
        verifySignature(body, good, SECRET) === true);

    check("A3 uppercase hex verifies too - case is not meaning",
        verifySignature(body, good.toUpperCase(), SECRET) === true);

    check("A4 surrounding whitespace is tolerated",
        verifySignature(body, `  ${good}\n`, SECRET) === true);

    // ========================================================
    section("B. a tampered body does not verify");
    // ========================================================

    check("B1 one flipped byte fails",
        verifySignature(
            Buffer.from('{"event":"test","amount":"1000001"}'),
            good, SECRET) === false);

    check("B2 an appended byte fails",
        verifySignature(
            Buffer.concat([body, Buffer.from(" ")]),
            good, SECRET) === false);

    check("B3 a truncated body fails",
        verifySignature(
            body.subarray(0, body.length - 1),
            good, SECRET) === false);

    check("B4 reordering equivalent JSON fails - the BYTES are " +
        "signed, not the meaning",
        verifySignature(
            Buffer.from('{"amount":"1000000","event":"test"}'),
            good, SECRET) === false);

    // ========================================================
    section("C. wrong, missing and malformed signatures");
    // ========================================================

    check("C1 a signature from a different secret fails",
        verifySignature(body, sign(body, "a-different-secret"),
            SECRET) === false);

    check("C2 an equal-length wrong signature fails",
        verifySignature(body, "a".repeat(good.length), SECRET)
        === false);

    check("C3 a missing signature is false, not a throw",
        verifySignature(body, undefined, SECRET) === false);

    check("C4 null is false",
        verifySignature(body, null, SECRET) === false);

    check("C5 an empty string is false",
        verifySignature(body, "", SECRET) === false);

    check("C6 a non-string signature is false",
        verifySignature(body, 12345, SECRET) === false &&
        verifySignature(body, {}, SECRET) === false &&
        verifySignature(body, Buffer.from(good, "hex"), SECRET)
        === false);

    // Non-hex text of the correct length. Comparing the encoded
    // TEXT rather than Buffer.from(value, "hex") is what makes
    // this a plain mismatch: hex decoding truncates silently at
    // the first invalid character, and two independently
    // truncated buffers are a comparison nobody intended to
    // write. This asserts the safe behaviour; it does not claim
    // to demonstrate an exploit of the unsafe one.
    check("C7 non-hex text of the right length fails",
        verifySignature(body, "z".repeat(good.length), SECRET)
        === false);

    check("C8 a valid hex prefix padded with non-hex fails",
        verifySignature(
            body, good.slice(0, 8) + "z".repeat(good.length - 8),
            SECRET) === false);

    // ========================================================
    section("D. a missing secret throws - it does not fail shut");
    // ========================================================
    //
    // A misconfigured server must not be indistinguishable from
    // an attack. Returning false here would log identically to a
    // forged request and could hide a broken deployment until
    // someone noticed no deposit had ever succeeded.

    for (const [label, value] of [
        ["undefined", undefined],
        ["null", null],
        ["an empty string", ""],
        ["a number", 12345],
        ["an object", {}],
        ["an empty Buffer", Buffer.alloc(0)]
    ]) {

        const error = threw(() =>
            verifySignature(body, good, value));

        check(`D1 ${label} throws`, error !== null);

        check(`D2 ${label} names the fault, not a value`,
            error && /signing secret/i.test(error.message),
            error && error.message);

    }

    check("D3 a Buffer secret is accepted",
        verifySignature(
            body,
            sign(body, Buffer.from(SECRET)),
            Buffer.from(SECRET)) === true);

    // ========================================================
    section("E. the secret never escapes");
    // ========================================================

    const signatureSource = read("server/payments/signature.js");

    check("E1 the module makes no console call at all",
        !/console\s*\./.test(signatureSource));

    const secretError = threw(() =>
        verifySignature(body, good, ""));

    check("E2 the thrown error carries no secret material",
        secretError &&
        !secretError.message.includes(SECRET) &&
        !String(secretError.stack).includes(SECRET));

    // Anything printed while verifying a forgery, captured.
    const printed = [];
    const realLog = console.log;
    const realWarn = console.warn;
    const realError = console.error;

    console.log = (...a) => printed.push(a.join(" "));
    console.warn = (...a) => printed.push(a.join(" "));
    console.error = (...a) => printed.push(a.join(" "));

    let quiet = null;

    try {
        quiet = verifySignature(body, "b".repeat(64), SECRET);
    } finally {
        console.log = realLog;
        console.warn = realWarn;
        console.error = realError;
    }

    check("E3 a failed verification prints nothing",
        printed.length === 0, printed.join(" | "));

    check("E4 and still returns false", quiet === false);

    check("E5 the secret is a parameter, not an environment read",
        !/process\.env/.test(signatureSource));

    check("E6 no provider is named in the module",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(signatureSource));

    check("E7 it imports nothing from this repository",
        (signatureSource.match(/^import .*$/gm) || [])
            .every((line) => /from "crypto"/.test(line)),
        JSON.stringify(
            signatureSource.match(/^import .*$/gm) || []));

    // ========================================================
    section("F. constant-time comparison");
    // ========================================================
    //
    // Honest scope: timing is not measured. A microbenchmark of
    // an HMAC comparison inside a JIT is noise, and a test that
    // fails on a busy machine teaches people to ignore it.
    //
    // What IS asserted: the primitive that provides the property
    // is the one being used, no short-circuiting comparison is
    // used instead, and the length guard that timingSafeEqual
    // requires exists - provable because timingSafeEqual THROWS
    // on unequal lengths, so a missing guard would surface as an
    // exception rather than a false.

    check("F1 crypto.timingSafeEqual is used",
        /crypto\.timingSafeEqual\(/.test(signatureSource));

    check("F2 the digest is never compared with === or !==",
        !/expected\s*(===|!==|==|!=)\s*(signature|provided)/
            .test(signatureSource) &&
        !/(signature|provided)\s*(===|!==|==|!=)\s*expected/
            .test(signatureSource));

    check("F3 the digest is never compared with localeCompare " +
        "or startsWith",
        !/expected\s*\.\s*(localeCompare|startsWith|includes|indexOf)/
            .test(signatureSource));

    for (const shorter of ["", "a", good.slice(0, 32)]) {

        if (shorter === "") {
            continue;
        }

        check(`F4 a ${shorter.length}-char signature returns ` +
            "false rather than throwing",
            threw(() =>
                verifySignature(body, shorter, SECRET)) === null &&
            verifySignature(body, shorter, SECRET) === false);

    }

    check("F5 an over-long signature returns false too",
        verifySignature(body, good + "00", SECRET) === false);

    // ========================================================
    section("G. the bytes must be a Buffer");
    // ========================================================

    const asString = threw(() =>
        verifySignature(body.toString("utf8"), good, SECRET));

    check("G1 a string body throws rather than guessing an " +
        "encoding",
        asString instanceof TypeError, String(asString));

    check("G2 the message says why",
        asString && /exact bytes/i.test(asString.message));

    check("G3 an empty Buffer is a legitimate body, not an error",
        verifySignature(
            Buffer.alloc(0), sign(Buffer.alloc(0)), SECRET) === true);

    check("G4 an empty body with the wrong signature still fails",
        verifySignature(Buffer.alloc(0), good, SECRET) === false);

    // ========================================================
    section("H. binary bodies survive intact");
    // ========================================================

    // 0x80 and 0xFF are invalid as standalone UTF-8; a body that
    // went through a string would come back as replacement
    // characters and hash differently.
    const binary = Buffer.from([
        0x00, 0x01, 0x80, 0xFE, 0xFF, 0x7F, 0x00, 0xC3
    ]);

    check("H1 this fixture really is UTF-8 hostile",
        !Buffer.from(binary.toString("utf8"), "utf8").equals(binary));

    check("H2 a binary body verifies",
        verifySignature(binary, sign(binary), SECRET) === true);

    check("H3 flipping one binary byte fails",
        verifySignature(
            Buffer.from([0x00, 0x01, 0x80, 0xFE, 0xFF, 0x7F,
                0x00, 0xC4]),
            sign(binary), SECRET) === false);

    // ========================================================
    section("I. the reserved path delivers the wire bytes");
    // ========================================================

    const app = express();

    // Deliberately the SAME ORDER as server.js: raw on the
    // reserved prefix, then the global JSON parser.
    app.use(RAW_BODY_PATH, rawBody());
    app.use(express.json());

    app.post(`${RAW_BODY_PATH}/probe`, (request, response) => {

        const raw = getRawBody(request);

        response.json({
            captured: raw ? raw.toString("base64") : null,
            reqBodyIsBuffer: Buffer.isBuffer(request.body),
            enumerable: Object.keys(request)
                .includes(RAW_BODY_PROPERTY)
        });

    });

    app.post("/api/normal", (request, response) => {

        response.json({
            type: typeof request.body,
            isBuffer: Buffer.isBuffer(request.body),
            value: request.body,
            raw: getRawBody(request) === null ? "none" : "captured"
        });

    });

    app.use((error, request, response, next) => {
        response.status(error.status || 500)
            .json({ error: error.type || error.message });
    });

    server = app.listen(0);

    await new Promise((resolve) => server.once("listening", resolve));

    const base = `http://127.0.0.1:${server.address().port}`;

    const post = async (route, payload, contentType) => {

        const response = await fetch(base + route, {
            method: "POST",
            headers: { "content-type": contentType },
            body: payload
        });

        return {
            status: response.status,
            json: await response.json().catch(() => null)
        };
    };

    // A payload whose parsed form CANNOT be re-serialised back
    // into itself: 1.0 collapses to 1, the escape becomes a
    // literal, the spacing is lost and the key order changes.
    const trickyText =
        '{"b": 1.0,  "a":"\\u00e9",\n  "c": [1,  2]}';

    const trickyBytes = Buffer.from(trickyText, "utf8");
    const trickySignature = sign(trickyBytes);

    const probe = await post(
        `${RAW_BODY_PATH}/probe`, trickyBytes, "application/json");

    check("I1 the reserved path answered",
        probe.status === 200, JSON.stringify(probe));

    const captured = probe.json &&
        Buffer.from(probe.json.captured, "base64");

    check("I2 the captured bytes are byte-for-byte what was sent",
        captured && captured.equals(trickyBytes),
        captured && captured.toString("utf8"));

    check("I3 the signature verifies against the captured bytes",
        captured &&
        verifySignature(captured, trickySignature, SECRET) === true);

    // ---- REQUIREMENT 7, STATED AS AN ASSERTION ----
    const reserialised = Buffer.from(
        JSON.stringify(JSON.parse(trickyText)), "utf8");

    check("I4 JSON.stringify(req.body) is genuinely different " +
        "bytes",
        !reserialised.equals(trickyBytes),
        `${reserialised.length} vs ${trickyBytes.length}`);

    check("I5 and it does NOT verify - proving the capture is " +
        "not a re-serialisation",
        verifySignature(reserialised, trickySignature, SECRET)
        === false);

    check("I6 the raw property is non-enumerable",
        probe.json && probe.json.enumerable === false);

    // Binary over the wire, end to end.
    const binaryProbe = await post(
        `${RAW_BODY_PATH}/probe`, binary,
        "application/octet-stream");

    const binaryCaptured = binaryProbe.json &&
        Buffer.from(binaryProbe.json.captured, "base64");

    check("I7 binary survives the round trip exactly",
        binaryCaptured && binaryCaptured.equals(binary),
        binaryCaptured && binaryCaptured.toString("hex"));

    check("I8 and verifies",
        binaryCaptured &&
        verifySignature(binaryCaptured, sign(binary), SECRET)
        === true);

    // Zero-length body on the reserved path.
    const emptyProbe = await post(
        `${RAW_BODY_PATH}/probe`, Buffer.alloc(0),
        "application/json");

    check("I9 an empty body is captured as zero bytes, not null",
        emptyProbe.json &&
        emptyProbe.json.captured === "" &&
        emptyProbe.status === 200,
        JSON.stringify(emptyProbe));

    // ========================================================
    section("J. every other route is unaffected");
    // ========================================================

    const normal = await post(
        "/api/normal", '{"a": 1.0, "b":"x"}', "application/json");

    check("J1 a normal route still receives a parsed object",
        normal.json && normal.json.type === "object" &&
        normal.json.isBuffer === false,
        JSON.stringify(normal));

    check("J2 with the parsed values intact",
        normal.json && normal.json.value.a === 1 &&
        normal.json.value.b === "x");

    check("J3 and no raw bytes are captured for it",
        normal.json && normal.json.raw === "none");

    check("J4 a body over the limit is refused, not truncated",
        (await post(
            `${RAW_BODY_PATH}/probe`,
            Buffer.alloc(200 * 1024, 0x41),
            "application/octet-stream")).status === 413);

    // ========================================================
    section("K. the bootstrap wires it in the only working order");
    // ========================================================

    const serverSource = read("server/server.js");

    const rawMount = serverSource.indexOf("app.use(RAW_BODY_PATH");
    const jsonMount = serverSource.indexOf("app.use(express.json(");

    check("K1 the raw capture is mounted in server.js",
        rawMount !== -1);

    check("K2 express.json() is still mounted with explicit limit",
        jsonMount !== -1 &&
        /app\.use\(express\.json\(\{ limit: "100kb" \}\)\)/
            .test(serverSource));

    check("K3 raw comes BEFORE json - the other order loses the " +
        "bytes",
        rawMount !== -1 && jsonMount !== -1 && rawMount < jsonMount,
        `raw@${rawMount} json@${jsonMount}`);

    check("K4 express.json() was not replaced by express.raw()",
        /app\.use\(express\.json\(\{ limit: "100kb" \}\)\)/.test(serverSource) &&
        !/app\.use\(express\.raw\(/.test(serverSource));

    check("K5 exactly one raw mount exists",
        (serverSource.match(/app\.use\(RAW_BODY_PATH/g) || [])
            .length === 1);

    check("K6 the limit is well below the 100kb default",
        RAW_BODY_LIMIT === "64kb");

    // ========================================================
    section("L. exactly one payment route, and it moves no money");
    // ========================================================
    //
    // Phase 009 mounted the ingestion webhook on the reserved
    // path, so "nothing is callable" is no longer the claim. The
    // claim is narrower and stronger: ONE route exists there, it
    // is the ingestion endpoint, and nothing reachable from it
    // can move money.
    //
    // The assertions below were tightened rather than relaxed -
    // L1 previously matched the word "payments" anywhere in the
    // router sources, which the new router's own filename makes
    // meaningless. It now counts declared routes instead.

    const routeFiles = fs
        .readdirSync(path.join(REPO_ROOT, "server/routes"))
        .filter((name) => name.endsWith(".js"));

    const routeSources = routeFiles
        .map((name) => read(`server/routes/${name}`))
        .join("\n");

    const paymentsSource = read("server/routes/payments.routes.js");

    const paymentRouteCount = (
        paymentsSource.match(
            /router\.(?:get|post|put|patch|delete)\(/g) || []
    ).length;

    check("L1 the payments router declares exactly ONE route",
        paymentRouteCount === 1, String(paymentRouteCount));

    check("L1b and it is a POST",
        /router\.post\(/.test(paymentsSource) &&
        !/router\.(get|put|patch|delete)\(/.test(paymentsSource));

    check("L1c no OTHER router touches the reserved path",
        routeFiles
            .filter((name) => name !== "payments.routes.js")
            .every((name) =>
                !read(`server/routes/${name}`)
                    .includes(RAW_BODY_PATH)));

    check("L2 server.js mounts the payments router on the SAME " +
        "constant the raw parser uses",
        /app\.use\(\s*\n?\s*RAW_BODY_PATH,\s*\n?\s*paymentsRoutes/
            .test(serverSource),
        "the route and the raw-byte capture could drift apart");

    check("L2b and mounts no bare handler beneath it",
        !new RegExp(
            `app\\.(get|post|put|patch|delete)\\(\\s*["\`]?` +
            RAW_BODY_PATH.replace(/\//g, "\\/")
        ).test(serverSource));

    check("L3 an unconfigured deployment answers 404 - the " +
        "secret is the gate, not the environment",
        (await (async () => {

            const saved = process.env.PAYMENT_WEBHOOK_SECRET;

            delete process.env.PAYMENT_WEBHOOK_SECRET;

            const bare = express();
            bare.use(RAW_BODY_PATH, rawBody());
            bare.use(express.json());
            bare.use(RAW_BODY_PATH, (await import(
                "../routes/payments.routes.js")).default);

            const temp = bare.listen(0);

            await new Promise((r) => temp.once("listening", r));

            const response = await fetch(
                `http://127.0.0.1:${temp.address().port}` +
                RAW_BODY_PATH,
                {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "x-payment-signature": "deadbeef"
                    },
                    body: "{}"
                });

            await new Promise((r) => temp.close(r));

            if (saved !== undefined) {
                process.env.PAYMENT_WEBHOOK_SECRET = saved;
            }

            return response.status;

        })()) === 404);

    check("L4 no PaymentService exists yet - crediting is still " +
        "not implemented",
        !fs.existsSync(
            path.join(REPO_ROOT, "server/payments/PaymentService.js")));

    // ========================================================
    // L6-L12 - CP391: ONE INGRESS, TWO EXPLICIT RAILS
    // ========================================================
    //
    // L1, L1b, L1c, L2, L2b and K5 above are UNCHANGED and still
    // pass. They are what makes the claim below meaningful: there
    // is still exactly one route, on one path, behind one raw-body
    // capture, mounted one way.
    //
    // What CP391 changed is what happens INSIDE that route. It now
    // serves two providers by branching on the signature header,
    // so the old reading - "one route means one provider" - is no
    // longer the invariant being protected. The invariant is
    // stronger and is stated here: one ingress, and every rail
    // behind it has its OWN explicit verifier and converges on the
    // SAME provider-neutral ingestion call.
    //
    // Nothing above was relaxed to make room for this. The route
    // count, the mount shape and the raw-body count are the same
    // assertions they were.

    const routeExec = executableSource(paymentsSource);

    check("L6 the ingress dispatches on the SIGNATURE HEADER, " +
        "never on a body field - a sender must not get to pick " +
        "which verifier judges it",
        /req\.get\(SIGNATURE_HEADER\)/.test(routeExec) &&
        /req\.get\(IPN_SIGNATURE_HEADER\)/.test(routeExec) &&
        !/envelope\.provider|body\.provider|payload\.provider/
            .test(routeExec));

    check("L7 EACH rail has its own explicit verifier - there is " +
        "no generic verifier mode and no secret lookup table",
        /verifySignature\(raw, signature, secret\)/.test(routeExec) &&
        /\.verify\(raw, req\.headers\)/.test(routeExec) &&
        !/secretFor|providerSecret|secretsBy|SECRET_MAP|verifierFor/
            .test(routeExec));

    check("L8 the dispatch REFUSES ambiguity and absence, and " +
        "defaults to NEITHER provider",
        /PROVIDER_AMBIGUOUS/.test(routeExec) &&
        /SIGNATURE_REQUIRED/.test(routeExec) &&
        !/\|\|\s*PROVIDER_|else\s+if\s*\(\s*true/.test(routeExec));

    check("L9 both rails converge on EXACTLY ONE " +
        "ingestPaymentEvent call - there is no second credit path",
        (routeExec.match(/ingestPaymentEvent\(/g) || []).length === 1,
        String((routeExec.match(/ingestPaymentEvent\(/g) || []).length));

    check("L10 only the RAW-BYTE rail parses in this file - the " +
        "other rail's parsing is isolated in its provider module",
        (routeExec.match(/JSON\.parse\(/g) || []).length === 1 &&
        routeExec.indexOf("verifySignature(raw") <
            routeExec.indexOf("JSON.parse(raw"),
        String((routeExec.match(/JSON\.parse\(/g) || []).length));

    check("L11 the route credits nothing - no wallet, ledger, " +
        "escrow or settlement module is reachable from it",
        !/wallet|ledger|escrow|settlement|balance/i
            .test(routeExec) &&
        !/INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallets/i
            .test(paymentsSource));

    check("L12 NOWPayments code lives ONLY under " +
        "server/providers - server/payments stays rail-neutral",
        fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
            .every((entry) => !/nowpayment/i.test(entry)) &&
        fs.existsSync(path.join(
            REPO_ROOT, "server/providers/nowpayments/signature.js")));

    // ---- NON-VACUITY: the L6-L11 scanners must BITE ----
    //
    // Each detector above is run against a deliberately bad
    // source. A guard that cannot fail is not a guard, and this
    // is the discipline CP361 arrived at after a comment of mine
    // made a scanner match everything.

    check("L13 the second-route detector bites on a planted " +
        "second route",
        (("router.post(\"/\", a); router.post(\"/x\", b);")
            .match(/router\.post\(/g) || []).length !== 1);

    check("L14 the wallet-mutation detector bites on a planted " +
        "mutation",
        /INSERT\s+INTO\s+wallet_transactions|UPDATE\s+wallets/i
            .test("await db.query(\"UPDATE wallets SET x=1\");"));

    check("L15 the second-ingest detector bites on a planted " +
        "second credit path",
        ("ingestPaymentEvent(a); ingestPaymentEvent(b);"
            .match(/ingestPaymentEvent\(/g) || []).length !== 1);

    check("L16 the body-dispatch detector bites on a planted " +
        "body discriminator",
        /envelope\.provider|body\.provider|payload\.provider/
            .test("if (envelope.provider === \"X\") { verify(); }"));

    // Exact-match on purpose, so a provider adapter appearing
    // here is a test failure rather than a quiet arrival.
    // Exact-match on purpose, so a provider adapter appearing here
    // is a test failure rather than a quiet arrival.
    // DepositIntentService.js joined when 010 added the
    // beneficiary binding; it mints and hashes references, and
    // moves no money - see PaymentIntentTest section K.
    // PaymentCreditProcessor.js joined in Phase 010 Stage 5 - it
    // resolves a beneficiary from a deposit intent and invokes
    // WalletService.credit inside the sweep's transaction. It is
    // provider-neutral and reviewed; PaymentCreditProcessorTest
    // covers it.
    //
    // It was added without this inventory being updated, and
    // because Stages 5 and 6 were each scoped to run only their
    // own suite, nothing executed this file until the Stage 6
    // regression run - where it failed, correctly. The list is
    // widened to five rather than relaxed into a count, because
    // catching an unlisted arrival is the entire purpose of it.
    // ---- CP180.1 ADDED THREE, AND THEY ARE STILL NEUTRAL ----
    //
    // This list is about PROVIDER NEUTRALITY, not about size, so
    // the arrivals have to be judged against that claim rather
    // than merely added.
    //
    // payoutProvider.js is the one that looks like a
    // counter-example: it is a rail adapter in the payment layer.
    // It names no rail, declares no dependency, makes no network
    // call and reads no credential - its default implementation
    // throws PAYOUT_PROVIDER_NOT_IMPLEMENTED on every method, and
    // resolveProvider() takes no argument so nothing in the
    // environment can select another. PaymentSecurityScannerTest
    // F1/F4b/F4c assert exactly that, and F2 still holds that
    // package.json declares no provider dependency.
    //
    // WithdrawalStateMachine.js is a transition table with no
    // database reach at all, and WithdrawalDestinationService.js
    // owns one table that holds no secret - an address on a chain
    // is public by definition.
    //
    // Exact-match on purpose, and still exact: an unlisted
    // arrival is a test failure rather than a quiet one. .sort()
    // is applied to both sides so the expectation cannot disagree
    // with readdirSync's code-unit ordering.
    const NEUTRAL_PAYMENT_MODULES = [
        // CP248 - two PURE contracts, provider-neutral by
        // construction: no brand, no URL, no credential.
        "CommercialProviderEvidenceContract.js",
    // ---- NARROWED IN CP253, NEVER DELETED ----
    //
    // CP253 added DepositActivationReadiness.js: a pure,
    // import-free audit result recording what must be true before
    // the deposit rail can be enabled. It has no provider, no
    // credential, no network activation and no ability to move
    // money; CP253's suite asserts it imports nothing, reads no
    // process.env, names no chain in executable source, and adds
    // no credit path. The reviewed inventory therefore grows by
    // one rather than the tripwire being relaxed.
        "DepositActivationReadiness.js",
        "DestinationOwnershipContract.js",

        // CP251 - a PURE contract describing the execution
        // ordering. It imports nothing, wires nothing, and is
        // consulted only by tests.
        "ExecutionIntegrationContract.js",

        "DepositIntentService.js",
        // ---- CP217 ----
        //
        // Both are PURE SPECIFICATIONS. DepositStateMachine takes
        // two strings and returns a verdict; DepositProviderContract
        // takes values and returns frozen values. Neither connects
        // to a pool, opens a transaction, takes a lock or writes a
        // row, so there is nothing here for two concurrent callers
        // to contend over.
        "DepositProviderContract.js",
        "DepositRailService.js",
        "DepositStateMachine.js",
        // CP220. The canonical network vocabulary and the
        // address-validation contract. It holds no balance,
        // writes no row, makes no network call and imports
        // no chain library - a specification, like the two
        // provider contracts beside it.
        "NetworkRegistry.js",
        "PaymentCreditProcessor.js",
        "PaymentEventIngestion.js",
        "PaymentEventRecovery.js",
        // ---- CP180.3 ----
        // PayoutRecoveryWorker.js asks a rail what happened to one
        // operation and transitions on the answer. It never calls
        // submit(), holds no lock across the call, and is inert
        // while resolveProvider() returns the refusal - it claims no
        // row at all when no rail exists, rather than spending an
        // attempt on a fact about configuration.
        "PayoutRecoveryWorker.js",

        // CP185. Provider-NEUTRAL by construction: it names no
        // rail, defines no signature scheme and verifies nothing.
        // It specifies that a future adapter must authenticate
        // its own callbacks; it does not do so itself.
        "PayoutProviderContract.js",

        // CP186. Provider-NEUTRAL: it names no rail, verifies no
        // signature and receives no callback. It records that a
        // provider was observed, never what the provider sent -
        // raw payloads are refused by its metadata guards.
        "PayoutObservability.js",

        // CP227. Provider-NEUTRAL: it names no rail, defines no
        // signature scheme and verifies nothing. It reports
        // WHETHER a webhook secret is configured - a boolean
        // derived through config/payments.js - and never reads,
        // holds or logs the secret itself. M7c pins that.
        "MoneyRailReadiness.js",
        // Step410 money lane: reconciliation report (read-only
        // counts/posture) and payout execution (claim-before-
        // call, OFF while payout allowlist empty, never PAID
        // on acceptance). Reviewed; sandbox-ready only.
        "MoneyRailsReconciliation.js",
        "PayoutExecutionService.js",

        // CP229. Provider-NEUTRAL: it names no rail and verifies
        // no signature. It reports WHETHER a webhook secret is
        // configured, read through config/payments.js, and never
        // reads or holds the secret itself.
        "NetworkActivationContract.js",

        // CP230. Provider-NEUTRAL: it names no rail, verifies no
        // signature and receives no callback.
        "ValidatorAttestation.js",

        // CP231. Provider-NEUTRAL: it names no rail, verifies no
        // signature and receives no callback. It requires that a
        // deposit integration declare webhook authenticity, and
        // never performs it - the requirement is the whole of its
        // involvement.
    // CP254 added RefusalDisposition.js: a pure, import-free
    // table separating a PERMANENT event rejection from a
    // TEMPORARY execution refusal, after CP253 found that a
    // time-varying compliance refusal was being written as
    // terminal. It has no provider, no credential, no database
    // access and no ability to move money; CP254's suite asserts
    // it imports nothing, performs no credit operation, and is
    // imported by exactly one production module.
        "RefusalDisposition.js",
        // ---- NARROWED IN CP256, NEVER DELETED ----
        //
        // CP256 added DepositEventOperationalState.js, and it is
        // provider-neutral by construction: no brand, no URL, no
        // credential, no signature material. It classifies a
        // payment event row by status and attempt count and
        // declares the alert field allowlist; the allowlist
        // names signature and payload among the fields it
        // REFUSES, so nothing from a provider webhook can ride
        // out through it.
        "DepositEventOperationalState.js",
        "ProviderCompatibilityContract.js",

        // CP232. Provider-NEUTRAL: it names no rail, verifies no
        // signature and receives no callback. A provider
        // callback is explicitly named in its authorization
        // boundary as something that can never carry an
        // approval.
        "ProductionApprovalContract.js",

    // CP240. The decision object. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP240's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything. Neither can
    // activate a rail or move money.
    "ProductionApprovalDecisionContract.js",
    "ProductionApprovalDecisionService.js",
    // CP241. The activation handoff. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP241's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` refuses unconditionally: there is
    // no activation implementation in this deployment and
    // no activation authority to reach one with. Neither
    // module imports the one function in the platform that
    // mutates production posture.
    "ProductionActivationContract.js",
    "ProductionActivationService.js",
    // CP242. The execution boundary. The contract is pure -
    // no pool, no SQL, no clock, no environment. The
    // service writes only CP242's own two tables, on one
    // connection inside one transaction, and issues no
    // UPDATE or DELETE against anything.
    //
    // `performActivation` has no success branch:
    // `activated` and `performed` are literal false on
    // every return, and the best outcome available is
    // NOT_IMPLEMENTED. Neither module imports any of the
    // three functions in the platform that mutate
    // production posture.
    "ProductionActivationExecutionContract.js",
    "ProductionActivationExecutionService.js",

        "WithdrawalDestinationService.js",
        "WithdrawalService.js",
        "WithdrawalStateMachine.js",
        "payoutProvider.js",
        "signature.js",

        // The operator's withdrawal review (15f2d7a): moves a
        // RESERVED withdrawal through take / paid / failed on the
        // existing state machine. Names no provider.
        "WithdrawalReviewService.js",
        // The manual payout rail (69ba92d): USDT on TRON, sent by
        // the operator. The chain's address check and its
        // registration. L5r below names them as the one chain
        // exemption; a PROVIDER in either still fails.
        "TronAddressValidator.js",
        "registerPayoutValidators.js"
    ].sort();

    check(`L5 the payments directory holds only the `
        + `${NEUTRAL_PAYMENT_MODULES.length} provider-neutral `
        + `pieces`,
        JSON.stringify(
            fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
                .sort()) === JSON.stringify(NEUTRAL_PAYMENT_MODULES),
        JSON.stringify(
            fs.readdirSync(path.join(REPO_ROOT, "server/payments"))));

    // ---- L5r: THE CLAIM L5 IS ACTUALLY MAKING ----
    //
    // A list of names proves nothing about neutrality on its own,
    // and the list just grew by a module whose whole subject is
    // rails. Asserted directly here so that adding a tenth module
    // cannot satisfy the inventory while quietly naming a
    // provider, and so L5's title stays true rather than
    // historical.
    //
    // Lettered "r", for rails, because L5a-L5k are already taken
    // by the route-reachability block below and this belongs with
    // L5 rather than at the end of that sequence.
    // ---- L5r MADE EXECUTABLE-AWARE BY CP197 ----
    //
    // It scanned RAW module source and fired on a COMMENT. The
    // comment is in PayoutObservability's secret sweep and
    // explains that a TRON-shaped address is REFUSED inside an
    // operator note - the opposite of declaring a rail. Naming a
    // chain in order to reject it is not selecting it.
    //
    // L5a and L5b two lines below already scan executableSource;
    // L5r had simply never been converted. The claim is about
    // what the payment layer DOES, so the scan is over executable
    // source. STRING LITERALS SURVIVE the stripper, so
    // `const RAIL = "tron"` and an import both still fail - only
    // prose is exempt, and prose declares nothing.
    //
    // package.json is scanned RAW on purpose: JSON has no
    // comments, so every occurrence there is a real dependency.
    const RAILS = /stripe|coinbase|paypal|binance|tron|circle/i;

    // ---- CP220: THE CANONICAL VOCABULARY IS EXEMPT ----
    //
    // NetworkRegistry.js declares KNOWN_NETWORKS - "USDT_TRON" and
    // five more - as string literals, which the stripper keeps.
    // Naming a chain so it can be REFUSED is not declaring a
    // dependency on it: what money may move on is the ALLOWLIST,
    // and both allowlists are empty. Same distinction this file's
    // own comment above already draws for prose.
    //
    // Narrow by construction: only the vocabulary declaration is
    // blanked, so a rail named anywhere else in that file - an
    // import, a credential, a constant - still fails. L5r2 below
    // proves the scanner still catches a real declaration.
    // CP229 extends the same narrow exemption to the token
    // standard table, for the identical reason: TOKEN_STANDARD
    // maps each ALREADY-KNOWN network to the standard USDT uses
    // on it, so a configuration can be checked AGAINST it. It
    // selects nothing, both allowlists are still empty, and a
    // rail named anywhere else in that file still fails.
    const withoutVocabulary = (name, source) => {

        if (name === "NetworkRegistry.js") {
            return source.replace(
                /export const KNOWN_NETWORKS = Object\.freeze\(\[[\s\S]*?\]\);/,
                "");
        }

        if (name === "NetworkActivationContract.js") {
            return source.replace(
                /export const TOKEN_STANDARD = Object\.freeze\(\{[\s\S]*?\}\);/,
                "");
        }

        // The manual payout rail. ONLY the allowlist declaration
        // is blanked: a rail named anywhere else in the contract
        // still fails (L5r-f proves it).
        if (name === "PayoutProviderContract.js") {
            return source.replace(
                /export const SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[[^\]]*\]\);/,
                "");
        }

        return source;

    };

    // ---- THE MANUAL PAYOUT RAIL (decided 2026-12) ----
    //
    // The operator opened exactly one payout rail: USDT on TRON,
    // sent by hand from the admin panel after review. TRON is a
    // CHAIN, not a provider, and these two modules exist only to
    // check addresses on it: the validator and its registration.
    // For them the chain's name is the subject, so they are held
    // to the PROVIDER list instead - stripe, coinbase, paypal,
    // binance, circle - and any of those still fails here.
    const PROVIDERS = /stripe|coinbase|paypal|binance|circle/i;
    const PAYOUT_CHAIN_MODULES = new Set([
        "TronAddressValidator.js",
        "registerPayoutValidators.js"
    ]);

    const namesARail = (name) => {
        const source = withoutVocabulary(name,
            executableSource(read(`server/payments/${name}`)));
        return PAYOUT_CHAIN_MODULES.has(name)
            ? PROVIDERS.test(source)
            : RAILS.test(source);
    };

    // ========================================================
    // CP397: THE CANONICAL FILE IS SCANNED TOO, AND EXEMPTED
    // BY EXACT PATH - NOT BY DIRECTORY, NOT BY PATTERN
    // ========================================================
    //
    // KNOWN_NETWORKS moved out of server/payments entirely, so
    // L5's 32-entry enumeration is untouched and L5r would no
    // longer see the six network names at all. That would be a
    // silent LOSS of coverage: the names would sit in a file
    // nothing scanned.
    //
    // So the scan is extended to exactly ONE additional file,
    // named in full. Its KNOWN_NETWORKS declaration is exempt for
    // the same narrow reason NetworkRegistry's was - it maps
    // already-known chains so a configuration can be checked
    // AGAINST it, it selects nothing, and both allowlists are
    // still empty. A rail named ANYWHERE ELSE in that file still
    // fails, which L5r-c below proves on a planted name.
    const CANONICAL_NETWORK_FILE =
        "server/network/CanonicalNetworkDefinitions.js";

    const canonicalWithoutVocabulary = (source) => source
        .replace(
            /export const KNOWN_NETWORKS = Object\.freeze\(\[[\s\S]*?\]\);/,
            "");

    check("L5r and NOT ONE of them names a rail or declares a "
        + "dependency on one",
        NEUTRAL_PAYMENT_MODULES.every((name) => !namesARail(name)) &&
        !RAILS.test(read("package.json")),
        JSON.stringify(
            NEUTRAL_PAYMENT_MODULES.filter(namesARail)));

    check("L5r-b the ONE canonical network file outside "
        + "server/payments names no rail either, once its "
        + "KNOWN_NETWORKS declaration is set aside",
        !RAILS.test(canonicalWithoutVocabulary(
            executableSource(read(CANONICAL_NETWORK_FILE)))),
        CANONICAL_NETWORK_FILE);

    check("L5r-c and the exemption is NARROW - a rail named "
        + "anywhere else in that same file is still caught",
        RAILS.test(canonicalWithoutVocabulary(executableSource(
            read(CANONICAL_NETWORK_FILE)
            + '\nconst RAIL = "tron";\n'))),
        "the exemption must cover one declaration, not one file");

    check("L5r-d the exemption is keyed to an EXACT PATH, not a "
        + "directory or a pattern",
        CANONICAL_NETWORK_FILE ===
            "server/network/CanonicalNetworkDefinitions.js" &&
        fs.existsSync(path.join(REPO_ROOT, CANONICAL_NETWORK_FILE)));

    check("L5r-e and KNOWN_NETWORKS is declared ONLY there - "
        + "server/payments declares it nowhere",
        NEUTRAL_PAYMENT_MODULES.every((name) =>
            !/export const KNOWN_NETWORKS\s*=/
                .test(read(`server/payments/${name}`))));

    check("L5r2 L5r still CATCHES a real declaration - a string "
        + "literal and an import - and exempts only prose",
        RAILS.test(executableSource('const RAIL = "tron";')) &&
        RAILS.test(executableSource(
            'import c from "coinbase-commerce";')) &&
        !RAILS.test(executableSource(
            "// a TRON-shaped address is refused here\n")) &&
        !RAILS.test(executableSource("/* not stripe */\n")),
        "a comment declares no dependency; a string literal does");

    check("L5r-f the payout exemption is NARROW - the contract's "
        + "allowlist declaration only, and a provider in the chain "
        + "modules is still caught",
        RAILS.test(withoutVocabulary("PayoutProviderContract.js",
            'export const SUPPORTED_PAYOUT_NETWORKS = '
            + 'Object.freeze(["USDT_TRON"]);\nconst RAIL = "tron";\n')) &&
        !RAILS.test(withoutVocabulary("PayoutProviderContract.js",
            'export const SUPPORTED_PAYOUT_NETWORKS = '
            + 'Object.freeze(["USDT_TRON"]);\n')) &&
        PROVIDERS.test(executableSource(
            'import c from "coinbase-commerce";')),
        "one declaration and two named files, not a pattern");

    check("L5r-g the payout allowlist is EMPTY (payouts off, Sir's "
        + "decision 13 Dec 2026)",
        /export const SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\);/
            .test(read("server/payments/PayoutProviderContract.js")),
        "opening a second chain is a decision, not a drive-by");

    // ---- the money boundary, on the whole reachable set ----
    const reachable = [
        paymentsSource,
        read("server/payments/PaymentEventIngestion.js"),
        read("server/payments/signature.js"),
        read("server/middleware/rawBody.js")
    ].map(executableSource).join("\n");

    check("L5a nothing reachable from the route updates wallets",
        !/\bUPDATE\s+wallets\b/i.test(reachable));

    check("L5b nothing reachable writes the ledger",
        !/\bINSERT\s+INTO\s+wallet_transactions\b/i
            .test(reachable));

    check("L5c nothing reachable touches escrow",
        !/\b(INSERT\s+INTO|UPDATE)\s+escrows\b/i.test(reachable));

    check("L5d no wallet service is imported or called",
        !/WalletService|EscrowService|\.credit\(|\.debit\(|lockFunds/
            .test(reachable));

    // The only table it may write is payment_events, and the only
    // status it may write is RECEIVED. Matched as write
    // statements so "FOR UPDATE" and the word CREDITED in a
    // comment cannot trip it - the M6/L7 lesson.
    const insertTargets = [
        ...reachable.matchAll(/\bINSERT\s+INTO\s+(\w+)/gi)
    ].map((m) => m[1]);

    check("L5e the only table it inserts into is payment_events",
        insertTargets.length > 0 &&
        insertTargets.every((t) => t === "payment_events"),
        JSON.stringify(insertTargets));

    check("L5f its one UPDATE is the guarded promotion of a not-final " +
        "payment_events row by a final notice - nothing else",
        (() => {
        // 2026-12-07: one UPDATE, and only one. A signed FINAL notice
        // promotes the not-final row it repeats (see the ingestion
        // module, "THE ONE EXCEPTION"); PaymentEventFinalNoticeTest
        // proves each guard against PostgreSQL. This pins its shape.
        const updates = [...reachable.matchAll(/\bUPDATE\s+(\w+)\s+SET\b/gi)];
        const at = updates.length === 1 ? updates[0].index : -1;
        const statement = at >= 0
            ? reachable.slice(at, reachable.indexOf("`", at)) : "";
        return updates.length === 1 &&
            updates[0][1] === "payment_events" &&
            /SET finalised = TRUE/.test(statement) &&
            /AND finalised = FALSE/.test(statement) &&
            /AND signature_verified = TRUE/.test(statement) &&
            /reference IS NOT DISTINCT FROM/.test(statement) &&
            !/user_id/.test(statement);
    })());

    check("L5g the only status it can write is RECEIVED",
        !/'CREDITED'/.test(reachable) &&
        !/'REJECTED'/.test(reachable) &&
        /'RECEIVED'/.test(reachable));

    check("L5h it never accepts a user id from the payload",
        /NULL/.test(
            read("server/payments/PaymentEventIngestion.js")) &&
        !/user_id\s*=\s*\$/i.test(reachable));

    // ---- Stage 3: the reference joins the forbidden set ----
    //
    // A deposit reference is the only beneficiary selector this
    // system accepts, so a copy of one sitting in a log file is a
    // copy of the thing that decides where money goes. It is
    // added to the scanner rather than exempted from it.
    const logArguments = [
        ...reachable.matchAll(/console\.\w+\(([^;]*)\)/g)
    ].map((match) => match[1]);

    check("L5i no log line touches a reference, secret, " +
        "signature, raw body or envelope",
        logArguments.every((argument) =>
            !/reference|secret|signature|raw|envelope|body|hash/i
                .test(argument)),
        JSON.stringify(logArguments));

    // A scanner that matched nothing would pass this section
    // vacuously. Injecting a real leak proves it still bites -
    // the same discipline the M6 and L7 fixes established.
    check("L5j the scanner still catches an injected reference " +
        "leak",
        ![
            ...`${reachable}\nconsole.error("x", reference);`
                .matchAll(/console\.\w+\(([^;]*)\)/g)
        ].map((match) => match[1])
            .every((argument) => !/reference/i.test(argument)));

    check("L5k ingestion captures the reference but never " +
        "resolves it",
        /reference/.test(
            executableSource(
                read("server/payments/PaymentEventIngestion.js"))) &&
        !/deposit_intents|hashReference|createHash/.test(
            executableSource(
                read("server/payments/PaymentEventIngestion.js"))),
        "resolution belongs to the credit transaction, not here");

    check("L6 no provider dependency was added",
        !/stripe|coinbase|paypal|binance|@tronweb/i.test(
            read("package.json")));

    // Scanned as ROUTE PATHS, not as free text. The first form of
    // this assertion matched /deposit|withdraw/ anywhere in the
    // router sources and failed on wallet.routes.js:241, where
    // the pre-existing devOnly /test-credit endpoint passes the
    // string "DEPOSIT" to credit() as a TRANSACTION TYPE. That is
    // a ledger label, not an endpoint, and the check was wrong
    // rather than the code.
    const declaredRoutes = routeFiles.flatMap((name) => [
        ...read(`server/routes/${name}`).matchAll(
            /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g)
    ].map((match) => ({ file: name, method: match[1], path: match[2] })));

    const declaredPaths = declaredRoutes.map((route) => route.path);

    // ---- THE ADMIN PANEL'S TWO LISTINGS (b8862b2) ----
    //
    // GET /deposits and GET /withdrawals in admin.routes.js are
    // the operator's read-only tables, mounted under /api/admin
    // behind authenticate + requireAdmin. They read rows and
    // reserve, credit or send nothing. Named by FILE and METHOD,
    // so a POST there, or the same path in any other router, is
    // still caught (L7c).
    const isAdminListing = (route) =>
        route.file === "admin.routes.js" &&
        route.method === "get" &&
        (route.path === "/deposits" || route.path === "/withdrawals");

    // Re-pointed at the Phase 011 Stage 4 boundary. Signature
    // verification must still bring no endpoint with it. The one
    // money route that exists is Stage 4's reviewed withdrawal
    // reservation, named here rather than excused by pattern.
    const REVIEWED_MONEY_PATHS = new Set([
        "/withdrawals",
        "/withdrawals/:id/cancel"
    ]);

    const unreviewedMoneyRoutes = declaredRoutes.filter((route) =>
        /deposit|withdraw/i.test(route.path) &&
        !REVIEWED_MONEY_PATHS.has(route.path) &&
        !isAdminListing(route));

    check("L7 the only deposit or withdrawal route path is the " +
        "one Stage 4 reviewed (plus the admin panel's read-only " +
        "listings)",
        unreviewedMoneyRoutes.length === 0,
        JSON.stringify(unreviewedMoneyRoutes));

    check("L7c the admin exemption is narrow - a POST there, or " +
        "the same path in another router, is still caught",
        isAdminListing({ file: "admin.routes.js", method: "get", path: "/deposits" }) &&
        !isAdminListing({ file: "admin.routes.js", method: "post", path: "/deposits" }) &&
        !isAdminListing({ file: "wallet.routes.js", method: "get", path: "/deposits" }));

    check("L7b the scanner really did find the route table",
        declaredPaths.length > 10,
        `only ${declaredPaths.length} routes parsed`);

    check("L8 the raw-body middleware touches no wallet or " +
        "database",
        !/wallet|pool|database|escrow/i.test(
            read("server/middleware/rawBody.js")
                .replace(/^\s*\/\/.*$/gm, "")));

} finally {

    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
