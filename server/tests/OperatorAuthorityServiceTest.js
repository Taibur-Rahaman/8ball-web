// ============================================================
// OPERATOR AUTHORITY - REAL POSTGRESQL
// ============================================================
//
// CP188. The first authorization model this repository has had,
// and the proof that it grants nobody by default.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
// Migration 015 creates a table and inserts NOTHING. A fresh
// database and a ten-year-old one both end that migration with
// zero operators, no user becomes one by registering, and there
// is no DEFAULT that could make either happen.
//
// ---- SKIP IS NOT PASS ----
// Sections A and D need PostgreSQL. Section S does not and always
// runs, because "this module imports no wallet" is answerable
// from source alone.
//
// Run: node server/tests/OperatorAuthorityServiceTest.js

import "dotenv/config";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import {
    assertNotProduction,
    scratchDatabaseName,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    dropScratchDatabase,
    redirectProcessToScratch,
    scratchPool,
    originalDatabaseName,
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import { disposableOptInAbsent } from "./support/disposableDatabase.js";
import { endPool, runTeardownSteps } from "./support/suiteTeardown.js";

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

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nOPERATOR AUTHORITY\n");

// ============================================================
// PRE-FLIGHT - BEFORE ANY APPLICATION IMPORT
// ============================================================
//
// CP179.1 is the checkpoint that learned this: config/database.js
// builds its Pool at module load from DB_NAME, so the redirect
// must precede every import that reaches it.

const productionName = originalDatabaseName();

const permission = await checkCreateDatabasePermission();

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

// CP534X.23: NO opt-in at all is a SKIP, decided here - before the
// redirect (which refuses without it) and before any application
// module is imported. Any OTHER opt-in problem - a value that is
// not "1", a forbidden port, an opt-in from .env - is someone
// trying to opt in, and still fails closed in the redirect below.
if (disposableOptInAbsent()) {
    console.log("\n  SKIPPED - ALLOW_DISPOSABLE_TEST_DATABASE is not set; " +
        "no disposable database was named, so nothing ran.\n");
    process.exit(2);
}

redirectProcessToScratch(scratch);

// CP534X.23: the APPLICATION pool - config/database.js's default
// export - taken right after the redirect and before the first
// application import, so it is built from the redirected DB_* and is
// in hand for the finally. The suite's own D0 check queries it, so it
// holds a connection by the end; left open, the drop's backend
// termination killed it (57P01). Building it opens nothing.
const appPool = (await import("../config/database.js")).default;

// ============================================================
section("S. the authority layer touches no money");
// ============================================================

const serviceSource = read("server/auth/OperatorAuthorityService.js");
const serviceCode = executable(serviceSource);

const scriptSource = read("scripts/grant-operator-authority.mjs");

const {
    AUTHORITY,
    GRANTABLE,
    AUTHORITY_ERROR,
    isKnownAuthority,
    hasAuthority,
    grantAuthority,
    revokeAuthority,
    listAuthorities
} = await import("../auth/OperatorAuthorityService.js");

const {
    parseProvisioningArgs,
    validateProvisioningArgs
} = await import("../../scripts/grant-operator-authority.mjs");

check("S0 the extraction is not vacuous",
    serviceSource.length > 1000 &&
    serviceSource.length > serviceCode.length);

// ---- A30: NO MONEY MODULE IS REACHABLE ----
const MONEY_IMPORT =
    /from\s+"[^"]*(WalletService|EscrowService|WithdrawalSettlementService|WithdrawalService|WithdrawalCancellationAdapter|payoutProvider|PayoutRecoveryWorker|LedgerReconciliation)[^"]*"/;

check("S1 (A30) the authority service imports NO wallet, escrow, "
    + "settlement or payout module",
    !MONEY_IMPORT.test(serviceSource),
    JSON.stringify(serviceSource.match(MONEY_IMPORT)));

check("S1b and S1 would catch one",
    MONEY_IMPORT.test(
        `${serviceSource}\nimport x from "../services/WalletService.js";`));

check("S2 it imports exactly one module - the pool it reads",
    (serviceSource.match(/^import [\s\S]*?;$/gm) || []).length === 1 &&
    /config\/database\.js/.test(serviceSource),
    JSON.stringify(serviceSource.match(/^import [\s\S]*?;$/gm)));

check("S3 it writes no balance and no ledger row",
    !/wallet_transactions|available_balance|locked_balance|escrows/
        .test(serviceCode));

check("S4 the only table it touches is user_authorities",
    (() => {
        const tables = [...new Set(
            (serviceCode.match(/(?:FROM|INTO|UPDATE)\s+(\w+)/g) || [])
                .map((m) => m.split(/\s+/)[1]))];

        return tables.length === 1 &&
            tables[0] === "user_authorities";
    })(),
    JSON.stringify(serviceCode.match(/(?:FROM|INTO|UPDATE)\s+\w+/g)));

check("S5 (A29) it stores no password, token or secret",
    !/password|token|secret|hash|privateKey|mnemonic/i
        .test(serviceCode) &&
    !/password|token|secret|hash/i.test(
        read("database/migrations/015_user_authorities.sql")
            .split("COMMENT ON")[0]
            .replace(/--.*$/gm, "")));

check("S6 (A11 source half) it reads no environment variable",
    !/process\.env/.test(serviceCode),
    "an env-named operator is how a copied value grants privilege");

check("S7 no production module imports the provisioning script",
    (() => {
        const importers = [];

        const walk = (dir) => {
            for (const entry of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {

                const rel = `${dir}/${entry.name}`;

                if (entry.isDirectory()) {
                    if (entry.name !== "tests" &&
                        entry.name !== "node_modules") {
                        walk(rel);
                    }
                    continue;
                }

                // A COMMENT IMPORTS NOTHING.
                // OperatorAuthorityService's header points a
                // reader at the provisioning script, in prose,
                // having imported nothing. Scanning raw source
                // read that as a caller - the same lexical
                // mistake CP186 fixed in PayoutRecoveryWorker
                // S18. "Runs provisioning" is an import or a
                // call, so the scan is over executable source.
                // The module that DEFINES grant/revoke is not a
                // caller of them - the same exclusion
                // PayoutRecoveryWorkerTest S18 makes for the
                // worker that defines reapPayouts.
                if (rel.endsWith("auth/OperatorAuthorityService.js")) {
                    continue;
                }

                if (entry.name.endsWith(".js") &&
                    /grant-operator-authority|grantAuthority\s*\(|revokeAuthority\s*\(/
                        .test(executable(read(rel)))) {
                    importers.push(rel);
                }

            }
        };

        walk("server");

        return importers.length === 0;
    })(),
    "P10: nothing runs provisioning at startup");

check("S8 (P10) server.js does not reference provisioning",
    !/grant-operator-authority|grantAuthority/
        .test(executable(read("server/server.js"))));

check("S9 (P11) the script names no environment variable as an "
    + "authority source",
    !/process\.env\.[A-Z_]*(OPERATOR|ADMIN|GRANT|ROLE)/
        .test(scriptSource));

// ---- THE VOCABULARY ----

check("S10 (A8) exactly two capabilities, and no ADMIN",
    JSON.stringify(Object.values(AUTHORITY).sort()) ===
        JSON.stringify([
            "RECONCILIATION_OPERATOR",
            "WITHDRAWAL_REVIEW_OPERATOR"
        ]) &&
    !/ADMIN|SUPERADMIN|\bROOT\b|MASTER/
        .test(JSON.stringify(AUTHORITY)),
    JSON.stringify(AUTHORITY));

check("S11 the application vocabulary matches the migration's "
    + "CHECK constraint exactly",
    (() => {
        const sql = read(
            "database/migrations/015_user_authorities.sql");

        return Object.values(AUTHORITY).every((name) =>
            new RegExp(`'${name}'`).test(sql));
    })());

check("S12 (A7/A30) the money capability is NOT grantable",
    GRANTABLE.includes(AUTHORITY.RECONCILIATION_OPERATOR) &&
    !GRANTABLE.includes(AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR) &&
    GRANTABLE.length === 1);

check("S13 (A8-A15) isKnownAuthority is exact and "
    + "prototype-proof",
    isKnownAuthority("RECONCILIATION_OPERATOR") === true &&
    isKnownAuthority("reconciliation_operator") === false &&
    isKnownAuthority(" RECONCILIATION_OPERATOR ") === false &&
    isKnownAuthority("RECONCILIATION") === false &&
    ["__proto__", "constructor", "prototype", "toString",
        "hasOwnProperty", "valueOf"].every((key) =>
        isKnownAuthority(key) === false));

// ---- PROVISIONING ARGUMENT VALIDATION (P1-P4, P12, P13) ----

check("S14 (P1) a missing target is refused",
    validateProvisioningArgs({
        authority: AUTHORITY.RECONCILIATION_OPERATOR }).ok === false);

check("S15 (P2) a malformed target is refused",
    ["abc", "", null, 7, "__proto__"].every((user) =>
        validateProvisioningArgs({
            user,
            authority: AUTHORITY.RECONCILIATION_OPERATOR
        }).ok === false));

const TARGET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRANTER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

check("S16 (P3) a missing authority is refused",
    validateProvisioningArgs({ user: TARGET }).ok === false);

check("S17 (P4) an unknown authority is refused",
    ["ADMIN", "root", "RECONCILIATION", "__proto__"]
        .every((authority) =>
            validateProvisioningArgs({ user: TARGET, authority })
                .ok === false));

check("S18 (P6/P12/P13) an explicit, known, grantable pair is "
    + "accepted - and there is no default or search",
    validateProvisioningArgs({
        user: TARGET,
        authority: AUTHORITY.RECONCILIATION_OPERATOR
    }).ok === true &&
    !/--first-user|--any-user|LIMIT 1|ORDER BY created_at/
        .test(executable(scriptSource)),
    "the script's own comments NAME the flags it refuses to "
    + "have, so this scans executable source");

check("S18b and S18 would catch a real search - the stripper is "
    + "proved to have run",
    /--first-user/.test(scriptSource) &&
    !/--first-user/.test(executable(scriptSource)) &&
    /LIMIT 1/.test(`${executable(scriptSource)}\nLIMIT 1`));

check("S19 the money capability is refused by the SCRIPT too - "
    + "neither guard is the only one",
    validateProvisioningArgs({
        user: TARGET,
        authority: AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR
    }).ok === false);

check("S20 (A20) a self-grant is refused at the argument level",
    validateProvisioningArgs({
        user: TARGET,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: TARGET
    }).ok === false);

check("S21 the parser is strict - flags only, no positional "
    + "arguments",
    (() => {
        const a = parseProvisioningArgs([
            "--user", TARGET,
            "--authority", AUTHORITY.RECONCILIATION_OPERATOR,
            "--revoke", "--reason", "left"
        ]);

        return a.user === TARGET && a.revoke === true &&
            a.reason === "left" &&
            parseProvisioningArgs([TARGET]).user === null;
    })());

const offlinePassed = passed;
const offlineFailed = failed;

// ============================================================
// SECTIONS A-D NEED POSTGRESQL
// ============================================================

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO grant, revoke, constraint or default-authority\n" +
        "  assertion was exercised. This is SKIPPED, not PASS.\n");

    process.exit(offlineFailed === 0 ? 2 : 1);

}

console.log(`\n  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    db = scratchPool(scratch);

    // CP534X.23: the full proof - database AND the disposable
    // server's identity (cluster_name, port) - for both pools, and a
    // refusal, before any fixture is written. D0 below only ever
    // recorded a database name and carried on.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("0a this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("0b the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    const num = async (sql, params) =>
        Number((await one(sql, params)).n);

    check("D0 every participant is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch &&
        scratch !== productionName);

    let seq = 0;

    const makeUser = async () => {

        seq += 1;

        const tag = `oa_${seq}_${Date.now()}`;

        return (await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`])).rows[0].id;

    };

    // ========================================================
    section("A. no authority by default");
    // ========================================================

    check("A27 migration 015 granted NOBODY - a fresh database "
        + "has zero rows in user_authorities",
        await num(
            `SELECT COUNT(*)::int AS n FROM user_authorities`)
        === 0);

    const alice = await makeUser();
    const bob = await makeUser();

    check("A1/A4 a newly registered user holds NOTHING",
        await hasAuthority(alice,
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === false &&
        (await listAuthorities(alice, { db })).length === 0);

    check("A2 an unknown user is denied",
        await hasAuthority(
            "99999999-9999-4999-8999-999999999999",
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === false);

    check("A3/A9-A15 a malformed id, a case variant, a whitespace "
        + "variant and every prototype key are all denied",
        (await Promise.all([
            "abc", "", null, 7, "__proto__", "constructor",
            "prototype", alice.toUpperCase(), ` ${alice} `
        ].map((id) =>
            hasAuthority(id, AUTHORITY.RECONCILIATION_OPERATOR,
                { db }))))
            .every((held) => held === false));

    check("A8 an unknown authority is denied even for a real user",
        (await Promise.all([
            "ADMIN", "reconciliation_operator", "__proto__",
            "constructor", null, 7
        ].map((authority) =>
            hasAuthority(alice, authority, { db }))))
            .every((held) => held === false));

    // ========================================================
    section("B. grant and revoke");
    // ========================================================

    const granted = await grantAuthority({
        userId: alice,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        grantedBy: bob,
        db
    });

    check("A5/A22 an explicit grant works, and is explicit",
        granted.success === true && granted.created === true &&
        await hasAuthority(alice,
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === true,
        JSON.stringify(granted));

    check("B1 the row records WHO granted it and when",
        await (async () => {
            const row = await one(
                `SELECT * FROM user_authorities
                 WHERE user_id = $1`, [alice]);

            return row.granted_by === bob &&
                row.granted_at !== null &&
                row.revoked_at === null &&
                row.revoked_reason === null;
        })());

    check("A7 it grants ONLY that capability - withdrawal review "
        + "is NOT implied",
        await hasAuthority(alice,
            AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR, { db })
            === false &&
        JSON.stringify(await listAuthorities(alice, { db })) ===
            JSON.stringify(["RECONCILIATION_OPERATOR"]));

    check("A25/P7/P8 a repeated grant is IDEMPOTENT - no second "
        + "row, no error",
        await (async () => {
            const again = await grantAuthority({
                userId: alice,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: bob,
                db
            });

            const rows = await num(
                `SELECT COUNT(*)::int AS n FROM user_authorities
                 WHERE user_id = $1`, [alice]);

            return again.success === true &&
                again.created === false && rows === 1;
        })());

    check("A20 a caller cannot grant ITSELF",
        (await grantAuthority({
            userId: bob,
            authority: AUTHORITY.RECONCILIATION_OPERATOR,
            grantedBy: bob,
            db
        })).reason === AUTHORITY_ERROR.SELF_GRANT_REFUSED &&
        await hasAuthority(bob,
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === false);

    check("A21/S12 the money capability cannot be granted through "
        + "the service at all",
        (await grantAuthority({
            userId: bob,
            authority: AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR,
            db
        })).reason === AUTHORITY_ERROR.AUTHORITY_NOT_GRANTABLE &&
        await num(
            `SELECT COUNT(*)::int AS n FROM user_authorities
             WHERE authority = 'WITHDRAWAL_REVIEW_OPERATOR'`)
        === 0);

    check("A2b granting to a user who does not exist is reported, "
        + "not thrown",
        (await grantAuthority({
            userId: "99999999-9999-4999-8999-999999999999",
            authority: AUTHORITY.RECONCILIATION_OPERATOR,
            db
        })).reason === AUTHORITY_ERROR.USER_NOT_FOUND);

    // ---- REVOCATION ----

    const revoked = await revokeAuthority({
        userId: alice,
        authority: AUTHORITY.RECONCILIATION_OPERATOR,
        reason: "left the team",
        db
    });

    check("A6/A23/A24 revoke is explicit and takes effect "
        + "IMMEDIATELY - no cache, no token to expire",
        revoked.success === true && revoked.revoked === true &&
        await hasAuthority(alice,
            AUTHORITY.RECONCILIATION_OPERATOR, { db }) === false);

    check("A28 the historical row SURVIVES - revocation is a "
        + "stamp, not a DELETE",
        await (async () => {
            const row = await one(
                `SELECT * FROM user_authorities
                 WHERE user_id = $1`, [alice]);

            return row !== undefined &&
                row.revoked_at !== null &&
                row.revoked_reason === "left the team" &&
                row.granted_by === bob;
        })());

    check("A26/P9 a repeated revoke is idempotent and does NOT "
        + "re-stamp - the first revocation time is the fact",
        await (async () => {
            const before = await one(
                `SELECT revoked_at FROM user_authorities
                 WHERE user_id = $1`, [alice]);

            const again = await revokeAuthority({
                userId: alice,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                db
            });

            const after = await one(
                `SELECT revoked_at FROM user_authorities
                 WHERE user_id = $1`, [alice]);

            return again.success === true &&
                again.revoked === false &&
                String(before.revoked_at) ===
                    String(after.revoked_at);
        })());

    check("A28b a revoked grant can be granted AGAIN, as a new "
        + "row - the partial index is on active rows only",
        await (async () => {
            const regrant = await grantAuthority({
                userId: alice,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                grantedBy: bob,
                db
            });

            const rows = await num(
                `SELECT COUNT(*)::int AS n FROM user_authorities
                 WHERE user_id = $1`, [alice]);

            return regrant.created === true && rows === 2 &&
                await hasAuthority(alice,
                    AUTHORITY.RECONCILIATION_OPERATOR, { db })
                    === true;
        })());

    // ========================================================
    section("D. the schema enforces it too");
    // ========================================================

    const rejects = async (sql, params) => {
        try {
            await db.query(sql, params);
            return null;
        } catch (error) {
            return error;
        }
    };

    check("D1 the foreign key refuses an unknown user",
        (await rejects(
            `INSERT INTO user_authorities (user_id, authority)
             VALUES ($1, 'RECONCILIATION_OPERATOR')`,
            ["99999999-9999-4999-8999-999999999999"]))
            ?.code === "23503");

    check("D2 the CHECK refuses an authority outside the "
        + "vocabulary - a direct INSERT cannot invent one",
        (await rejects(
            `INSERT INTO user_authorities (user_id, authority)
             VALUES ($1, 'ADMIN')`, [bob]))
            ?.constraint === "user_authorities_authority_check");

    check("D3 authority cannot be NULL - there is no default that "
        + "could grant",
        (await rejects(
            `INSERT INTO user_authorities (user_id, authority)
             VALUES ($1, NULL)`, [bob])) !== null &&
        await (async () => {
            const column = await one(
                `SELECT column_default, is_nullable
                 FROM information_schema.columns
                 WHERE table_name = 'user_authorities'
                 AND column_name = 'authority'`);

            return column.column_default === null &&
                column.is_nullable === "NO";
        })());

    check("D4 a duplicate ACTIVE grant is refused by the partial "
        + "unique index",
        (await rejects(
            `INSERT INTO user_authorities (user_id, authority)
             VALUES ($1, 'RECONCILIATION_OPERATOR')`, [alice]))
            ?.code === "23505");

    check("D5 a revoked row must carry its stamp - a reason "
        + "without a revocation is refused",
        (await rejects(
            `INSERT INTO user_authorities
                 (user_id, authority, revoked_reason)
             VALUES ($1, 'RECONCILIATION_OPERATOR', 'why')`,
            [bob]))
            ?.constraint ===
            "user_authorities_revocation_is_consistent");

    check("D6 deleting a user with authority history is REFUSED - "
        + "no cascade destroys the evidence",
        (await rejects(`DELETE FROM users WHERE id = $1`, [alice]))
            ?.code === "23503");

    check("D7 the active index exists and is partial",
        await (async () => {
            const index = await one(
                `SELECT indexdef FROM pg_indexes
                 WHERE indexname = 'idx_user_authorities_active'`);

            return Boolean(index) &&
                /UNIQUE/.test(index.indexdef) &&
                /WHERE \(revoked_at IS NULL\)/.test(index.indexdef);
        })());

    check("D8 historical rows cannot accidentally become active - "
        + "hasAuthority filters on revoked_at IS NULL",
        await (async () => {
            const carol = await makeUser();

            await db.query(
                `INSERT INTO user_authorities
                     (user_id, authority, revoked_at)
                 VALUES ($1, 'RECONCILIATION_OPERATOR', NOW())`,
                [carol]);

            return await hasAuthority(carol,
                AUTHORITY.RECONCILIATION_OPERATOR, { db })
                === false;
        })());

    check("D9 (A7 durable half) a user holding ONLY the money "
        + "capability has NO reconciliation authority",
        await (async () => {
            const dave = await makeUser();

            // Inserted directly: the service refuses to grant it,
            // which is the point - this proves non-implication
            // even for a row that somehow exists.
            await db.query(
                `INSERT INTO user_authorities (user_id, authority)
                 VALUES ($1, 'WITHDRAWAL_REVIEW_OPERATOR')`,
                [dave]);

            return await hasAuthority(dave,
                AUTHORITY.RECONCILIATION_OPERATOR, { db })
                === false &&
                await hasAuthority(dave,
                    AUTHORITY.WITHDRAWAL_REVIEW_OPERATOR, { db })
                    === true;
        })());

    // ========================================================
    section("E. the reconciliation boundary uses it");
    // ========================================================

    const { hasReconciliationAuthority, authorizeReconciliationReview,
        REVIEW_AUTHORITY } =
        await import("../reconciliation/ReconciliationAuthority.js");

    check("E1 REVIEW_AUTHORITY is the durable capability",
        REVIEW_AUTHORITY === AUTHORITY.RECONCILIATION_OPERATOR);

    check("E2 an active grant authorizes review",
        await hasReconciliationAuthority(alice, { db }) === true &&
        (await authorizeReconciliationReview(alice, { db }))
            .authorized === true);

    check("E3 an ordinary player does not",
        await hasReconciliationAuthority(bob, { db }) === false &&
        (await authorizeReconciliationReview(bob, { db }))
            .reason === "NOT_RECONCILIATION_OPERATOR");

    check("E4 and revocation removes it immediately",
        await (async () => {
            await revokeAuthority({
                userId: alice,
                authority: AUTHORITY.RECONCILIATION_OPERATOR,
                db
            });

            return await hasReconciliationAuthority(alice, { db })
                === false;
        })());

    check("E5 an unauthenticated caller is distinguished from an "
        + "unauthorized one",
        (await authorizeReconciliationReview("", { db }))
            .reason === "NOT_AUTHENTICATED");

    // ========================================================
    section("F. nothing else moved");
    // ========================================================

    check("F1 no wallet, escrow or ledger row was created by any "
        + "of this",
        await num(
            `SELECT COUNT(*)::int AS n FROM wallets`) === 0 &&
        await num(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions`)
        === 0 &&
        await num(`SELECT COUNT(*)::int AS n FROM escrows`) === 0);

    check("F2 no withdrawal was created or touched",
        await num(
            `SELECT COUNT(*)::int AS n FROM withdrawals`) === 0);

} finally {

    // CP534X.23: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. There is no fixture-row step:
    // every fixture lives in the scratch database the last step drops.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true, `ended=${appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
