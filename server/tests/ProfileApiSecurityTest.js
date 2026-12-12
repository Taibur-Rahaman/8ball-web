// ============================================================
// PROFILE API SECURITY - NO DATABASE
// ============================================================
//
// The properties that must hold whether or not PostgreSQL is
// reachable: that no HTTP path can write a rating, XP, win
// count or monetary value, that every route demands a token,
// and that no response shape can carry a password hash.
//
// Live database behaviour - the actual UPDATE, the settlement
// hook, real ordering - is covered by the DB-backed suites. This
// file deliberately needs no database, so the security surface
// is asserted on every machine and in CI.
//
// Run: node server/tests/ProfileApiSecurityTest.js

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import { readFile } from "node:fs/promises";
import express from "express";
import http from "http";

import { closeServer } from "./support/httpTestServer.js";

import RankingService from "../services/RankingService.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) =>
    readFile(new URL(rel, import.meta.url), "utf8")
        .catch(() => "");

/** Source with comments stripped - claims must be in CODE. */
const executable = (src) => src
    .split("\n")
    .filter((l) => {
        const t = l.trim();
        return !(t.startsWith("//") || t.startsWith("*") ||
            t.startsWith("/*"));
    })
    .join("\n");

console.log("\nPROFILE API SECURITY\n");

// ============================================================
section("1-8. protected fields are unreachable by HTTP");
// ============================================================

