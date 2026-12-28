// Step453A cycle21 batch A pin: playflow transition defects
// found by harness probe P+L (NOT Sir's phone), money OFF.
// 1) Choose dot-back slid forwards (stale render-time sign).
// 2) Challenges Post double/triple-tap posted 2-3 times.
// 3) Bracket socket notices/session rebuilt PLAY, focus BODY.
// 4) Venues same-size re-tap/entry rebuilt grid, focus BODY.
// 5) Home changed friend/live rows dropped focus to BODY.
// Run: node src/game3d/ui/tests/Step453ATest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import ChallengesBoard from "../ChallengesBoard.js";
import TournamentDetailView from "../TournamentDetailView.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { makeDocument, makeNode, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

await new ProtoPopups({
    document: makeDocument(), icons: {},
    getState: () => ({})
}).preload();

// ---- 1. Dot direction from current venue ----
{
    const venues = STAKE_TIERS.map((tier) => ({
        id: tier.id, name: tier.name,
        short: tier.name.split(" ")[0],
        subtitle: tier.subtitle || "",
        entryUnits: tier.entryFeeUnits,
        entryText: String(tier.entryFeeUnits / 1_000_000),
        activity: { 8: { playing: 1, waiting: 0 } }
    }));
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        storage: { getItem: () => "1", setItem() {} },
        getState: () => ({
            identity: {}, balanceUnits: 100_000_000_000,
            balanceText: "100000", venueIndex: 0,
            formatSize: 8, depositReady: false, demo: true,
            venues
        }),
        navigate() {}, playVenue: () => false
    });
    pop.open("play-setup");
    const track = findByClass(pop.element, "vs-track")[0];
    const dots = findByClass(pop.element, "vs-dot")
        .filter((n) => n.dataset?.venueDot !== undefined);
    const transforms = [];
    let current = "";
    Object.defineProperty(track.style, "transform", {
        get: () => current,
        set: (v) => { current = v; transforms.push(v); }
    });
    dots[5].click();
    await sleep(360);
    const farStart = transforms.find((t) => t.includes("-58%"));
    check("dot far: venue 5, FLIP starts one card back",
        pop.top().local.venue === 5 && Boolean(farStart),
        JSON.stringify(transforms));
    transforms.length = 0;
    dots[2].click();
    const backStart = transforms.find((t) =>
        t.includes("-202%"));
    const wrongStart = transforms.find((t) =>
        t.includes("-58%"));
    await sleep(360);
    check("dot back 5->2: slides BACK (-202% start)",
        pop.top().local.venue === 2 && Boolean(backStart) &&
        !wrongStart, JSON.stringify(transforms));
    check("dot source: sign from entry.local.venue",
        read("../ProtoPopupScreens.js").includes(
            "Math.sign(i - wrapVenueIndex("));
}

// ---- 2. Challenges Post guard ----
{
    const board = Object.create(ChallengesBoard.prototype);
    board.challengeClient = {};
    board.createButton = makeNode("button");
    let creates = 0;
    board._createOnce = async () => {
        creates++;
        check("post busy: aria-busy, never disabled",
            board.createButton.getAttribute("aria-busy") ===
                "true" &&
            board.createButton.disabled === false);
        await sleep(30);
        return { ok: false };
    };
    const p1 = board._create();
    const p2 = board._create();
    const p3 = board._create();
    await Promise.all([p1, p2, p3]);
    check("triple Post tap: exactly one create",
        creates === 1, `creates=${creates}`);
    check("post busy cleared after failure",
        board._creating === false &&
        board.createButton.getAttribute("aria-busy") ===
            null);
    await board._create();
    check("post again after settle: allowed", creates === 2);
}

// ---- 3. Bracket socket notices / session ----
{
    const view = Object.create(TournamentDetailView.prototype);
    view.doc = makeDocument();
    view.element = makeNode("div");
    view.tournamentId = "t1";
    view.tournament = { id: "t1" };
    view.players = []; view.bracket = null;
    view.you = { registered: true }; view.myMatch = null;
    view.payouts = []; view.playerState = null;
    view.subscriptionNotice = null; view.refusal = null;
    view._detailSignature = null;
    let renders = 0, preserving = 0;
    view._render = () => { renders++; };
    view._renderPreserving = () => { preserving++; };
    view.setSubscriptionNotice("SUBSCRIPTION_FAILED");
    view.setSubscriptionNotice("SUBSCRIPTION_FAILED");
    check("bracket subscription notice: change once, " +
        "same value no rebuild",
        preserving === 1 && renders === 0);
    view.setRefusalNotice("NOT_YOUR_MATCH");
    view.setRefusalNotice("NOT_YOUR_MATCH");
    check("bracket refusal notice: preserving, deduped",
        preserving === 2 && renders === 0);
    view.setPlayerState({ phase: "ready" });
    view.setPlayerState({ phase: "ready" });
    check("bracket player state: preserving, deduped",
        preserving === 3 && renders === 0);
    const session = {
        tournamentId: "t1", tournament: { id: "t1" },
        players: [], bracket: null,
        you: { registered: true }, myMatch: null,
        state: { phase: "ready" }, nextRound: null,
        nextOpponentName: null, payouts: []
    };
    view.applySession(session);
    const afterFirst = preserving;
    view.applySession(session);
    check("bracket same session re-push: no rebuild",
        preserving === afterFirst && renders === 0,
        `preserving=${preserving}`);
    view.applySession({ ...session,
        myMatch: { matchId: "m1" } });
    check("bracket changed session: preserving render",
        preserving === afterFirst + 1 && renders === 0);
}

// ---- 4. Venues same-size setMode ----
{
    const view = Object.create(ProtoVenues.prototype);
    view.doc = makeDocument();
    view.modeSize = 8;
    view._cardRefs = [{}];
    let paints = 0, renders = 0, fetches = 0;
    view._paintFlow = (animate) => {
        paints++; view._lastAnimate = animate;
    };
    view._render = () => { renders++; };
    view.refreshActivity = () => { fetches++; };
    view.setMode(8);
    check("venues same-size re-tap: paint in place, " +
        "no rebuild/refetch/animation",
        paints === 1 && renders === 0 && fetches === 0 &&
        view._lastAnimate === false);
    view.setMode(16);
    check("venues 8->16: paint in place + refetch",
        paints === 2 && renders === 0 && fetches === 1 &&
        view.modeSize === 16);
    view.setMode(2);
    check("venues flow change 16->2: distinct render",
        renders === 1 && view.modeSize === 2);
}

// ---- 5. Home changed-row focus successor (source pin;
// browser probe is the functional proof, fake DOM has no
// contains/querySelectorAll) ----
{
    const src = read("../HomeView.js");
    check("home rows capture+restore focus successor",
        src.includes("captureRowFocus(rows)") &&
        src.includes("restoreRowFocus(rows, wantFocus)") &&
        src.includes("captureRowFocus(railEl)") &&
        src.includes("restoreRowFocus(railEl, wantFocus)") &&
        src.includes("preventScroll: true"));
    check("home successor matches person/match name",
        src.includes("Challenge|Watch|Message"));
}

console.log(`\nStep453A: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
