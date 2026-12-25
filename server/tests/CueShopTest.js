// ============================================================
// THE CUE SHOP (2026-12-08)
// ============================================================
//
// CueSkinService and /api/cues against a real, disposable Postgres:
// the once-only purchase is a unique index and the debit is a row
// lock, and a fake would only imitate both.
//
// Run: node server/tests/CueShopTest.js

import "dotenv/config";

import { readFileSync } from "node:fs";
import express from "express";

import {
    withScratchDatabase, scratchPool, redirectProcessToScratch
} from "./support/scratchDatabase.js";

import CueSkinService from "../services/CueSkinService.js";
import {
    __setPolicyForTests, sandboxPolicy
} from "../compliance/EligibilityService.js";
import { CUE_SKINS, DEFAULT_CUE_SKIN } from "../config/cueSkins.js";
import { CUE_PALETTES } from "../../src/game3d/ui/cuePalettes.js";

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

const strip = (src) => src.split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const USDT = 1_000_000;

// Launch P0 (Lane 8 F1/F2): paid challenge/shop routes now call
// the compliance boundary, which refuses while unconfigured.
// This suite tests cue-shop behaviour, not that refusal (pinned in
// MoneyBoundaryGatesTest), so it installs the sandbox pass
// policy through the test-only seam.
__setPolicyForTests(sandboxPolicy({ NODE_ENV: "development" }));

console.log("\nTHE CUE SHOP\n");

section("A. the catalog and what the code can reach");

{
    const service = strip(read("../services/CueSkinService.js"));
    const routes = strip(read("../routes/cues.routes.js"));

    // 2026-12-08: three more that are EARNED and never sold. They
    // carry no price, so "free" is isFreeSkin, not priceUnits === 0.
    check("A1 nine skins: one free, three at 1 USDT, two at 3 USDT, three earned",
        CUE_SKINS.length === 9 &&
        CUE_SKINS.filter((s) => s.priceUnits === 0 && !s.earnedBy).length === 1 &&
        CUE_SKINS.filter((s) => s.earnedBy).length === 3 &&
        CUE_SKINS.filter((s) => s.priceUnits === USDT).length === 3 &&
        CUE_SKINS.filter((s) => s.priceUnits === 3 * USDT).length === 2);

    check("A2 the free one is the default",
        CUE_SKINS.find((s) => s.id === DEFAULT_CUE_SKIN).priceUnits === 0);

    check("A3 every skin on sale has a look the client can draw, and no look is unsold",
        JSON.stringify(CUE_SKINS.map((s) => s.id).sort()) ===
        JSON.stringify(Object.keys(CUE_PALETTES).sort()));

    check("A4 ids fit the column's check",
        CUE_SKINS.every((s) => /^[a-z0-9-]{1,24}$/.test(s.id)));

    check("A5 the routes read no price, amount or user id from the request",
        !/req\.body/.test(routes) && !/req\.query/.test(routes) &&
        (routes.match(/req\.params\.\w+/g) || []).every((p) => p === "req.params.skinId"));

    check("A6 the service writes only purchases, the wallet, the ledger and the player's choice",
        JSON.stringify([...new Set(
            (service.match(/\b(INSERT INTO|UPDATE)\s+(\w+)/g) || [])
                .map((m) => m.split(/\s+/).pop()))].sort()) ===
        JSON.stringify(["cue_skin_purchases", "users", "wallet_transactions", "wallets"]),
        (service.match(/\b(INSERT INTO|UPDATE)\s+(\w+)/g) || []).join(", "));

    const gameFiles = ["../game/PoolMatchState.js"];
    check("A7 the game server never reads a skin",
        gameFiles.every((f) => !/cue_skin|cueSkin|CueSkin/.test(read(f))));
}

