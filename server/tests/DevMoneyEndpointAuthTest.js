// ============================================================
// DEV MONEY ENDPOINT AUTHORIZATION - NO DATABASE
// ============================================================
//
// Covers the parts of the 17.10 hardening that are decided before
// a query is ever issued:
//
//   - test-settle / test-refund still demand a bearer token when
//     the dev gate is open, and still 404 when it is closed.
//   - EscrowService.refund refuses to run at all without an
//     explicit actor - it throws before pool.connect(), so this
//     is provable with no database.
//   - the escrow primary key is no longer emitted to clients in
//     matchmaking:joined.
//
// The ownership and match-status behaviour needs real rows and
// real locks; that lives in SettlementStatusGuardTest.js.
//
// Run: node server/tests/DevMoneyEndpointAuthTest.js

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

console.log("\nDEV MONEY ENDPOINT AUTHORIZATION\n");

// ============================================================
section("1-5. escrow id is no longer sent to clients");
// ============================================================

{
    const serverSrc = await read("../server.js");

    const emitStart = serverSrc.indexOf(
        "\"matchmaking:joined\","
    );

    const emitBlock = serverSrc.slice(
        emitStart,
        emitStart > -1 ? emitStart + 400 : 0
    );

    check(
        "1  the matchmaking:joined emit was located",
        emitStart > -1
    );

    check(
        "2  it no longer carries the escrow row",
        emitStart > -1 && !/\bescrow\s*:/.test(emitBlock),
        emitBlock.trim()
    );

    check(
        "3  no escrow id is sent under any name",
        emitStart > -1 &&
        !/escrowId|escrow_id|escrow\.id/.test(emitBlock),
        emitBlock.trim()
    );

    // The fields a future lobby actually needs must survive.
    check(
        "4  matchId and player survive",
        /match\s*:\s*result\.match/.test(emitBlock) &&
        /player\s*:\s*result\.player/.test(emitBlock),
        emitBlock.trim()
    );

    // Nothing else may reintroduce it. joinPaidMatch still
    // RETURNS the escrow - that is fine and used server-side -
    // but it must not be emitted anywhere.
    const emitsEscrow =
        /\.emit\(\s*[^)]*escrow\s*:/m.test(serverSrc);

    check(
        "5  no socket event anywhere emits an escrow row",
        emitsEscrow === false
    );
}

// ============================================================
section("6-9. no client reads an escrow id");
// ============================================================

{
    // src/scenes/BallDemoScene.js was removed in 19.5 with the
    // rest of the legacy 2D application. It is dropped from this
    // list rather than kept as a false negative: the assertion
    // "this client does not read an escrow id" is vacuous once
    // the client does not exist.
    //
    // Every remaining entry is part of the paid 3D application.
    const clientFiles = [
        "../../src/network/NetworkManager.js",
        "../../src/game3d/network/PoolNetworkAdapter.js",
        "../../src/game3d/ui/LobbyView.js",
        "../../src/game3d/ui/AppShell.js",
        "../../src/network/WalletClient.js"
    ];

    for (const rel of clientFiles) {

        const src = await read(rel);
        const name = rel.split("/").pop();

        // A deleted file reads as empty, and an empty file
        // trivially "does not read an escrow id". Separating the
        // two means a future deletion fails with a message that
        // says the file is missing, rather than one that looks
        // like an escrow leak.
        check(
            `6 ${name} exists and was read`,
            src.length > 0,
            "listed client file is missing - update this list");

        // Comments mentioning escrow are fine; a property read
        // is not.
        const reads =
            /\bescrow\s*\.\s*id\b|\bescrowId\b|data\.escrow\b/
                .test(src);

        check(
            `6 ${name} does not read an escrow id`,
            src.length > 0 && reads === false
        );

    }
}

// ============================================================
section("10-13. EscrowService.refund demands an actor");
// ============================================================
//
// No database needed: the guard runs before pool.connect(). That
// is deliberate - a missing actor is a programming error and must
// fail identically whether or not Postgres is up.

{
    const EscrowService =
        (await import("../wallet/EscrowService.js")).default;

    const rejects = async (label, call) => {

        let message = null;

        try {
            await call();
        } catch (error) {
            message = error.message;
        }

        check(
            `10 ${label} rejected`,
            typeof message === "string" &&
            /actorUserId/.test(message),
            String(message)
        );

    };

    await rejects("no options at all", () =>
        EscrowService.refund("e1"));

    await rejects("empty options", () =>
        EscrowService.refund("e1", null, {}));

    await rejects("null actor", () =>
        EscrowService.refund("e1", null, { actorUserId: null }));

    await rejects("empty-string actor", () =>
        EscrowService.refund("e1", null, { actorUserId: "" }));

    await rejects("non-string actor", () =>
        EscrowService.refund("e1", null, { actorUserId: 42 }));

    // A body-supplied `userId` must not be mistaken for an actor.
    await rejects("userId instead of actorUserId", () =>
        EscrowService.refund("e1", null, { userId: "someone" }));
}

