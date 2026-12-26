// THE DAILY STREAK (2026-12-08): the lobby's "DAY 3" chip, and the
// earned cues in the shop. The server counts; the client asks once
// a day and draws the answer.

import { readFileSync } from "node:fs";
import StreakChip, { streakWords, utcDayKey, STREAK_LOOK_MS } from "../StreakChip.js";
import CueShop, { earnedOf, earnedLabel, earnedHow } from "../CueShop.js";
import LobbyView from "../LobbyView.js";
import { makeDocument, allText, findByClass } from "./ProgressionUiTestSupport.js";
import { CUE_PALETTES, CUE_STYLES } from "../cuePalettes.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const chipSrc = read("../StreakChip.js");
const main = read("../../main3d.js");
const serverCatalog = read("../../../../server/config/cueSkins.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

const answer = (streak, over = {}) => ({ ok: true, streak, best: streak, day: "2026-12-08",
    next: streak < 7 ? { skinId: "streak-7", name: "Seven Day", days: 7, daysLeft: 7 - streak }
        : streak < 30 ? { skinId: "streak-30", name: "Thirty Day", days: 30, daysLeft: 30 - streak } : null,
    granted: [], ...over });

console.log("A. the words");
check("A1 day three, four to go", (() => { const w = streakWords(answer(3)); return w.day === "DAY 3" && w.note === "4 more days in a row for the Seven Day cue" && w.earned === null; })());
check("A2 one day to go is singular", streakWords(answer(6)).note === "1 more day in a row for the Seven Day cue");
check("A3 the day a cue is earned says so, once, and where it is", streakWords(answer(7, { granted: [{ skinId: "streak-7", name: "Seven Day" }] })).earned === "You earned the Seven Day cue. It's in your profile, under CUES.");
check("A4 past thirty there is nothing left to earn", streakWords(answer(31)).note === "Every streak cue earned");
check("A5 a failed or odd answer shows nothing", streakWords(null) === null && streakWords({ ok: false }) === null && streakWords({ ok: true, streak: 0 }) === null && streakWords({ ok: true, streak: "7" }) === null);
check("A6 nothing in the words asks the player to play or pay", !/play|match|deposit|USDT|entry/i.test(JSON.stringify([streakWords(answer(1)), streakWords(answer(7, { granted: [{ name: "Seven Day" }] })), streakWords(answer(31))])));

console.log("B. asking once a day");
{
    let now = Date.UTC(2026, 11, 8, 10, 0, 0);
    let lobby = true;
    const auth = { userId: "u1" };
    const shown = [];
    let calls = 0, next = answer(3);
    const chip = new StreakChip({ client: { checkIn: async () => { calls += 1; return next; } }, auth,
        isLobbyOnScreen: () => lobby, show: (w) => shown.push(w), now: () => now, ticker: { every: () => () => {} } });

    lobby = false;
    await chip.look();
    check("B1 nothing is asked while the lobby is not on screen", calls === 0);
    lobby = true;
    await chip.look();
    check("B2 with the lobby up it asks once and shows the answer", calls === 1 && shown.length === 1 && shown[0].day === "DAY 3");
    await chip.look(); await chip.look();
    check("B3 and not again the same day", calls === 1);
    now += 15 * 3_600_000;                       // past midnight UTC
    next = answer(4);
    await chip.look();
    check("B4 a new UTC day asks again", calls === 2 && shown[shown.length - 1].day === "DAY 4");
    auth.userId = "u2";
    next = answer(1);
    await chip.look();
    check("B5 a different player is asked for themselves", calls === 3 && shown[shown.length - 1].day === "DAY 1");
    auth.userId = null;
    await chip.look();
    check("B6 signing out clears the chip", shown[shown.length - 1] === null && calls === 3);
    auth.userId = "u3";
    next = { ok: false, reason: "NETWORK" };
    await chip.look();
    check("B7 a failed request shows nothing", shown[shown.length - 1] === null);
    next = answer(2);
    await chip.look();
    check("B8 and is tried again on the next look", calls === 5 && shown[shown.length - 1].day === "DAY 2");
    const thrower = new StreakChip({ client: { checkIn: async () => { throw new Error("x"); } }, auth: { userId: "u" }, isLobbyOnScreen: () => true, show: (w) => shown.push(w), ticker: { every: () => () => {} } });
    check("B9 a throwing client cannot break the lobby", (await thrower.look()) === false);
    check("B10 the client is sent nothing: no day, no count", /this\.client\.checkIn\(\)/.test(chipSrc) && !/checkIn\([^)]/.test(chipSrc));
    check("B11 it looks every twenty seconds through the UI ticker, not a timer of its own", STREAK_LOOK_MS === 20_000 && !/setInterval|setTimeout/.test(chipSrc));
    check("B12 the day key is UTC", utcDayKey(Date.UTC(2026, 11, 8, 23, 59, 59)) === "2026-12-08");
    check("B13 main3d starts it against the lobby", /new StreakChip\(\{\s*client: LeagueClient,/.test(main) && /show: \(words\) => lobbyView\.setStreak\(words\)/.test(main));
}

console.log("C. the chip in the lobby");
{
    const lobby = new LobbyView({ document: makeDocument() });
    check("C1 empty until the server has answered", lobby.streakEl && lobby.streakEl.children.length === 0);
    lobby.setStreak(streakWords(answer(3)));
    check("C2 then the day and the next cue", allText(lobby.streakEl).includes("DAY 3") && allText(lobby.streakEl).includes("Seven Day cue"));
    lobby.setStreak(null);
    check("C3 and cleared for null", lobby.streakEl.children.length === 0);
    lobby.setStreak({ day: "<b>x</b>", note: "n" });
    check("C4 written as text, never as markup", lobby.streakEl.children[0].textContent === "<b>x</b>");
}

console.log("D. earned cues in the shop");
{
    check("D1 the server's shape is read strictly", JSON.stringify(earnedOf({ by: "STREAK", needs: 7 })) === '{"by":"STREAK","needs":7}' &&
        earnedOf({ by: "GIFT", needs: 7 }) === null && earnedOf({ by: "STREAK", needs: "7" }) === null && earnedOf(null) === null);
    check("D2 labels", earnedLabel({ by: "STREAK", needs: 30 }) === "30-day streak" && earnedLabel({ by: "LEAGUE", needs: 3 }) === "League top 3");
    check("D3 the HOW sentence says it cannot be bought", /can't be bought/.test(earnedHow({ by: "STREAK", needs: 7 })) && /can't be bought/.test(earnedHow({ by: "LEAGUE", needs: 3 })));

    const calls = [];
    const skins = [
        { id: "classic", name: "Arena Classic", priceUnits: 0, owned: true, equipped: true },
        { id: "neon", name: "Neon Pulse", priceUnits: 3_000_000, owned: false, equipped: false },
        { id: "streak-7", name: "Seven Day", priceUnits: 0, owned: true, equipped: false, earned: { by: "STREAK", needs: 7 } },
        { id: "streak-30", name: "Thirty Day", priceUnits: 0, owned: false, equipped: false, earned: { by: "STREAK", needs: 30 } },
        { id: "league-medal", name: "League Medal", priceUnits: 0, owned: false, equipped: false, earned: { by: "LEAGUE", needs: 3 } }
    ];
    const client = { list: async () => ({ ok: true, equipped: "classic", skins }),
        purchase: async (id) => { calls.push(["buy", id]); return { ok: true }; },
        equip: async (id) => { calls.push(["use", id]); return { ok: true, equipped: id }; } };
    const shop = new CueShop({ document: makeDocument(), cuesClient: client, client });
    await shop.refresh();
    const text = allText(shop.element);
    // RE-BASELINED Step357b: owned earned cue reads Owned
    // under EARNED, NEVER SOLD - never Free, no price.
    check("D4 an earned cue the player has says Owned, never Free", text.includes("EARNED, NEVER SOLD") && text.includes("Seven Day") && text.includes("Owned") && !/\bFree\b/.test(text) && shop.skins.find((s) => s.id === "streak-7").earned.needs === 7);
    check("D5 one they have not says how it is earned, and shows no price", text.includes("30-day streak") && text.includes("League top 3") && !/0 USDT/.test(text));
    // RE-BASELINED Step387 (run152, Step385D money OFF):
    // buyable cue is BUY \u00b7 SOON disabled (no price pill),
    // earned cues carry HOW only and HOW still says how.
    // Step421D1+422 cue preview: the SOON pill is an enabled
    // preview door (price \u00b7 SOON) to the BUY THIS CUE?
    // sheet whose confirm stays disabled SOON; HOW unchanged.
    check("D6 its button is HOW, not a price", shop.buttons["streak-30"] && shop.buttons["streak-30"].textContent === "HOW" && shop.buttons["streak-30"].disabled !== true && shop.buttons["league-medal"].textContent === "HOW" && /SOON$/.test(shop.buttons.neon.textContent) && shop.buttons.neon.disabled !== true && shop.buttons.neon.getAttribute("data-soon-preview") === "true");
    await shop.press("neon");
    await shop.press("neon");
    check("D6b pressing BUY SOON twice buys nothing", calls.length === 0 && shop.previewSkin && shop.previewSkin.id === "neon" && shop.cueBuyButton && shop.cueBuyButton.disabled === true && /not open yet/.test(allText(shop.element)));
    await shop.press("streak-30");
    await shop.press("streak-30");
    check("D7 tapping HOW, even twice, buys nothing and says how", calls.length === 0 && /Come in 30 days in a row/.test(shop.message));
    await shop.press("league-medal");
    check("D8 the league cue says how too", calls.length === 0 && /league's top 3/.test(shop.message));
    await shop.press("streak-7");
    check("D9 an earned cue the player has can be put on", calls.length === 1 && calls[0][0] === "use" && calls[0][1] === "streak-7");
}

console.log("E. the catalog and the drawings agree");
{
    const ids = [...serverCatalog.matchAll(/Object\.freeze\(\{ id: "([a-z0-9-]+)"/g)].map((m) => m[1]).sort();
    check("E1 every cue the server lists has a palette and a style, and no drawing is unlisted",
        JSON.stringify(ids) === JSON.stringify(Object.keys(CUE_PALETTES).sort()) &&
        JSON.stringify(ids) === JSON.stringify(Object.keys(CUE_STYLES).sort()), ids.join());
    check("E2 nine cues: six in the shop, three earned", ids.length === 9 && (serverCatalog.match(/earnedBy: "/g) || []).length === 3);
    const base = Object.keys(CUE_PALETTES.classic).sort().join();
    check("E3 the earned palettes have every part the painter reads", ["streak-7", "streak-30", "league-medal"].every((id) => Object.keys(CUE_PALETTES[id]).sort().join() === base));
    const look = (id) => [CUE_PALETTES[id].forearm, CUE_PALETTES[id].wrap, CUE_PALETTES[id].pointMid].join();
    check("E4 and each looks different from every other cue", new Set(Object.keys(CUE_PALETTES).map(look)).size === 9);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
