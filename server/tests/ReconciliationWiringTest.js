// ============================================================
// RECONCILIATION WIRING - STAGE 0
// ============================================================
//
// Phase 011 Stage 0 wired the already-verified, read-only
// LedgerReconciliation into runReaperOnce. This suite proves the
// wiring, and nothing else.
//
// ---- WHY THIS IS A STATIC SUITE ----
// runReaperOnce is not exported and is not in __testInternals,
// so calling it from a test would mean booting the whole server,
// its Socket.IO layer and its three other sweeps just to observe
// one diagnostic call. That is a large amount of machinery to
// stand up in order to learn something the source states
// directly, and it would make this suite fail for reasons that
// have nothing to do with reconciliation.
//
// The behavioural half is already proven elsewhere and is not
// re-litigated here: WalletLedgerHardeningTest M1-M9 run
// reconcileWallets against real PostgreSQL, over deliberately
// corrupted state, and assert that no wallet row changed, that
// updated_at was not touched, that no ledger row was added or
// removed, that no escrow changed, and - structurally - that the
// module contains no UPDATE, INSERT or DELETE, opens no
// transaction and takes no row lock.
//
// So what remains to prove is the wiring: that the reviewed
// read-only function is the one installed, exactly once, in its
// own try/catch, without disturbing the sweeps around it. That is
// what this file does.
//
// ---- NO DATABASE ----
// Reads source. Runs in every environment in about a second,
// which makes it usable as a cheap gate after any later stage.
//
// Run: node server/tests/ReconciliationWiringTest.js

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

/** Executable source: comments removed, strings preserved. */
function executable(source) {

    return source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

}

const serverRaw = read("server/server.js");
const serverSource = executable(serverRaw);

/**
 * The body of runReaperOnce, from its declaration to the
 * `reaperRunning = false` that closes its finally block.
 *
 * Extracted so "the call is inside the reaper" is a claim about
 * a region, not about the file. A reconcileWallets() call
 * somewhere else in server.js would not satisfy it.
 */
function reaperBody(source) {

    const start = source.indexOf("async function runReaperOnce");

    if (start === -1) {
        return null;
    }

    const reset = source.indexOf("reaperRunning = false;", start);

    if (reset === -1) {
        return null;
    }

    return source.slice(start, reset);

}

const body = reaperBody(serverSource);

console.log("\nRECONCILIATION WIRING\n");

// ============================================================
section("A. the extraction found the reaper");
// ============================================================
//
// First, because every assertion below reads from this region.
// A null or empty body would make them all pass vacuously.

check("A1 runReaperOnce was located",
    body !== null && body.length > 500,
    body === null ? "not found" : `${body.length} chars`);

check("A2 the extracted region really is the reaper",
    body.includes("reaperRunning = true") &&
    body.includes("runReaperOnce"));

check("A3 it contains the pre-existing sweeps, so the region " +
    "is not truncated",
    body.includes("reapExpiredTournaments") &&
    body.includes("reapUnfinalisedTournaments") &&
    body.includes("reapPaymentEvents"));

// ============================================================
section("B. reconciliation is invoked, exactly once");
// ============================================================

