// WATCHING A FRIEND'S MATCH (2026-12-08): the part decided from
// memory (net/spectate.js) with two Maps, and the wiring in
// server.js as text. The friendship check and the real sockets are
// run in ShotClockSocketIntegrationTest section 5c.

import { readFileSync } from "node:fs";
import {
    MAX_WATCHERS, WATCH_REFUSED, findLiveMatchOf, isPlayingLive, publicSeat,
    watchVerdict, watchMatchVerdict, listPublicWatchMatches, countWatchers,
    SPECTATE_BROADCAST_DELAY, broadcastDelaySeconds, MAX_PUBLIC_WATCH_MATCHES
} from "../net/spectate.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const server = read("../server.js");
const module_ = read("../net/spectate.js");
const friends = read("../services/FriendshipService.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else { failed += 1; console.log("  FAIL ", label, detail ? `- ${detail}` : ""); }
}

const seat = (userId, seatNumber, extra = {}) => ({ userId, seatNumber, username: userId.toUpperCase(), avatar: "crown", cueSkin: "neon", rating: 1200, socketId: "sock-" + userId, ...extra });
const live = () => {
    const paidGameSessions = new Map([
        ["m1", { matchId: "m1", mode: "1V1", entryFee: 2_000_000, players: [seat("a", 1), seat("b", 2)], currentTurn: "a" }],
        ["m2", { matchId: "m2", mode: "1V1", entryFee: 4_000_000, players: [seat("c", 1), seat("d", 2)], currentTurn: "c" }],
        ["m3", { matchId: "m3", mode: "1V1", entryFee: 1_000_000, players: [seat("e", 1), seat("f", 2)], currentTurn: "e" }]
    ]);
    const poolGames = new Map([
        ["m1", { matchId: "m1", rules: { gameOver: false } }],
        ["m2", { matchId: "m2", rules: { gameOver: true } }]
        // m3 has a session but no board: it is not live
    ]);
    return { paidGameSessions, poolGames };
};

console.log("A. which match is live");
check("A1 a seated player's live match is found", findLiveMatchOf("a", live()).matchId === "m1" && findLiveMatchOf("b", live()).matchId === "m1");
check("A2 a finished game is not live", findLiveMatchOf("c", live()) === null);
check("A3 a session with no board is not live", findLiveMatchOf("e", live()) === null);
check("A4 nobody, or nonsense, is in no match", findLiveMatchOf("zz", live()) === null && findLiveMatchOf("", live()) === null && findLiveMatchOf(null, live()) === null && findLiveMatchOf("a", {}) === null);
check("A5 the friends list's flag is the same question", isPlayingLive("a", live()) === true && isPlayingLive("c", live()) === false);

console.log("B. who may watch");
check("B1 an outsider may watch a live match", (() => { const v = watchVerdict("w", "a", live()); return v.ok && v.session.matchId === "m1"; })());
check("B2 nobody watches themselves", watchVerdict("a", "a", live()).reason === WATCH_REFUSED.INVALID_PLAYER);
check("B3 a player with a live match of their own is refused, whoever they ask for", watchVerdict("a", "c", live()).reason === WATCH_REFUSED.IN_A_MATCH && watchVerdict("b", "a", live()).reason === WATCH_REFUSED.IN_A_MATCH);
check("B4 a friend who is not at a table cannot be watched", watchVerdict("w", "zz", live()).reason === WATCH_REFUSED.NOT_PLAYING && watchVerdict("w", "c", live()).reason === WATCH_REFUSED.NOT_PLAYING);
check("B5 a target that is not a string is refused without a lookup", watchVerdict("w", { $ne: 1 }, live()).reason === WATCH_REFUSED.INVALID_PLAYER && watchVerdict("w", "", live()).reason === WATCH_REFUSED.INVALID_PLAYER && watchVerdict(null, "a", live()).reason === WATCH_REFUSED.INVALID_PLAYER);
check("B6 the verdict says nothing about friendship: that is the database's answer", !/NOT_FRIENDS/.test(module_.slice(module_.indexOf("export function watchVerdict"))));