await withScratchDatabase(async (name) => {

    const db = scratchPool(name);

    try {

        const tag = Date.now().toString(36).slice(-5);

        const make = async (username, units) => {
            const r = await db.query(
                `INSERT INTO users (username, email, password_hash, rating)
                 VALUES ($1, $2, 'not-a-real-hash', 1200)
                 RETURNING id, username`,
                [username, `${username.toLowerCase()}@test.local`]);
            const user = r.rows[0];
            await db.query(
                `INSERT INTO wallets (user_id, currency, available_balance, locked_balance)
                 VALUES ($1, 'USDT', $2, 0)`, [user.id, units]);
            if (units > 0) {
                await db.query(
                    `INSERT INTO wallet_transactions
                        (user_id, type, amount, balance_before, balance_after, description)
                     VALUES ($1, 'DEPOSIT', $2, 0, $2, 'test deposit')`, [user.id, units]);
            }
            return user;
        };

        const balance = async (u) => Number((await db.query(
            "SELECT available_balance FROM wallets WHERE user_id = $1", [u.id])).rows[0].available_balance);
        const ledger = async (u) => (await db.query(
            `SELECT type, amount, balance_before, balance_after, reference_id, description
             FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at, id`, [u.id])).rows;
        const owned = async (u) => (await db.query(
            "SELECT skin_id, price_units, id FROM cue_skin_purchases WHERE user_id = $1 ORDER BY skin_id", [u.id])).rows;

        const ann = await make(`ann_${tag}`, 5 * USDT);
        const bob = await make(`bob_${tag}`, 500_000);
        const cat = await make(`cat_${tag}`, 0);

        section("B. looking");

        const first = await CueSkinService.list(db, ann.id);
        check("B1 a new player owns the free cue, plays with it, and sees the prices",
            first.ok && first.equipped === "classic" &&
            first.skins.length === 9 &&
            first.skins.filter((s) => s.owned).map((s) => s.id).join() === "classic" &&
            first.skins.find((s) => s.id === "neon").priceUnits === 3 * USDT,
            JSON.stringify(first));

        section("C. buying");

        const buy = await CueSkinService.purchase(db, ann.id, "midnight");
        check("C1 a purchase succeeds and says what is left",
            buy.ok && buy.skinId === "midnight" && buy.priceUnits === USDT &&
            buy.availableUnits === 4 * USDT, JSON.stringify(buy));

        const rows = await ledger(ann);
        const bought = await owned(ann);
        check("C2 the balance fell by the price, exactly once",
            await balance(ann) === 4 * USDT);
        check("C3 one ledger row: PURCHASE, the price, from 5 to 4, naming the skin and the purchase",
            rows.length === 2 && rows[1].type === "PURCHASE" &&
            Number(rows[1].amount) === -USDT &&
            Number(rows[1].balance_before) === 5 * USDT &&
            Number(rows[1].balance_after) === 4 * USDT &&
            rows[1].description === "Cue skin: Midnight" &&
            rows[1].reference_id === bought[0].id, JSON.stringify(rows[1]));
        check("C4 the purchase is recorded with the price paid",
            bought.length === 1 && bought[0].skin_id === "midnight" &&
            Number(bought[0].price_units) === USDT);

        const again = await CueSkinService.purchase(db, ann.id, "midnight");
        check("C5 buying it again is refused and costs nothing",
            !again.ok && again.error === "ALREADY_OWNED" &&
            await balance(ann) === 4 * USDT && (await ledger(ann)).length === 2);

        const burst = await Promise.all(
            Array.from({ length: 6 }, () => CueSkinService.purchase(db, ann.id, "ocean")));
        check("C6 six taps at once: one purchase, one charge",
            burst.filter((r) => r.ok).length === 1 &&
            burst.filter((r) => !r.ok).every((r) => r.error === "ALREADY_OWNED") &&
            await balance(ann) === 3 * USDT && (await ledger(ann)).length === 3,
            JSON.stringify(burst.map((r) => r.ok || r.error)));

        const poor = await CueSkinService.purchase(db, bob.id, "crimson");
        check("C7 not enough balance: refused with the shortfall, nothing owned, nothing moved",
            !poor.ok && poor.error === "INSUFFICIENT_BALANCE" && poor.shortfallUnits === 500_000 &&
            await balance(bob) === 500_000 && (await owned(bob)).length === 0 &&
            (await ledger(bob)).length === 1, JSON.stringify(poor));

        const empty = await CueSkinService.purchase(db, cat.id, "crimson");
        check("C8 an empty wallet: refused the same way",
            !empty.ok && empty.error === "INSUFFICIENT_BALANCE" && (await owned(cat)).length === 0);

        const unknown = await CueSkinService.purchase(db, ann.id, "diamond-9000");
        const free = await CueSkinService.purchase(db, ann.id, "classic");
        const odd = await CueSkinService.purchase(db, ann.id, { id: "neon" });
        check("C9 an unknown skin, the free one and a non-string id cost nothing",
            unknown.error === "UNKNOWN_SKIN" && free.error === "ALREADY_OWNED" &&
            odd.error === "UNKNOWN_SKIN" && await balance(ann) === 3 * USDT);

        const exact = await CueSkinService.purchase(db, ann.id, "neon");
        check("C10 a purchase may take the balance to exactly zero",
            exact.ok && exact.availableUnits === 0 && await balance(ann) === 0);

        const none = await CueSkinService.purchase(db, ann.id, "crimson");
        check("C11 and the next one is refused",
            none.error === "INSUFFICIENT_BALANCE" && await balance(ann) === 0);

        const { reconcileWallets } = await import("../wallet/LedgerReconciliation.js")
            .catch(() => ({ reconcileWallets: null }));

        section("D. while a withdrawal is waiting");

        // A reserved withdrawal lowers available without a ledger row,
        // so the head sits above the balance by that amount.
        const dan = await make(`dan_${tag}`, 6 * USDT);
        await db.query(
            "UPDATE wallets SET available_balance = available_balance - $2, locked_balance = locked_balance + $2 WHERE user_id = $1",
            [dan.id, 2 * USDT]);
        const held = await CueSkinService.purchase(db, dan.id, "royal-gold");
        const danRows = await ledger(dan);
        check("D1 the purchase is charged to what is available",
            held.ok && held.availableUnits === 1 * USDT && await balance(dan) === 1 * USDT);
        check("D2 its ledger row continues from the last row, so the history stays a chain",
            Number(danRows[1].balance_before) === 6 * USDT &&
            Number(danRows[1].balance_after) === 3 * USDT, JSON.stringify(danRows[1]));
        const over = await CueSkinService.purchase(db, dan.id, "neon");
        check("D3 held money cannot be spent",
            over.error === "INSUFFICIENT_BALANCE" && over.shortfallUnits === 2 * USDT &&
            await balance(dan) === 1 * USDT);

        section("E. choosing");

        const use = await CueSkinService.equip(db, ann.id, "midnight");
        check("E1 a bought skin can be chosen",
            use.ok && use.equipped === "midnight" &&
            (await CueSkinService.list(db, ann.id)).equipped === "midnight");

        const steal = await CueSkinService.equip(db, bob.id, "midnight");
        check("E2 one that was not bought cannot",
            !steal.ok && steal.error === "NOT_OWNED" &&
            (await CueSkinService.list(db, bob.id)).equipped === "classic");

        const back = await CueSkinService.equip(db, ann.id, "classic");
        check("E3 the free one can always be chosen",
            back.ok && (await CueSkinService.list(db, ann.id)).equipped === "classic");

        check("E4 an unknown skin cannot",
            (await CueSkinService.equip(db, ann.id, "x")).error === "UNKNOWN_SKIN");

        await db.query("UPDATE users SET cue_skin = 'neon' WHERE id = $1", [bob.id]);
        check("E5 a stored choice the player does not own shows as the free cue",
            (await CueSkinService.list(db, bob.id)).equipped === "classic");

        const annList = await CueSkinService.list(db, ann.id);
        check("E6 the list shows everything ann bought",
            annList.skins.filter((s) => s.owned).map((s) => s.id).sort().join() ===
            "classic,midnight,neon,ocean");

        section("G. what the other player sees in a match");

        {
            // ann owns midnight, neon and ocean; put neon on
            await CueSkinService.equip(db, ann.id, "neon");
            // bob's row says neon but he never bought it (E5)
            const cues = await CueSkinService.equippedFor(db, [ann.id, bob.id, cat.id]);
            check("G1 each player's chosen cue, and the free one for anyone without a choice",
                cues.get(ann.id) === "neon" && cues.get(cat.id) === "classic");
            check("G2 a cue the player does not own is never shown as theirs",
                cues.get(bob.id) === "classic");
            const odd = await CueSkinService.equippedFor(db, [null, 7, "", ann.id]);
            check("G3 ids that are not ids are ignored; no ids is an empty answer, no query needed",
                odd.size === 1 && odd.get(ann.id) === "neon" &&
                (await CueSkinService.equippedFor({ query() { throw new Error("no"); } }, [])).size === 0);

            const serverSrc = strip(read("../server.js"));
            check("G4 the match start carries cueSkin for each seat, a catalog skin or the free one",
                /cueSkin: findCueSkin\(player\.cue_skin\)\s*\? player\.cue_skin\s*: DEFAULT_CUE_SKIN/.test(serverSrc));
            check("G5 a failed lookup is caught: the match starts regardless",
                /try \{\s*const cues = await CueSkinService\.equippedFor\([\s\S]{0,400}?\} catch \(error\) \{[\s\S]{0,200}?skins unavailable/.test(serverSrc));
            await CueSkinService.equip(db, ann.id, "classic");
        }

        section("F. over HTTP");

        redirectProcessToScratch(name);

        const { createCuesRouter } = await import("../routes/cues.routes.js");
        const { default: AuthService } = await import("../services/AuthService.js");

        if (reconcileWallets) {
            const rec = await reconcileWallets({ db, userId: ann.id });
            check("F0 the ledger check finds ann's wallet balanced after three purchases",
                rec.checked === 1 && rec.discrepancies.length === 0,
                JSON.stringify(rec.discrepancies));
        }

        const app = express();
        app.use(express.json());
        app.use("/api/cues", createCuesRouter({ db }));
        const server = await new Promise((resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
        });
        const base = `http://127.0.0.1:${server.address().port}/api/cues`;
        const tokenFor = (u) => AuthService._signAccessToken({ id: u.id, username: u.username });

        const call = async (path, { method = "GET", body, as } = {}) => {
            const r = await fetch(base + path, {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(as ? { Authorization: `Bearer ${tokenFor(as)}` } : {})
                },
                body: body ? JSON.stringify(body) : undefined
            });
            return { status: r.status, body: await r.json().catch(() => ({})) };
        };

        try {

            const eve = await make(`eve_${tag}`, 2 * USDT);

            check("F1 no token -> 401",
                (await call("/")).status === 401 &&
                (await call("/crimson/purchase", { method: "POST" })).status === 401);

            const list = await call("/", { as: eve });
            check("F2 the catalog over HTTP",
                list.status === 200 && list.body.success && list.body.skins.length === 9 &&
                list.body.equipped === "classic");

            const spoof = await call("/crimson/purchase", {
                method: "POST", as: eve,
                body: { userId: ann.id, priceUnits: 1, price: 0, amount: 1 }
            });
            check("F3 a price or another player's id in the body is ignored: eve pays the real price",
                spoof.status === 200 && spoof.body.availableUnits === 1 * USDT &&
                await balance(eve) === 1 * USDT && (await owned(eve))[0].skin_id === "crimson" &&
                await balance(ann) === 0);

            const dup = await call("/crimson/purchase", { method: "POST", as: eve });
            check("F4 again -> 409, nothing charged",
                dup.status === 409 && dup.body.error === "ALREADY_OWNED" && await balance(eve) === 1 * USDT);

            const tooDear = await call("/neon/purchase", { method: "POST", as: eve });
            check("F5 too dear -> 402 with the shortfall",
                tooDear.status === 402 && tooDear.body.error === "INSUFFICIENT_BALANCE" &&
                tooDear.body.shortfallUnits === 2 * USDT);

            check("F6 unknown -> 404",
                (await call("/nope/purchase", { method: "POST", as: eve })).status === 404);

            const eq = await call("/crimson/equip", { method: "POST", as: eve });
            const notMine = await call("/neon/equip", { method: "POST", as: eve });
            check("F7 choose what you own -> 200; what you do not -> 403",
                eq.status === 200 && eq.body.equipped === "crimson" &&
                notMine.status === 403 && notMine.body.error === "NOT_OWNED");

        } finally {
            await new Promise((resolve) => server.close(resolve));
        }

    } finally {

        await db.end();

    }

});

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
