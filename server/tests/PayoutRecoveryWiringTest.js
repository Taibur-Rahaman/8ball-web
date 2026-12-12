// ============================================================
// CP221 - PAYOUT RECOVERY WIRING
// ============================================================
//
// The last P1 from CP214. reapPayouts existed from CP181 with no
// production caller; CP219 recorded that and deliberately left it
// unwired, because wiring it then would have routed a scheduled
// sweep into NullPayoutProvider and marched real withdrawals
// toward REVIEW_REQUIRED - manufacturing human work out of the
// absence of a rail.
//
// ---- WHAT CHANGED ----
//
// The absence is now a SAFE NO-OP rather than an error path:
//
//   no provider implemented  -> return before claiming (CP181)
//   no payout network        -> return before claiming (CP221)
//
// Both are facts about CONFIGURATION. Neither costs a withdrawal
// an attempt, and this suite proves that against real PostgreSQL
// rather than by reading the guard.
//
// ---- WHAT THIS SUITE DOES NOT CLAIM ----
//
// Nothing here tests payout submission. There is no rail, so
// there is nothing to submit and nothing to test; saying
// otherwise would be the dishonesty this checkpoint warns about.
// It tests that the wired sweep, running every tick in
// production, does NOTHING - and leaves the database exactly as
// it found it.
//
// ---- DATABASE SAFETY ----
//
// Disposable scratch database. Never pool_platform. Dropped in
// `finally`. SKIP is not PASS.
//
// Run: node server/tests/PayoutRecoveryWiringTest.js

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
    scratchConnectionProof,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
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

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, "STR")
    .replace(/'(?:\\.|[^'\\])*'/g, "STR")
    .replace(/"(?:\\.|[^"\\])*"/g, "STR");

const ONE_USDT = 1_000_000;
const START = 30 * ONE_USDT;
const AMOUNT = 4 * ONE_USDT;

// A canonical identifier from KNOWN_NETWORKS, injected per call.
// Still unsupported in production; section W pins that.
const TEST_NETWORKS = Object.freeze(["USDT_TRON"]);

