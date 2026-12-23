// ============================================================
// SPECTATE BROADCAST DELAY (Wave 5, 2026-12-15)
// ============================================================
//
// The watcher room + queued re-emit (net/spectateBroadcast.js),
// the platform_config value that arms it, and the server.js
// wiring read as text. Real sockets run in
// ShotClockSocketIntegrationTest section 5c (OFF) and 5d
// (delayed, when a disposable database is available).
//
//   A config: OFF default, validation, per-session resolution
//   B sanitize: money/identity never crosses, allowlist
//   C OFF = today: synchronous, same order, same content
//   D delay ON: nothing early, FIFO, count/emote/result too
//   E join snapshot: delayed board, first-window wait
//   F memory bounds: queue/snapshot caps, terminal kept
//   G platform_config read/write (fake db, no migration)
//   H wiring: one funnel, watcher room, honest HUD words

import { readFileSync } from "node:fs";
import {
    SpectateBroadcastBuffer, watcherRoom, WATCHER_EVENTS,
    DEFAULT_SPECTATE_BROADCAST_DELAY,
    MAX_BROADCAST_DELAY_SECONDS,
    validateSpectateBroadcastDelay, delaySecondsForSession,
    sanitizeWatcherPayload
} from "../net/spectateBroadcast.js";
import {
    CONFIG_KEYS, DEFAULT_PLATFORM_CONFIG,
    getPlatformConfig, readSpectateBroadcastDelay,
    updatePlatformConfig
} from "../services/PlatformConfigService.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const server = read("../server.js");
const hud = read("../../src/game3d/ui/GameplayHUD.js");
const main = read("../../src/game3d/main3d.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS ", label); }
    else {
        failed += 1;
        console.log("  FAIL ", label, detail ? `- ${detail}` : "");
    }
}

/** A buffer on a fake clock; advance(ms) fires due timers. */
function harness(options = {}) {
    let now = 1_000_000;
    const timers = [];
    const out = [];
    const buffer = new SpectateBroadcastBuffer({
        emit: (room, event, payload) =>
            out.push({ at: now, room, event, payload }),
        now: () => now,
        setTimer: (fn, ms) => {
            const t = { fn, at: now + ms };
            timers.push(t);
            return t;
        },
        clearTimer: (t) => { if (t) t.fn = null; },
        ...options
    });
    const advance = (ms) => {
        now += ms;
        for (const t of timers.splice(0)) {
            if (t.fn && t.at <= now) t.fn();
            else if (t.fn) timers.push(t);
        }
    };
    return { buffer, out, advance, now: () => now };
}

console.log("A. config: OFF default, validation, resolution");
{
    check("A1 shipped default is OFF for every table kind",
        DEFAULT_SPECTATE_BROADCAST_DELAY.seconds === 0 &&
        DEFAULT_SPECTATE_BROADCAST_DELAY.practiceSeconds === 0 &&
        DEFAULT_SPECTATE_BROADCAST_DELAY.friendlySeconds === 0 &&
        DEFAULT_PLATFORM_CONFIG.spectateBroadcastDelay.seconds === 0);
    check("A2 null/undefined/partial validate; missing fields are 0",
        validateSpectateBroadcastDelay(null).value.seconds === 0 &&
        validateSpectateBroadcastDelay(undefined).ok &&
        validateSpectateBroadcastDelay({ seconds: 30 }).value
            .practiceSeconds === 0 &&
        validateSpectateBroadcastDelay(
            { seconds: MAX_BROADCAST_DELAY_SECONDS }).ok);
    check("A3 nonsense is refused, never guessed",
        !validateSpectateBroadcastDelay({ seconds: -1 }).ok &&
        !validateSpectateBroadcastDelay({ seconds: 1.5 }).ok &&
        !validateSpectateBroadcastDelay({ seconds: "30" }).ok &&
        !validateSpectateBroadcastDelay(
            { seconds: MAX_BROADCAST_DELAY_SECONDS + 1 }).ok &&
        !validateSpectateBroadcastDelay({ delay: 30 }).ok &&
        !validateSpectateBroadcastDelay([30]).ok &&
        !validateSpectateBroadcastDelay(30).ok);
    const config = { seconds: 30, practiceSeconds: 0, friendlySeconds: 5 };
    check("A4 paid delayed; practice live; friendly per its own field",
        delaySecondsForSession(config,
            { entryFee: 2_000_000, mode: "1V1" }) === 30 &&
        delaySecondsForSession(config,
            { entryFee: 100_000_000, mode: "TOURNAMENT" }) === 30 &&
        delaySecondsForSession(config,
            { entryFee: 0, mode: "1V1" }) === 0 &&
        delaySecondsForSession(config,
            { entryFee: 0, mode: "CHALLENGE" }) === 0 &&
        delaySecondsForSession(config,
            { entryFee: 2_000_000, mode: "CHALLENGE" }) === 5 &&
        delaySecondsForSession(config,
            { entryFee: 2_000_000, mode: "FRIENDS" }) === 5);
    check("A5 an unreadable fee is treated as paid; no config is OFF",
        delaySecondsForSession(config, { mode: "1V1" }) === 30 &&
        delaySecondsForSession(null,
            { entryFee: 2_000_000, mode: "1V1" }) === 0 &&
        delaySecondsForSession({ seconds: "x" },
            { entryFee: 2_000_000, mode: "1V1" }) === 0);
}

