// ============================================================
// MID-GAME EXIT -> RECONNECT ROUTING (Sir, 23 Dec 2026)
// ============================================================
//
// Exit mid-match -> splash -> back into the SAME match inside
// the 120s window (Sir's 13 Dec rule; the Final design's 90s
// does NOT override it), opponent OppAway countdown from the
// server's real deadline, expiry forfeits to the seated
// opponent, both-absent never pays an absent player.
//
// Behavioural half drives the REAL PlayerDisconnectGrace +
// PoolMatchState with a fake scheduler. Wiring half pins the
// client/server routing that a headless suite cannot run:
// cold-start listener binding, no lobby hold, self countdown,
// pool:playerReconnected clearing the opponent card.
//
// Run: node server/tests/ReconnectRoutingTest.js

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import PoolMatchState from "../game/PoolMatchState.js";
import PlayerDisconnectGrace, {
    PLAYING_DISCONNECT_GRACE_MS,
    GRACE_DECLINED
} from "../net/PlayerDisconnectGrace.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), "utf8");

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const M1 = "aaaaaaaa-0000-4000-8000-000000000001";

function makeScheduler() {
    let now = 0;
    let nextId = 1;
    const pending = new Map();
    return {
        get now() { return now; },
        setTimeout(fn, ms) {
            const id = nextId++;
            pending.set(id, { fn, at: now + ms });
            return id;
        },
        clearTimeout(id) { pending.delete(id); },
        async advance(ms) {
            now += ms;
            const due = [...pending.entries()]
                .filter(([, t]) => t.at <= now)
                .sort((a, b) => a[1].at - b[1].at);
            for (const [id, t] of due) {
                pending.delete(id);
                await t.fn();
            }
        }
    };
}

function build() {
    const game = new PoolMatchState(M1, [ALICE, BOB]);
    Object.defineProperty(game, "rules", {
        value: { gameOver: false },
        writable: true, configurable: true
    });
    const poolGames = new Map([[M1, game]]);
    const scheduler = makeScheduler();
    const settlements = [];
    const grace = new PlayerDisconnectGrace({
        poolGames,
        scheduler,
        logger: { log() {}, warn() {}, error() {} },
        settleMatch: async (matchId, winnerId, loserId) => {
            settlements.push({ matchId, winnerId, loserId });
            return { success: true };
        }
    });
    return { game, grace, scheduler, settlements };
}

console.log("\nRECONNECT ROUTING\n");

// ---- A. the window is Sir's 120s, not the design's 90s ----
check("A1 grace window is 120s (design 90s does not override)",
    PLAYING_DISCONNECT_GRACE_MS === 120_000);

// ---- B. resume inside the window: no forfeit, same match ----
{
    const t = build();
    t.game.markDisconnected(ALICE);
    const armed = t.grace.arm(M1, ALICE);
    check("B1 exit mid-match arms the rejoin window",
        armed.armed === true && t.grace.has(M1, ALICE));
    const deadline = t.grace.deadlineFor(M1, ALICE);
    check("B2 opponent countdown data: real deadline armed+120s",
        Number.isFinite(deadline) &&
        deadline - Date.now() > 119_000 &&
        deadline - Date.now() <= 120_000,
        `deadline=${deadline} now=${Date.now()}`);
    // Back at 119s: pool:syncState cancels + markConnected.
    await t.scheduler.advance(119_000);
    t.grace.cancel(M1, ALICE);
    t.game.markConnected(ALICE);
    await t.scheduler.advance(10_000);
    check("B3 resume in-window: no forfeit, match continues",
        t.settlements.length === 0 && !t.grace.has(M1, ALICE) &&
        !t.game.disconnected.has(ALICE));
}

// ---- C. expiry: forfeit to the seated opponent ----
{
    const t = build();
    t.game.markDisconnected(ALICE);
    t.grace.arm(M1, ALICE);
    await t.scheduler.advance(119_999);
    check("C1 still held one ms before expiry",
        t.settlements.length === 0);
    await t.scheduler.advance(1);
    check("C2 expiry forfeits to the remaining player",
        t.settlements.length === 1 &&
        t.settlements[0].matchId === M1 &&
        t.settlements[0].winnerId === BOB,
        JSON.stringify(t.settlements));
}

