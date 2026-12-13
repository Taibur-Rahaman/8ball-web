// ============================================================
// ENTRY FEE ALLOWLIST TEST
// ============================================================
//
// The server must never accept a monetary amount just because a
// client sent one. These are UNIT tests over the shared stake
// configuration plus a call-order assertion proving that a
// rejected stake never reaches the database.
//
// NOT covered here: real match/escrow/wallet rows. Those need a
// live Postgres and are listed as not-executed in the report
// rather than faked.
//
// Run: node server/tests/EntryFeeTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import {
    isAllowedEntryFee,
    allowedEntryFeeList,
    ALLOWED_ENTRY_FEES,
    UNITS_PER_USDT
} from "../config/stakes.js";

import MatchmakingService
    from "../services/MatchmakingService.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`
        );
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nENTRY FEE ALLOWLIST\n");

section("configuration");

check(
    "cfg 1 USDT is 1,000,000 smallest units",
    UNITS_PER_USDT === 1000000
);

// ---- UPDATED FOR THE COMMERCIAL STAKE TIERS ----
//
// This asserted a single 2 USDT stake. The lobby then offered five
// tiers, and since 2026-12-07 sixteen city venues: 1 USDT doubling
// to 32,768. The list has grown deliberately, and only here in
// server/config/stakes.js, which remains the sole authority.
//
// The assertion pins the EXACT set rather than a single value, so
// adding a stake server-side without also declaring it fails, and
// StakeConfigTest proves the client's presentation tiers do not
// drift from this list in either direction.
check(
    "cfg the sixteen venue stakes are configured, 2^0 to 2^15 USDT",
    allowedEntryFeeList().join(",") ===
        "1000000,2000000,4000000,8000000,16000000,32000000," +
        "64000000,128000000,256000000,512000000,1024000000," +
        "2048000000,4096000000,8192000000,16384000000,32768000000",
    allowedEntryFeeList().join(",")
);

check(
    "cfg the retired tiers that are not powers of two are refused",
    [5000000, 10000000, 25000000, 50000000]
        .every((v) => isAllowedEntryFee(v) === false)
);

check(
    "cfg every configured stake is a positive integer",
    allowedEntryFeeList().every(
        (v) => Number.isInteger(v) && v > 0
    )
);

section("valid stakes");

check("1  2000000 accepted", isAllowedEntryFee(2000000));

// Numerically identical literals - the SAME value, not different
// ones, so they must be accepted rather than rejected on syntax.
check("2  2e6 accepted (=== 2000000)",
    isAllowedEntryFee(2e6) && 2e6 === 2000000);

check("3  0x1E8480 accepted (=== 2000000)",
    isAllowedEntryFee(0x1E8480) && 0x1E8480 === 2000000);

section("invalid stakes");

const rejected = [
    ["4  1999999", 1999999],
    ["5  2000001", 2000001],
    ["6  1", 1],
    ["7  2", 2],
    ["8  0", 0],
    ["9  -1", -1],
    ["10 2000000.5", 2000000.5],
    ["11 \"2000000\" (string)", "2000000"],
    ["12 null", null],
    ["13 undefined", undefined],
    ["14 NaN", NaN],
    ["15 Infinity", Infinity],
    ["16 Number.MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER]
];

for (const [label, value] of rejected) {
    check(
        `${label} rejected`,
        isAllowedEntryFee(value) === false,
        `got ${String(value)}`
    );
}

section("extra hostile inputs");

for (const [label, value] of [
    ["17 -2000000 (negative stake)", -2000000],
    ["18 1e21 (beyond BIGINT)", 1e21],
    ["19 object", { valueOf: () => 2000000 }],
    ["20 array [2000000]", [2000000]],
    ["21 true", true],
    ["22 BigInt 2000000n", 2000000n]
]) {
    check(
        `${label} rejected`,
        isAllowedEntryFee(value) === false
    );
}

section("allowlist is not a range");

check(
    "23 membership, not bounds - 2000000 in, neighbours out",
    isAllowedEntryFee(2000000) &&
    !isAllowedEntryFee(1999999) &&
    !isAllowedEntryFee(2000001)
);

check(
    "24 config exposes a Set, not a min/max",
    ALLOWED_ENTRY_FEES instanceof Set
);

section("rejection happens BEFORE any database work");

// The critical property behind DB-safety tests 9-11: join1v1()
// must throw before pool.connect(). If it ever reached the
// database, this would hang or fail on connection instead of
// throwing synchronously-ish with our message.
//
// ---- RE-BASELINED 2026-12-13 (bot matchmaking, 12:35 push) ----
//
// 0 is now the ONE deliberate exception to that gate, and the
// exception is documented in MatchmakingService.join1v1():
// entryFee 0 is the free practice queue - no wallet lock, no
// escrow, bot-filled after a wait (joinPracticeQueue()). It is
// NOT an allowed paid stake: isAllowedEntryFee(0) is still
// false (check 8 above), and the gate still refuses every
// other invalid stake before any database work. What changed
// is only that 0 passes the gate and then DOES database work:
// the auto-match toggle read (which defaults ON when
// unreadable) and the practice queue's own pool.connect().
// With the application database severed (see the header),
// that work surfaces as a connection error - which is exactly
// the proof that 0 reached the practice path instead of being
// refused by the gate. Check 26 pins that shape, and check 25
// keeps the guard that every NON-zero invalid stake still
// throws from the gate before any DB work.
{
    const cases = [1, 2000001, -1, 2000000.5, "2000000"];

    let allRejected = true;
    let sawDbError = false;

    for (const value of cases) {

        try {

            await MatchmakingService.join1v1("u-test", value);

            allRejected = false;

        } catch (error) {

            if (!/not a permitted stake/.test(error.message)) {
                sawDbError = true;
                console.log(
                    `        unexpected error for ${value}: ` +
                    error.message
                );
            }

        }

    }

    check(
        "25 every non-zero invalid stake threw from the allowlist gate",
        allRejected && !sawDbError
    );

    // 0: past the gate, into the practice queue. The error must
    // be a database connection error from that path - never a
    // gate refusal, which would mean the practice exception had
    // been lost.
    let practiceError = null;

    try {
        await MatchmakingService.join1v1("u-test", 0);
    } catch (error) {
        practiceError = error;
    }

    if (practiceError) {
        console.log(
            `        practice error for 0: ` +
            practiceError.message
        );
    }

    check(
        "26 0 is the practice exception: past the gate, into the practice queue's DB work",
        practiceError !== null &&
        !/not a permitted stake/.test(practiceError.message) &&
        /connect ECONNREFUSED/.test(practiceError.message)
    );
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