console.log("B. sanitize: what a watcher may be sent");
{
    const settled = sanitizeWatcherPayload("pool:gameOver", {
        matchId: "m1", winnerId: "a", settled: true, status: "SETTLED",
        totalPot: 4_000_000, winnerStake: 2_000_000,
        loserStake: 2_000_000, winnerPayout: 3_600_000,
        platformFee: 400_000, progression: { a: { rating: 1300 } },
        score: 7, bestShotImageUrl: "x", tournamentId: "t1"
    });
    check("B1 settled result is rebuilt named-fields only: no money",
        JSON.stringify(Object.keys(settled).sort()) ===
            '["matchId","settled","status","winnerId"]' &&
        settled.winnerId === "a" && settled.settled === true);
    const bare = sanitizeWatcherPayload("pool:gameOver",
        { matchId: "m1", winnerId: "b" });
    check("B2 the bare pre-settlement result passes unchanged",
        bare.winnerId === "b" && !("settled" in bare));
    check("B3 non-allowlisted events are dropped for watchers",
        sanitizeWatcherPayload("paidGame:started",
            { matchId: "m1", entryFee: 5 }) === null &&
        sanitizeWatcherPayload("paidMatch:update", {}) === null &&
        sanitizeWatcherPayload("matchmaking:update", {}) === null &&
        sanitizeWatcherPayload("pool:shotResult", null) === null &&
        WATCHER_EVENTS.has("pool:shotResult"));
    const sync = sanitizeWatcherPayload("pool:syncState", {
        matchId: "m1", balls: [{ id: 1 }],
        players: [{ userId: "a", username: "FullName", socketId: "s" }],
        entryFee: 5, nested: { balance: 9, keep: 1 }
    });
    check("B4 money/identity stripped at any depth, board kept",
        sync.balls.length === 1 && sync.nested.keep === 1 &&
        !/FullName|socketId|entryFee|balance/.test(
            JSON.stringify(sync)));
    const emote = sanitizeWatcherPayload("pool:emote",
        { matchId: "m1", userId: "watcher-1", id: "gg", watcher: true });
    const seatedEmote = sanitizeWatcherPayload("pool:emote",
        { matchId: "m1", userId: "a", id: "gg", watcher: false });
    check("B5 a watcher's emote carries no user id; a seat's does",
        emote.userId === null && seatedEmote.userId === "a");
}

console.log("C. OFF = today");
{
    const { buffer, out } = harness();
    buffer.register("m1", 0);
    buffer.publish("m1", "pool:shotAccepted", { matchId: "m1", shotId: "s1" });
    buffer.publish("m1", "pool:shotResult", { matchId: "m1", foul: false });
    buffer.publish("m1", "spectate:watchers", { matchId: "m1", count: 2 });
    buffer.publish("m1", "pool:gameOver",
        { matchId: "m1", winnerId: "a", settled: true, totalPot: 9 });
    check("C1 delay 0 delivers synchronously, in order, to the watcher room",
        out.length === 4 &&
        out.map((e) => e.event).join() ===
            "pool:shotAccepted,pool:shotResult,spectate:watchers,pool:gameOver" &&
        out.every((e) => e.room === watcherRoom("m1")) &&
        buffer.stats().queued === 0);
    check("C2 OFF content is today's minus money (result still settles)",
        out[3].payload.winnerId === "a" &&
        out[3].payload.settled === true &&
        !("totalPot" in out[3].payload) &&
        out[1].payload.foul === false);
    buffer.recordSnapshot("m1",
        { matchId: "m1", balls: [1], currentPlayerId: "a" });
    check("C3 OFF join board is the live snapshot",
        buffer.snapshotFor("m1").balls[0] === 1 &&
        buffer.delaySeconds("m1") === 0 &&
        buffer.deliveredState("m1").watcherCount === 2);
}