// ============================================================
section("14-16. the route passes only the verified identity");
// ============================================================

{
    const routeSrc = await read("../routes/wallet.routes.js");

    const start = routeSrc.indexOf("\"/test-refund\"");
    const block = routeSrc.slice(
        start,
        start > -1 ? start + 1600 : 0
    );

    check(
        "14 test-refund passes actorUserId: req.userId",
        /actorUserId:\s*req\.userId/.test(block),
        block.trim().slice(0, 300)
    );

    check(
        "15 it never takes an actor from the body",
        !/actorUserId:\s*(req\.body|userId|body)/.test(block)
    );

    const settleStart = routeSrc.indexOf("\"/test-settle\"");
    const settleBlock = routeSrc.slice(
        settleStart,
        settleStart > -1 ? settleStart + 2200 : 0
    );

    check(
        "16 test-settle checks participation against req.userId",
        /player\.user_id === req\.userId/.test(settleBlock) &&
        /status\(403\)/.test(settleBlock),
        settleBlock.trim().slice(0, 400)
    );
}

// ============================================================
section("17-22. dev gate open: token still required");
// ============================================================
//
// Loaded with NODE_ENV unset, which is what a developer's machine
// looks like. The devOnly gate is open here BY DESIGN; the point
// is that `authenticate` is still in the way.

{
    // Cache-busted so this import is unaffected by any other
    // suite's module registry state.
    const walletRoutes = (
        await import("../routes/wallet.routes.js?dev=" + Date.now())
    ).default;

    const app = express();
    app.use(express.json());
    app.use("/api/wallet", walletRoutes);

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));

    const base =
        `http://127.0.0.1:${server.address().port}/api/wallet`;

    const call = (path, body, token) => fetch(base + path, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(body)
    });

    const FORGED =
        "eyJhbGciOiJIUzI1NiJ9." +
        Buffer.from(JSON.stringify({
            sub: "550e8400-e29b-41d4-a716-446655440000"
        })).toString("base64url") +
        ".not-a-real-signature";

    const MATCH = "6e5bc0dd-12ed-44d9-a3a7-e0b70c95db71";

    const noTokenSettle = await call("/test-settle", {
        matchId: MATCH,
        winnerUserId: "550e8400-e29b-41d4-a716-446655440000"
    });

    check(
        "17 test-settle without a token -> 401",
        noTokenSettle.status === 401,
        `got ${noTokenSettle.status}`
    );

    const noTokenRefund = await call("/test-refund", {
        escrowId: MATCH
    });

    check(
        "18 test-refund without a token -> 401",
        noTokenRefund.status === 401,
        `got ${noTokenRefund.status}`
    );

    const forgedSettle = await call("/test-settle", {
        matchId: MATCH,
        winnerUserId: "x"
    }, FORGED);

    check(
        "19 forged JWT cannot settle -> 401",
        forgedSettle.status === 401,
        `got ${forgedSettle.status}`
    );

    const forgedRefund = await call("/test-refund", {
        escrowId: MATCH
    }, FORGED);

    check(
        "20 forged JWT cannot refund -> 401",
        forgedRefund.status === 401,
        `got ${forgedRefund.status}`
    );

    // Argument validation must not run ahead of authentication -
    // a 400 here would confirm the endpoint exists and tell an
    // anonymous caller what it wants.
    const emptySettle = await call("/test-settle", {});

    check(
        "21 authentication precedes argument validation",
        emptySettle.status === 401,
        `got ${emptySettle.status}`
    );

    const bodies = await Promise.all(
        [noTokenSettle, noTokenRefund, forgedSettle, forgedRefund]
            .map((r) => r.text())
    );

    check(
        "22 no money or match detail in any rejection",
        !/escrow|winner|pot|balance|locked/i.test(bodies.join(" ")),
        bodies.join(" | ")
    );

    // Awaited, and after the keep-alive sockets fetch() left
    // behind have been dropped. Exiting ahead of this aborted the
    // process on Windows even though every assertion above had
    // already passed.
    await closeServer(server);
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
