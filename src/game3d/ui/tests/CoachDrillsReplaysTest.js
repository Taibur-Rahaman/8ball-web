// ============================================================
// COACH / DRILLS ENTRY + REPLAY LIST / BEST-SHOT CLIP
// (2026-12-15, live-sweep fix)
// ============================================================
//
//   A  CoachDrillsView pure helpers.
//   B  CoachDrillsView: load-on-entry renders drills, own
//      history and own matches; start -> report -> complete
//      scores through the client; coach pick renders lines;
//      API failure never throws; no hidden/wallet figure.
//   C  ReplaysView: refresh() lists own matches on entry,
//      WATCH loads one, BEST SHOT CLIP (row + actions) plays
//      the clip frames; match-id entry still there.
//   D  Wiring: VIEW.COACH exists, both menus carry COACH with
//      its icon, main3d builds/mounts/registers/routes it
//      with load-on-entry (the INVITE/unmounted-views fix).
//
// Run: node src/game3d/ui/tests/CoachDrillsReplaysTest.js

import fs from "node:fs";

import CoachDrillsView, {
    drillTitle, drillFields, drillResultText, feedLine
} from "../CoachDrillsView.js";
import ReplaysView, { matchSummaryLine } from "../ReplaysView.js";
import ViewState, { VIEW } from "../ViewState.js";
import { PAGE_NAV_ITEMS } from "../PageNav.js";
import { NAV_ICONS } from "../LobbyView.js";

import {
    makeDocument, allText
} from "./ProgressionUiTestSupport.js";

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

function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") {
            found.push(node);
        }
        for (const child of node.children || []) {
            walk(child);
        }
    };
    walk(root);
    return found;
}

const buttonNamed = (root, text) =>
    buttons(root).find((b) => String(b.textContent).includes(text));

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nCOACH / DRILLS + REPLAY LIST / BEST-SHOT CLIP\n");

const DRILLS = [
    { kind: "break", description: "Break the rack.",
        durationMs: 120000, passScore: 60, passRewardCoins: 50 },
    { kind: "long-pot", description: "Long pots only.",
        durationMs: 120000, passScore: 60, passRewardCoins: 50 },
    { kind: "safety", description: "Play safe.",
        durationMs: 120000, passScore: 60, passRewardCoins: 50 }
];

const MATCHES = [{
    matchId: "m-new",
    players: [{ userId: "u1", username: "A" },
        { userId: "u3", username: "C" }],
    shotCount: 3,
    recordedAt: "2026-12-14T10:00:00.000Z",
    bestShot: { shotNumber: 3, score: 41, potted: [3] },
    // Adversarial: must never render.
    hiddenPoint: "HIDDEN-SENTINEL-999",
    walletBalance: "WALLET-SENTINEL-888"
}];

function makeClient(overrides = {}) {
    return {
        calls: [],
        async getDrills() {
            this.calls.push("getDrills");
            return overrides.drills !== undefined
                ? overrides.drills
                : { ok: true, drills: DRILLS };
        },
        async getDrillFeed() {
            this.calls.push("getDrillFeed");
            return { ok: true, feed: overrides.feed || [] };
        },
        async getMyReplays() {
            this.calls.push("getMyReplays");
            return { ok: true, replays: MATCHES };
        },
        async startDrill(kind) {
            this.calls.push(`startDrill:${kind}`);
            return { ok: true, drill: {
                drillId: "drill-1", userId: "u1", kind,
                startedAt: 1000, endsAt: 121000
            } };
        },
        async completeDrill(drillId, results) {
            this.calls.push(
                `completeDrill:${drillId}:${JSON.stringify(results)}`);
            return { ok: true, drill: "long-pot", score: 75,
                passed: true, rewardCoins: 50, balance: 500 };
        },
        async getCoach(matchId) {
            this.calls.push(`getCoach:${matchId}`);
            return { ok: true, matchId, missed: 1,
                skippedNoTable: 0,
                shots: [{ shotNumber: 2, targetBall: 5,
                    pocket: "side", chance: 0.62, power: 0.7,
                    direction: { x: 0.1, z: -0.2 },
                    ghost: { x: 0.3, z: 0.4 } }] };
        },
        async getReplay(matchId) {
            this.calls.push(`getReplay:${matchId}`);
            return { ok: true, replay: {
                matchId,
                players: MATCHES[0].players,
                shotCount: 3,
                recordedAt: MATCHES[0].recordedAt,
                shots: [
                    { n: 1, userId: "u1", potted: [3], foul: false },
                    { n: 2, userId: "u3", potted: [], foul: false },
                    { n: 3, userId: "u1", potted: [3], foul: false }
                ]
            } };
        },
        async getBestShotClip(matchId) {
            this.calls.push(`getBestShotClip:${matchId}`);
            return { ok: true, matchId, shotNumber: 3, score: 41,
                clip: { kind: "shot-clip", shotNumber: 3,
                    score: 41, isBest: true, fps: 12,
                    durationMs: 2400,
                    fidelity: "recorded-next-table",
                    frames: [
                        { tMs: 0, phase: "aim",
                            cue: { x: 0, z: -2, visible: true },
                            balls: [{ number: 3, x: 0, z: 1,
                                visible: true }] },
                        { tMs: 2400, phase: "settle",
                            cue: { x: 0, z: 0.5, visible: true },
                            balls: [{ number: 3, x: 2.4, z: 4.8,
                                visible: false }] }
                    ] } };
        }
    };
}

