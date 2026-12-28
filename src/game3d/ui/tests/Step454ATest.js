// Step454A cycle22 batch A pin: playflow defects found by
// harness probe P+L (NOT Sir's phone), money OFF.
// 1) Venues balance note appear/clear rebuilt grid (card+
//    focus lost); card click used render-time need (chip
//    DEPOSIT SOON yet tap played).
// 2) Challenges openForFriend rebuilt cards, focus lost;
//    refresh race: slow older payload overwrote newer.
// 3) Knockouts lobby + bracket refresh races (old wins).
// 4) Verify change-email failure focus to <body>.
// Run: node src/game3d/ui/tests/Step454ATest.js
import { readFileSync } from "node:fs";
import ChallengesBoard from "../ChallengesBoard.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import TournamentDetailView from "../TournamentDetailView.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import { makeDocument, makeNode }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

// ---- 1. Venues note paint + click-time need (source pin;
// browser probe is functional proof) ----
{
    const src = read("../ProtoVenuesLazy.js");
    check("venues note always mounted, hidden unknown",
        src.includes("always mounted, hidden while the") &&
        !src.includes("noteWanted"));
    check("venues click need recomputed at click time",
        src.includes("const needNow = this._need(tier);") &&
        src.includes("shortfallUnits: needNow,"));
    // _paintAllOrRender with note present never renders
    const view = Object.create(ProtoVenues.prototype);
    view.doc = makeDocument();
    view.balanceUnits = null;
    view.moneyRails = null;
    view._noteEl = makeNode("p");
    view._cardRefs = [];
    let renders = 0;
    view._render = () => { renders++; };
    view._cardRefs = [{ tier: { entryFeeUnits: 1 } }];
    view._paintCard = () => {};
    view.setBalance(42_000_000);
    check("venues balance arrives: paint, no rebuild",
        renders === 0 &&
        view._noteEl.style.display === "" &&
        /42/.test(view._noteEl.textContent),
        view._noteEl.textContent);
    view.setBalance(null);
    check("venues balance clears: note hidden in place",
        renders === 0 &&
        view._noteEl.style.display === "none" &&
        view._noteEl.textContent === "");
}

// ---- 2. Challenges race + openForFriend ----
{
    const board = Object.create(ChallengesBoard.prototype);
    board.state = "idle";
    board._payloadSignature = null;
    board.challenges = []; board.mine = [];
    let renders = 0;
    board._render = () => { renders++; };
    board._renderPreserving = () => { renders++; };
    let call = 0;
    const mk = (id) => ({ ok: true, challenges: [{ id }] });
    board.challengeClient = {
        async list() { call++; const n = call;
            await sleep(n === 1 ? 60 : 5);
            return mk(n === 1 ? "old" : "new"); },
        async mine() { return { ok: true, stats: null,
            challenges: [] }; }
    };
    await Promise.all([board.refresh(), board.refresh()]);
    check("challenges refresh race: newer payload wins",
        board.challenges[0]?.id === "new",
        JSON.stringify(board.challenges));
    const src = read("../ChallengesBoard.js");
    check("openForFriend paints in place, no _render",
        src.includes("paint in place - _render() rebuilt") &&
        src.includes("this._syncCategory();\n\n    }\n\n    async _create()"));
}

// ---- 3. Knockouts lobby + bracket races ----
{
    const view = Object.create(TournamentLobbyView.prototype);
    view.state = "ready";
    view.tournaments = [];
    view._listSignature = null;
    view._render = () => {};
    view._renderPreserving = () => {};
    let call = 0;
    view.tournamentClient = {
        async list() { call++; const n = call;
            await sleep(n === 1 ? 60 : 5);
            return { ok: true, tournaments:
                [{ id: n === 1 ? "old" : "new" }] }; }
    };
    await Promise.all([view.refresh(), view.refresh()]);
    check("knockouts refresh race: newer list wins",
        view.tournaments[0]?.id === "new",
        JSON.stringify(view.tournaments));
}
{
    const view = Object.create(TournamentDetailView.prototype);
    view.state = "ready";
    view.tournamentId = "t1";
    view.tournament = { id: "t1", name: "Start" };
    view.players = []; view.bracket = null;
    view.you = { registered: true };
    view._detailSignature = null;
    view._render = () => {};
    view._renderPreserving = () => {};
    let call = 0;
    view.tournamentClient = {
        async get() { call++; const n = call;
            await sleep(n === 1 ? 60 : 5);
            return { ok: true,
                tournament: { id: "t1",
                    name: n === 1 ? "Old Hall" : "New Hall" },
                players: [], bracket: null,
                you: { registered: true } }; },
        async myMatch() { return { ok: true, match: null }; }
    };
    await Promise.all([view.refresh(), view.refresh()]);
    check("bracket refresh race: newer bracket wins",
        view.tournament?.name === "New Hall",
        view.tournament?.name);
}

// ---- 4. Verify change-email focus (source pin) ----
{
    const src = read("../VerifyEmailView.js");
    check("verify change-email restores focus on failure",
        src.includes("hadFocus") &&
        src.includes("this.changeButtonEl.focus(") &&
        src.includes("park focus on the field to fix"));
}

console.log(`\nStep454A: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