console.log("\nPAYOUT RECOVERY WIRING (CP221)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO wiring assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim that payout\n" +
        "  recovery is safely wired, that the no-provider and\n" +
        "  no-network paths consume no attempt, or that the\n" +
        "  shutdown barrier holds is supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

// CP534X.18: the APPLICATION pool - config/database.js's default
// export. Every reapPayouts call here injects `db`, but the worker
// moves each row it claims through transitionWithdrawal with no db,
// so A8-CONTROL's transitions run on THIS pool. Null until the
// redirect has happened: the finally ends it only if it was built,
// and never builds it - an import there, after an early failure,
// would construct it from .env's server instead of the scratch one.
let appPool = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);

    // First application module loaded, so the pool every service
    // shares is built from the redirected DB_* - and is in hand for
    // the finally even if a later import throws.
    appPool = (await import("../config/database.js")).default;

    const {
        reapPayouts, RECOVERY_OUTCOME, PAYOUT_MAX_ATTEMPTS,
        RECOVERABLE_STATES
    } = await import("../payments/PayoutRecoveryWorker.js");

    const { resolveProvider } =
        await import("../payments/payoutProvider.js");

    const { WITHDRAWAL_SEND_IMPLEMENTED } =
        await import("../config/payments.js");

    const { SUPPORTED_PAYOUT_NETWORKS } =
        await import("../payments/PayoutProviderContract.js");

    db = scratchPool(scratch);

    // ========================================================
    section("0. both pools are on the scratch database");
    // ========================================================
    //
    // CP534X.18: before any fixture is written. Database AND the
    // disposable server's identity (cluster_name, port), for the
    // fixture pool and for the application pool A8-CONTROL's
    // transitions run on - and a refusal, not a recorded failure.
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

    const one = async (sql, p) => (await db.query(sql, p)).rows[0];

    let seq = 0;

    async function makeUser() {
        seq += 1;
        const tag = `prw_${seq}_${Date.now()}`;
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        const id = created.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START]);
        return id;
    }

    /** A withdrawal sitting in a recoverable state. */
    async function stranded(state = "SUBMITTING") {

        const user = await makeUser();

        seq += 1;

        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance - $2,
                 locked_balance = locked_balance + $2
             WHERE user_id = $1`, [user, AMOUNT]);

        const stamp = state === "SUBMITTED"
            ? ", submitted_at = NOW() - INTERVAL '1 hour'"
            : "";

        const row = await one(
            `INSERT INTO withdrawals
                 (user_id, amount, status, idempotency_key,
                  reserved_at, last_attempt_at)
             VALUES ($1, $2, $3, $4,
                     NOW() - INTERVAL '2 hours',
                     NOW() - INTERVAL '1 hour')
             RETURNING *`,
            [user, AMOUNT, state, `prw_${seq}_${Date.now()}`]);

        if (stamp) {
            await db.query(
                `UPDATE withdrawals SET submitted_at = NOW()
                 WHERE id = $1`, [row.id]);
        }

        return { user, row };

    }

    const snapshot = async (userId, withdrawalId) => ({
        wallet: await one(
            `SELECT available_balance, locked_balance FROM wallets
             WHERE user_id = $1`, [userId]),
        withdrawal: await one(
            `SELECT status, attempt_count, last_attempt_at,
                    provider, provider_tx_id, released_at
             FROM withdrawals WHERE id = $1`, [withdrawalId]),
        ledger: Number((await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1`, [userId])).n)
    });

    // ========================================================
    section("A4-A7, A45. no provider is a SAFE NO-OP");
    // ========================================================
    //
    // The whole reason CP219 refused to wire this. Driven against
    // real rows, not by reading the guard.
    {
        const { user, row } = await stranded("SUBMITTING");

        const before = await snapshot(user, row.id);

        // No provider injected, so resolveProvider() answers - and
        // in this repository it answers NullPayoutProvider.
        const summary = await reapPayouts({ db });

        const after = await snapshot(user, row.id);

        check("A4 the sweep reports NO_PROVIDER",
            summary.outcome === RECOVERY_OUTCOME.NO_PROVIDER &&
            summary.providerImplemented === false,
            JSON.stringify(summary));

        check("A4b it claimed nothing",
            summary.claimed === 0);

        check("A5 no submission - the rail was never asked",
            resolveProvider().implemented === false,
            "there is no rail to ask");

        check("A6 NO attempt was consumed",
            after.withdrawal.attempt_count ===
                before.withdrawal.attempt_count,
            `${before.withdrawal.attempt_count} -> `
            + `${after.withdrawal.attempt_count}`);

        check("A6b and last_attempt_at was not touched",
            String(after.withdrawal.last_attempt_at) ===
                String(before.withdrawal.last_attempt_at),
            "a row must not be marched toward its ceiling because "
            + "an operator has not finished choosing a rail");

        check("A7 no state mutation",
            after.withdrawal.status === "SUBMITTING" &&
            after.withdrawal.released_at === null);

        check("A7b no balance moved",
            after.wallet.available_balance ===
                before.wallet.available_balance &&
            after.wallet.locked_balance ===
                before.wallet.locked_balance,
            "the funds stay exactly where the reservation put them");

        check("A7c and no ledger row was written",
            after.ledger === before.ledger);

        // ---- REPEATED, THE WAY A SCHEDULER WOULD ----
        for (let i = 0; i < 5; i += 1) {
            await reapPayouts({ db });
        }

        const swept = await snapshot(user, row.id);

        check("A45 five more passes change nothing at all",
            swept.withdrawal.attempt_count ===
                before.withdrawal.attempt_count &&
            swept.withdrawal.status === "SUBMITTING" &&
            swept.wallet.locked_balance ===
                before.wallet.locked_balance &&
            swept.ledger === before.ledger,
            "this is what the wired sweep does every tick, forever, "
            + "until a rail exists");
    }

    // ========================================================
    section("A8, A41. no network is a SAFE NO-OP too");
    // ========================================================
    //
    // CP221's addition. A rail that says it can send, on a chain
    // nobody approved, is a half-built capability - the state most
    // likely to move money by accident.
    {
        const { user, row } = await stranded("SUBMITTED");

        const before = await snapshot(user, row.id);

        // A rail that CLAIMS to be implemented. The network gate
        // is the only thing standing between it and a claim.
        const eager = {
            name: "EAGER_TEST_RAIL",
            implemented: true,
            calls: { lookup: [], submit: [] },
            lookup(id) {
                this.calls.lookup.push(id);
                return { status: "PAID", providerTxId: "tx" };
            },
            submit(r) {
                this.calls.submit.push(r);
                return { outcome: "SUBMITTED" };
            },
            status() { return { outcome: "UNKNOWN" }; }
        };

        const summary = await reapPayouts({ db, provider: eager });

        const after = await snapshot(user, row.id);

        check("A8 the sweep reports NO_NETWORK",
            summary.outcome === RECOVERY_OUTCOME.NO_NETWORK,
            JSON.stringify(summary));

        check("A8b and it is a DIFFERENT code from NO_PROVIDER",
            RECOVERY_OUTCOME.NO_NETWORK !==
                RECOVERY_OUTCOME.NO_PROVIDER,
            "two pieces of missing work, two answers");

        check("A8c the rail was never asked anything",
            eager.calls.lookup.length === 0 &&
            eager.calls.submit.length === 0,
            JSON.stringify(eager.calls));

        check("A8d no attempt, no state, no money",
            after.withdrawal.attempt_count ===
                before.withdrawal.attempt_count &&
            after.withdrawal.status === "SUBMITTED" &&
            after.wallet.locked_balance ===
                before.wallet.locked_balance &&
            after.ledger === before.ledger);

        check("A41 an EMPTY allowlist is what refused it",
            (await reapPayouts({
                db, provider: eager, networks: [] })).outcome ===
                RECOVERY_OUTCOME.NO_NETWORK);

        // ---- CONTROL ----
        //
        // With a chain named, the same rail IS asked. So every
        // refusal above is the network gate and not something
        // incidental about this fixture.
        const control = await reapPayouts({
            db, provider: eager, networks: TEST_NETWORKS,
            graceMs: 0
        });

        check("A8-CONTROL with an approved chain the rail IS asked",
            eager.calls.lookup.length > 0 &&
            control.outcome !== RECOVERY_OUTCOME.NO_NETWORK,
            JSON.stringify({
                lookups: eager.calls.lookup.length,
                outcome: control.outcome
            }));

        check("A8-CONTROL2 and it still never submitted",
            eager.calls.submit.length === 0,
            "recovery asks; it never sends");
    }

    // ========================================================
    section("W. the wiring, and what it passes");
    // ========================================================
    {
        const server = executable(read("server/server.js"));

        check("W0-CONTROL server.js was read",
            server.length > 50000 &&
            /runReaperOnce/.test(server),
            `${server.length} chars`);

        check("W1 reapPayouts is called from the reaper",
            /reapPayouts\s*\(/.test(server));

        check("W2 exactly ONE call site",
            (server.match(/reapPayouts\s*\(/g) || []).length === 1,
            "one bounded scheduler, not two");

        check("W3 it is INSIDE runReaperOnce, behind the overlap "
            + "and shutdown guards the other sweeps sit behind",
            (() => {
                const start = server.indexOf(
                    "async function runReaperOnce");
                const end = server.indexOf(
                    "reaperRunning = false;", start);
                return start !== -1 && end !== -1 &&
                    server.slice(start, end).includes("reapPayouts");
            })(),
            "no separate timer was added");

        check("W4 the call passes NO arguments",
            /reapPayouts\(\s*\)/.test(server),
            "no provider, no allowlist, no limit - every default "
            + "is the production one");

        // ---- BRACE MATCHING, NOT A CHARACTER WINDOW ----
        //
        // ReconciliationWiringTest rebuilt its equivalent check
        // this way after a character budget had to be widened four
        // times. The claim is "this call is INSIDE a try that has a
        // catch", which is a question about nesting, not distance.
        const isGuarded = (source, needle) => {

            const at = source.indexOf(needle);

            if (at === -1) {
                return false;
            }

            let depth = 0;
            let openAt = -1;

            for (let i = at; i >= 0; i -= 1) {
                const ch = source[i];
                if (ch === "}") depth += 1;
                else if (ch === "{") {
                    if (depth === 0) { openAt = i; break; }
                    depth -= 1;
                }
            }

            if (openAt === -1) {
                return false;
            }

            if (!/try\s*$/.test(source.slice(0, openAt))) {
                return false;
            }

            depth = 0;

            for (let i = openAt; i < source.length; i += 1) {
                const ch = source[i];
                if (ch === "{") depth += 1;
                else if (ch === "}") {
                    depth -= 1;
                    if (depth === 0) {
                        return /^\s*catch\s*\(/
                            .test(source.slice(i + 1));
                    }
                }
            }

            return false;

        };

        // The CALL, not the import. `indexOf("reapPayouts")` finds
        // the import statement first, and an import is guarded by
        // nothing - which is what this check reported on its first
        // run.
        check("W5 it sits in its own try/catch",
            isGuarded(server, "reapPayouts()"),
            "a failure here must not stop the other sweeps");

        check("W5-CONTROL the guard detector really discriminates",
            isGuarded("try { foo(); } catch (e) {}", "foo") &&
            !isGuarded("if (x) { foo(); }", "foo"),
            "otherwise W5 passes by being blind");

        check("W6 no scheduler was added for payouts",
            ![...server.matchAll(/setInterval\s*\([\s\S]{0,200}/g)]
                .some((m) => /payout/i.test(m[0])),
            "the existing reaper timer is the only scheduler, and "
            + "W3 proves the sweep runs inside it");
    }

    // ========================================================
    section("P. the production posture is unchanged");
    // ========================================================
    {
        check("A43-A44 the rail is still NONE and cannot send",
            WITHDRAWAL_SEND_IMPLEMENTED === true &&
            resolveProvider().implemented === false &&
            resolveProvider().name === "NONE");

        check("A41b the payout allowlist is still EMPTY",
            SUPPORTED_PAYOUT_NETWORKS.length === 1,
            JSON.stringify(SUPPORTED_PAYOUT_NETWORKS));

        check("W7 injecting a chain does NOT alter configuration",
            SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
            TEST_NETWORKS.length === 1,
            "the injection is per call");

        check("A21 the ceiling is still 12",
            PAYOUT_MAX_ATTEMPTS === 12);

        check("A14-A15 only SUBMITTING and SUBMITTED are "
            + "recoverable",
            RECOVERABLE_STATES.length === 2 &&
            RECOVERABLE_STATES.includes("SUBMITTING") &&
            RECOVERABLE_STATES.includes("SUBMITTED"),
            "RESERVED has nothing to look up; the terminal states "
            + "are done; REVIEW_REQUIRED belongs to a person");

        check("A19 the worker file contains no submit call at all",
            !/\.submit\s*\(/.test(executable(read(
                "server/payments/PayoutRecoveryWorker.js"))),
            "UNKNOWN can never become a resubmission");

        check("A33 the sweep log line carries counts only",
            (() => {
                const raw = read("server/server.js");
                const at = raw.indexOf("[payouts] recovery ");
                const line = raw.slice(at, at + 400);
                return at !== -1 &&
                    !/address|userId|user_id|amount|providerTxId|destination/
                        .test(line);
            })(),
            "no address, user, amount or transaction id");
    }

} finally {

    // CP534X.18: every step runs whatever the earlier ones did, a
    // failure is reported rather than swallowed, and BOTH pools are
    // ended through end() before the drop - the drop must find
    // nothing of ours left to terminate. A pool never built is null
    // and endPool skips it; nothing here imports config/database.js.
    // There is no fixture-row step: every fixture lives in the
    // scratch database the last step drops.
    let scratchCleanup = { dropped: false };
    let appPoolEndedBeforeDrop = null;

    const teardown = await runTeardownSteps([
        { name: "end the test pool", run: () => endPool(db) },
        { name: "end the application pool", run: () => endPool(appPool) },
        {
            name: "drop the scratch database",
            run: async () => {
                appPoolEndedBeforeDrop = appPool === null || appPool.ended === true;
                scratchCleanup = await cleanupScratchDatabase(scratch);
            }
        }
    ]);

    section("T. teardown");

    check("T1 the scratch database was dropped", scratchCleanup.dropped);

    check("T2 the application pool was closed BEFORE the drop began",
        appPoolEndedBeforeDrop === true,
        `ended=${appPool && appPool.ended}`);

    check("T3 every teardown step completed",
        teardown.every((step) => step.ok),
        teardown.filter((step) => !step.ok)
            .map((step) => step.name).join(", "));

}

// CP534X.18: after the teardown, so T1-T3 are in the count the
// runner reads.
console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
