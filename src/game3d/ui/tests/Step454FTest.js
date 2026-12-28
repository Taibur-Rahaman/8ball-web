// Step454F cycle22 batch F pin (Sir): Home KNOCKOUTS click
// goes DIRECTLY to Knockout Choose-a-table (4/8/16, no 2,
// rest same as 1v1) - no PLAY SPECIAL intermediate, and no
// challenge option in the Knockout flow. Challenge options
// live entirely on the Challenges side: CHALLENGE tile ->
// New challenge, CHALLENGES -> board. Money OFF.
// Run: node src/game3d/ui/tests/Step454FTest.js
import { readFileSync } from "node:fs";
import LobbyView from "../LobbyView.js";
import ChallengesBoard from "../ChallengesBoard.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 10));

const played = [], went = [];
let challengeListCalls = 0;
const lobby = new LobbyView({
    authClient: { userId: "u-454f", logout() {} },
    document: makeDocument(),
    onNavigate: (id) => went.push(id),
    onPlay: (fee, tier) => played.push([fee, tier.id]),
    onTournamentPlay: () => {},
    protoClients: {
        tournament: { async list() { return { ok: true,
            tournaments: [{ id: "t1", name: "London Knockout",
                capacity: 8, entryFeeUnits: 1_000_000,
                startsAt: Date.now() + 3600e3 }] }; } },
        challenge: { async list() { challengeListCalls++;
            return { ok: true, challenges: [] }; } },
        friends: { async list() { return { ok: true,
            friends: [] }; } }
    }
});
lobby.setMoneyRails({ depositsEnabled: false,
    payoutsEnabled: false, demoTopupEnabled: true });
lobby.setPlayEnabled(true);
await lobby.protoPopups.preload();
const refs = lobby._protoHome.refs;
const stack = () => lobby.protoPopups.stack.map((e) => e.id).join();

// 1. KNOCKOUTS tile: direct Choose, no intermediate.
refs.knockoutsTile.click();
await tick();
check("KNOCKOUTS click -> play-setup only, never special",
    stack() === "play-setup", stack());
check("knockout size defaults 4 (from 1v1), nothing queued",
    lobby.currentMode().size === 4 && played.length === 0,
    lobby.currentMode().id);
{
    const text = allText(lobby.protoPopups.element);
    // Seg labels paint via CSS ::after (4/8/16 PLAYERS,
    // first/2X button display:none in knockout flow -
    // venueSwipe Step446B); DOM carries 2X/4X/8X/16X and
    // data-format-size=4 selects the knockout top row.
    let players = null;
    walk(lobby.protoPopups.element, (n) => {
        if (String(n.className).includes("p3d-table-players"))
            players = n;
    });
    check("choose top is knockout flow (4/8/16, no 2)",
        players?.getAttribute?.("data-format-size") === "4" &&
        ["4X", "8X", "16X"].every((l) => text.includes(l)),
        `${players?.getAttribute?.("data-format-size")} ${text.slice(0, 200)}`);
    check("no challenge option in knockout choose",
        !/challenge/i.test(text), text.slice(0, 300));
}
lobby.protoPopups.closeAll();

// 1b. Re-click keeps chosen knockout size (8 stays 8).
lobby.openKnockouts();
{
    let seg8 = null;
    walk(lobby.protoPopups.element, (n) => {
        if (n.tagName === "BUTTON" &&
                allText(n).trim() === "8X") seg8 = n;
    });
    seg8?.click();
    await tick();
}
lobby.protoPopups.closeAll();
refs.knockoutsTile.click();
await tick();
check("KNOCKOUTS re-click keeps 8, still direct",
    stack() === "play-setup" &&
    lobby.currentMode().size === 8, stack());
lobby.protoPopups.closeAll();

// 2. PLAY SPECIAL hub (drawer door): knockouts only, no
// challenge card, and it never fetches challenges.
challengeListCalls = 0;
lobby.openPlaySpecial();
await tick(); await tick();
{
    const text = allText(lobby.protoPopups.element);
    check("special hub has Knockouts, no Challenges card",
        text.includes("Knockouts") &&
        !text.includes("Challenges") &&
        !text.includes("King of the Table"),
        text.slice(0, 300));
    check("special hub does not fetch challenge list",
        challengeListCalls === 0, String(challengeListCalls));
}
lobby.protoPopups.closeAll();

// 3. Challenges side retains every challenge option:
// CHALLENGE tile -> New challenge (all types).
refs.challengeTile.click();
await tick(); await tick();
{
    const text = allText(lobby.protoPopups.element);
    check("CHALLENGE tile -> New challenge, all types",
        stack() === "challenge-create" &&
        ["New challenge", "Duel", "Bracket 4", "Bracket 8",
            "King of the Table"]
            .every((l) => text.includes(l)),
        `${stack()} ${text.slice(0, 300)}`);
}
lobby.protoPopups.closeAll();

// 3b. CHALLENGES board: open/mine + create categories.
{
    const board = new ChallengesBoard({
        document: makeDocument(),
        challengeClient: {
            async list() { return { ok: true, challenges: [] }; },
            async mine() { return { ok: true, stats: null,
                challenges: [] }; }
        },
        onBack() {}
    });
    await board.refresh();
    const text = allText(board.element);
    check("board retains open/mine + all categories",
        ["Open", "Mine", "1v1 Duel", "Bracket Cup",
            "King of the Table", "Practice"]
            .every((l) => text.includes(l)),
        text.slice(0, 300));
}

// 4. Source pins: tile door + no challenge in special.
{
    const home = read("../HomeView.js");
    check("home tile navigates knockouts, not special",
        home.includes('nav("knockouts"), "knockouts"') &&
        !home.includes('"4, 8 or 16 players", open("special")'));
    const screens = read("../ProtoPopupScreens.js");
    const special = screens.slice(
        screens.indexOf("async _fetchSpecial()"),
        screens.indexOf("// ---------- A15 practice"));
    check("special screen source has no challenge option",
        !/challenge/i.test(
            special.replace(/Step454F[\s\S]*?no longer[^\n]*/g, "")
                .replace(/\/\/[^\n]*/g, "")),
        special.slice(0, 200));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
