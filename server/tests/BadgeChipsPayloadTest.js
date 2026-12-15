// ============================================================
// BADGE CHIPS PAYLOADS (Wave 4, 2026-12-15): featuredBadge on
// friends cards (lobby player list) + Global Chat messages;
// accountType/partnerBadge on spectate seats. Cosmetic only,
// masking unchanged, inert while nobody is marked / no shelf.
// No database: fake stores capture the SQL shape.
//
// Run: node server/tests/BadgeChipsPayloadTest.js
// ============================================================

// 2026-12-15 (Wave 13 merge): NotificationService now
// imports the application pool (producer default store),
// so this suite severs it first; injected fakes/memory only.
import "./support/severApplicationDatabase.js";

import { publicSeat, publicWatchMatch } from "../net/spectate.js";
import ChatService, { PostgresChatStore } from
    "../services/ChatService.js";
import FriendshipService from "../services/FriendshipService.js";
import BadgeService from "../services/BadgeService.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}

console.log("A. spectate seat partner payload");
{
    const plain = publicSeat({
        userId: "a", seatNumber: 1, username: "RahimRocks42",
        avatar: "crown", cueSkin: "neon", rating: 1200,
        socketId: "sock"
    });
    check("A1 ordinary seat inert: player / null, masked",
        plain.accountType === "player" &&
        plain.partnerBadge === null &&
        plain.username === "Rah###" && !("socketId" in plain));
    const marked = publicSeat({
        userId: "b", seatNumber: 2, username: "Nadia_K99",
        accountType: "influencer", partnerBadge: "Partner"
    });
    check("A2 marked seat carries the label, still masked",
        marked.accountType === "influencer" &&
        marked.partnerBadge === "Partner" &&
        marked.username === "Nad###");
    const bare = publicSeat({
        userId: "c", seatNumber: 1, username: "KarimTheGreat",
        accountType: "influencer"
    });
    check("A3 marked without a label falls back to Partner",
        bare.partnerBadge === "Partner");
    const match = publicWatchMatch({
        matchId: "m1", mode: "1V1", entryFee: 512_000_000,
        players: [
            { userId: "a", seatNumber: 1, username: "RahimRocks42",
              accountType: "influencer", partnerBadge: "Partner" },
            { userId: "b", seatNumber: 2, username: "Nadia_K99" }
        ]
    }, 0);
    check("A4 watch-list seats carry it too",
        match.players[0].partnerBadge === "Partner" &&
        match.players[1].partnerBadge === null);
    // Wave 7: featured badge on the watch seat.
    const featuredMatch = publicWatchMatch({
        matchId: "m2", mode: "1V1", entryFee: 512_000_000,
        players: [
            { userId: "a", seatNumber: 1, username: "RahimRocks42",
              featuredBadge: "level-20" },
            { userId: "b", seatNumber: 2, username: "Nadia_K99",
              featuredBadge: "not a badge!" }
        ]
    }, 0);
    check("A5 watch seats carry featuredBadge, masked, junk null",
        featuredMatch.players[0].featuredBadge === "level-20" &&
        featuredMatch.players[0].username === "Rah###" &&
        featuredMatch.players[1].featuredBadge === null &&
        featuredMatch.players[1].username === "Nad###");
}

console.log("B. chat featuredBadge payload");
{
    const rows = [];
    const store = {
        async getAccount() {
            return {
                username: "RahimRocks42",
                created_at: new Date("2020-01-01"),
                matches_played: 50,
                featured_badge: "level-20"
            };
        },
        async getMute() { return null; },
        async countSince() { return 0; },
        async insertMessage({ userId, username, body, kind }) {
            const row = {
                id: String(rows.length + 1), user_id: userId,
                username, body, kind, created_at: new Date()
            };
            rows.push(row);
            return row;
        },
        async listRecent() { return [...rows]; },
        async pruneOlderThan() {},
        async getBlockedAuthorIds() { return []; }
    };
    const chat = new ChatService({ store });
    const posted = await chat.postMessage({
        userId: "u1", text: "hello table"
    });
    check("B1 live message carries author's featuredBadge",
        posted.ok && posted.message.featuredBadge === "level-20");
    check("B2 no user id in the public shape",
        !("user_id" in posted.message) &&
        !("userId" in posted.message));
    rows[0].featured_badge = "box-crown";
    const history = await chat.listRecent({});
    check("B3 history carries the joined badge",
        history.messages[0].featuredBadge === "box-crown");
    delete rows[0].featured_badge;
    const bare = await chat.listRecent({});
    check("B4 a store without the join reads null, not a guess",
        bare.messages[0].featuredBadge === null);
}

