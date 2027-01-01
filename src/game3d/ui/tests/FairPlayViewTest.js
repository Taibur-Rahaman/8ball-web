// FAIR PLAY (2026-12-08): the page says what the server does, so
// every figure and every claim on it is held against the file that
// makes it true. If one of those files changes, this fails and the
// page is rewritten - it must never drift into a slogan.

import { readFileSync } from "node:fs";
import FairPlayView, { fairPlaySections, FAIR_FACTS } from "../FairPlayView.js";
import {
    PLATFORM_FEE_BPS, STAKE_TIERS, winnerPrizeUnits, platformFeePercentText, modeWinnerMultiple
} from "../../../match/StakeConfig.js";
import { formatUsdt } from "../../../shared/money.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const root = "../../../../";
const shotClock = read(root + "server/net/ShotClock.js");
const grace = read(root + "server/net/PlayerDisconnectGrace.js");
const matchmaking = read(root + "server/services/MatchmakingService.js");
const settlement = read(root + "server/services/MatchSettlementService.js");
const platformConfig = read(root + "server/services/PlatformConfigService.js");
const server = read(root + "server/server.js");
const matchService = read(root + "server/services/MatchService.js");
const lobby = read("../LobbyView.js");
const main = read("../../main3d.js");
const venues = read("../ProtoVenues.js");
const shell = read("../AppShell.js");
const houseBots = read(root + "server/bots/houseBots.js");
const practice = [read("../MissingPages223Lazy.js"), read("../ProtoPopupScreens.js")]
    .map((file) => file.replace(/" \+\s*"/g, ""));
const page = read("../FairPlayView.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

const sections = fairPlaySections();
const by = Object.fromEntries(sections.map((s) => [s.id, s]));
const all = sections.map((s) => `${s.title} ${s.text}`).join(" ");

console.log("A. the figures are the server's");
check("A1 30 seconds a shot", FAIR_FACTS.shotSeconds * 1000 === Number(/export const SHOT_CLOCK_MS = ([\d_]+);/.exec(shotClock)[1].replace(/_/g, "")));
check("A2 three timeouts lose", FAIR_FACTS.timeoutsToLose === Number(/export const TIMEOUTS_TO_LOSE = (\d+);/.exec(shotClock)[1]));
check("A3 120 seconds to come back", FAIR_FACTS.reconnectSeconds * 1000 === Number(/export const PLAYING_DISCONNECT_GRACE_MS = ([\d_]+);/.exec(grace)[1].replace(/_/g, "")));
const wait = (name) => Number(new RegExp(`export const ${name} = ([\\d_]+);`).exec(houseBots)[1].replace(/_/g, ""));
check("A3b how long a match waits for a player before a house computer may sit down",
    FAIR_FACTS.houseWaitSeconds * 1000 === wait("HOUSE_BOT_FILL_WAIT_MS") &&
    FAIR_FACTS.houseWaitSeconds * 1000 === wait("HOUSE_BOT_TOURNAMENT_FILL_WAIT_MS") &&
    by.people.text.includes(`within ${FAIR_FACTS.houseWaitSeconds} seconds`), by.people.text);
check("A3c the Practice page says the same, in both of its versions", practice.every((file) =>
    file.includes(`In money matches, a house computer can play if nobody joins within ${FAIR_FACTS.houseWaitSeconds} seconds.`)));
check("A3d while the server can seat it, no page says it never plays there",
    /waitMs: HOUSE_BOT_FILL_WAIT_MS/.test(server) &&
    ![all, ...practice].some((text) => /never (plays|seats)|real players only/i.test(text)));
check("A4 the fee words come from the fee constant", platformFeePercentText() === `${PLATFORM_FEE_BPS / 100}%` && by.fee.title.includes(platformFeePercentText()));
// RE-BASELINED 2026-12-14 (platform config, decision #6): the
// fee is admin-changeable, so settlement no longer reads the
// constant directly - it reads the configured value inside
// its transaction, and the config default IS the same
// constant. Both halves are asserted, which is stronger than
// the old single regex.
check("A5 the server settles at the configured fee, defaulting to the same constant",
    /readPlatformFeeBps\(client\)/.test(settlement) &&
    /PLATFORM_FEE_BPS/.test(platformConfig) &&
    /platformFeeBps: PLATFORM_FEE_BPS/.test(platformConfig));
check("A6 the worked example is the first venue's real prize",
    by.fee.sum[2].value === formatUsdt(winnerPrizeUnits(STAKE_TIERS[0]), { group: true, fixed2: true }));
check("A7 the example adds up: pot less fee is the prize", (() => {
    const n = (t) => Number(t.replace(/[^\d.]/g, ""));
    return Math.abs(n(by.fee.sum[0].value) - n(by.fee.sum[1].value) - n(by.fee.sum[2].value)) < 1e-9;
})());

console.log("B. the claims are true of the code");
check("B1 matchmaking seats the longest-waiting player", /ORDER BY m\.created_at ASC/.test(matchmaking));
check("B2 matchmaking never reads a rating", !/rating/i.test(matchmaking));
check("B3 the server validates and simulates the shot itself", /game\.validateShot\(socket\.data\.userId/.test(server) && /ServerPoolSimulation/.test(server));
check("B4 the time-out is a foul with ball in hand (the clock's own words)", /running out of time is a foul: the opponent gets ball in\s*\n?\/\/\s*hand/.test(shotClock));
check("B5 nothing on the page promises a bonus or a profit", !/\b(bonus cash|guarantee|profit|risk-free)\b/i.test(all));
check("B6 no player count, no invented statistic", !/\d[\d,]*\+? (players|users|matches)/i.test(all));

console.log("C. the page itself");
check("C1 nine short sections", sections.length === 9 && sections.every((s) => s.text.length < 420));
check("C2 text is written with textContent, never as markup", !/innerHTML/.test(page));
check("C3 it cannot reach the wallet or the network", !/fetch\(|WalletClient|socket|localStorage/.test(page));
{
    const made = [];
    const el = (tag) => ({ tag, className: "", children: [], attrs: {}, listeners: {}, textContent: "",
        setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); },
        addEventListener(t, f) { this.listeners[t] = f; }, focus() { this.focused = true; } });
    const doc = { head: el("head"), body: el("body"), activeElement: null, listeners: {},
        getElementById: () => null, createElement: (t) => { const e = el(t); made.push(e); return e; },
        addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; } };
    const view = new FairPlayView({ doc });
    check("C4 nothing is built until it is opened", made.length === 0);
    view.open();
    check("C5 open shows a dialog", view.isOpen && view.element.className.includes("p3d-fair--open") && view.element.attrs.role === "dialog");
    check("C6 one item per section", made.filter((e) => e.className === "p3d-fair__item").length === sections.length);
    doc.listeners.keydown({ key: "Escape" });
    check("C7 Escape closes it", !view.isOpen && view.element.className === "p3d-fair");
    view.open(); view.element.listeners.click({ target: view.element });
    check("C8 a tap on the surround closes it; the key listener is gone", !view.isOpen && !doc.listeners.keydown);
    view.open(); view.closeButton.listeners.click();
    check("C9 the close button closes it", !view.isOpen);
}

