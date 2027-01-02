// Step455B cycle23 batch B pin (Sir refresh OFF): Practice
// level select and New-challenge option selects (who /
// friend / tier / type) paint in place - same layer, same
// button nodes, no refresh() rebuild/flash. Knockout direct
// 4/8/16 + challenge side retained (454F), money OFF.
// Run: node src/game3d/ui/tests/Step455BTest.js
import { readFileSync } from "node:fs";
import LobbyView from "../LobbyView.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 10));

const creates = [], practiceStarts = [];
const lobby = new LobbyView({
    authClient: { userId: "u-455b", logout() {} },
    document: makeDocument(),
    onNavigate: () => {},
    onPlay: () => {},
    protoClients: {
        tournament: { async list() { return { ok: true,
            tournaments: [] }; } },
        challenge: {
            async list() { return { ok: true, challenges: [] }; },
            async create(p) { creates.push(p);
                return { ok: false, reason: "MONEY_OFF" }; }
        },
        friends: { async getFriends() { return { ok: true, friends: [
            { id: "f1", username: "Rafi_88", online: true },
            { id: "f2", username: "Mina", online: false }] }; } }
    }
});
lobby.setMoneyRails({ depositsEnabled: false,
    payoutsEnabled: false, demoTopupEnabled: true });
lobby.setPlayEnabled(true);
lobby.onPractice = (level) => practiceStarts.push(level);
await lobby.protoPopups.preload();
const refs = lobby._protoHome.refs;
const stack = () => lobby.protoPopups.stack.map((e) => e.id).join();
const btn = (label) => {
    let found = null;
    walk(lobby.protoPopups.element, (n) => {
        if (n.tagName === "BUTTON" &&
                allText(n).replace(/\s+/g, " ").trim()
                    .startsWith(label)) found = n;
    });
    return found;
};

// 1. Knockout direct retained.
refs.knockoutsTile.click(); await tick();
check("KNOCKOUTS direct to Choose 4, no intermediate",
    stack() === "play-setup" &&
    lobby.currentMode().size === 4, stack());
lobby.protoPopups.closeAll();

// 2. Practice level select in place + Start uses it.
lobby.openPracticePopup(); await tick();
{
    const layer = lobby.protoPopups.top().layer;
    const hard = btn("Hard"), easy = btn("Easy");
    check("practice shows Easy/Medium/Hard, no Pro/MODEL",
        Boolean(hard && easy && btn("Medium")) &&
        !/Pro\b|MODEL/.test(allText(layer)),
        allText(layer).slice(0, 200));
    hard.click(); await tick();
    check("Hard select: same layer + same node, selected",
        lobby.protoPopups.top().layer === layer &&
        btn("Hard") === hard &&
        String(hard.className).includes("me") &&
        hard.getAttribute?.("aria-pressed") === "true",
        `${hard.className}`);
    easy.click(); await tick();
    check("Easy select paints back in place",
        lobby.protoPopups.top().layer === layer &&
        String(easy.className).includes("me") &&
        !String(hard.className).includes("me"));
    hard.click(); await tick();
    btn("Start practice").click(); await tick();
    check("Start practice starts Hard (current level)",
        practiceStarts.join() === "MODEL_HARD",
        practiceStarts.join());
}

// 3. New challenge selects in place.
refs.challengeTile.click(); await tick(); await tick();
{
    const layer = lobby.protoPopups.top().layer;
    const king = btn("King of the Table");
    const anyone = btn("Anyone");
    const friend = btn("A friend");
    check("challenge-create open, all types",
        stack() === "challenge-create" && Boolean(king),
        stack());
    king.click(); await tick();
    let text = allText(layer);
    check("King select: same layer/node, tier bumps off FREE",
        lobby.protoPopups.top().layer === layer &&
        btn("King of the Table") === king &&
        text.includes("SEND · HOLD 1 USDT") &&
        text.includes("Winner gets"),
        text.slice(-300));
    anyone.click(); await tick();
    text = allText(layer);
    check("Anyone select in place, friend picker hidden",
        lobby.protoPopups.top().layer === layer &&
        btn("Anyone") === anyone);
    friend.click(); await tick();
    const rafi = btn("Rafi_88");
    check("A friend back in place, picker returns",
        lobby.protoPopups.top().layer === layer &&
        Boolean(rafi));
    rafi.click(); await tick();
    text = allText(layer);
    check("friend select in place, SEND enabled",
        lobby.protoPopups.top().layer === layer &&
        btn("Rafi_88") === rafi &&
        !text.includes("Pick a friend above"),
        text.slice(-300));
    btn("SEND · HOLD 1 USDT").click();
    await tick(); await tick();
    // 2 Jan 2027: the server holds a seat for a friend only in a
    // duel (PRIVATE_CATEGORY), so picking "A friend" goes back to
    // one. King and brackets go to anyone.
    check("send posts a 1 USDT duel at London to the picked friend",
        creates.length === 1 &&
        creates[0].category === "DUEL" &&
        creates[0].entryFeeUnits === 1_000_000 &&
        creates[0].venueId === "london" &&
        creates[0].invitedUserId === "f1",
        JSON.stringify(creates));
}
lobby.protoPopups.closeAll();
refs.challengeTile.click(); await tick(); await tick();
{
    btn("King of the Table").click(); await tick();
    btn("SEND · HOLD 1 USDT").click();
    await tick(); await tick();
    check("send posts KING to anyone, never to one friend",
        creates.length === 2 &&
        creates[1].category === "KING" &&
        creates[1].entryFeeUnits === 1_000_000 &&
        creates[1].invitedUserId === null,
        JSON.stringify(creates));
}
lobby.protoPopups.closeAll();

// 4. Source pin: no refresh in the two select paths.
{
    const screens = read("../ProtoPopupScreens.js");
    const practice = screens.slice(
        screens.indexOf("_scr_practice(entry)"),
        screens.indexOf("// ---------- A16 season-pop"));
    check("practice select source has no refresh()",
        !practice.includes("this.refresh()"));
    const create = read("../NewChallengePage.js");
    const selects = create.replace(
        /const runSearch = [\s\S]*?\n    \};/, "");
    check("challenge select source refresh only in search",
        (selects.match(/popups\.refresh\(\)/g) || []).length <= 1,
        String((selects.match(/popups\.refresh\(\)/g) || []).length));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