section("A. pure helpers");
{
    check("A1 drill titles", drillTitle("long-pot") === "LONG POT DRILL" &&
        drillTitle("") === "PRACTICE DRILL");
    check("A2 fields are the scorers' own fields",
        drillFields("break").map((f) => f.key).join() ===
            "attempts,pots" &&
        drillFields("safety").map((f) => f.key).join() ===
            "attempts,successful" &&
        drillFields("long-pot").map((f) => f.key).join() ===
            "attempts,pots,keptTurn");
    check("A3 result line carries score and verdict, no coins",
        drillResultText({ drill: "long-pot", score: 75,
            passed: true, rewardCoins: 50 })
            .includes("75/100") &&
        drillResultText({ drill: "long-pot", score: 75,
            passed: true, rewardCoins: 50 }).includes("Passed") &&
        !drillResultText({ drill: "long-pot", score: 75,
            passed: true, rewardCoins: 50 }).includes("Coins"));
    check("A4 feed + match lines name drill / players / best",
        feedLine({ drill: "break", score: 80, passed: true,
            at: "2026-12-14T10:00:00.000Z" }).includes("80/100") &&
        matchSummaryLine(MATCHES[0]).includes("A vs C") &&
        matchSummaryLine(MATCHES[0]).includes("best shot 3 (41/100)"));
}

section("B. CoachDrillsView load-on-entry + drill flow + coach");
{
    const client = makeClient();
    const view = new CoachDrillsView({
        ws5Client: client, document: makeDocument(),
        now: () => 1000
    });
    const host = { children: [],
        appendChild(c) { this.children.push(c); return c; } };
    view.mount(host);
    check("B1 view mounts into its host",
        host.children[0] === view.element);

    const loaded = await view.load();
    const text = allText(view.element);
    check("B2 load-on-entry fetches drills, history, own matches",
        loaded.ok &&
        client.calls.join() ===
            "getDrills,getDrillFeed,getMyReplays");
    check("B3 drills, history and coach matches render",
        text.includes("PRACTICE DRILLS") &&
        text.includes("BREAK DRILL") &&
        text.includes("LONG POT DRILL") &&
        text.includes("YOUR DRILL HISTORY") &&
        text.includes("SHOT COACH") &&
        text.includes("A vs C"));
    check("B4 no hidden-point or wallet figure renders",
        !text.includes("HIDDEN-SENTINEL-999") &&
        !text.includes("WALLET-SENTINEL-888"));

    await view.startDrill("long-pot");
    check("B5 starting a drill shows the running form + clock",
        view.activeDrill &&
        allText(view.element).includes("RUNNING") &&
        allText(view.element).includes("Time left 2:00"));
    view._inputs.attempts.value = "10";
    view._inputs.pots.value = "8";
    view._inputs.keptTurn.value = "6";
    const done = await view.completeDrill();
    check("B6 completing sends only the scored counts",
        done.ok && client.calls.some((c) =>
            c === 'completeDrill:drill-1:' +
                '{"attempts":10,"pots":8,"keptTurn":6}'));
    check("B7 the server score renders, drill cleared",
        view.activeDrill === null &&
        allText(view.element).includes("75/100") &&
        allText(view.element).includes("Passed"));

    await view.loadCoach("m-new");
    const coachText = allText(view.element);
    check("B8 coach pick renders the coach lines",
        client.calls.includes("getCoach:m-new") &&
        coachText.includes("COACH LINES") &&
        coachText.includes("Shot 2: pot ball 5"));

    const failing = new CoachDrillsView({
        ws5Client: makeClient({
            drills: { ok: false, reason: "NETWORK_ERROR" } }),
        document: makeDocument()
    });
    const failedLoad = await failing.load();
    check("B9 API failure never throws, error state renders",
        failedLoad.ok === false &&
        allText(failing.element).includes("could not be loaded"));
}