{
    const routes = executable(await read("../routes/profile.routes.js"));

    check("1  the routes file was located", routes.length > 0);

    // The PATCH handler builds its SQL from an allowlist. If a
    // protected column name ever appears in an assignment there,
    // it becomes writable - so none may appear at all.
    const FORBIDDEN = [
        "rating", "exp", "xp", "level", "wins", "losses",
        "matches_played", "current_streak", "best_streak",
        "total_winnings", "highest_stake", "balance",
        "available_balance", "locked_balance", "password_hash"
    ];

    for (const column of FORBIDDEN) {

        const assigned = new RegExp(
            `${column}\\s*=\\s*\\$`, "i").test(routes);

        check(`2  no route assigns ${column}`, !assigned);

    }

    // The handler builds each assignment as
    //   `username = $${values.length}`
    // so the literal source carries two dollar signs.
    check("3  exactly two columns are writable",
        (routes.match(/\w+ = \$\$\{values\.length\}/g) || [])
            .length === 2,
        String((routes.match(/\w+ = \$\$\{values\.length\}/g)
            || []).length));

    check("4  the UPDATE is scoped to the token subject",
        /WHERE id = \$1/.test(routes) &&
        /values = \[req\.userId\]/.test(routes));

    check("5  no id is ever read from the body",
        !/body\.(userId|id)\b/.test(routes));

    check("6  every route is behind authenticate",
        (routes.match(/router\.(get|post|patch|put|delete)\(/g)
            || []).length ===
        (routes.match(/,\s*authenticate\s*,/g) || []).length,
        `${(routes.match(/router\.\w+\(/g) || []).length} routes, ` +
        `${(routes.match(/,\s*authenticate\s*,/g) || []).length} guarded`);

    check("7  there is no DELETE route", !/router\.delete/.test(routes));

    check("8  usernames are pattern-validated",
        /USERNAME_PATTERN\.test/.test(routes) &&
        /INVALID_USERNAME/.test(routes));

    check("8b avatars are pattern-validated, not a URL",
        /AVATAR_PATTERN\.test/.test(routes) &&
        !/https?:\/\//.test(routes));

    check("8c user ids are validated before a query",
        /UUID_PATTERN\.test/.test(routes));
}

// ============================================================
section("9-14. the service exposes no setter");
// ============================================================

{
    const service = executable(
        await read("../services/RankingService.js"));

    check("9  the service was located", service.length > 0);

    // The single mutating entry point takes a match id, not a
    // number. There must be no per-field setter at all.
    for (const setter of [
        "setRating", "updateRating", "addWin", "addLoss",
        "setXp", "addXp", "setLevel", "setWins", "setLosses",
        "setWinnings", "adjustRating"
    ]) {

        check(`10 no ${setter}()`,
            !new RegExp(`${setter}\\s*\\(`).test(service));

    }

    check("11 applyMatchResult is the only mutator",
        /static async applyMatchResult/.test(service));

    check("12 it takes a transaction client, not the pool",
        /applyMatchResult\(client,/.test(service) ||
        /applyMatchResult\(\s*client/.test(service));

    check("13 it locks both player rows",
        /FOR UPDATE/.test(service));

    check("14 statistics are incremented, never assigned",
        /wins = wins \+ \$/.test(service) &&
        /losses = losses \+ \$/.test(service) &&
        /matches_played = matches_played \+ 1/.test(service));

    check("14b lifetime winnings only ever accumulate",
        /total_winnings = total_winnings \+ \$/.test(service));

    check("14c highest stake only ever climbs",
        /highest_stake = GREATEST\(highest_stake/.test(service));
}

// ============================================================
section("15-19. the settlement hook is exactly-once");
// ============================================================

{
    const settlement = executable(
        await read("../services/MatchSettlementService.js"));

    // ---- UPDATED WHEN TOURNAMENT SETTLEMENT LANDED ----
    //
    // This counted the call sites, which broke when the
    // zero-fee tournament branch added a second one. A count was
    // a proxy for the real property: statistics are applied
    // exactly once PER SETTLEMENT. There are now two call sites
    // on MUTUALLY EXCLUSIVE branches - the tournament branch
    // returns before the paid path can be reached - so exactly
    // one of them runs for any given match.
    //
    // Asserted directly below, and strengthened: every call site
    // must precede a COMMIT, so neither can leak statistics out
    // of its transaction.
    const callSites = (settlement.match(
        /RankingService\.applyMatchResult/g) || []).length;

    check("15 settlement has exactly two call sites",
        callSites === 2, String(callSites));

    check("15b the tournament branch returns before the paid path",
        (() => {
            const branch = settlement.indexOf(
                "if (isTournamentMatch)");
            const branchReturn = settlement.indexOf(
                "TOURNAMENT_ADVANCE");
            const paidEscrow = settlement.indexOf(
                "A 1v1 match must have exactly two escrow records");
            return branch > -1 && branchReturn > branch &&
                paidEscrow > branchReturn;
        })(),
        "the two branches must be mutually exclusive");

    check("15c every call site precedes a COMMIT",
        (() => {
            const commits = [...settlement.matchAll(
                /client\.query\("COMMIT"\)/g)].map((m) => m.index);
            const calls = [...settlement.matchAll(
                /RankingService\.applyMatchResult/g)]
                .map((m) => m.index);
            return calls.length > 0 &&
                calls.every((c) => commits.some((k) => k > c));
        })());

    check("15d a bracket match awards no stake bonus",
        /entryFeeUnits: 0,[\s\S]{0,140}winnerPayoutUnits: 0/
            .test(settlement));

    // It must be INSIDE the transaction - before COMMIT - or a
    // rolled-back payout would leave the statistics awarded.
    const hook = settlement.indexOf("RankingService.applyMatchResult");
    const commit = settlement.indexOf('client.query("COMMIT")');

    check("16 the hook runs before COMMIT",
        hook > -1 && commit > -1 && hook < commit,
        `hook@${hook} commit@${commit}`);

    check("17 it is handed the transaction client",
        /applyMatchResult\(\s*\n?\s*client/.test(settlement));

    check("18 the status guard is still in place",
        /status <> 'FINISHED'/.test(settlement) &&
        /FOR UPDATE/.test(settlement));

    check("19 no statistics are written outside settlement",
        !/UPDATE users[\s\S]{0,200}(rating|wins|losses)/i
            .test(executable(await read("../server.js"))));
}

// ============================================================
section("20-27. no route accepts a protected value");
// ============================================================
//
// Live HTTP. The router is mounted with a stub authenticate so
// no database or token service is needed - the point is what the
// HANDLER does with a hostile body, not how the token was
// verified.

{
    const profileRoutes = (
        await import("../routes/profile.routes.js?sec=" + Date.now())
    ).default;

    const app = express();

    app.use(express.json());
    app.use("/api/profile", profileRoutes);

    const server = http.createServer(app);

    await new Promise((r) => server.listen(0, r));

    const base =
        `http://127.0.0.1:${server.address().port}/api/profile`;

    // ---- authentication is enforced by the ROUTER ----
    //
    // The real authenticate middleware is attached per route, so
    // an unauthenticated request never reaches a handler. That is
    // asserted first, and it is why the validation cases below
    // need a genuine token rather than a stubbed req.userId.
    const anon = await fetch(`${base}/me`);

    check("19b an unauthenticated read is refused",
        anon.status === 401, `got ${anon.status}`);

    const anonPatch = await fetch(`${base}/me`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "newname" })
    });

    check("19c an unauthenticated write is refused",
        anonPatch.status === 401, `got ${anonPatch.status}`);

    // Signed the same way production signs, so the handlers run
    // their real paths. Skipped rather than faked if the signing
    // secret is absent in this environment.
    const AuthService = (
        await import("../services/AuthService.js")
    ).default;

    let token = null;

    try {
        token = AuthService._signAccessToken({
            id: "11111111-1111-4111-8111-111111111111",
            username: "playerA"
        });
    } catch (error) {
        console.log("    (token signing unavailable: " +
            error.message + ")");
    }

    const auth = token
        ? { Authorization: `Bearer ${token}` }
        : {};

    const patch = (body) => fetch(`${base}/me`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify(body)
    });

    // A body of nothing but protected fields must be refused as
    // "no updatable fields" - proving none of them was read.
    const hostile = await patch({
        rating: 2500,
        xp: 1_000_000,
        exp: 1_000_000,
        level: 99,
        wins: 99999,
        losses: 0,
        total_winnings: 999_999_999,
        totalWinnings: 999_999_999,
        highest_stake: 50_000_000,
        balance: 100_000_000,
        current_streak: 999,
        best_streak: 999,
        password_hash: "x",
        id: "22222222-2222-4222-8222-222222222222"
    });

    check("20 a body of protected fields is refused",
        token ? hostile.status === 400 : hostile.status === 401,
        `got ${hostile.status}`);

    const hostileBody = await hostile.json().catch(() => ({}));

    check("21 and refused for the right reason",
        hostileBody.error === "NO_UPDATABLE_FIELDS",
        JSON.stringify(hostileBody));

    check("22 nothing about the attempt is echoed back",
        !/2500|99999|1000000/.test(JSON.stringify(hostileBody)));

    // Validation must reject before any database work.
    for (const [label, username] of [
        ["too short", "ab"],
        ["too long", "a".repeat(21)],
        ["punctuation", "drop-table"],
        ["a space", "player one"],
        ["not a string", 12345]
    ]) {

        const res = await patch({ username });

        check(`23 ${label} username is rejected`,
            res.status === 400, `got ${res.status}`);

    }

    const badAvatar = await patch({ avatar: "https://evil/x.png" });

    check("24 an avatar URL is rejected",
        badAvatar.status === 400, `got ${badAvatar.status}`);

    const badId = await fetch(`${base}/not-a-uuid`,
        { headers: auth });

    check("25 a malformed user id is rejected",
        badId.status === 400, `got ${badId.status}`);

    const injection = await fetch(
        `${base}/${encodeURIComponent("' OR 1=1--")}`,
        { headers: auth });

    check("26 an injection attempt is rejected by the pattern",
        injection.status === 400, `got ${injection.status}`);

    // The leaderboard must not become a table dump.
    check("27 page size is clamped server-side",
        RankingService._clampPageSize(100000) <= 50 &&
        RankingService._clampPageSize(-1) > 0 &&
        RankingService._clampPageSize("abc") > 0 &&
        RankingService._clampPage(-5) === 1);

    await closeServer(server);
}

// ============================================================
section("28-32. the public shape leaks nothing");
// ============================================================

{
    // A row as it might come back from a SELECT *, including
    // columns that must never leave the server.
    const row = {
        id: "u1",
        username: "playerA",
        avatar: null,
        rating: 1372,
        exp: 350,
        wins: 18,
        losses: 7,
        matches_played: 25,
        current_streak: 3,
        best_streak: 6,
        total_winnings: 120_000_000,
        highest_stake: 10_000_000,
        created_at: "2026-01-01",

        // Must not survive shaping.
        password_hash: "$2b$10$secret",
        email: "player@test.local",
        refresh_token: "refresh-secret",
        access_token: "access-secret"
    };

    const shaped = RankingService.toPublicProfile(row);

    const json = JSON.stringify(shaped);

    check("28 the password hash is gone",
        !("password_hash" in shaped) && !/2b\$10/.test(json));

    check("29 the email is gone",
        !("email" in shaped) && !/test\.local/.test(json));

    check("30 no token survives",
        !/refresh-secret|access-secret/.test(json));

    check("31 the useful fields are present",
        shaped.rating === 1372 &&
        shaped.wins === 18 &&
        shaped.losses === 7 &&
        shaped.winRate === 72 &&
        shaped.level >= 1 &&
        shaped.rank && shaped.rank.rank.name === "GOLD",
        JSON.stringify({
            wr: shaped.winRate, rank: shaped.rank.rank.name
        }));

    check("31b the win rate is computed server-side",
        shaped.winRate === Math.round((18 / 25) * 100));

    check("31c a player with no matches is 0%, not NaN",
        RankingService.toPublicProfile({
            id: "u2", rating: 1000, wins: 0, losses: 0
        }).winRate === 0);

    check("32 a null row shapes to null, not a crash",
        RankingService.toPublicProfile(null) === null);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