// ---- D. both absent: never pays an absent player ----
// Grace expiry declines OPPONENT_ABSENT; the abandonment
// sweep then voids + refunds both (tournament: void + bye).
{
    const t = build();
    t.game.markDisconnected(ALICE);
    t.game.markDisconnected(BOB);
    t.grace.arm(M1, ALICE);
    t.grace.arm(M1, BOB);
    await t.scheduler.advance(120_000);
    check("D1 both-absent expiry settles to nobody",
        t.settlements.length === 0,
        JSON.stringify(t.settlements));
    check("D2 decline reason exists for the sweep to void on",
        GRACE_DECLINED.OPPONENT_ABSENT === "OPPONENT_ABSENT");
}

// ---- E. client routing wiring (main3d) ----
{
    const main = read("../../src/game3d/main3d.js");
    const liveAt = main.indexOf('socket.on("match:liveMatch"');
    const liveBlock = main.slice(liveAt, liveAt + 1400);
    check("E1 liveMatch routes back, never dumps to lobby",
        liveAt >= 0 &&
        !/viewState\.show\(VIEW\.LOBBY\)/.test(liveBlock) &&
        !/heldLiveMatch = \{/.test(liveBlock) &&
        /startNetworkMatch\(\)/.test(liveBlock));
    check("E2 paidGame:started is not held behind a card",
        !/heldLiveMatch\.started = true/.test(main) &&
        /network\.onPaidGameStarted = \(\) => \{[\s\S]{0,600}startNetworkMatch\(\)/
            .test(main));
    const shellAt = main.indexOf("shell.start();");
    check("E3 cold start binds reconnect listeners same tick",
        shellAt >= 0 &&
        /shell\.start\(\);[\s\S]{0,900}bindTerminalReturn\(\);/
            .test(main.slice(shellAt, shellAt + 1000)));
    check("E4 self overlay gets a real 120s countdown deadline",
        /showSelf\(\{\s*deadline: Date\.now\(\) \+\s*RECONNECT_WINDOW_SECONDS \* 1000/
            .test(main));
    check("E5 opponent card clears on pool:playerReconnected",
        /socket\.on\("pool:playerReconnected"/.test(main) &&
        /variant === "opponent"[\s\S]{0,80}reconnectOverlay\.hide\(\)/
            .test(main));
    check("E6 opponent countdown uses server deadline event",
        /socket\.on\("pool:playerReconnectDeadline"/
            .test(main) &&
        /deadline: deadlineClientMs\(payload\)/.test(main));
}

// ---- F. server wiring ----
{
    const server = read("../server.js");
    check("F1 syncState emits playerReconnected only if was away",
        /const wasAway =[\s\S]{0,200}game\.disconnected\.has\(socket\.data\.userId\)/
            .test(server) &&
        /if \(wasAway\) \{[\s\S]{0,300}"pool:playerReconnected"/
            .test(server));
    check("F2 grace deadline broadcast to seated opponent",
        /"pool:playerReconnectDeadline", \{\s*matchId,\s*playerId: socket\.data\.userId,\s*reconnectDeadline:/
            .test(server));
    check("F3 rehydrate emits liveMatch then paidGame:started",
        server.indexOf('socket.emit("match:liveMatch"') >= 0 &&
        server.indexOf('socket.emit("match:liveMatch"') <
        server.indexOf('socket.emit("paidGame:started"', 
            server.indexOf('socket.emit("match:liveMatch"')));
    const overlay = read("../../src/game3d/ui/ReconnectOverlay.js");
    check("F4 overlay window copy is 120, shot clock keeps running",
        /RECONNECT_WINDOW_SECONDS = 120/.test(overlay) &&
        /shot clock keeps running/.test(overlay) &&
        /both players drop, the match is/.test(overlay));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