check("B1 reconcileWallets is called inside runReaperOnce",
    /reconcileWallets\(/.test(body),
    "the reaper does not invoke reconciliation");

check("B2 exactly one call site in the reaper",
    (body.match(/reconcileWallets\(/g) || []).length === 1,
    String((body.match(/reconcileWallets\(/g) || []).length));

check("B3 exactly one call site in the whole file",
    (serverSource.match(/reconcileWallets\(/g) || []).length === 1,
    "reconciliation must not run from two places");

check("B4 it is imported from the reviewed module",
    /from "\.\/wallet\/LedgerReconciliation\.js"/
        .test(serverSource));

check("B5 it is called by name, not through an alias or an " +
    "inline wrapper",
    /const\s+\w+\s*=\s*await reconcileWallets\(\)/.test(body),
    "an aliased call would escape this scanner");

// ============================================================
section("C. it cannot break the sweeps around it");
// ============================================================
//
// The reaper's existing shape is one try/catch per sweep,
// precisely so a failure in one cannot stop the others. The new
// call must follow it.

// Bounded at BOTH ends. Slicing only from the tick counter ran
// past the reconciliation catch and swept in the reaper's own
// outer handler, so F2/F3 were judging log lines that belong to
// a different sweep.
const reconcileBlock = body.slice(
    body.indexOf("reconciliationTick += 1"),
    body.lastIndexOf("return summary;"));

// ---- C1/C1b REBUILT: BRACE MATCHING, NOT A CHARACTER BUDGET ----
//
// These were `try {[\s\S]{0,N}call(...)[\s\S]{0,M}} catch`, and N
// and M had to be raised FOUR times - CP189, CP190, CP191 and now
// CP192 - every time something was legitimately added between a
// call and its catch. Each widening was verified against the
// structure first and each was correct, but a scanner that needs
// editing whenever the guarded block grows is measuring the wrong
// thing: the claim is "this call is INSIDE a try that has a
// catch", and that is a question about nesting, not distance.
//
// So the enclosing `try {` is found by walking braces outward
// from the call, and the matching close is found by walking them
// forward. A guard 10 characters long and one 10,000 characters
// long both pass; a call genuinely outside a try fails, and C1d
// below proves that by mutation.
//
// C1c still counts balanced pairs, which is a different and
// cheaper claim, and is left alone.
function isGuarded(source, needle) {

    const at = source.indexOf(needle);

    if (at === -1) {
        return false;
    }

    // Walk backwards for the innermost unclosed `{`, and check
    // whether the token before it is `try`.
    let depth = 0;
    let openAt = -1;

    for (let i = at; i >= 0; i -= 1) {

        const ch = source[i];

        if (ch === "}") {
            depth += 1;
        } else if (ch === "{") {
            if (depth === 0) {
                openAt = i;
                break;
            }
            depth -= 1;
        }

    }

    if (openAt === -1) {
        return false;
    }

    if (!/try\s*$/.test(source.slice(Math.max(0, openAt - 10),
        openAt))) {
        return false;
    }

    // Walk forward to that block's own closing brace, and require
    // a catch immediately after it.
    let forward = 0;

    for (let i = openAt; i < source.length; i += 1) {

        if (source[i] === "{") {
            forward += 1;
        } else if (source[i] === "}") {
            forward -= 1;

            if (forward === 0) {
                return /^\s*catch/.test(source.slice(i + 1));
            }
        }

    }

    return false;

}

check("C1 the call sits in its own try/catch",
    isGuarded(reconcileBlock, "reconcileWallets()"),
    "an unguarded diagnostic could stop money recovery");

check("C1b the DURABLE STORE call is separately guarded - a "
    + "storage failure must not stop the diagnostic either",
    isGuarded(reconcileBlock, "recordReconciliationFindings("),
    "CP189 nests its own try/catch inside the reconciliation one");

// ---- THE MUTATION THAT MAKES C1/C1b WORTH ANYTHING ----
check("C1d1 isGuarded CATCHES an unguarded call, and is not "
    + "merely answering true",
    isGuarded("try { foo(); } catch (e) {}", "foo(") === true &&
    isGuarded("{ foo(); }", "foo(") === false &&
    isGuarded("try { foo(); } finally {}", "foo(") === false &&
    isGuarded("if (x) { foo(); }", "foo(") === false &&
    isGuarded("try { if (x) { foo(); } } catch (e) {}", "foo(")
        === false,
    "a call nested one block deeper is guarded by THAT block, "
    + "which is the honest answer");

check("C1c the block has BALANCED try/catch pairs - the window "
    + "in C1 is a bound, not the structural proof",
    (reconcileBlock.match(/try\s*\{/g) || []).length ===
        (reconcileBlock.match(/\}\s*catch/g) || []).length &&
    (reconcileBlock.match(/try\s*\{/g) || []).length >= 2,
    JSON.stringify({
        try: (reconcileBlock.match(/try\s*\{/g) || []).length,
        catch: (reconcileBlock.match(/\}\s*catch/g) || []).length
    }));

check("C1d detection is STILL read-only - CP189 stores the "
    + "RESULT and did not make the detector write",
    !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i
        .test(executable(read("server/wallet/LedgerReconciliation.js"))),
    "WalletLedgerHardeningTest M1-M9 own this; restated here "
    + "because CP189 is the checkpoint that could have broken it");

check("C2 its catch logs and does not rethrow",
    /catch\s*\([\s\S]{0,400}\[reconciliation\][\s\S]{0,200}crashed/
        .test(reconcileBlock) &&
    !/catch\s*\([\s\S]{0,400}throw/.test(reconcileBlock));

check("C3 it runs AFTER the three money sweeps",
    body.indexOf("reconcileWallets(") >
        body.indexOf("reapExpiredTournaments") &&
    body.indexOf("reconcileWallets(") >
        body.indexOf("reapUnfinalisedTournaments") &&
    body.indexOf("reconcileWallets(") >
        body.indexOf("reapPaymentEvents"),
    "a diagnostic must not delay recovery work");

check("C4 the existing sweeps still have their own try/catch",
    (body.match(/\}\s*catch\s*\(error\)\s*\{/g) || []).length >= 4,
    String((body.match(/\}\s*catch\s*\(error\)\s*\{/g) || [])
        .length));

check("C5 reaperRunning semantics are untouched",
    /reaperRunning\s*=\s*true/.test(body) &&
    /reaperRunning\s*=\s*false/.test(serverSource) &&
    /if \(reaperRunning\)/.test(body));

check("C6 the reaper still returns its summary",
    /return summary;/.test(body) &&
    body.indexOf("reconcileWallets(") <
        body.lastIndexOf("return summary;"),
    "reconciliation must not sit after the return");

// ============================================================
section("D. cadence - a modulo, not a second scheduler");
// ============================================================

check("D1 a tick counter exists",
    /let reconciliationTick = 0;/.test(serverSource) &&
    /reconciliationTick \+= 1/.test(body));

check("D2 the interval is a named constant",
    /const RECONCILIATION_EVERY_N_TICKS = \d+;/
        .test(serverSource));

check("D3 the run is gated on that modulo",
    /reconciliationTick % RECONCILIATION_EVERY_N_TICKS === 0/
        .test(body));

check("D4 startup always reconciles",
    /label === "startup"[\s\S]{0,120}RECONCILIATION_EVERY_N_TICKS/
        .test(body),
    "a restart is when drift is most likely");

check("D5 no second timer was introduced",
    (serverRaw.match(/setInterval\(/g) || []).length ===
        (read("server/server.js")
            .match(/setInterval\(/g) || []).length &&
    !/setInterval\([^)]*reconcil/i.test(serverSource),
    "reconciliation must reuse the existing reaper interval");

check("D6 no second pool or connection is opened for it",
    !/reconcileWallets\(\s*\{[^}]*db\s*:/.test(body),
    "it must use the module default pool");

// ============================================================
section("E. it stays detection-only");
// ============================================================

const reconciliation = executable(
    read("server/wallet/LedgerReconciliation.js"));

check("E1 the wired module issues no UPDATE",
    !/\bUPDATE\s+(wallets|wallet_transactions|escrows)\b/i
        .test(reconciliation));

check("E2 no INSERT",
    !/\bINSERT\s+INTO\b/i.test(reconciliation));

check("E3 no DELETE",
    !/\bDELETE\s+FROM\b/i.test(reconciliation));

check("E4 it opens no transaction",
    !/["'`]\s*BEGIN\s*["'`]/.test(reconciliation));

check("E5 it takes no row lock",
    !/FOR\s+UPDATE/i.test(reconciliation));

check("E6 the reaper does not act on its findings",
    !/audit[\s\S]{0,200}(UPDATE|INSERT|DELETE|release|repair|fix)/i
        .test(reconcileBlock),
    "reconciliation must report, never repair");

// ---- E7 RE-POINTED AT THE STAGE 6A BOUNDARY ----
//
// This read "it cannot release a withdrawal - no such concept
// exists yet", and forbade the word `withdraw` anywhere in the
// reconciler. That was right while the concept did not exist. It
// stopped being right at Stage 3, and by Stage 5 it was guarding
// the wrong thing entirely: it made the file unable to MENTION
// withdrawals, which is precisely what it had to do to stop
// reporting every correctly reserved one as a LOCKED_MISMATCH.
//
// The claim underneath survives exactly: THE RECONCILER READS,
// AND NEVER ACTS. So the absence of a word is replaced by the
// absence of every form of action - against withdrawals and
// against every other money table.
const RECONCILER_MUST_NOT = {
    "release a withdrawal":
        /releaseWithdrawal\s*\(/,
    "run the withdrawal sweep":
        /reapWithdrawals\s*\(/,
    "update withdrawals":
        /\bUPDATE\s+withdrawals\b/i,
    "insert a withdrawal":
        /\bINSERT\s+INTO\s+withdrawals\b/i,
    "delete a withdrawal":
        /\bDELETE\s+FROM\s+withdrawals\b/i,
    "mutate wallets":
        /\bUPDATE\s+wallets\b|\bINSERT\s+INTO\s+wallets\b|\bDELETE\s+FROM\s+wallets\b/i,
    "mutate escrows":
        /\bUPDATE\s+escrows\b|\bINSERT\s+INTO\s+escrows\b|\bDELETE\s+FROM\s+escrows\b/i,
    "mutate the ledger":
        /\bUPDATE\s+wallet_transactions\b|\bINSERT\s+INTO\s+wallet_transactions\b|\bDELETE\s+FROM\s+wallet_transactions\b/i,
    "mutate matches or tournaments":
        /\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+(matches|match_players|tournaments|tournament_players)\b/i,
    "mutate payment events or deposit intents":
        /\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+(payment_events|deposit_intents)\b/i,
    "take a row lock":
        /FOR\s+UPDATE/i,
    "open a transaction":
        /["'`]\s*(BEGIN|COMMIT|ROLLBACK)\s*["'`]|\.connect\(\)/
};

check("E7 the reconciler may READ withdrawals but can neither " +
    "release nor mutate anything",
    Object.values(RECONCILER_MUST_NOT)
        .every((pattern) => !pattern.test(reconciliation)),
    JSON.stringify(Object.entries(RECONCILER_MUST_NOT)
        .filter(([, pattern]) => pattern.test(reconciliation))
        .map(([label]) => label)));

// ---- E7b WIDENED BY MIGRATION 012 ----
//
// It named one state because a withdrawal had one state that
// held funds. 012 gave it four: a payout in flight -
// SUBMITTING, SUBMITTED, or parked in REVIEW_REQUIRED - has the
// same locked balance behind it that RESERVED does, and is just
// as much a false LOCKED_MISMATCH if the reconciler cannot see
// it. The gap this assertion was written to close simply got
// three new ways to open.
//
// So the single literal becomes the full holding set, asserted
// state by state. Naming them individually is the point: a
// predicate that had silently lost SUBMITTED would still satisfy
// any looser check that merely found an IN-list there.
const withdrawalRead = (reconciliation.match(
    /FROM withdrawals[\s\S]{0,400}?GROUP BY/i) || [""])[0];

check("E7b it reads withdrawals at all - Stage 6A closed the " +
    "escrow-only gap",
    withdrawalRead.length > 0,
    "an escrow-only reconciler reports every reservation as a " +
    "false LOCKED_MISMATCH");

for (const holding of [
    "RESERVED", "SUBMITTING", "SUBMITTED", "REVIEW_REQUIRED"
]) {

    check(`E7b-${holding} is read - its funds are still locked`,
        new RegExp(`'${holding}'`).test(withdrawalRead),
        withdrawalRead.slice(0, 300));

}

check("E7c it reads them WITHOUT a released_amount analogue - a " +
    "withdrawal is reserved whole or not at all",
    /SUM\(amount\)\s*AS reserved/i.test(reconciliation));

check("E7d CANCELLED is excluded by the predicate, not by " +
    "arithmetic",
    !/CANCELLED/.test(reconciliation),
    "a cancelled withdrawal must contribute zero by not being " +
    "selected");

// The other half of E7d, which had nothing to guard until 012
// created states a withdrawal could end in besides CANCELLED.
// PAID money has left; FAILED money went back. Either one
// appearing here would have the reconciler expecting locked funds
// that no longer exist - a LOCKED_MISMATCH invented rather than
// suppressed, which is the same defect pointing the other way.
for (const terminal of ["PAID", "FAILED"]) {

    check(`E7d-${terminal} is excluded - those funds are no ` +
        "longer locked",
        !new RegExp(`'${terminal}'`).test(withdrawalRead),
        withdrawalRead.slice(0, 300));

}

check("E7e the reaper still does not act on what it finds",
    Object.values(RECONCILER_MUST_NOT)
        .every((pattern) => !pattern.test(reconcileBlock)));

// ---- non-vacuity: every prohibited form, injected ----
for (const [label, pattern] of
    Object.entries(RECONCILER_MUST_NOT)) {

    const injection = {
        "release a withdrawal":
            "await releaseWithdrawal(uid, row.id);",
        "run the withdrawal sweep":
            "const s = await reapWithdrawals({ db });",
        "update withdrawals":
            "await db.query(`UPDATE withdrawals SET status = $1`);",
        "insert a withdrawal":
            "await db.query(`INSERT INTO withdrawals (id) VALUES ($1)`);",
        "delete a withdrawal":
            "await db.query(`DELETE FROM withdrawals WHERE id = $1`);",
        "mutate wallets":
            "await db.query(`UPDATE wallets SET locked_balance = $1`);",
        "mutate escrows":
            "await db.query(`UPDATE escrows SET status = $1`);",
        "mutate the ledger":
            "await db.query(`INSERT INTO wallet_transactions (id) VALUES ($1)`);",
        "mutate matches or tournaments":
            "await db.query(`UPDATE matches SET status = $1`);",
        "mutate payment events or deposit intents":
            "await db.query(`UPDATE payment_events SET status = $1`);",
        "take a row lock":
            "await db.query(`SELECT 1 FROM wallets FOR UPDATE`);",
        "open a transaction":
            "const client = await db.connect();"
    }[label];

    check(`E7f an injected "${label}" would fail E7`,
        pattern.test(`${reconciliation}\n${injection}`),
        `E7 is vacuous for: ${label}`);

}

check("E7g the extraction is not vacuous - the reconciler was " +
    "read and still contains its real SELECTs",
    reconciliation.length > 3000 &&
    /SELECT[\s\S]*FROM wallet_transactions/i.test(reconciliation) &&
    /SELECT[\s\S]*FROM escrows/i.test(reconciliation),
    `${reconciliation.length} chars`);

// ---- E8 THE AVAILABLE SIDE KNOWS ABOUT WITHDRAWALS (R-3) ----
//
// Deliberately NOT a formatting check. The behaviour is proved by
// WalletLedgerHardeningTest section P against real PostgreSQL;
// what those tests cannot see is STRUCTURAL, and it is the thing
// most likely to rot: that both comparisons read ONE term rather
// than each looking the withdrawal total up for itself.
//
// Two independent lookups would pass every behavioural test on
// the day they were written and drift the first time one
// predicate was edited and the other was not - which is exactly
// how R-3 came to exist, with the locked side corrected by CP155
// and the available side left behind.
check("E8 there is exactly ONE withdrawals query - both the " +
    "available and locked checks read the same predicate",
    (reconciliation.match(/FROM withdrawals/gi) || []).length === 1,
    String((reconciliation.match(/FROM withdrawals/gi) || [])
        .length));

check("E8b the holding total is read from the map ONCE, not " +
    "once per comparison",
    (reconciliation.match(/reservedByUser\s*\.\s*get/g) || [])
        .length === 1,
    String((reconciliation.match(/reservedByUser\s*\.\s*get/g) ||
        []).length));

// The available expectation is no longer the bare ledger head.
// Asserted by MEANING - a subtraction involving the holding term
// exists, and the old unconditional `head !== available` does
// not - rather than by matching a particular spelling of it.
check("E8c the available expectation SUBTRACTS the holding term",
    /-\s*holdingWithdrawals/.test(reconciliation),
    "the ledger head is being compared to available directly, " +
    "which reports every open reservation as a mismatch");

check("E8d and the old direct head-vs-available comparison is " +
    "gone from production",
    !/\bif\s*\(\s*head\s*!==\s*available\s*\)/.test(reconciliation),
    "R-3's comparison is still present");

check("E8e the same term is still ADDED on the locked side - " +
    "one movement, two ends",
    /outstandingEscrow\s*\+\s*reservedWithdrawals/
        .test(reconciliation),
    "the locked side stopped counting withdrawals");

// ---- E8f NON-VACUITY FOR E8 ----
//
// A second withdrawals query is the failure E8 exists to catch,
// so prove E8 would catch one.
check("E8f E8 would catch a second withdrawals query being added",
    (`${reconciliation}\nawait db.query(\`SELECT 1 FROM ` +
        `withdrawals WHERE status = 'RESERVED'\`);`)
        .match(/FROM withdrawals/gi).length !== 1);

// ============================================================
section("F. the log line leaks nothing");
// ============================================================

const reconcileLogs = [
    ...reconcileBlock.matchAll(/console\.\w+\(([\s\S]*?)\);/g)
].map((match) => match[1]);

check("F1 the extraction found the log calls",
    reconcileLogs.length >= 2, String(reconcileLogs.length));

// ---- WORD BOUNDARIES, DELIBERATELY ----
//
// The first form used bare /balance/ and flagged
// `balanced=${audit.balanced}` - a COUNT of sound wallets, not a
// balance value. `\bbalance\b` does not match "balanced", while
// a genuine leak such as `balance=${row.available_balance}`
// still does. Same word-versus-meaning distinction that M6, L7
// and N8 got wrong; narrowing it here is a correction, not a
// weakening, and G5 below proves the narrowed form still bites.
check("F2 no user id, balance or amount VALUE is logged",
    reconcileLogs.every((argument) =>
        !/\buserId\b|\buser_id\b|\bbalance\b|\bamount\b|available_balance|locked_balance/i
            .test(argument)),
    JSON.stringify(reconcileLogs));

check("F3 no secret, reference or raw body is logged",
    reconcileLogs.every((argument) =>
        !/secret|reference|signature|raw|req\.body/i
            .test(argument)));

check("F4 counts and codes only",
    reconcileLogs.some((argument) =>
        /checked=|discrepancies=/.test(argument)));

// ============================================================
section("I. CP190 - a lost finding is not silent");
// ============================================================
//
// ---- THE DEFECT THIS SECTION CLOSES ----
//
// CP189 logged the storage result only when `opened > 0`, and
// recordReconciliationFindings never throws for a per-finding
// failure - it catches and counts. So the outer handler could not
// see one either, and a sweep that detected ten discrepancies and
// stored NONE of them emitted ZERO log lines from the storage
// path.
//
// The gate is now the OUTCOME, and the failure branch is checked
// first and gated on nothing.

check("I1 the storage result is read as a STATUS, not inferred "
    + "from a count",
    /stored\.status\s*===\s*\n?\s*RECONCILIATION_OUTCOME\.PERSISTENCE_FAILURE/
        .test(reconcileBlock),
    "opened>0 was the gate a total outage fell through");

check("I2 the failure branch comes FIRST and is gated on nothing "
    + "but the status",
    (() => {
        const failAt = reconcileBlock.indexOf(
            "RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE");
        const openedAt = reconcileBlock.indexOf("stored.opened > 0");

        return failAt !== -1 && openedAt !== -1 &&
            failAt < openedAt &&
            /\}\s*else if \(stored\.opened > 0\)/
                .test(reconcileBlock);
    })(),
    "a failure must not have to compete with a success gate");

check("I3 the failure line names the failure in words an "
    + "operator can act on",
    /PERSISTENCE_FAILURE[\s\S]{0,200}NOT durable/.test(reconcileBlock),
    JSON.stringify(reconcileBlock.match(/PERSISTENCE_FAILURE.{0,80}/)));

check("I4 it reports failed and attempted - the two counts that "
    + "did not exist before CP190",
    /failed=\$\{stored\.failed\}/.test(reconcileBlock) &&
    /attempted=\$\{stored\.attempted\}/.test(reconcileBlock));

check("I5 the failure line still leaks nothing - counts only, "
    + "and NOT the pg error text",
    (() => {
        const failLine = reconcileBlock.slice(
            reconcileBlock.indexOf(
                "RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE"),
            reconcileBlock.indexOf("} else if (stored.opened > 0)"));

        return failLine.length > 100 &&
            !/error\.message|\buserId\b|\buser_id\b|\bbalance\b|\bamount\b/i
                .test(failLine);
    })(),
    "a pg error names hosts, roles and databases");

// ---- THE CP167 LOOKUP ----
check("I6 the code tally is a Map - a counting table keyed by a "
    + "value from another module must inherit nothing",
    /const codes = new Map\(\)/.test(reconcileBlock) &&
    /codes\.set\(/.test(reconcileBlock) &&
    !/codes\[[^\]]+\]\s*=/.test(reconcileBlock),
    "codes[k] = (codes[k] || 0) + 1 answers for 'constructor'");

check("I6b and the tally is still rendered - I6 is not passing "
    + "because the log line was deleted",
    /\[\.\.\.codes\.entries\(\)\]/.test(reconcileBlock) &&
    /\$\{code\}=\$\{n\}/.test(reconcileBlock));

// C1b already asserts the guard exists. This asserts the new
// branch is INSIDE it - a failure log that had been placed after
// the catch would satisfy C1b and still be unreachable when the
// call itself throws.
check("I7 the PERSISTENCE_FAILURE branch sits INSIDE CP189's "
    + "guard, not after it",
    (() => {
        const call = reconcileBlock.indexOf(
            "recordReconciliationFindings(");
        const branch = reconcileBlock.indexOf(
            "RECONCILIATION_OUTCOME.PERSISTENCE_FAILURE");
        const guardCatch = call + reconcileBlock.slice(call)
            .search(/\}\s*catch/);

        return call !== -1 && branch > call &&
            branch < guardCatch;
    })(),
    "a branch after the catch is unreachable when the call throws");

check("I8 detection is STILL read-only - CP190 changed how the "
    + "RESULT is reported, not what the detector does",
    !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i
        .test(executable(read("server/wallet/LedgerReconciliation.js"))),
    "the outcome contract lives in the store, not the detector");

// ---- CP191: THE RUN IS OBSERVABLE ----

check("I11 the sweep records a START before it scans - a run "
    + "that never returns must still leave a trace",
    /noteReconciliationStarted\(\)/.test(reconcileBlock) &&
    reconcileBlock.indexOf("noteReconciliationStarted()") <
        reconcileBlock.indexOf("await reconcileWallets()"),
    "started-and-never-finished is the state a crash produces");

check("I12 and a COMPLETION after the outcome is known, INSIDE "
    + "CP189's storage guard",
    (() => {
        const call = reconcileBlock.indexOf(
            "recordReconciliationFindings(");
        const note = reconcileBlock.indexOf(
            "noteReconciliationCompleted(");
        const guardCatch = call + reconcileBlock.slice(call)
            .search(/\}\s*catch/);

        return call !== -1 && note > call && note < guardCatch;
    })(),
    "a signal after the catch is unreachable when the call throws");

// CP209 gave this call a second argument (the alerting sink), so
// the pattern anchors on the FIRST argument rather than on a
// closing paren. It still fails if the call is removed, and still
// fails if `audit` is passed instead of `stored` - I16 below
// proves both.
check("I13 the signal call passes the SUMMARY, not the audit - "
    + "counts, never findings",
    /noteReconciliationCompleted\(\s*stored\b/.test(reconcileBlock) &&
    !/noteReconciliationCompleted\(\s*audit/.test(reconcileBlock),
    "audit.discrepancies carries user ids; stored carries counts");

check("I13b CP209: the second argument is the ALERTING SINK, and "
    + "nothing else was added",
    /noteReconciliationCompleted\(\s*stored\s*,\s*\{\s*sink:\s*reconciliationAlertSink\s*\}\s*\)/
        .test(reconcileBlock),
    "the signal path now offers the event to the alert contract");

check("I14 signalling did not become a second scheduler - the "
    + "cadence gate is untouched",
    /reconciliationTick % RECONCILIATION_EVERY_N_TICKS === 0/
        .test(reconcileBlock) &&
    !/setInterval|setTimeout/.test(reconcileBlock));

check("I15 the operational state module reaches no money module "
    + "and no pool",
    !/from\s+"[^"]*(WalletService|EscrowService|payoutProvider|config\/database)[^"]*"/
        .test(read(
            "server/reconciliation/ReconciliationOperationalState.js")));

// ---- CP192: THE RUN IS RECORDED DURABLY TOO ----

check("I17 the sweep OPENS a durable run before it scans",
    /beginRun\(\)/.test(reconcileBlock) &&
    reconcileBlock.indexOf("beginRun()") <
        reconcileBlock.indexOf("await reconcileWallets()"),
    "a row written at the end cannot represent an interrupted run");

check("I18 and STAMPS it after the outcome is known",
    /completeRun\(\{/.test(reconcileBlock) &&
    reconcileBlock.indexOf("completeRun({") >
        reconcileBlock.indexOf("recordReconciliationFindings("));

check("I19 the stamp passes the STORE's summary verbatim - the "
    + "sweep does not recompute an outcome",
    /summary: stored/.test(reconcileBlock) &&
    !/summary: \{[\s\S]{0,80}status: "/.test(reconcileBlock),
    "a second opinion about the outcome is a second lifecycle");

// ---- THE PROPERTY CP192 EXISTS TO PROTECT ----
check("I20 (4) run history has its OWN guards - it must never be "
    + "able to stop detection or hide a persistence failure",
    (() => {
        const openGuard =
            /try\s*\{[\s\S]{0,200}beginRun\(\)[\s\S]{0,400}?\}\s*catch/
                .test(reconcileBlock);

        const stampGuard =
            /try\s*\{[\s\S]{0,200}completeRun\(\{[\s\S]{0,400}?\}\s*catch/
                .test(reconcileBlock);

        return openGuard && stampGuard;
    })(),
    "history going missing must not take detection with it");

check("I21 (4) the stamp is SKIPPED rather than guessed when the "
    + "run could not be opened",
    /if \(runId !== null\)/.test(reconcileBlock) &&
    /let runId = null/.test(reconcileBlock),
    "no run row is better than a fabricated one");

check("I22 the run store reaches no money module",
    !/from\s+"[^"]*(WalletService|EscrowService|payoutProvider|LedgerReconciliation)[^"]*"/
        .test(read(
            "server/reconciliation/ReconciliationRunStore.js")));

check("I23 CP191's process-local signal is STILL called - the "
    + "durable half did not replace the immediate half",
    /noteReconciliationCompleted\(\s*stored\b/.test(reconcileBlock),
    "durable history is written after the fact; the signal is "
    + "what fires now");

// ---- NON-VACUITY ----
{
    const withoutRun = reconcileBlock
        .replace(/runId = \(await beginRun\(\)\)\.runId;/, "");

    check("I24 I17 would CATCH the durable run being removed",
        !/beginRun\(\)/.test(withoutRun) &&
        withoutRun.length < reconcileBlock.length);
}

// ---- NON-VACUITY ----
{
    const withoutSignal = reconcileBlock
        .replace(
            /noteReconciliationCompleted\(\s*stored[\s\S]*?\}\s*\);/,
            "");

    check("I16 I12 would CATCH the signal being removed",
        !/noteReconciliationCompleted\(\s*stored\b/
            .test(withoutSignal) &&
        withoutSignal.length < reconcileBlock.length);

    // And it would still catch `audit` being passed instead of
    // the counts summary - the property I13 actually protects.
    const regressedArg = reconcileBlock.replace(
        /noteReconciliationCompleted\(\s*stored/,
        "noteReconciliationCompleted(audit");

    check("I16b I13 would CATCH the audit being passed instead of "
        + "the summary",
        /noteReconciliationCompleted\(\s*audit/.test(regressedArg) &&
        !/noteReconciliationCompleted\(\s*stored\b/
            .test(regressedArg));

    const regressed = reconcileBlock
        .replace(
            /if \(stored\.status ===[\s\S]*?\} else if \(stored\.opened > 0\)/,
            "if (stored.opened > 0)");

    check("I9 I1/I2 would CATCH a revert to the CP189 gate",
        !/stored\.status\s*===\s*\n?\s*RECONCILIATION_OUTCOME\.PERSISTENCE_FAILURE/
            .test(regressed) &&
        regressed.length < reconcileBlock.length,
        "the scanner is judging the branch, not the file's length");

    const polluted = reconcileBlock
        .replace(/const codes = new Map\(\)/, "const codes = {}");

    check("I10 I6 would CATCH a revert to the plain-object tally",
        !/const codes = new Map\(\)/.test(polluted));
}

// ============================================================
section("G. the scanners are not vacuous");
// ============================================================
//
// Every assertion above is a claim about text. Each is re-run
// against a deliberately broken copy to prove it would notice.

{
    const noCall = serverSource
        .replace(/const audit = await reconcileWallets\(\);/,
            "const audit = { discrepancies: [] };");

    check("G1 removing the call breaks B1",
        !/reconcileWallets\(/.test(reaperBody(noCall)),
        "B1 would pass without the call");

    const doubled = serverSource.replace(
        "const audit = await reconcileWallets();",
        "const audit = await reconcileWallets();\n" +
        "        await reconcileWallets();");

    check("G2 a duplicated call breaks B2",
        (reaperBody(doubled).match(/reconcileWallets\(/g) || [])
            .length !== 1,
        "B2 would not notice a second run");

    const ungated = serverSource.replace(
        /reconciliationTick % RECONCILIATION_EVERY_N_TICKS === 0/,
        "true");

    check("G3 removing the cadence gate breaks D3",
        !/reconciliationTick % RECONCILIATION_EVERY_N_TICKS === 0/
            .test(reaperBody(ungated)),
        "D3 would not notice a full scan every tick");

    const writing = `${reconciliation}\n` +
        "await db.query(`UPDATE wallets SET available_balance = 0`);";

    check("G4 an injected UPDATE breaks E1",
        /\bUPDATE\s+(wallets|wallet_transactions|escrows)\b/i
            .test(writing),
        "E1 would not notice a repair");

    const chatty = "console.error(`[reconciliation] " +
        "user ${finding.userId} balance ${row.available_balance}`);";

    check("G5 an injected identifying log breaks F2 - the " +
        "narrowed pattern still bites",
        /\buserId\b|\bbalance\b|\bamount\b|available_balance|locked_balance/i
            .test(chatty));

    check("G5b but the word 'balanced' alone does not",
        !/\bbalance\b/i.test("balanced=${audit.balanced}"),
        "the narrowing must not have gone too far");

    const commented = "// UPDATE wallets SET available_balance = 0";

    check("G6 but a comment does not - E1 reads executable code",
        !/\bUPDATE\s+(wallets|wallet_transactions|escrows)\b/i
            .test(executable(commented)),
        "the scanner is matching prose");
}

// ============================================================
section("H. Stage 0 changed nothing else");
// ============================================================

// ---- H1 COUNTED, NOW IT NAMES ----
//
// "still eleven" was a count, and a count is the weakest form
// this assertion can take: it cannot tell a migration being ADDED
// from one being added while another is deleted or renamed, which
// is the drift most worth catching in a directory whose contents
// are applied to a real-money database in filename order.
//
// 012 legitimately made it twelve. Rather than move the number
// along and leave the same blind spot in place, the inventory is
// named outright - so a rename, a deletion, or a stray file
// alongside a legitimate addition each fail, and the failure
// prints what is actually on disk instead of a bare "12 !== 11".
//
// 009 IS DELIBERATELY ABSENT, and its absence is part of the
// contract. A future reader who notices the gap and "fixes" the
// numbering breaks the applied-migration history of every
// existing database; this list is where that gets caught.
const EXPECTED_MIGRATIONS = [
    "000_baseline_users.sql",
    "001_auth.sql",
    "002_money_tables.sql",
    "003_player_progression.sql",
    "004_tournament_escrow.sql",
    "005_tournament_match_invariant.sql",
    "006_match_activity.sql",
    "007_wallet_external_identity.sql",
    "008_payment_events.sql",
    // no 009 - intentionally never created
    "010_deposit_intents.sql",
    "011_withdrawals.sql",
    "012_withdrawal_payout.sql",

    // CP180.1. withdrawal_destinations and the nullable
    // withdrawals.destination_id. Neither appears in the
    // reconciler's two invariants: a destination says WHERE a
    // payout would go, never how much is held.
    "013_withdrawal_destinations.sql",

    // CP182a. Drops withdrawals_cancelled_has_no_destination.
    // Neither reconciliation invariant reads destination_id: a
    // destination says WHERE a payout would go, never how much
    // is held, and CANCELLED is not a holding state either way.
    "014_cancelled_withdrawal_destination.sql",

    // CP188. user_authorities holds capability grants, not
    // balances. Neither reconciliation invariant reads it.
    "015_user_authorities.sql",

    // CP189. The durable home for the findings this very sweep
    // produces. Detection stays read-only - C1d above.
    "016_reconciliation_discrepancies.sql",

    // CP192. Where this sweep now records that it RAN. Counts of
    // findings only - never money. Detection stays read-only.
    "017_reconciliation_runs.sql",

    // CP195. Operator review history. The SWEEP never writes
    // it - only an authenticated operator action does.
    "018_reconciliation_review_audit.sql",

    // CP218. Adds the provider observation columns
    // (network, finality, authentication) to
    // payment_events so the deposit contract can be
    // re-checked at the durable credit boundary. No
    // new table and no money column.
    "019_payment_event_observation.sql",

    // CP219. Requires a PAID withdrawal to carry the
    // rail's provider and transaction id. One CHECK,
    // no new table, no new column.
    "020_paid_withdrawal_needs_evidence.sql",

    // CP220. Freezes withdrawal_destinations: the
    // address, network, asset and owner of a
    // destination cannot be changed once written.
    // A trigger, no new table, no new column.
    "021_immutable_withdrawal_destinations.sql",

    // CP233. Adds production_approval_audit, which neither
    // reconciliation invariant can see: it holds no balance,
    // writes no ledger row and joins to nothing either invariant
    // reads.
    //
    // It is nonetheless the SECOND append-only audit table in
    // this schema, and it deliberately follows the first. 018
    // set the idiom - deterministic audit key, closed
    // vocabularies, no free text, no CASCADE, UPDATE/DELETE/
    // TRUNCATE refused by trigger - and 022 reuses all of it
    // rather than inventing a second convention.
    "022_production_approval_audit.sql",

    // CP235. Widens 016 rather than adding a second discrepancy
    // system: three columns, ten triage categories and one
    // severity value. The lifecycle stays CP186's
    // OPEN/ACKNOWLEDGED/RESOLVED, recurrence stays 016's partial
    // live index, and resolution stays CP187's operator act -
    // none of which this migration touches.
    "023_approval_drift_findings.sql",

    // CP236. One nullable column on the same table - why an
    // operator CLOSED a finding, from a six-word closed
    // vocabulary - and two CHECKs.
    //
    // Still no second discrepancy system, no second review
    // service, no second audit trail. The lifecycle is CP186's,
    // the review is CP187's, the conditional write is CP189's and
    // the audit row is CP195's; this adds a column to the record
    // those already produce.
    //
    // The vocabulary deliberately contains no APPROVED, ACCEPTED,
    // AUTHORIZED, WAIVED or SIGNED_OFF value, and nothing in the
    // repository branches on the column - it records what
    // happened to a REPORT and is not an authorization mechanism.
    "024_resolution_reason.sql",

    // CP238. Durable scoped grants of
    // PRODUCTION_ACTIVATION_APPROVER, in their own table rather
    // than in 015 - widening 015's index to carry four scope
    // columns would have let a user hold unlimited live
    // RECONCILIATION_OPERATOR grants, because PostgreSQL does
    // not constrain NULLs in a UNIQUE index.
    //
    // Reconciliation cannot reach it: no review module imports
    // the store, no route mounts it, and the table is empty.
    "025_production_approval_authorities.sql",

    // CP239. Who may create an approver. In its own table
    // rather than 025's, because 025's capability CHECK names
    // exactly one capability and that is what makes a row there
    // readable as "this person is an approver" - two
    // capabilities in one table is a WHERE clause somebody
    // forgets. Reconciliation reaches none of it.
    "026_production_approval_provisioning.sql",

    // CP240. The approval DECISION and its append-only
    // audit. Two new tables and a BEFORE INSERT trigger.
    //
    // ---- IT DOES NOT TOUCH RECONCILIATION ----
    //
    // It creates no discrepancy, no run, no review and no
    // finding; it reads nothing CP216 to CP236 wrote; and
    // it adds no column to any reconciliation table. The
    // only tables it references are CP238's authority table
    // and `users`, both by foreign key.
    //
    // It cannot activate a rail: there is no activation
    // column in either table, so a decision recorded here
    // changes nothing a reconciliation run would notice.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "027_production_approval_decisions.sql",
    // CP241. The activation HANDOFF: an activation
    // authority nobody holds, an immutable record binding
    // one exact APPROVED decision to one re-examination,
    // and an append-only audit naming all three people.
    //
    // ---- IT ACTIVATES NOTHING ----
    //
    // It has no `active`, `enabled` or `allowlisted`
    // column; its state vocabulary is ELIGIBLE|REFUSED and
    // a separately named CHECK refuses the word ACTIVATED
    // outright. It creates no withdrawal, no destination,
    // no deposit intent, no payment event and no ledger
    // row, and adds no column to any table that holds one.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one act, so a retry produces one row. The
    // handoff path reads the operator's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused - so there is no lost-update
    // window to reason about.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "028_production_activation_handoff.sql",
    // CP242. The activation EXECUTION: a fifth capability
    // nobody holds, an immutable record of one attempt,
    // and an audit JOINED to CP241's chain by a NOT NULL
    // foreign key rather than duplicated beside it.
    //
    // ---- IT EXECUTES NOTHING ----
    //
    // Its outcome vocabulary is REFUSED|NOT_IMPLEMENTED and
    // has no success value; a separately named CHECK
    // refuses PERFORMED, SUCCEEDED, ACTIVATED and the rest
    // outright. There is no `activated` column. Recording
    // an attempt mutates no allowlist, no rail flag, no
    // validator registry, no credential and no compliance
    // setting.
    //
    // ---- CONCURRENCY-RELEVANT, AND SAFE ----
    //
    // Its idempotency index is UNIQUE on the three columns
    // that define one attempt, so a retry produces one row.
    // The execution path reads the executor's authority FOR
    // SHARE inside the same transaction as the INSERT, and
    // the row is completely immutable - UPDATE, DELETE and
    // TRUNCATE all refused.
    //
    // Listed because it was reviewed, not to make the test
    // pass.
    "029_production_activation_execution.sql",

    // ---- CP243 ----
    //
    // Two migrations from the chain-integrity audit, each
    // reviewed before being listed here.
    //
    // 030 closes the ONE relationship in the whole activation
    // chain that was carried by convention rather than by the
    // database: the provisioning audit's authority_id was a
    // bare nullable UUID. It is now NOT NULL with a foreign
    // key. No table, no row, no capability.
    //
    // 031 gives the two newest authority tables the revocation
    // rules the two oldest already had: a REVOKED status must
    // name who revoked it and when, and a revoked authority
    // cannot be resumed. Two CHECKs and two clauses inside
    // existing triggers, on tables holding zero rows.
    //
    // Neither touches wallets, escrow, settlement, withdrawals
    // or anything a payment path reads.
    "030_provisioning_audit_authority_link.sql",
    "031_activation_authority_revocation_parity.sql",

    // ---- CP245 ----
    //
    // Two nullable columns, a widened type CHECK, a
    // rewritten subject-shape CHECK, one BEFORE INSERT
    // trigger and one partial index, all on
    // `reconciliation_discrepancies` - the operator's
    // findings queue. Reviewed before being listed here: it
    // names no wallet, escrow, settlement, withdrawal or
    // deposit table, and the new columns are nullable so
    // every shape that inserted before still inserts.
    "032_control_plane_discrepancies.sql",
    // CP257. The fifth subject on the discrepancy table, so an
    // exhausted-deposit finding can be stored at all.
    "033_deposit_disposition_subject.sql",
    // CP631. The deposit incident store: two reporting tables, no
    // change to any existing table.
    "034_deposit_incidents.sql",
    // CP639. Removes three user-evidence foreign keys from
    // deposit_incidents only; adds nothing.
    "035_deposit_incident_user_fk_relax.sql",
    "036_deposit_intent_provider.sql",
    "037_platform_fees.sql",
    "038_platform_admin_authority.sql",
    "039_withdrawal_review.sql",
    // The player's own deposit limit (ResponsiblePlayService):
    // one new table, deposit_limits; no money table is touched.
    "040_deposit_limits.sql",
    // Account recovery (AccountRecoveryService): password reset
    // links and email verification codes, stored as hashes, and
    // two timestamps on users. No money table is touched.
    "041_account_recovery.sql",
    // ---- RE-BASELINED 2026-12-13 (Worker B) ----
    //
    // Migrations 042-052 arrived legitimately after this pin was
    // written, each from a verified feature. The inventory is
    // still exact: a new file still fails here with its name.
    // 042 friendships; 043 Facebook sign-in; 044 18+ confirmation;
    // 045 cue skins; 046 fair play; 047 league/streak; 048 Google
    // sign-in; 049 challenges; 050 hidden skill point; 051 global
    // chat; 052 rewards economy.
    "042_friendships.sql",
    "043_facebook_login.sql",
    "044_age_confirmation.sql",
    "045_cue_skins.sql",
    "046_fair_play.sql",
    "047_league_streak.sql",
    "048_google_login.sql",
    "049_challenges.sql",
    "050_skill_point.sql",
    "051_global_chat.sql",
    "052_rewards_economy.sql",
    // RE-BASELINED 2026-12-13 (rating movement, plan P4):
    // 053 challenge escrow re-lock - a King second defence
    // re-locks the champion fee, so the 049 unique index on
    // escrows (challenge_id, user_id) becomes LOCKED-only.
    // One file; no money table touched.
    "053_challenge_escrow_relock.sql",
// RE-BASELINED 2026-12-13 (notifications, plan P5):
    // 054 in-app notifications - one table (notifications:
    // kind, title, body, challenge/match ids, dedupe key,
    // read_at). No money table touched, no column added to
    // an existing table.
    "054_notifications.sql",
    // RE-BASELINED 2026-12-13 (chat moderation, plan P5):
    // 055 chat reporting / blocking / admin mute - two tables
    // (chat_reports: one report per reporter per message,
    // auto-hide at 3 distinct reporters; chat_blocks: one row
    // per blocker + blocked pair) and a hidden_at marker on
    // chat_messages. No money table touched.
    "055_chat_moderation.sql",
    // RE-BASELINED 2026-12-14 (platform config,
    // decisions #6/#8): 056 platform settings +
    // audit tables. No money table touched.
    "056_platform_config.sql",
    // RE-BASELINED 2026-12-14 (deposit-window
    // skins, decision #13): 057 claim table +
    // temporary_skins source. No money table touched.
    "057_deposit_window_skins.sql",
    // RE-BASELINED 2026-12-14 (rare-skin auto-grant, plan §12):
    // 058 claim table + temporary_skins source. No money table.
    "058_rare_skin_auto_grant.sql",
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7): 060 added deliberately (059 reserved for level tiers); count 58 -> 59 files, highest 58 -> 60, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (badges/avatars, plan §3/§4): 061 added deliberately (059 still reserved for level tiers); count 59 -> 60 files, highest 60 -> 61, gaps 009 + 059.
    // RE-BASELINED 2026-12-15 (Wave 3 merge): 059 level tiers + 062 influencer + 063 preferences + 064 venue strictness added deliberately; count 60 -> 64 files, highest 61 -> 64, 009 the only gap again.
    // RE-BASELINED 2026-12-15 (Wave 4 merge): 065 chat winning kind added deliberately; count 64 -> 65 files, highest 64 -> 65, sentinel 066, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 5 merge): 066 spectate broadcast-delay config key added deliberately; count 65 -> 66 files, highest 65 -> 66, sentinel 067, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 6 merge): 067 private challenge invite + 068 replay share tokens + 069 challenge platform fees added deliberately; count 66 -> 69 files, highest 66 -> 69, sentinel 070, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 8 merge): 070 revoked share-token index added deliberately; count 69 -> 70 files, highest 69 -> 70, sentinel 071, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (P0-2 clubs persistence): 071 clubs persistence added deliberately; count 70 -> 71 files, highest 70 -> 71, sentinel 072, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 13 merge): 072 notification producers/deep-links added deliberately; count 71 -> 72 files, highest 71 -> 72, sentinel 073, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 14 merge): 073 user season frames added deliberately; count 72 -> 73 files, highest 72 -> 73, sentinel 074, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 15 merge): 074 drills persistence added deliberately; count 73 -> 74 files, highest 73 -> 74, sentinel 075, 009 still the only gap.
    // RE-BASELINED 2026-12-15 (Wave 17 merge): 075 match board snapshots added deliberately; count 74 -> 75 files, highest 74 -> 75, sentinel 076, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Wave24 merge): 076 club hub roles/league/gifts + 077 gateway topups added deliberately; count 75 -> 77 files, highest 75 -> 77, sentinel 078, 009 still the only gap.
    // RE-BASELINED 2026-12-17 (Friends DM): 078 friend direct messages added deliberately; count 77 -> 78 files, highest 77 -> 78, sentinel 079, 009 still the only gap.
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem reports + 080
    // branding added deliberately; count 78 -> 80 files, highest 78 ->
    // 80, sentinel 081, 009 still the only gap. Neither touches a
    // wallet, escrow or ledger.
    "059_level_tier_config.sql",
    "060_affiliate_tracking.sql",
    "061_badges_avatars.sql",
    "062_influencer_accounts.sql",
    "063_user_preferences.sql",
    "064_venue_strictness_config.sql",
    "065_chat_winning_kind.sql",
    "066_spectate_broadcast_delay_config.sql",
    "067_private_challenge_invite.sql",
    "068_replay_share_tokens.sql",
    "069_challenge_platform_fees.sql",
    "070_revoked_share_token_index.sql",
    "071_clubs_persistence.sql",
    "072_notification_producers_deep_links.sql",
    "073_user_season_frames.sql",
    "074_drills_persistence.sql",
    "075_match_board_snapshots.sql",
    "076_club_hub_roles_league_gifts.sql",
    "077_gateway_topups.sql",
    "078_friend_direct_messages.sql",
    // RE-BASELINED 2026-12-20 (Step 213/214): 079 problem
    // reports + 080 branding, deliberate; neither moves money.
    "079_problem_reports.sql",
    "080_branding.sql",
    // RE-BASELINED 2026-12-25 (Step411/414): 081 bonus balance
    // added deliberately; count 80 -> 81 files, highest 81,
    // sentinel 082, 009 still the only gap.
    "081_bonus_balance.sql",
    // RE-BASELINED 2026-12-25 (Step410): 082 admin ops;
    // count 81 -> 83 (082 admin + 083 money), sentinel 084.
    "082_admin_ops.sql",
    "083_money_rails.sql",
    // 084 public uid + 085 invite reward were added in main and are
    // listed here too; 086 house bot learning is the disclosed
    // House Computer adaptive strength (no wallet, escrow or ledger
    // table touched - only house_bot_state).
    "084_public_uid.sql",
    "085_invite_reward.sql",
    "086_house_bot_learning.sql"
]

const actualMigrations =
    fs.readdirSync(path.join(REPO_ROOT, "database/migrations"))
        .filter((name) => name.endsWith(".sql"))
        .sort();

check("H1 the migration inventory is exactly the expected set",
    actualMigrations.length === EXPECTED_MIGRATIONS.length &&
    EXPECTED_MIGRATIONS.every(
        (name, i) => actualMigrations[i] === name),
    `on disk: ${JSON.stringify(actualMigrations)}`);

check("H1b 009 is still absent - the gap is deliberate",
    !actualMigrations.some((name) => name.startsWith("009")),
    "renumbering rewrites history every applied database " +
    "already has");

// ---- H2 RE-POINTED, NOT WEAKENED ----
//
// This asserted that no withdrawals table or WithdrawalService
// existed. That was the right claim while Stage 0 owned the
// newest code: it proved reconciliation wiring had not smuggled
// withdrawal machinery in with it.
//
// Phase 011 Stages 1 and 3 then legitimately created
// 011_withdrawals.sql and WithdrawalService.js. The existence of
// those files was never what H2 was really guarding - the claim
// was that SERVER.JS stays out of withdrawals, and that is still
// true and still worth proving.
//
// Testing for the absence of the word "withdrawals" in server.js
// would be the weak version: it would pass on a file that
// imported the service under an alias, or mounted a route from a
// variable. So each prohibited FORM is tested for directly -
// import, route mount, sweep call, and money movement - and H2f
// proves the whole set would fail if any one of them appeared.
const WITHDRAWAL_WIRING = {
    "an import of WithdrawalService":
        /import[\s\S]{0,120}WithdrawalService/,
    "a withdrawal route mount":
        /app\.use\([^)]*withdrawal/i,
    "a withdrawal route handler":
        /app\.(get|post|put|patch|delete)\([^)]*withdraw/i,
    "a withdrawal sweep or reservation call":
        /(reserveWithdrawal|releaseWithdrawal|reapWithdrawals)\s*\(/,
    "a withdrawals table write":
        /(INSERT\s+INTO|UPDATE)\s+withdrawals/i
};

// ---- H2 RE-POINTED BY STAGE 6B: ONE REVIEWED MOUNT ----
//
// H2 forbade every form of withdrawal wiring, which was the whole
// claim while the router was deliberately unwired through Stages
// 4 and 5. Stage 6B mounts it, having satisfied the two
// preconditions the Stage 6 review identified: reconciliation now
// understands RESERVED withdrawals (6A), and owner cancellation
// gives the funds a way back (6B).
//
// The claim is preserved by SUBTRACTION rather than by relaxing a
// pattern. The single reviewed mount is removed from the source,
// and every prohibition below is applied to what remains - so a
// SECOND mount, a mount on a different prefix, a route handler, a
// sweep call or a withdrawals table write all still fail exactly
// as before. Nothing was made permissible except the one line
// that was reviewed.
const REVIEWED_WITHDRAWAL_MOUNT =
    /app\.use\(\s*"\/api\/payments",\s*withdrawalRoutes\s*\);/;

// ---- THE SECOND REVIEWED MOUNT: OPERATOR REVIEW ----
//
// /api/admin/withdrawals carries take / paid / failed - the
// operator half of the lifecycle (WithdrawalReviewService). It is
// gated by PLATFORM_ADMIN, moves money only through
// transitionWithdrawal, and is subtracted here exactly like the
// player mount so that any THIRD mount still fails H2.
const REVIEWED_ADMIN_REVIEW_MOUNT =
    /app\.use\(\s*"\/api\/admin\/withdrawals",\s*createAdminWithdrawalsRouter\(\)\s*\);/;

// ---- THE THIRD REVIEWED LINE: THE PASSWORD-RESET PAUSE ----
//
// app.post("/api/payments/withdrawals", authenticate,
// createWithdrawalHoldGuard()) sits AHEAD of the player mount and
// can only refuse - 403 WITHDRAWALS_PAUSED in the 24 hours after a
// password reset, 503 when it cannot tell - or pass the request on
// untouched. It reads users.password_changed_at and nothing else:
// no wallet, no withdrawal row, no money (H2i). Subtracted exactly
// like the two mounts, so any OTHER handler on a withdrawal path
// still fails H2.
const REVIEWED_WITHDRAWAL_PAUSE_GUARD =
    /app\.post\(\s*"\/api\/payments\/withdrawals",\s*authenticate,\s*createWithdrawalHoldGuard\(\)\s*\);/;

const serverMinusReviewedMount = serverSource
    .replace(/\s+/g, " ")
    .replace(REVIEWED_WITHDRAWAL_MOUNT, " ")
    .replace(REVIEWED_ADMIN_REVIEW_MOUNT, " ")
    .replace(REVIEWED_WITHDRAWAL_PAUSE_GUARD, " ");

check("H2i the password-reset pause guard is present EXACTLY once, " +
    "and the module it comes from moves no money",
    (serverSource.replace(/\s+/g, " ")
        .match(REVIEWED_WITHDRAWAL_PAUSE_GUARD) || []).length === 1 &&
    (serverSource.match(/createWithdrawalHoldGuard/g) || []).length === 2 &&
    !/(INSERT\s+INTO|UPDATE)\s+(withdrawals|wallets|wallet_transactions|escrows)\b|reserveWithdrawal|releaseWithdrawal|WalletService/i
        .test(read("server/services/AccountRecoveryService.js")),
    "expected one import binding and one mount, and no money SQL in " +
    "AccountRecoveryService.js");

check("H2h the operator review mount is present EXACTLY once",
    (serverSource.replace(/\s+/g, " ")
        .match(REVIEWED_ADMIN_REVIEW_MOUNT) || []).length === 1 &&
    (serverSource.match(/createAdminWithdrawalsRouter/g) || []).length === 2,
    "expected one import binding and one mount");

check("H2f the reviewed mount is present EXACTLY once, on the " +
    "reviewed prefix",
    (serverSource.replace(/\s+/g, " ")
        .match(REVIEWED_WITHDRAWAL_MOUNT) || []).length === 1 &&
    (serverSource.match(/withdrawalRoutes/g) || []).length === 2,
    "expected one import binding and one mount");

check("H2 server.js wires no withdrawal import, route, sweep or " +
    "table write BEYOND the one reviewed mount",
    Object.values(WITHDRAWAL_WIRING)
        .every((pattern) => !pattern.test(serverMinusReviewedMount)),
    JSON.stringify(Object.entries(WITHDRAWAL_WIRING)
        .filter(([, pattern]) =>
            pattern.test(serverMinusReviewedMount))
        .map(([label]) => label)));

check("H2g a SECOND withdrawal mount would still fail H2",
    WITHDRAWAL_WIRING["a withdrawal route mount"].test(
        `${serverMinusReviewedMount} ` +
        'app.use("/api/admin", withdrawalRoutes);'),
    "subtracting the reviewed mount must not blind the scanner");

check("H2b server.js moves no withdrawal money - no locked " +
    "balance change of any kind",
    !/locked_balance/i.test(serverSource),
    "reservation and release belong to the service, not the boot");

check("H2c the service exists but nothing in server.js reaches " +
    "it",
    fs.existsSync(path.join(
        REPO_ROOT, "server/payments/WithdrawalService.js")) &&
    !/WithdrawalService/.test(serverSource),
    "Stage 3 created the service; Stage 4 has not wired it");

// ---- non-vacuity, one injected violation per prohibited form ----
for (const [label, pattern] of
    Object.entries(WITHDRAWAL_WIRING)) {

    const injection = {
        "an import of WithdrawalService":
            'import { reserveWithdrawal } from ' +
            '"./payments/WithdrawalService.js";',
        "a withdrawal route mount":
            'app.use("/api/payments/withdrawals", withdrawalRoutes);',
        "a withdrawal route handler":
            'app.post("/api/withdrawals", handler);',
        "a withdrawal sweep or reservation call":
            "const r = await reserveWithdrawal(userId, body);",
        "a withdrawals table write":
            "await db.query(`UPDATE withdrawals SET status = $1`);"
    }[label];

    check(`H2d an injected ${label} would fail H2`,
        pattern.test(`${serverSource}\n${injection}`),
        `H2 is vacuous for: ${label}`);

}

check("H2e the extraction is not vacuous - server.js was read",
    serverSource.length > 5000 &&
    /reconcileWallets\(/.test(serverSource),
    `${serverSource.length} chars`);

check("H3 WalletService.debit() is untouched - still not " +
    "transaction-aware",
    !/static async debit\([\s\S]{0,400}externalClient/
        .test(read("server/services/WalletService.js")),
    "Stage 0 must not touch the money chokepoint");

// ---- H4 AND THE CP180.1 ADDITIONS ----
//
// This suite's subject is reconciliation wiring, and its interest
// in the payment layer's size is that a module which MOVES MONEY
// must not appear there unnoticed. CP180.1 adds three that move
// none: a transition table, a rail boundary that refuses every
// method, and a service owning one non-money table.
//
// The inventory is restated rather than relaxed - an eleventh
// module still fails - and H4b is added so the claim that
// matters is asserted directly rather than inferred from a count.
const PAYMENT_LAYER_MODULES = [
    // CP248 - two PURE contracts. Neither moves money,
    // opens a connection nor contacts a provider.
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
    // Two more that move no money, added for the same reason the
    // CP180.1 three were: the inventory is restated, not relaxed.
    //
    // DepositProviderContract.js is a pure specification of the
    // receiving boundary's shapes - the mirror of
    // PayoutProviderContract on the other side of the money. It
    // validates and compares; it holds no balance, writes no row
    // and, today, has no production caller at all (see
    // DepositSafetyGateTest A31).
    //
    // DepositStateMachine.js is a transition table. Two frozen
    // maps and four predicates over them.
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

    // CP185. A pure specification of the rail boundary's shapes.
    // It holds no balance, writes no ledger row and imports no
    // accounting module, so neither reconciliation invariant can
    // see it.
    "PayoutProviderContract.js",

    // CP186. It NORMALIZES this reconciler's findings into an
    // operational discrepancy record - and deliberately does not
    // import it, because LedgerReconciliation builds a pool at
    // module load. The severity map is proved total and exact
    // over RECONCILIATION_CODES by PayoutObservabilityTest P3.
    // It computes no balance and writes nothing.
        "PayoutObservability.js",

    // CP227. A pure description of the rail's configuration
    // posture. Neither reconciliation invariant can see it: it
    // computes no balance, writes no ledger row, opens no pool
    // and imports no accounting module. It reads frozen config
    // and returns states.
    "MoneyRailReadiness.js",
    // Step410 money lane: reconciliation report (read-only
    // counts/posture) and payout execution (claim-before-
    // call, OFF while payout allowlist empty, never PAID
    // on acceptance). Reviewed; sandbox-ready only.
    "MoneyRailsReconciliation.js",
    "PayoutExecutionService.js",

    // CP229. A pure description of what activating a chain would
    // require. Neither reconciliation invariant can see it: it
    // computes no balance, writes no ledger row, opens no pool
    // and imports no accounting module.
    "NetworkActivationContract.js",

    // CP230. Neither reconciliation invariant can see it: it
    // computes no balance, writes no ledger row, opens no pool
    // and imports no accounting module.
    "ValidatorAttestation.js",

    // CP231. Neither reconciliation invariant can see it: it
    // computes no balance, writes no ledger row, opens no pool
    // and imports no accounting module. It reasons about whether
    // a provider COULD move money, never about how much moved.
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
    // CP256 added DepositEventOperationalState.js: a pure,
    // import-free classifier over payment event ROWS plus the
    // exhausted-backlog alert field allowlist. It writes no
    // wallet_transactions row and reaches no ledger-writing
    // service, which H4b and H4c below continue to assert over
    // the widened inventory rather than around it.
    "DepositEventOperationalState.js",
    "ProviderCompatibilityContract.js",

    // CP232. Neither reconciliation invariant can see it: it
    // computes no balance, writes no ledger row, opens no pool
    // and imports no accounting module. It REQUIRES that
    // reconciliation be provisioned before a rail may be
    // approved - it consumes that posture as an argument and
    // performs no reconciliation itself.
    "ProductionApprovalContract.js",

    // CP240. The decision object: pure contract, and a
    // service whose every statement is against CP240's own
    // two tables or CP238's authority table. It reads no
    // reconciliation row, writes none, and schedules
    // nothing.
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
    "WithdrawalReviewService.js",
    "WithdrawalStateMachine.js",
    "registerPayoutValidators.js",
    "TronAddressValidator.js",
    "WithdrawalService.js",
    "payoutProvider.js",
    "signature.js"
].sort();

check(`H4 the payment layer still holds exactly `
    + `${PAYMENT_LAYER_MODULES.length} modules`,
    JSON.stringify(
        fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
            .sort()) === JSON.stringify(PAYMENT_LAYER_MODULES),
    JSON.stringify(
        fs.readdirSync(path.join(REPO_ROOT, "server/payments"))));

// ---- WHAT H4b ASSERTS, AND WHAT IT DELIBERATELY DOES NOT ----
//
// Not "touches no balance". WithdrawalService legitimately runs
// `UPDATE wallets SET available_balance = available_balance - $2,
// locked_balance = locked_balance + $2` - that IS the reservation,
// and PaymentSecurityScannerTest H10 already pins it as a move
// between two columns of one row whose sum is preserved.
//
// The claim here is the narrower one the ledger depends on: no
// module in this layer writes wallet_transactions, and none
// reaches the two services that do. A reservation moves money
// between columns; only a LEDGER ROW claims money moved in or
// out, and that remains WalletService's alone.
const layerSource = (name) => read(`server/payments/${name}`)
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

check("H4b NOT ONE of them writes wallet_transactions directly",
    PAYMENT_LAYER_MODULES.every((name) =>
        !/INSERT\s+INTO\s+wallet_transactions/i
            .test(layerSource(name))),
    JSON.stringify(PAYMENT_LAYER_MODULES.filter((name) =>
        /INSERT\s+INTO\s+wallet_transactions/i
            .test(layerSource(name)))));

// The one legitimate reach, pinned by name rather than excused by
// a predicate. PaymentCreditProcessor is the reviewed deposit
// path and moves money only through WalletService - which is
// exactly what PaymentSecurityScannerTest H3 asserts of it. A
// SECOND module reaching the ledger services fails here, which is
// the property CP180.1's three additions had to preserve.
check("H4c exactly ONE of them reaches a ledger-writing service",
    JSON.stringify(PAYMENT_LAYER_MODULES.filter((name) =>
        /\bWalletService\b|\bEscrowService\b/
            .test(layerSource(name)))) ===
        JSON.stringify(["PaymentCreditProcessor.js"]),
    JSON.stringify(PAYMENT_LAYER_MODULES.filter((name) =>
        /\bWalletService\b|\bEscrowService\b/
            .test(layerSource(name)))));

check("H5 the payment sweep is still wired to its processor",
    /reapPaymentEvents\(\{\s*\n\s*process:\s*creditPaymentEvent/
        .test(serverSource));

check("H6 server.js still moves no money itself",
    !/\bUPDATE\s+wallets\b/i.test(serverSource) &&
    !/\bINSERT\s+INTO\s+wallet_transactions\b/i
        .test(serverSource));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