console.log("D. the fee is said where the prize is");
check("D1 every mode card says the fee", /`of your entry · after \$\{platformFeePercentText\(\)\} fee`/.test(lobby));
check("D2 every venue card's prize label says the fee", /`WINNER GETS · AFTER \$\{platformFeePercentText\(\)\} FEE`/.test(lobby));
// RE-BASELINED Step357b: strip labels are ENTRY/POT/
// WINNER GETS, prize still modePrizeUnits after the fee.
check("D3 the searching card names the prize after the fee", /col\("WINNER GETS"/.test(venues) && /col\("ENTRY"/.test(venues) && /col\("POT"/.test(venues) && /modePrizeUnits\(tier\.entryFeeUnits, n\)/.test(venues) && /after the \$\{platformFeePercentText\(\)\} fee/.test(venues));
check("D4 1.8x is still what a 2-player pot leaves", modeWinnerMultiple(2) === "1.8×");
check("D5 the lobby has the FAIR PLAY link and main3d opens the page", /"p3d-lobby__fair", "FAIR PLAY ›"/.test(lobby) && /onFairPlay: \(\) => \{ fairPlay\.open\(\); \}/.test(main));

console.log("E. the opponent's rating, before the first shot");
check("E1 the seat query reads the rating", /SELECT mp\.\*, u\.username, u\.avatar, u\.rating/.test(matchService));
check("E2 matchmaking:update carries it as a whole number or nothing", /rating: Number\.isInteger\(p\.rating\)\s*\? p\.rating\s*: null/.test(server));
check("E3 paidGame:started carries it too", /rating: Number\.isInteger\(player\.rating\)\s*\? player\.rating\s*: null/.test(server));
check("E4 the shell hands both ratings to the card", /Number\.isInteger\(other\.rating\) \? other\.rating : null/.test(shell));
check("E5 the card says how the pair was made", /Seated in the order players arrive at this/.test(venues) && /venue\. Rating plays no part\./.test(venues));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