console.log("D. delay ON: nothing early, everything consistent");
{
    const { buffer, out, advance } = harness();
    buffer.register("m1", 30);
    buffer.publish("m1", "pool:turnChanged",
        { matchId: "m1", currentPlayerId: "a" });
    advance(10_000);
    buffer.publish("m1", "pool:shotResult", { matchId: "m1", foul: true });
    buffer.publish("m1", "pool:emote",
        { matchId: "m1", userId: null, id: "gg", watcher: true });
    buffer.publish("m1", "spectate:watchers", { matchId: "m1", count: 3 });
    buffer.publish("m1", "pool:gameOver",
        { matchId: "m1", winnerId: "a", settled: true, totalPot: 9 });
    check("D1 nothing is delivered before its delay",
        out.length === 0 && buffer.stats().queued === 5);
    check("D2 delivered turn/count state is still the past",
        buffer.deliveredState("m1").currentTurn === null &&
        buffer.deliveredState("m1").watcherCount === 0);
    advance(20_000); // first event now 30s old, rest 20s
    check("D3 only the due event crosses; the rest stay queued",
        out.length === 1 && out[0].event === "pool:turnChanged" &&
        buffer.deliveredState("m1").currentTurn === "a");
    advance(10_000);
    check("D4 shot, emote, count and result arrive in order, together",
        out.map((e) => e.event).join() ===
            "pool:turnChanged,pool:shotResult,pool:emote," +
            "spectate:watchers,pool:gameOver" &&
        buffer.deliveredState("m1").watcherCount === 3 &&
        !("totalPot" in out[4].payload));
    check("D5 a match's delay is fixed at first registration",
        buffer.register("m1", 0) === 30 &&
        buffer.register("m2", 5) === 5 &&
        buffer.delaySeconds("unknown") === 0);
}

console.log("E. join snapshot: the delayed board");
{
    const { buffer, advance, now } = harness();
    buffer.register("m1", 30);
    buffer.recordSnapshot("m1",
        { matchId: "m1", balls: ["opening"], currentPlayerId: "a",
          serverNow: now(), turnDeadline: now() + 30_000 });
    check("E1 inside the first delay window there is no board yet",
        buffer.snapshotFor("m1") === null &&
        buffer.nextSnapshotAt("m1") === now() + 30_000);
    advance(20_000);
    buffer.recordSnapshot("m1",
        { matchId: "m1", balls: ["after-shot"], currentPlayerId: "b" });
    advance(10_000); // opening snapshot crosses, after-shot is 10s old
    check("E2 the joiner gets the board as of now-minus-delay",
        buffer.snapshotFor("m1").balls[0] === "opening" &&
        buffer.nextSnapshotAt("m1") === null);
    const opening = buffer.snapshotFor("m1");
    check("E3 snapshot clock fields travel unshifted (pair semantics)",
        opening.turnDeadline - opening.serverNow === 30_000 &&
        opening.serverNow <= now() - 30_000);
    advance(20_000);
    check("E4 then the newer board, never the live one early",
        buffer.snapshotFor("m1").balls[0] === "after-shot");
}

console.log("F. memory bounds");
{
    const { buffer, out, advance } = harness({
        maxQueueEvents: 10, maxQueueBytes: 100_000, maxSnapshots: 4
    });
    buffer.register("m1", 60);
    for (let i = 0; i < 30; i += 1) {
        buffer.publish("m1", "pool:emote",
            { matchId: "m1", userId: null, id: "gg", watcher: true });
    }
    buffer.publish("m1", "pool:gameOver",
        { matchId: "m1", winnerId: "a", settled: true });
    const stats = buffer.stats();
    check("F1 queue is capped; expendables drop first",
        stats.queued <= 10 && stats.bytes < 100_000,
        JSON.stringify(stats));
    advance(60_000);
    check("F2 the terminal result is never dropped by overflow",
        out.some((e) => e.event === "pool:gameOver" &&
            e.payload.winnerId === "a"));
    for (let i = 0; i < 20; i += 1) {
        buffer.recordSnapshot("m1",
            { matchId: "m1", balls: [i], pad: "x".repeat(200) });
    }
    check("F3 snapshot ring is capped",
        buffer.stats().bytes <= 100_000 + 4 * 300,
        JSON.stringify(buffer.stats()));
    advance(121_000); // terminal grace
    check("F4 a drained terminal entry is forgotten",
        buffer.delaySeconds("m1") === 0 &&
        buffer.stats().matches === 0);
}

