// ============================================================
// FRIENDS (2026-12-07)
// ============================================================
//
// FriendshipService and /api/friends against a real, disposable
// Postgres: the pair index, the crossing-requests rule and the
// LIKE escaping are all SQL behaviour a fake would only imitate.
//
// Run: node server/tests/FriendshipTest.js

// 2026-12-15 (Wave 13 merge): NotificationService now
// imports the application pool (producer default store),
// so this suite severs it first; injected fakes/memory only.
import "./support/severApplicationDatabase.js";

import "dotenv/config";

import { readFileSync } from "node:fs";
import express from "express";

import {
    withScratchDatabase, scratchPool, redirectProcessToScratch
} from "./support/scratchDatabase.js";

// FriendshipService binds to no database: every call is handed
// one. The router and AuthService DO import config/database.js,
// so they are loaded only inside the scratch block, after the
// process is pointed at the scratch database - never statically.
import FriendshipService, { MAX_PENDING_OUT } from
    "../services/FriendshipService.js";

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

console.log("\nFRIENDS\n");

section("A. what the code can reach");

{
    const service = strip(readFileSync(
        new URL("../services/FriendshipService.js", import.meta.url), "utf8"));
    const routes = strip(readFileSync(
        new URL("../routes/friends.routes.js", import.meta.url), "utf8"));
    const migration = readFileSync(
        new URL("../../database/migrations/042_friendships.sql", import.meta.url), "utf8")
        .replace(/--.*$/gm, "");

    check("A1 no wallet, escrow, settlement, payout or match service is imported",
        !/Wallet|Escrow|Settlement|Withdrawal|Payment|Payout|MatchService|Matchmaking/i
            .test(service + routes));

    // 043 adds friendship_dismissals: the pairs a player took
    // apart on purpose, which Facebook sync must not re-add.
    // 2026-12-17 run43 re-baseline: Wave24-B (076) adds
    // friend_gifts - the once-a-day 50-Coin friend gift ledger
    // (Coins only via CoinsService, never USDT/wallet; A1 still
    // bars every money service). The write set is exactly the
    // three friendship tables, nothing else.
    check("A2 the service writes friendships, friendship_dismissals and friend_gifts, nothing else",
        (service.match(/\b(INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)/g) || [])
            .every((w) =>
                /(friendships|friendship_dismissals|friend_gifts)$/
                    .test(w)) &&
        /INSERT INTO friend_gifts/.test(service) &&
        !/usdt|wallet/i.test(service),
        (service.match(/\b(INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)/g) || []).join(", "));

    check("A3 every route is behind authenticate",
        /router\.use\(authenticate\);/.test(routes) &&
        routes.indexOf("router.use(authenticate)") <
            routes.indexOf("router.get("));

    check("A4 no route takes a user id from the body",
        !/body\.(userId|id|requesterId|addresseeId)\b/.test(routes));

    // 2026-12-17 run43: sixth route is Wave24-B POST
    // /:userId/gift -> giftCoins(db, req.userId, params.userId);
    // the sender is still the verified token subject, never body.
    check("A5 every route acts for req.userId",
        (routes.match(/FriendshipService\.\w+\(/g) || []).length === 6 &&
        (routes.match(/FriendshipService\.\w+\(\s*db,\s*req\.userId/g) || []).length === 6 &&
        /giftCoins\(\s*db, req\.userId, req\.params\.userId\)/
            .test(routes));

    check("A6 the 042 migration creates one table and names no money table",
        (migration.match(/CREATE TABLE/g) || []).length === 1 &&
        !/wallet|escrow|transaction|withdrawal|deposit|ledger/i.test(migration));
}

await withScratchDatabase(async (name) => {

    const db = scratchPool(name);

    try {

        const tag = Date.now().toString(36).slice(-5);

        const make = async (username) => {
            const r = await db.query(
                `INSERT INTO users (username, email, password_hash, rating)
                 VALUES ($1, $2, 'not-a-real-hash', 1234)
                 RETURNING id, username`,
                [username, `${username.toLowerCase()}@test.local`]);
            return r.rows[0];
        };

        const ann = await make(`ann_${tag}`);
        const bob = await make(`bob_${tag}`);
        const cat = await make(`cat_${tag}`);
        const dan = await make(`dan_${tag}`);
        const eve = await make(`eve${tag}`);

        section("B. asking, answering, crossing");

        const r1 = await FriendshipService.request(db, ann.id, bob.username);
        check("B1 a request is made", r1.ok && r1.status === "REQUESTED" &&
            r1.friend.id === bob.id, JSON.stringify(r1));

        const r1b = await FriendshipService.request(db, ann.id, bob.username);
        check("B2 asking again is harmless - still one request",
            r1b.ok && r1b.status === "REQUESTED" &&
            (await db.query("SELECT COUNT(*)::int n FROM friendships")).rows[0].n === 1);

        const bobView = await FriendshipService.list(db, bob.id);
        check("B3 bob sees it waiting for him, ann sees it as sent",
            bobView.incoming.length === 1 && bobView.incoming[0].id === ann.id &&
            (await FriendshipService.list(db, ann.id)).outgoing[0].id === bob.id);

        const notMine = await FriendshipService.accept(db, ann.id, bob.id);
        check("B4 the asker cannot accept her own request",
            !notMine.ok && notMine.error === "REQUEST_NOT_FOUND");

        const yes = await FriendshipService.accept(db, bob.id, ann.id);
        check("B5 bob accepts", yes.ok && yes.status === "FRIENDS");

        const both = [await FriendshipService.list(db, ann.id),
            await FriendshipService.list(db, bob.id)];
        check("B6 they are friends on both sides, nothing pending",
            both.every((l) => l.friends.length === 1 &&
                !l.incoming.length && !l.outgoing.length));

        // Crossing: cat asks dan, then dan asks cat.
        await FriendshipService.request(db, cat.id, dan.username);
        const crossed = await FriendshipService.request(db, dan.id, cat.username.toUpperCase());
        check("B7 asking someone who already asked you is a yes (any case of name)",
            crossed.ok && crossed.status === "FRIENDS", JSON.stringify(crossed));
        check("B8 and it is still one row for the pair",
            (await db.query(
                `SELECT COUNT(*)::int n FROM friendships
                 WHERE $1 IN (requester_id, addressee_id)
                 AND $2 IN (requester_id, addressee_id)`, [cat.id, dan.id])).rows[0].n === 1);

        let dup = null;
        try {
            await db.query(
                `INSERT INTO friendships (requester_id, addressee_id) VALUES ($1, $2)`,
                [dan.id, cat.id]);
        } catch (error) {
            dup = error;
        }
        check("B9 the database itself refuses a second row in the other direction",
            dup && dup.code === "23505", dup ? dup.code : "inserted");

        section("C. refusals");

        const self = await FriendshipService.request(db, ann.id, ann.username);
        check("C1 you cannot add yourself", !self.ok && self.error === "CANNOT_ADD_SELF");

        const ghost = await FriendshipService.request(db, ann.id, "no_such_player_x");
        check("C2 an unknown name", !ghost.ok && ghost.error === "PLAYER_NOT_FOUND");

        const bad = await FriendshipService.request(db, ann.id, "x'; DROP TABLE users;--");
        check("C3 a name that is not a username is refused before SQL",
            !bad.ok && bad.error === "INVALID_USERNAME");

        check("C4 ids that are not UUIDs are refused before SQL",
            (await FriendshipService.accept(db, ann.id, "1 OR 1=1")).error === "INVALID_PLAYER" &&
            (await FriendshipService.remove(db, ann.id, "")).error === "INVALID_PLAYER" &&
            (await FriendshipService.list(db, "nope")).error === "UNAUTHENTICATED");

        // The outgoing cap, filled directly.
        const others = [];
        for (let k = 0; k < MAX_PENDING_OUT; k += 1) {
            others.push(await make(`p${k}_${tag}`));
        }
        for (const o of others) {
            await db.query(
                `INSERT INTO friendships (requester_id, addressee_id) VALUES ($1, $2)`,
                [eve.id, o.id]);
        }
        const capped = await FriendshipService.request(db, eve.id, ann.username);
        check(`C5 at most ${MAX_PENDING_OUT} unanswered requests out at once`,
            !capped.ok && capped.error === "TOO_MANY_PENDING", JSON.stringify(capped));

        section("D. leaving");

        const declined = await FriendshipService.remove(db, others[0].id, eve.id);
        check("D1 declining deletes the request", declined.ok && declined.removed === "DECLINED");

        const cancelled = await FriendshipService.remove(db, eve.id, others[1].id);
        check("D2 cancelling your own request", cancelled.ok && cancelled.removed === "CANCELLED");

        const unfriended = await FriendshipService.remove(db, bob.id, ann.id);
        check("D3 unfriending", unfriended.ok && unfriended.removed === "FRIEND" &&
            (await FriendshipService.list(db, ann.id)).friends.length === 0);

        const again = await FriendshipService.remove(db, bob.id, ann.id);
        check("D4 removing twice says there was nothing", !again.ok && again.error === "NOT_FOUND");

        section("E. online is for friends only");

        await FriendshipService.request(db, ann.id, bob.username);
        await FriendshipService.accept(db, bob.id, ann.id);
        await FriendshipService.request(db, ann.id, cat.username);

        const everyoneOnline = () => true;
        const annList = await FriendshipService.list(db, ann.id, { isOnline: everyoneOnline });
        check("E1 a friend carries an online flag",
            annList.friends.length === 1 && annList.friends[0].online === true &&
            annList.online === 1);
        check("E2 a pending player does not",
            annList.outgoing.length === 1 && !("online" in annList.outgoing[0]));
        // 2026-12-08: `playing` - true while the friend is seated at
        // a live match, so the list can offer WATCH. A yes or no
        // from the server's memory; nothing about the match itself.
        // Wave 4 (2026-12-15) re-baseline: + featuredBadge
        // (slot-1 badge beside the lobby name; null, no shelf).
        check("E3 cards hold public fields only",
            Object.keys(annList.friends[0]).sort().join(",") ===
                "avatar,featuredBadge,fromFacebook,id,level,online,playing,rank,rating,username" &&
            annList.friends[0].featuredBadge === null &&
            annList.friends[0].playing === false);

        const order = await FriendshipService.list(db, dan.id, {
            isOnline: (id) => id === cat.id
        });
        check("E4 online friends come first",
            order.friends[0].id === cat.id && order.friends[0].online);

        section("F. search");

        const found = await FriendshipService.search(db, ann.id, `bo`);
        check("F1 a prefix finds the player, with how they relate",
            found.ok && found.players.some((p) => p.id === bob.id && p.relation === "FRIEND"));

        const mine = await FriendshipService.search(db, ann.id, "ann_");
        check("F2 you never find yourself",
            mine.ok && !mine.players.some((p) => p.id === ann.id));

        // "_" is a LIKE wildcard: unescaped, "eve_" would also match
        // "eve" followed by ANY character - here eve's own tag.
        const literal = await FriendshipService.search(db, ann.id, "eve_");
        check("F3 an underscore in the query is a literal underscore",
            literal.ok && !literal.players.some((p) => p.id === eve.id),
            JSON.stringify(literal.players.map((p) => p.username)));

        const relations = await FriendshipService.search(db, bob.id, "ann");
        const catSide = await FriendshipService.search(db, cat.id, "ann");
        check("F4 relation reads from each side of a pending request",
            relations.players.find((p) => p.id === ann.id).relation === "FRIEND" &&
            catSide.players.find((p) => p.id === ann.id).relation === "INCOMING" &&
            (await FriendshipService.search(db, ann.id, "cat")).players
                .find((p) => p.id === cat.id).relation === "REQUESTED");

        check("F5 a one-letter or odd query is refused",
            (await FriendshipService.search(db, ann.id, "a")).error === "INVALID_QUERY" &&
            (await FriendshipService.search(db, ann.id, "a%")).error === "INVALID_QUERY");

        // Wave 26 #20: the exact full username, underscores and
        // all, must find the player (prefix search + escaped "_").
        const demoCue = await make("demo_cue_player1");
        const exact = await FriendshipService.search(
            db, ann.id, "demo_cue_player1");
        check("F6 an exact full username with underscores is found",
            exact.ok && exact.players.some((p) =>
                p.id === demoCue.id &&
                p.username === "demo_cue_player1" &&
                p.relation === "NONE"),
            JSON.stringify(exact.players &&
                exact.players.map((p) => p.username)));

        section("G. over HTTP");

        // MUST precede the two imports below: they bind the
        // application pool at load.
        redirectProcessToScratch(name);

        const { createFriendsRouter } =
            await import("../routes/friends.routes.js");
        const { default: AuthService } =
            await import("../services/AuthService.js");

        const app = express();
        app.use(express.json());
        app.use("/api/friends", createFriendsRouter({
            db, isOnline: (id) => id === ann.id
        }));
        const server = await new Promise((resolve) => {
            const s = app.listen(0, "127.0.0.1", () => resolve(s));
        });
        const base = `http://127.0.0.1:${server.address().port}/api/friends`;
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
            check("G1 no token -> 401", (await call("/")).status === 401);

            const list = await call("/", { as: bob });
            check("G2 bob's list, with ann online",
                list.status === 200 && list.body.success &&
                list.body.friends.length === 1 && list.body.friends[0].online === true);

            const asked = await call("/requests", { method: "POST", as: dan, body: { username: bob.username } });
            check("G3 a request over HTTP", asked.status === 200 && asked.body.status === "REQUESTED");

            const spoof = await call("/requests", {
                method: "POST", as: dan,
                body: { username: ann.username, userId: bob.id, requesterId: bob.id }
            });
            const row = await db.query(
                `SELECT requester_id FROM friendships
                 WHERE addressee_id = $1 AND requester_id IN ($2, $3)`, [ann.id, dan.id, bob.id]);
            check("G4 ids in the body are ignored - the request is from the token's player",
                spoof.status === 200 && row.rows.length === 1 && row.rows[0].requester_id === dan.id);

            const acc = await call(`/${dan.id}/accept`, { method: "POST", as: bob });
            check("G5 accept over HTTP", acc.status === 200 && acc.body.status === "FRIENDS");

            const missing = await call(`/${dan.id}/accept`, { method: "POST", as: bob });
            check("G6 accepting nothing is a 404", missing.status === 404);

            const rem = await call(`/${dan.id}/remove`, { method: "POST", as: bob });
            check("G7 remove over HTTP", rem.status === 200 && rem.body.removed === "FRIEND");

            const self = await call("/requests", { method: "POST", as: bob, body: { username: bob.username } });
            check("G8 a refusal carries its code and a 4xx",
                self.status === 400 && self.body.error === "CANNOT_ADD_SELF");

            const search = await call(`/search?q=${encodeURIComponent("da")}`, { as: bob });
            check("G9 search over HTTP", search.status === 200 &&
                search.body.players.some((p) => p.id === dan.id));
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }

        section("H. giftCoins is one transaction (2026-12-17)");

        // ann and bob are friends again (section E); cat and
        // dan are friends (section B). Balances seeded directly.
        const seedCoins = async (u, amount) => {
            await db.query(
                `INSERT INTO coin_balances (user_id, balance)
                 VALUES ($1, $2)
                 ON CONFLICT (user_id) DO UPDATE
                 SET balance = EXCLUDED.balance`,
                [u.id, amount]);
        };
        const coinsOf = async (u) => {
            const r = await db.query(
                "SELECT balance FROM coin_balances WHERE user_id = $1",
                [u.id]);
            return r.rows.length ? Number(r.rows[0].balance) : 0;
        };
        const giftRows = async (from, to) => (await db.query(
            `SELECT COUNT(*)::int n FROM friend_gifts
              WHERE sender_id = $1 AND recipient_id = $2`,
            [from.id, to.id])).rows[0].n;

        await seedCoins(ann, 120);
        await seedCoins(bob, 10);
        const gift = await FriendshipService.giftCoins(db, ann.id, bob.id);
        check("H1 a gift moves exactly 50 Coins, sender balance reported",
            gift.ok && gift.coins === 50 && gift.balance === 70 &&
            await coinsOf(ann) === 70 && await coinsOf(bob) === 60 &&
            await giftRows(ann, bob) === 1,
            JSON.stringify(gift));
        check("H2 both ledger rows land with the gift",
            (await db.query(
                `SELECT COUNT(*)::int n FROM coin_transactions
                  WHERE source = 'CLUB_GIFT'
                    AND user_id IN ($1, $2)`,
                [ann.id, bob.id])).rows[0].n === 2);

        const againToday =
            await FriendshipService.giftCoins(db, ann.id, bob.id);
        check("H3 a second gift the same day is refused, nothing moves",
            !againToday.ok &&
            againToday.error === "GIFT_ALREADY_SENT_TODAY" &&
            await coinsOf(ann) === 70 && await coinsOf(bob) === 60 &&
            await giftRows(ann, bob) === 1,
            JSON.stringify(againToday));

        check("H4 not friends / self are refused before any write",
            (await FriendshipService.giftCoins(db, ann.id, dan.id))
                .error === "NOT_FRIENDS" &&
            (await FriendshipService.giftCoins(db, ann.id, ann.id))
                .error === "CANNOT_ADD_SELF" &&
            await giftRows(ann, dan) === 0);

        // Insufficient Coins: refusal must not burn the day.
        await seedCoins(cat, 30);
        await seedCoins(dan, 5);
        const broke = await FriendshipService.giftCoins(db, cat.id, dan.id);
        check("H5 insufficient Coins refuses and writes no gift row",
            !broke.ok && broke.error === "INSUFFICIENT_COINS" &&
            await coinsOf(cat) === 30 && await coinsOf(dan) === 5 &&
            await giftRows(cat, dan) === 0,
            JSON.stringify(broke));
        await seedCoins(cat, 80);
        const topped = await FriendshipService.giftCoins(db, cat.id, dan.id);
        check("H6 the same day still gifts after topping up (day not burned)",
            topped.ok && await coinsOf(cat) === 30 &&
            await coinsOf(dan) === 55 && await giftRows(cat, dan) === 1,
            JSON.stringify(topped));

        // Injected failure AFTER the spend: a trigger makes the
        // earn ledger insert throw, which is after both the
        // spend and the earn balance upsert have run. On the
        // old bare-pool code the sender lost the 50 Coins and
        // the gift row stayed; in one transaction all of it
        // must roll back.
        const fay = await make(`fay_${tag}`);
        const gil = await make(`gil_${tag}`);
        await FriendshipService.request(db, fay.id, gil.username);
        await FriendshipService.accept(db, gil.id, fay.id);
        await seedCoins(fay, 100);
        await db.query(`
            CREATE OR REPLACE FUNCTION gift_tx_boom()
            RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'injected earn failure';
            END;
            $$ LANGUAGE plpgsql`);
        await db.query(`
            CREATE TRIGGER gift_tx_boom_trigger
            BEFORE INSERT ON coin_transactions
            FOR EACH ROW
            WHEN (NEW.type = 'EARN' AND NEW.source = 'CLUB_GIFT')
            EXECUTE FUNCTION gift_tx_boom()`);
        let threw = null;
        try {
            await FriendshipService.giftCoins(db, fay.id, gil.id);
        } catch (error) {
            threw = error;
        } finally {
            await db.query(
                "DROP TRIGGER gift_tx_boom_trigger ON coin_transactions");
            await db.query("DROP FUNCTION gift_tx_boom()");
        }
        check("H7 an earn failure after the spend throws (not a fake success)",
            threw !== null &&
            /injected earn failure/.test(threw.message),
            threw ? threw.message : "did not throw");
        check("H8 rollback: sender whole, receiver untouched, no gift row, no ledger",
            await coinsOf(fay) === 100 && await coinsOf(gil) === 0 &&
            await giftRows(fay, gil) === 0 &&
            (await db.query(
                `SELECT COUNT(*)::int n FROM coin_transactions
                  WHERE user_id IN ($1, $2)`,
                [fay.id, gil.id])).rows[0].n === 0);
        const retry = await FriendshipService.giftCoins(db, fay.id, gil.id);
        check("H9 the day was not burned: the retry gifts cleanly",
            retry.ok && await coinsOf(fay) === 50 &&
            await coinsOf(gil) === 50 && await giftRows(fay, gil) === 1,
            JSON.stringify(retry));

        // Opposite-direction gifts at once: sorted coin-row
        // locks mean neither deadlocks; both land, balances net
        // to the same 100/100.
        const hal = await make(`hal_${tag}`);
        const ida = await make(`ida_${tag}`);
        await FriendshipService.request(db, hal.id, ida.username);
        await FriendshipService.accept(db, ida.id, hal.id);
        await seedCoins(hal, 100);
        await seedCoins(ida, 100);
        const [there, back] = await Promise.all([
            FriendshipService.giftCoins(db, hal.id, ida.id),
            FriendshipService.giftCoins(db, ida.id, hal.id)
        ]);
        check("H10 simultaneous opposite gifts both land, no deadlock",
            there.ok && back.ok &&
            await coinsOf(hal) === 100 && await coinsOf(ida) === 100 &&
            await giftRows(hal, ida) === 1 &&
            await giftRows(ida, hal) === 1,
            JSON.stringify({ there, back }));

    } finally {

        await db.end();

    }

});

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