section("C. ReplaysView list + best-shot clip");
{
    const client = makeClient();
    const view = new ReplaysView({
        ws5Client: client, document: makeDocument()
    });
    const host = { children: [],
        appendChild(c) { this.children.push(c); return c; } };
    view.mount(host);
    check("C1 view mounts into its host",
        host.children[0] === view.element);

    await view.refresh();
    let text = allText(view.element);
    check("C2 refresh lists own matches on entry",
        client.calls.includes("getMyReplays") &&
        text.includes("YOUR MATCHES") &&
        text.includes("A vs C") &&
        text.includes("best shot 3 (41/100)"));
    check("C3 match-id entry stays as a fallback",
        text.includes("WATCH A MATCH") &&
        Boolean(buttonNamed(view.element, "LOAD REPLAY")));
    check("C4 list rows carry WATCH + BEST SHOT CLIP",
        Boolean(buttonNamed(view.element, "WATCH")) &&
        Boolean(buttonNamed(view.element, "BEST SHOT CLIP")));
    check("C5 no hidden-point or wallet figure renders",
        !text.includes("HIDDEN-SENTINEL-999") &&
        !text.includes("WALLET-SENTINEL-888"));

    const best = await view.loadBestClip("m-new");
    text = allText(view.element);
    check("C6 best-shot clip loads the match then the clip",
        best.ok &&
        client.calls.includes("getReplay:m-new") &&
        client.calls.includes("getBestShotClip:m-new") &&
        view.clip && view.clip.isBest === true &&
        view.currentShot === 2);
    check("C7 best clip player renders frames + score",
        text.includes("BEST SHOT CLIP · 41/100") &&
        text.includes("frame 1 of 2") &&
        Boolean(buttonNamed(view.element, "PLAY CLIP")));

    const empty = new ReplaysView({
        ws5Client: { async getMyReplays() {
            return { ok: true, replays: [] };
        } },
        document: makeDocument()
    });
    await empty.refresh();
    check("C8 no matches yet is an honest empty state",
        allText(empty.element)
            .includes("No replays yet"));
}

section("D. wiring");
{
    const vs = new ViewState();
    const doc = makeDocument();
    const el = doc.createElement("div");
    check("D1 VIEW.COACH registers and shows",
        VIEW.COACH === "COACH" &&
        vs.register(VIEW.COACH, el) === true &&
        vs.show(VIEW.COACH) === true &&
        vs.isVisible(VIEW.COACH) === true);
    // Wave 24-B: COACH lives in PLAY SPECIAL + drawer.
    check("D2 bar is five entries; COACH icon exists for drawer",
        PAGE_NAV_ITEMS.map((i) => i.id).join() === "leaderboard,shop,play,clubs,profile" &&
        typeof NAV_ICONS.coach === "string" &&
        NAV_ICONS.coach.startsWith("<svg"));
    const main = read("../../main3d.js");
    check("D3 main3d builds, mounts, registers, routes COACH",
        /import\("\.\/ui\/CoachDrillsView\.js"\)/
            .test(main) &&
        /new CoachDrillsView\(\{\s*ws5Client: Ws5Client,/.test(main) &&
        /coachDrillsView\.mount\(container\);/.test(main) &&
        /viewState\.register\(VIEW\.COACH, coachDrillsView\.element\);/
            .test(main) &&
        /if \(id === "coach"\) \{\s*viewState\.show\(VIEW\.COACH\);\s*coachDrillsView\.load\(\);/
            .test(main) &&
        /\[VIEW\.COACH\]: "none",/.test(main));
    const client = read("../../../network/Ws5Client.js");
    check("D4 Ws5Client carries the list + best-clip calls",
        /getMyReplays: \(\) => request\("\/replays\/mine"\)/
            .test(client) &&
        /getBestShotClip: \(matchId\) =>\s*request\(`\/replays\/\$\{matchId\}\/best-clip`\)/
            .test(client));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
