// ============================================================
// WRONG PASSWORDS, COUNTED PER ACCOUNT (2026-12-08)
// ============================================================
//
// Pure: the middleware against hand-made requests and a clock the
// test turns. No database, no network.
//
// Run: node server/tests/LoginThrottleTest.js

import { readFileSync } from "node:fs";

import {
    createLoginThrottle, accountKey,
    LOGIN_THROTTLE_MAX, LOGIN_THROTTLE_WINDOW_MS
} from "../middleware/loginThrottle.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** One login attempt through the middleware; `status` is what the login itself would answer. */
function attempt(throttle, body, status) {

    const res = {
        statusCode: 200, headers: {}, body: null, handlers: [],
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; this.done = true; return this; },
        on(name, fn) { if (name === "finish") { this.handlers.push(fn); } }
    };

    let reached = false;

    throttle({ body }, res, () => { reached = true; });

    if (reached) {
        res.statusCode = status;
        res.handlers.forEach((fn) => fn());
    }

    return { reached, res };

}

console.log("\nWRONG PASSWORDS, COUNTED PER ACCOUNT\n");

const quiet = console.warn;
console.warn = () => {};

{
    let time = 1_000_000;
    const throttle = createLoginThrottle({ now: () => time, env: {} });

    check("1 ten wrong passwords in fifteen minutes is the limit",
        LOGIN_THROTTLE_MAX === 10 && LOGIN_THROTTLE_WINDOW_MS === 15 * 60 * 1000);

    let allReached = true;
    for (let i = 0; i < LOGIN_THROTTLE_MAX; i += 1) {
        allReached = allReached && attempt(throttle, { identifier: "Javed_Arif" }, 401).reached;
    }
    check("2 the first ten wrong passwords each reach the login", allReached);

    const eleventh = attempt(throttle, { identifier: "javed_arif" }, 401);
    check("3 the eleventh is refused before the password is even looked at",
        eleventh.reached === false && eleventh.res.statusCode === 429 &&
        eleventh.res.body.error.code === "TOO_MANY_ATTEMPTS");
    check("4 the reply says how long and points at the reset, and sets Retry-After",
        /Try again in 15 minutes, or reset your password\./.test(eleventh.res.body.message) &&
        Number(eleventh.res.headers["Retry-After"]) === 900);

    const right = attempt(throttle, { identifier: "JAVED_ARIF  " }, 200);
    check("5 the right password is refused too while it lasts, however the name is typed",
        right.reached === false && right.res.statusCode === 429);

    const other = attempt(throttle, { identifier: "someone_else" }, 401);
    check("6 another account is not affected", other.reached === true);

    time += 6 * 60 * 1000;
    const later = attempt(throttle, { identifier: "javed_arif" }, 401);
    check("7 the wait shown counts down", /Try again in 9 minutes/.test(later.res.body.message));

    time += 10 * 60 * 1000;
    const after = attempt(throttle, { identifier: "javed_arif" }, 200);
    check("8 when the window ends the account can sign in again", after.reached === true);
}

{
    let time = 5_000_000;
    const throttle = createLoginThrottle({ now: () => time, env: {} });

    for (let i = 0; i < 9; i += 1) { attempt(throttle, { email: "a@b.co" }, 401); }
    attempt(throttle, { email: "a@b.co" }, 200);
    let ok = true;
    for (let i = 0; i < 10; i += 1) { ok = ok && attempt(throttle, { email: "a@b.co" }, 401).reached; }
    check("9 a successful sign-in wipes the count: nine misses, a hit, then ten more are all heard", ok);

    const t2 = createLoginThrottle({ now: () => time, env: {} });
    for (let i = 0; i < 30; i += 1) { attempt(t2, { identifier: "x" }, 500); attempt(t2, { identifier: "x" }, 400); }
    check("10 only a wrong name or password (401) counts, not a server error or a bad request",
        attempt(t2, { identifier: "x" }, 401).reached === true);

    const ghost = createLoginThrottle({ now: () => time, env: {} });
    for (let i = 0; i < 10; i += 1) { attempt(ghost, { identifier: "no_such_user" }, 401); }
    const real = createLoginThrottle({ now: () => time, env: {} });
    for (let i = 0; i < 10; i += 1) { attempt(real, { identifier: "real_user" }, 401); }
    const a = attempt(ghost, { identifier: "no_such_user" }, 401).res;
    const b = attempt(real, { identifier: "real_user" }, 401).res;
    check("11 a name that does not exist is counted and answered exactly like one that does",
        a.statusCode === b.statusCode && JSON.stringify(a.body) === JSON.stringify(b.body));

    check("12 a request naming no account passes straight through",
        attempt(throttle, {}, 401).reached && attempt(throttle, { identifier: 7 }, 401).reached &&
        attempt(throttle, { identifier: "   " }, 401).reached && attempt(throttle, undefined, 401).reached &&
        accountKey({ identifier: "x".repeat(300) }) === null);

    const small = createLoginThrottle({ now: () => time, env: {}, maxKeys: 100 });
    for (let i = 0; i < 5000; i += 1) { attempt(small, { identifier: `made_up_${i}` }, 401); }
    check("13 a flood of made-up names cannot grow the memory without limit", small.size() <= 100);

    const off = createLoginThrottle({ now: () => time, env: { RATE_LIMIT_DISABLED: "1" } });
    let heard = true;
    for (let i = 0; i < 25; i += 1) { heard = heard && attempt(off, { identifier: "t" }, 401).reached; }
    check("14 the switch that turns the address limiter off for tests turns this off too", heard);

    [throttle, t2, ghost, real, small, off].forEach((t) => t.stop());
}

{
    const routes = read("../routes/auth.routes.js");
    check("15 it stands in front of the login route, and only that one",
        /router\.post\("\/login", loginThrottle, AuthController\.login\);/.test(routes) &&
        (routes.match(/router\.\w+\([^)]*loginThrottle/g) || []).length === 1);
    const src = read("../middleware/loginThrottle.js").split("\n")
        .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n");
    check("16 it never reads or logs the password, and logs no account name",
        !/password/i.test(src.replace(/wrong passwords?|reset your password/gi, "")) &&
        !/console\.\w+\([^)]*key/.test(src));
}

console.warn = quiet;

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
