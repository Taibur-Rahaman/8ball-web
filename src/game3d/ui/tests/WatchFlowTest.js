// WATCHING A FRIEND'S MATCH (2026-12-08), on the client: the WATCH
// button, the words on the table, and the way in and out. The
// server decides who may watch; a real three-party run (two players
// on sockets, a watcher in a browser) was done by hand when this was
// built. This suite pins what that run depended on.

import { readFileSync } from "node:fs";
import FriendsView from "../FriendsView.js";
import { EXIT_COPY } from "../GameplayHUD.js";
import { makeDocument, allText, findByClass } from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../../main3d.js");
const hud = read("../GameplayHUD.js");
const scene = read("../../gameplay/GameplayScene.js");
const theme = read("../arenaTheme.js");
const serverRules = read("../../../../server/net/spectate.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

const friend = (id, username, over = {}) => ({ id, username, avatar: null, rating: 1210, level: 4, rank: null, online: true, playing: false, ...over });

async function friendsPage(friends, onWatch) {
    const view = new FriendsView({
        document: makeDocument(),
        friendsClient: { getFriends: async () => ({ ok: true, friends, incoming: [], outgoing: [], online: 1 }), facebookStatus: async () => ({ ok: true, enabled: false }) },
        ...(onWatch === undefined ? {} : { onWatch })
    });
    await view.refresh();
    return view;
}
const buttons = (view, label) => {
    const found = [];
    const walk = (n) => { if (!n) return; if (n.tagName === "BUTTON" && n.textContent === label) found.push(n); for (const c of n.children || []) walk(c); };
    walk(view.element);
    return found;
};

console.log("A. the WATCH button");
{
    const taps = [];
    const view = await friendsPage([friend("a", "Rafi_88", { playing: true }), friend("b", "Nadia_K")], (f) => taps.push(f.id));
    const text = allText(view.element);
    check("A1 a friend at a live table says PLAYING NOW", text.includes("PLAYING NOW · 1,210"));
    check("A2 and only that friend has WATCH", buttons(view, "WATCH").length === 1 && text.includes("ONLINE · 1,210"));
    buttons(view, "WATCH")[0].click();
    check("A3 a tap hands the friend on", taps.join() === "a");
    check("A4 REMOVE is still there beside it", buttons(view, "REMOVE").length === 2);
    const plain = await friendsPage([friend("a", "Rafi_88", { playing: true })]);
    check("A5 with nothing to hand the tap to, no button is drawn", buttons(plain, "WATCH").length === 0);
    const odd = await friendsPage([friend("a", "Rafi_88", { playing: "yes" })], () => {});
    check("A6 only the server's true counts as playing", buttons(odd, "WATCH").length === 0);
}

console.log("B. the table, for a watcher");
check("B1 the exit sheet talks about watching, and promises nothing is forfeited", EXIT_COPY.watch.title === "STOP WATCHING?" && EXIT_COPY.watch.go === "STOP WATCHING" && !/forfeit|pot|settled/i.test(EXIT_COPY.watch.body));
check("B2 a real match's exit sheet still says what leaving costs", /forfeits the match/.test(EXIT_COPY.match.body) && EXIT_COPY.match.go === "EXIT & FORFEIT");
check("B3 watch mode swaps the sheet's words and drops the danger colour", /const copy = this\._watching \? EXIT_COPY\.watch : EXIT_COPY\.match;/.test(hud) && /toggle\("p3d-btn--danger", !this\._watching\)/.test(hud));
check("B4 a watcher is never shown a stake to lose", /if \(stakeText !== null && !this\._watching\)/.test(hud));
check("B5 a friend's turn is SHOOTING, never YOUR SHOT: a watcher is in neither seat", (hud.match(/const mine = this\._watching\s*\? false/g) || []).length === 2);
check("B6 ball in hand says whose it is to place, not that the watcher cannot", /if \(this\._watching\) \{\s*hint = "The shooter places the cue ball";\s*bad = false;/.test(hud));
check("B7 power, spin and fine aim are put away, their labels too", /#app\.p3d-watching \.p3d-english,\s*#app\.p3d-watching \.p3d-power,\s*#app\.p3d-watching \.p3d-power__label,\s*#app\.p3d-watching \.p3d-fineaim \{ visibility: hidden; \}/.test(theme));

console.log("C. in");
{
    const req = main.slice(main.indexOf("function requestWatch(friend) {"), main.indexOf("function beginWatching(payload) {"));
    const begin = main.slice(main.indexOf("function beginWatching(payload) {"), main.indexOf("function stopWatching("));
    check("C1 a tap only asks: nothing changes until the server answers", /network\.socket\.emit\("spectate:join", \{ userId: friend\.id \}\);/.test(req) && !/initializeNetwork|viewState\.show/.test(req));
    check("C2 no request while already watching or with a match of my own on the table", /watching \|\| !gameplay \|\| gameplay\.isNetworkMatch/.test(req));
    check("C3 the answers are listened for before the question is sent", req.indexOf("bindTerminalReturn();") > 0 && req.indexOf("bindTerminalReturn();") < req.indexOf('emit("spectate:join"'));
    check("C4 the table opens with my own id, which is in neither seat", /gameplay\.initializeNetwork\(\s*payload\.matchId,\s*AuthClient\.userId\s*\)/.test(begin));
    check("C5 a practice game is put away first", begin.indexOf("practice.stop();") > 0 && begin.indexOf("practice.stop();") < begin.indexOf("initializeNetwork"));
    check("C6 admitted but unable to show it: the place is given back", (begin.match(/emit\("spectate:leave"\)/g) || []).length === 2);
    check("C7 quick chat stays off: a watcher says nothing", /emoteBar\.setActive\(false\);/.test(begin));
    check("C8 EXIT leaves the watching and sends no forfeit", /gameplay\.onExitRequested = \(\) => stopWatching\(""\);/.test(begin) && !/sendForfeit|pool:forfeit/.test(begin));
    check("C9 the scene's own leave is the finished-match teardown and nothing more", /leaveWatchedMatch\(\) \{\s*if \(!this\.isNetworkMatch\) \{\s*return false;\s*\}\s*this\._endPaidMatch\(\);\s*return true;/.test(scene));
}

console.log("D. out");
{
    const stop = main.slice(main.indexOf("function stopWatching("), main.indexOf("function startNetworkMatch() {"));
    const start = main.slice(main.indexOf("function startNetworkMatch() {"), main.indexOf("refreshEquippedCue();", main.indexOf("function startNetworkMatch() {")));
    const over = main.slice(main.indexOf('network.socket.on("pool:gameOver"'), main.indexOf("if (tournamentOverlay) {", main.indexOf('network.socket.on("pool:gameOver"')));
    check("D1 leaving tells the server, puts the table away and goes to the friends list", /emit\("spectate:leave"\)/.test(stop) && /gameplay\.leaveWatchedMatch\(\);/.test(stop) && /viewState\.show\(VIEW\.FRIENDS\);/.test(stop));
    check("D2 a second call does nothing", /if \(!watching\) \{\s*return false;\s*\}\s*watching = null;/.test(stop));
    check("D3 a watched match that ends never reaches the result card", /if \(watching\) \{/.test(over) && over.indexOf("return;") > 0 && !/matchResultView/.test(over));
    check("D4 the line names the winner from the server's own roster", /const winner = matchUsername\(payload\.winnerId\);/.test(over) && /won the match you were watching\./.test(over));
    check("D5 only the match being watched ends the watching", /payload\.matchId === watching\.matchId/.test(over));
    check("D6 a cancelled match says so", /The match you were watching was cancelled\./.test(main));
    check("D7 my own match beats one I am watching: the watch is dropped first", /if \(watching\) \{/.test(start) && /stopWatching\("", \{ toFriends: false \}\);/.test(start));
    check("D8 and my match's id and roster, which the teardown clears, are put back", start.indexOf("const mine = network.matchId;") < start.indexOf("stopWatching(") && start.indexOf("network.matchId = mine;") > start.indexOf("stopWatching(") && /network\.matchPlayers = roster;/.test(start));
}

console.log("E. every refusal has words");
{
    const reasons = [...serverRules.matchAll(/^\s+([A-Z_]+): "\1",?$/gm)].map((m) => m[1]);
    const words = main.slice(main.indexOf("const WATCH_REFUSAL_WORDS = Object.freeze({"), main.indexOf("function setWatchingUi("));
    check("E1 the server has seven reasons", reasons.length === 7, reasons.join());
    check("E2 each one is said in plain words", reasons.every((r) => new RegExp(`${r}: "[^"]{10,}"`).test(words)), reasons.filter((r) => !new RegExp(`${r}: "`).test(words)).join());
    check("E3 an unknown reason falls back to a plain line, never a code", /WATCH_REFUSAL_WORDS\[payload && payload\.reason\] \|\|\s*WATCH_REFUSAL_WORDS\.UNAVAILABLE/.test(main));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