console.log("C. what a watcher is told about a seat");
{
    const s = publicSeat(seat("a", 1));
    check("C1 a masked name and a look (both seats are opponents to a watcher)", s.userId === "a" && s.seatNumber === 1 && s.username === "A###" && s.avatar === "crown" && s.cueSkin === "neon" && s.rating === 1200 && publicSeat(seat("rahimrocks42", 2)).username === "RAH###");
    // Wave 4 (2026-12-15) re-baseline: + accountType/partnerBadge
    // (plan §8 partner mark beside the masked seat; inert
    // player/null while nobody is marked). Wave 7 re-baseline:
    // + featuredBadge (plan §3 slot-1 badge beside the masked
    // seat on the Watch strip; null with no shelf). Still no
    // socket/money, and the name is masked exactly as before.
    check("C2 exactly nine fields: no socket id, no money", Object.keys(s).sort().join() === "accountType,avatar,cueSkin,featuredBadge,partnerBadge,rating,seatNumber,userId,username" && s.accountType === "player" && s.partnerBadge === null && s.featuredBadge === null);
    check("C3 odd values become nothing, not a guess", publicSeat({ userId: "a", seatNumber: 1, username: 5, rating: "x" }).username === null && publicSeat({ userId: "a", seatNumber: 1, rating: "x" }).rating === null);
    check("C3b featured badge rides the seat, masked name unchanged; junk is none", (() => { const f = publicSeat(seat("rahimrocks42", 1, { featuredBadge: "level-20" })); return f.featuredBadge === "level-20" && f.username === "RAH###" && publicSeat(seat("a", 1, { featuredBadge: "<svg onload=x>" })).featuredBadge === null && publicSeat(seat("a", 1, { featuredBadge: 42 })).featuredBadge === null; })());
    // C4, WS5 + §9 (2026-12-15): the module has no socket,
    // database or balance in it, and its one import is the
    // username mask. entryFee is read only to admit/list a
    // high-stake match (isHighStakeSession, publicWatchMatch,
    // listPublicWatchMatches); publicSeat itself - what a
    // watcher is told about a seat - carries no money (C2).
    const stripped = module_.replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
    const withoutFeeReaders = stripped
        .slice(0, stripped.indexOf("export function isHighStakeSession")) +
        stripped.slice(stripped.indexOf("export function highStakeWatchVerdict"),
            stripped.indexOf("export function publicWatchMatch"));
    // Wave 4 re-baseline: second import is the partner-badge
    // label resolver (shared, pure) beside the mask.
    // Wave 5 re-baseline: third import is the broadcast-delay
    // resolution (net/spectateBroadcast.js, also pure - no
    // socket/database in it either; SpectateBroadcastDelayTest
    // owns the buffer). This file still decides admission only.
    check("C4 no socket/database/balance; mask + partner-label + delay imports; the fee is read only to admit and list",
        (module_.match(/^import .*$/gm) || []).join("") ===
            'import { maskUsername } from "../../shared/identity/maskUsername.js";import {import {' &&
        module_.includes(
            '} from "../../shared/identity/partnerBadge.js";') &&
        module_.includes(
            '} from "./spectateBroadcast.js";') &&
        /partnerBadgeLabel/.test(module_) &&
        !/pgPool|\.query\(|socket\.|balance/.test(stripped) &&
        !/entryFee/.test(withoutFeeReaders) &&
        /entryFee/.test(stripped));
}

console.log("D. the server's two handlers");
{
    const i = server.indexOf('socket.on("spectate:join"');
    const join = server.slice(i, server.indexOf('socket.on("spectate:leave"', i));
    const leave = server.slice(server.indexOf('socket.on("spectate:leave"'), server.indexOf("// ---- QUICK CHAT", i));
    check("D1 the watcher is the verified socket's user", /const watcherId = socket\.data\.userId;/.test(join));
    check("D2 the friendship is asked of the database, as accepted friends (either seat by match)", /FriendshipService\.areFriends\(\s*pgPool, watcherId, id\)/.test(join) && /answers\.some\(Boolean\)/.test(join) && /WHERE status = 'ACCEPTED'/.test(friends.slice(friends.indexOf("static async areFriends"))));
    check("D3 the verdict is taken again after the await", (join.match(/watchVerdict\(\s*watcherId, targetId, \{ paidGameSessions, poolGames \}\)/g) || []).length === 2 && join.indexOf("areFriends") < join.lastIndexOf("watchVerdict("));
    check("D4 a match takes a limited number of watchers", MAX_WATCHERS === 20 && />= MAX_WATCHERS/.test(join));
    check("D5 seats through publicSeat, venue entry only, no balances", /players: session\.players\.map\(publicSeat\)/.test(join) && /entryFeeUnits:/.test(join.slice(join.indexOf('socket.emit("spectate:joined"'))) && !/balanceUnits|payoutUnits|session\.players,/.test(join.slice(join.indexOf('socket.emit("spectate:joined"'))));
    check("D6 a failure inside says UNAVAILABLE and nothing about why", /refuse\(WATCH_REFUSED\.UNAVAILABLE\);/.test(join) && !/refuse\(error/.test(join));
    // Wave 5 re-baseline: the room left is the WATCHER room,
    // never a match room (watchers no longer join one).
    check("D7 leaving only ever leaves the watcher room joined as a watcher", /const matchId = socket\.data\.watching;\s*if \(!matchId\) \{\s*return;/.test(leave) && /socket\.leave\(watcherRoom\(matchId\)\);/.test(leave) && !/socket\.leave\(`match:/.test(leave));
    check("D8 neither handler touches the board, the clock, a seat or money", !/markConnected|playerGrace|noteTableReady|clearPlayerLeft|armNextTurn|settlePaidMatch|wallet|escrow/i.test((join + leave).replace(/\/\/.*$/gm, "")));
}

console.log("E. the board, for a watcher");
{
    const i = server.indexOf('socket.on("pool:syncState"');
    const sync = server.slice(i, server.indexOf("clearPlayerLeft(game.matchId", i));
    const watcher = sync.slice(sync.indexOf("if (socket.data.watching === game.matchId) {"), sync.indexOf('reason: "NOT_A_PLAYER"'));
    const helper = server.slice(server.indexOf("function sendBoardToWatcher(socket, game) {"), server.indexOf("function recordMatchActivity(matchId) {"));
    // Wave 5 re-baseline: the helper serves the live board at
    // delay 0 and the delayed snapshot under a delay
    // (SpectateBroadcastDelayTest E owns the timing).
    check("E1 only a socket admitted to THIS match is sent the board, shot clock included", /if \(socket\.data\.watching === game\.matchId\) \{\s*sendBoardToWatcher\(socket, game\);\s*return;/.test(sync) && /\.\.\.game\.toSyncState\(\)/.test(helper) && /turnDeadlinePayload\(matchId\)/.test(helper) && /snapshotFor\(matchId\)/.test(helper));
    check("E2 and then nothing that is done for a player happens", !/markConnected|playerGrace|noteTableReady|socket\.join|clearPlayerLeft|await /.test((watcher + helper).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")));
    check("E3 the watcher branch comes before a player is marked connected", sync.indexOf("socket.data.watching === game.matchId") < sync.indexOf("game.markConnected(socket.data.userId)"));
    check("E4 anyone else is still refused", /reason: "NOT_A_PLAYER"/.test(sync));
    check("E5 every table handler still answers a seat, not a room", ["pool:shot", "pool:cueBallPlaced", "pool:forfeit", "pool:emote", "pool:rematch"].every((ev) => {
        const j = server.indexOf(`socket.on("${ev}"`);
        return /isPlayer\(|validateShot\(socket\.data\.userId|validatePlacement\(\s*socket\.data\.userId|canRematch\(socket\.data\.userId/.test(server.slice(j, j + 9000));
    }));
    check("E6 the friends list is told who is at a live table, from memory", /isPlaying: \(userId\) =>\s*isPlayingLive\(String\(userId\), \{ paidGameSessions, poolGames \}\)/.test(server));
}

console.log("F. the public strip, by-match join, count and delay (§9)");
{
    const highLive = () => ({
        paidGameSessions: new Map([
            ["m-high", { matchId: "m-high", mode: "1V1", entryFee: 512_000_000, players: [seat("g", 1), seat("h", 2)], currentTurn: "g" }],
            ["m-floor", { matchId: "m-floor", mode: "1V1", entryFee: 100_000_000, players: [seat("i", 1), seat("j", 2)], currentTurn: "i" }],
            ["m-low", { matchId: "m-low", mode: "1V1", entryFee: 2_000_000, players: [seat("k", 1), seat("l", 2)], currentTurn: "k" }],
            ["m-over", { matchId: "m-over", mode: "1V1", entryFee: 512_000_000, players: [seat("m", 1), seat("n", 2)], currentTurn: "m" }]
        ]),
        poolGames: new Map([
            ["m-high", { matchId: "m-high", rules: { gameOver: false } }],
            ["m-floor", { matchId: "m-floor", rules: { gameOver: false } }],
            ["m-low", { matchId: "m-low", rules: { gameOver: false } }],
            ["m-over", { matchId: "m-over", rules: { gameOver: true } }]
        ])
    });
    const list = listPublicWatchMatches(highLive(), new Map([["m-high", 3]]));
    check("F1 only live matches at/above 100 USDT are listed, biggest first", list.map((m) => m.matchId).join() === "m-high,m-floor" && MAX_PUBLIC_WATCH_MATCHES === 12);
    check("F2 a listed match is masked seats, the venue fee and the count - no balance/payout", list[0].entryFeeUnits === 512_000_000 && list[0].watcherCount === 3 && list[0].full === false && list[0].players.every((x) => x.username.endsWith("###")) && !/balance|payout|socketId/.test(JSON.stringify(list)));
    check("F3 a full match says so", listPublicWatchMatches(highLive(), new Map([["m-high", MAX_WATCHERS]]))[0].full === true);
    check("F4 join by match id: outsider in, seated/in-a-match/unknown refused", watchMatchVerdict("w", "m-low", highLive()).ok === true && watchMatchVerdict("g", "m-high", highLive()).reason === WATCH_REFUSED.IN_A_MATCH && watchMatchVerdict("w", "m-over", highLive()).reason === WATCH_REFUSED.NOT_PLAYING && watchMatchVerdict("w", 42, highLive()).reason === WATCH_REFUSED.INVALID_PLAYER);
    check("F5 the count counts watchers of this match only", countWatchers([{ data: { watching: "m-high" } }, { data: { watching: "m-low" } }, { data: {} }, null], "m-high") === 1 && countWatchers(null, "m-high") === 0);
    // Wave 5 re-baseline: the delay is real (buffer in
    // net/spectateBroadcast.js) and the shipped config is
    // still OFF for paid, practice and friendly tables.
    check("F6 broadcast delay config is present and OFF (flagged default)", SPECTATE_BROADCAST_DELAY.seconds === 0 && SPECTATE_BROADCAST_DELAY.practiceSeconds === 0 && SPECTATE_BROADCAST_DELAY.friendlySeconds === 0 && broadcastDelaySeconds() === 0 && broadcastDelaySeconds({ seconds: 30 }, { entryFee: 2_000_000, mode: "1V1" }) === 30);
    const i = server.indexOf('socket.on("spectate:list"');
    const listHandler = server.slice(i, server.indexOf('socket.on("spectate:join"', i));
    check("F7 spectate:list answers the asker only, from the pure list", /socket\.emit\("spectate:live"/.test(listHandler) && /listPublicWatchMatches\(/.test(listHandler) && !/io\.to\(/.test(listHandler));
    check("F8 join/leave/disconnect all re-tell the room the count", (server.match(/broadcastWatcherCount\(/g) || []).length >= 5 && /emit\("spectate:watchers"/.test(server));
    const e = server.indexOf('socket.on("pool:emote"');
    // 2026-12-17 run43 re-baseline: Wave24-A match free text
    // (pool:chatText) now sits between emote and rematch, so
    // the emote slice ends at that handler.
    // Batch G re-baseline (Sir, 22 Dec 2026): in-match chat is
    // preset + emoji ONLY, friend/clubmate included. The
    // chatText handler now only refuses (PRESET_ONLY to the
    // seated/watching sender); nothing typed is relayed, so a
    // watcher still has no coaching channel.
    const emote = server.slice(e,
        server.indexOf('socket.on("pool:chatEligibility"', e));
    const chatText = server.slice(
        server.indexOf('socket.on("pool:chatText"'),
        server.indexOf('socket.on("pool:rematch"', e));
    check("F9 a watcher may emote (flagged), a stranger may not; no free text", /const seated = game\.isPlayer\(userId\);/.test(emote) && /socket\.data\.watching === game\.matchId/.test(emote) && /watcher: !seated/.test(emote) && !/data\.text|\.message/.test(emote));
    check("F9b match typed text is refused for everyone (preset-only), never relayed",
        /if \(!game \|\| \(!game\.isPlayer\(userId\) &&\s*socket\.data\.watching !== game\.matchId\)\) return;/
            .test(chatText) &&
        /socket\.emit\("pool:chatRejected", \{\s*matchId: game\.matchId, \.\.\.MATCH_CHAT_REJECTION\s*\}\);/
            .test(chatText) &&
        !/emitToMatch|validateBody|areMatchChatRelated/.test(chatText));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