console.log("G. platform_config (fake db)");
{
    check("G1 the config key is spectate_broadcast_delay",
        CONFIG_KEYS.SPECTATE_BROADCAST_DELAY ===
            "spectate_broadcast_delay");
    const noTable = {
        query: async () => ({ rows: [{ t: null }] })
    };
    check("G2 pre-migration / no table reads as OFF",
        (await readSpectateBroadcastDelay(noTable)).seconds === 0);
    const stored = {
        query: async (sql) => sql.includes("to_regclass")
            ? { rows: [{ t: "platform_settings" }] }
            : { rows: [{
                key: "spectate_broadcast_delay",
                value: { seconds: 45 }
            }] }
    };
    const readBack = await getPlatformConfig(stored);
    check("G3 a stored delay reads back; other fields stay 0",
        readBack.spectateBroadcastDelay.seconds === 45 &&
        readBack.spectateBroadcastDelay.practiceSeconds === 0);
    const malformed = {
        query: async (sql) => sql.includes("to_regclass")
            ? { rows: [{ t: "platform_settings" }] }
            : { rows: [{
                key: "spectate_broadcast_delay",
                value: { seconds: "soon" }
            }] }
    };
    check("G4 a malformed stored value resolves to OFF",
        (await readSpectateBroadcastDelay(malformed)).seconds === 0);

    const writes = [];
    const client = {
        query: async (sql, params) => {
            writes.push([sql, params]);
            if (sql.includes("to_regclass")) {
                return { rows: [{ t: "platform_settings" }] };
            }
            return { rows: [] };
        },
        release: () => {}
    };
    const pool = { connect: async () => client };
    const admin = "123e4567-e89b-12d3-a456-426614174000";
    const result = await updatePlatformConfig(pool,
        { spectateBroadcastDelay: { seconds: 30 } }, admin);
    check("G5 an admin write validates, upserts and audits",
        result.ok && result.changed.join() ===
            "spectateBroadcastDelay" &&
        writes.some(([sql, params]) =>
            sql.includes("INSERT INTO platform_settings") &&
            params[0] === "spectate_broadcast_delay") &&
        writes.some(([sql]) =>
            sql.includes("platform_settings_audit")));
    const refused = await updatePlatformConfig(pool,
        { spectateBroadcastDelay: { seconds: -5 } }, admin);
    check("G6 an invalid write is refused before any SQL write",
        !refused.ok &&
        refused.error === "INVALID_SPECTATE_BROADCAST_DELAY");
}

console.log("H. wiring (read as text)");
{
    const direct = server.match(
        /io\.to\(`match:\$\{[^}]+\}`\)\s*\.emit\(/g) || [];
    check("H1 one funnel: only emitToMatch + the seated count emit direct",
        direct.length === 2 &&
        /function emitToMatch\(matchId, event, payload\)/.test(server) &&
        (server.match(/emitToMatch\(/g) || []).length >= 18,
        `direct=${direct.length}`);
    check("H2 watchers join the watcher room, never the match room",
        /socket\.join\(room\);/.test(server) &&
        /const room = watcherRoom\(session\.matchId\);/.test(server) &&
        /socket\.leave\(watcherRoom\(matchId\)\);/.test(server) &&
        !/socket\.join\(`match:\$\{session\.matchId\}`\)/.test(server));
    check("H3 the delay is fixed at session creation from config",
        /watcherDelayFor\(session\);/.test(server) &&
        /await refreshSpectateDelayConfig\(\);/.test(server) &&
        /readSpectateBroadcastDelay\(pgPool\)/.test(server));
    check("H4 joined states the match's real delay; board is delayed",
        /broadcastDelaySeconds: delaySeconds/.test(server) &&
        /spectateBroadcast\.snapshotFor\(matchId\)/.test(server) &&
        /nextSnapshotAt\(matchId\)/.test(server));
    check("H5 count and emote ride the buffer; watcher emote is anonymous",
        /spectateBroadcast\.publish\(\s*matchId, "spectate:watchers"/.test(server) &&
        /userId: seated \? userId : null/.test(server));
    // RE-BASELINED Step357b (Step353 batch7 pill copy):
    // "Watching \u00b7 delayed Ns" - delay still stated with
    // its seconds, and the delayed branch never says LIVE.
    check("H6 HUD says delayed Ns, never LIVE, under a delay",
        /Watching \\u00b7 delayed \$\{delay\}s/.test(hud) &&
        /delay > 0/.test(hud) &&
        !/delayed[^\n]*LIVE|LIVE[^\n]*delayed/.test(hud) &&
        /setBroadcastDelay/.test(hud) &&
        /setBroadcastDelay\(\s*payload\.broadcastDelaySeconds\)/.test(main));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