console.log("C. postgres chat store SQL + pre-061 fallback");
{
    const queries = [];
    const db = {
        async query(sql) {
            queries.push(sql);
            if (/FROM chat_messages cm/.test(sql)) {
                return { rows: [{
                    id: "1", user_id: "u1", username: "RahimRocks42",
                    body: "hi", kind: "message",
                    created_at: new Date(),
                    featured_badge: "level-20"
                }] };
            }
            return { rows: [{
                username: "RahimRocks42",
                created_at: new Date(), matches_played: 50,
                featured_badge: "level-20"
            }] };
        }
    };
    const store = new PostgresChatStore(db);
    const recent = await store.listRecent(50);
    check("C1 history joins slot-1 badge by author",
        recent[0].featured_badge === "level-20" &&
        /user_badges/.test(queries[0]) &&
        /featured_position = 1/.test(queries[0]) &&
        /cm\.user_id/.test(queries[0]));
    const account = await store.getAccount("u1");
    check("C2 account read joins the same badge",
        account.featured_badge === "level-20");

    let calls = 0;
    const pre061 = new PostgresChatStore({
        async query(sql) {
            calls += 1;
            if (/user_badges/.test(sql)) {
                const error = new Error(
                    'relation "user_badges" does not exist');
                error.code = "42P01";
                throw error;
            }
            return { rows: /chat_messages/.test(sql)
                ? [{ id: "1", username: "RahimRocks42",
                     body: "hi", kind: "message",
                     created_at: new Date() }]
                : [{ username: "RahimRocks42",
                     created_at: new Date(),
                     matches_played: 50 }] };
        }
    });
    const fallbackRecent = await pre061.listRecent(50);
    const fallbackAccount = await pre061.getAccount("u1");
    check("C3 pre-061: chat still works, badge null",
        fallbackRecent.length === 1 &&
        fallbackAccount.featured_badge === null && calls === 4);
}

console.log("D. friends card featuredBadge (lobby player list)");
{
    const queries = [];
    const me = "11111111-1111-4111-8111-111111111111";
    const friendRow = {
        status: "ACCEPTED", requester_id: me, source: null,
        id: "22222222-2222-4222-8222-222222222222",
        username: "RahimRocks42", avatar: "crown", level: 12,
        exp: 0, rating: 1200, wins: 3, losses: 1,
        matches_played: 4, current_streak: 1, best_streak: 2,
        total_winnings: 0, highest_stake: 0,
        created_at: new Date(), featured_badge: "level-20"
    };
    const db = {
        async query(sql) {
            queries.push(sql);
            if (/facebook_id/.test(sql)) {
                return { rows: [{ linked: false }] };
            }
            return { rows: [friendRow] };
        }
    };
    const result = await FriendshipService.list(db, me, {});
    check("D1 friend card carries featuredBadge",
        result.ok &&
        result.friends[0].featuredBadge === "level-20");
    check("D2 list query joins slot 1 only",
        /user_badges/.test(queries[0]) &&
        /featured_position = 1/.test(queries[0]));
    const noShelf = await FriendshipService.list({
        async query(sql) {
            return /facebook_id/.test(sql)
                ? { rows: [{ linked: false }] }
                : { rows: [{ ...friendRow, featured_badge: null }] };
        }
    }, me, {});
    check("D3 empty shelf reads null",
        noShelf.friends[0].featuredBadge === null);
}

console.log("E. seat featured badges, bulk (Wave 7 Watch strip source)");
{
    const a = "11111111-1111-4111-8111-111111111111";
    const b = "22222222-2222-4222-8222-222222222222";
    const queries = [];
    const db = {
        async query(sql, params) {
            queries.push({ sql, params });
            return { rows: [{ user_id: a, badge_id: "level-20" }] };
        }
    };
    const map = await BadgeService.featuredBadgeForUsers(
        db, [a, b, a, "not-a-uuid", null]);
    check("E1 one query, slot 1 only, deduped uuid seats",
        queries.length === 1 &&
        /user_badges/.test(queries[0].sql) &&
        /featured_position = 1/.test(queries[0].sql) &&
        JSON.stringify(queries[0].params[0]) ===
            JSON.stringify([a, b]));
    check("E2 map holds the featuring seat; empty shelf absent",
        map.get(a) === "level-20" && !map.has(b));
    const pre061 = await BadgeService.featuredBadgeForUsers({
        async query() {
            const error = new Error("relation does not exist");
            error.code = "42P01";
            throw error;
        }
    }, [a, b]);
    check("E3 pre-061 table missing reads as no badges",
        pre061.size === 0);
    let queried = false;
    const none = await BadgeService.featuredBadgeForUsers({
        async query() { queried = true; return { rows: [] }; }
    }, []);
    check("E4 no seats, no query", none.size === 0 && !queried);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
