// Step457D cycle25 batch D: marketing/UID/playflow honesty.
// Self-found defects fixed + pinned:
// 1 founding note implied first-100 queue while interest is
//   device-only; stored garbage country lit passport stamp;
//   passport/chat UID copy claimed Copied with no clipboard;
//   player-card toast claimed copy unconditionally.
// 2 friends search race (stale overwrote newer) + no-result
//   echoed old full UUID as "the UID".
// 3 venue counts accepted negative/fractional figures.
// 4 challenges poll mine()-fail wiped MY list + record.
// 5 withdraw SOON aria-label said "deposits are off".
// Run: node src/game3d/ui/tests/Step457DTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadFoundingInterest, passportStamps,
    FOUNDING_STORAGE_KEY } from "../MarketingViews.js";
import FriendsView from "../FriendsView.js";
import ChallengesBoard from "../ChallengesBoard.js";
import { ProtoMatchmaking } from "../ProtoVenues.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const store = (rec) => ({
    getItem: (k) => k === FOUNDING_STORAGE_KEY
        ? JSON.stringify(rec) : null
});

// 1 stored founding interest must pass form checks
check("1 valid stored interest loads",
    loadFoundingInterest(store(
        { country: "Bangladesh", displayName: "Rafi" }))
        ?.country === "Bangladesh");
check("2 garbage country does not load / earn stamp",
    loadFoundingInterest(store({ country: "x" })) === null &&
    loadFoundingInterest(store(
        { country: "Bangladesh123" })) === null &&
    passportStamps({}, loadFoundingInterest(
        store({ country: "x" })))
        .find((s) => s.id === "founding-interest")
        .earned === false);
check("3 new player stamps all locked (no fake stamps)",
    passportStamps({}, null).every((s) => !s.earned));
check("4 founding copy: no queue, interest-only, no income",
    (() => { const m = read("src/game3d/ui/MarketingViews.js");
        return m.includes("does not hold a place in line") &&
            !m.includes("planned for the first") &&
            m.includes("None - not an investment") &&
            m.includes('"Interest only"'); })());
check("5 UID copy never claims Copied without clipboard",
    (() => { const m = read("src/game3d/ui/MarketingViews.js");
        const c = read("src/game3d/ui/ChatDrawer.js");
        const p = read("src/game3d/ui/ProtoPopupScreens.js");
        return m.includes('typeof clip.writeText !==') &&
            c.includes('typeof clip.writeText !== "function"') &&
            !c.includes("navigator?.clipboard?.writeText") &&
            p.includes("this.toast(`UID ${uid}`)"); })());

// 2 friends search race + old-UID wording
{
    const slow = new Promise((r) => setTimeout(
        () => r({ ok: true, players: [{ username: "Old" }] }), 30));
    const view = new FriendsView({ document: null,
        friendsClient: { search: (q) => q === "A1B2C3D4"
            ? slow
            : Promise.resolve({ ok: true, players: [] }) } });
    const statuses = [];
    view._status = (t) => statuses.push(t);
    view._renderResults = () => {};
    const first = view.search("a1b2c3d4");
    await view.search("b7c8 d9e0");
    await first;
    check("6 stale search cannot overwrite newer results",
        Array.isArray(view.results) &&
        view.results.length === 0 &&
        statuses.at(-1) === "No player has UID B7C8D9E0.",
        statuses.join(" | "));
    await view.search(
        "a3f90c1b-1111-2222-3333-444455556666");
    check("7 old full UID lookup accepted, not echoed as UID",
        statuses.at(-1) === "No player has that old UID.",
        statuses.at(-1));
}

// 3 venue counts
{
    const mm = new ProtoMatchmaking({ document: null });
    mm.setActivity(-5);
    check("8 negative playing count dashes, never -5",
        mm.playing === null);
    mm.setActivity(7);
    check("9 real playing count kept", mm.playing === 7);
    const lobby = read("src/game3d/ui/LobbyView.js");
    check("10 lobby activity counts sanitized int>=0",
        lobby.includes("Number.isInteger(v) && v >= 0") &&
        lobby.includes("result.online >= 0"));
}

// 4 challenges mine-fail keeps last mine side
{
    let mineOk = true;
    const board = new ChallengesBoard({ document: null,
        challengeClient: {
            list: async () => ({ ok: true, challenges: [] }),
            mine: async () => mineOk
                ? { ok: true,
                    challenges: [{ id: "mine-1" }],
                    stats: { played: 3 } }
                : { ok: false, reason: "REQUEST_FAILED" }
        } });
    board._render = () => {};
    board._renderPreserving = () => {};
    await board.refresh();
    mineOk = false;
    await board.refresh({ quiet: true });
    check("11 mine-read failure keeps MY list + record",
        board.mine.length === 1 &&
        board.mine[0].id === "mine-1" &&
        board.mineStats?.played === 3,
        JSON.stringify([board.mine, board.mineStats]));
}

// 5 wallet SOON labels + playflow/logo pins unchanged
check("12 withdraw SOON aria says withdrawals off",
    read("src/game3d/ui/WalletPanel.js")
        .includes('"withdrawals are off"'));
check("13 logo Home + Play home-first rule intact",
    (() => { const n = read("src/game3d/ui/PageNav.js");
        return n.includes('logoNavDecision') &&
            n.includes('if (view !== "LOBBY" || popupOpen) ' +
                'return "home"'); })());
check("14 deposit SOON design-only, no client while off",
    read("src/game3d/ui/WalletPanel.js")
        .includes("client: designOnly ? null : this.client"));

console.log(`\nStep457D: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
