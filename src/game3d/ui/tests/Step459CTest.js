// Step459C cycle27 batch C: Human Model caps +
// transitions (host checks removed with the AI host;
// reserved-username protection kept). Standing guards:
// Human Model disclosed computer, no 100% claim, push/pop
// exact reverse, reduced-motion instant. Money OFF.
// Run: node src/game3d/ui/tests/Step459CTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ViewState, { VIEW, transitionDirection }
    from "../ViewState.js";
import { pageKeyframes, canAnimate } from "../motion.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS, practiceLevel,
    computerName, practiceTag }
    from "../../practice/practiceLevels.js";
import { botMatchLevel, botMatchTag }
    from "../../bots/BotMatch.js";
import { createAdaptiveBot } from "../../bots/adaptiveBot.js";
import { botFillLevel, publicBotOpponent }
    from "../../../../server/bots/botMatchmaking.js";
import { isReservedUsername }
    from "../../../../shared/chat/reservedUsernames.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// 1 Human Model disclosed Practice vs computer only
check("1 picker + caption + seat disclose computer",
    PRACTICE_CAPTION === "Practice vs the computer" &&
    PRACTICE_LEVELS.map((l) => l.label).join() ===
        "Easy,Medium,Hard,Human Model" &&
    computerName() === "COMPUTER" &&
    practiceTag("PRO") === "PRACTICE · Human Model" &&
    practiceLevel("PRO").winTarget === null &&
    /never a human opponent/.test(
        practiceLevel("PRO").description) &&
    /never paid/.test(practiceLevel("PRO").description));
check("2 no 100%/unbeatable claim in practice copy",
    PRACTICE_LEVELS.every((l) =>
        !/100%|unbeatable|always wins/i.test(l.description)));

// 3 PRO capped out of named-opponent bot fills
check("3 bot fill level capped below Human Model",
    botMatchLevel("PRO") === "HARD" &&
    botMatchLevel("HARD") === "HARD" &&
    botMatchLevel("EASY") === "EASY" &&
    botFillLevel("PRO") === "HARD" &&
    botFillLevel("MEDIUM") === "MEDIUM" &&
    botMatchTag("PRO") === "Practice mode");
{
    const bot = publicBotOpponent({ level: "PRO" }, {
        botId: "b1", username: "Named_Bot",
        avatar: { style: "s", seed: 1 },
        profile: { bio: "", tier: "GOLD", rank: "R" },
        trophies: 0, wins: 0, losses: 0, matches: 0,
        persona: "STEADY"
    }, { aiLevel: "PRO" });
    check("4 public bot opponent never carries PRO",
        bot.aiLevel === "HARD");
}
{
    // Adaptive step-up: HARD start, strong player, cap HARD.
    const capped = createAdaptiveBot({ level: "HARD",
        maxLevel: "HARD", random: () => 0.5 });
    const pro = createAdaptiveBot({ level: "PRO",
        maxLevel: "HARD", random: () => 0.5 });
    for (let i = 0; i < 16; i += 1) {
        capped.observePlayerShot({ potted: true });
    }
    check("5 adaptive bot cannot step up to Human Model",
        capped.currentLevel() === "HARD" &&
        pro.currentLevel() === "HARD" &&
        pro.startLevel() === "HARD");
}
{
    const fill = read("server/bots/botMatchmaking.js");
    const match = read("src/game3d/bots/BotMatch.js");
    check("6 fill stays free-only, cap wired both sides",
        /PAID_BOT_FILL_NOT_SUPPORTED/.test(fill) &&
        /aiLevel = botFillLevel\(aiLevel\)/.test(fill) &&
        /maxLevel: PRACTICE_LEVEL\.HARD/.test(match));
}

// 8 reserved usernames, normal names free
check("8 padded reserved usernames refused, normal names free",
    ["xAIHostx", "x8BallHostx", "AI_H0ST", "8Ball_H0st"]
        .every(isReservedUsername) &&
    ["Rafi_9", "HostKarim", "GhostBall", "BallHost99",
        "Aisha_7", "Mina_Pots"].every(
        (n) => !isReservedUsername(n)));

// 12 dock tab-to-tab always lateral, even in history
check("12 tab hops slide by dock order, never pop",
    transitionDirection("PROFILE", "LEADERBOARD",
        ["LOBBY"]) === "tab-left" &&
    transitionDirection("LEADERBOARD", "PROFILE",
        ["LOBBY", "PROFILE"]) === "tab-right" &&
    transitionDirection("PROFILE", "LOBBY",
        ["LOBBY"]) === "tab-left" &&
    transitionDirection("SHOP", "LOBBY",
        ["LOBBY"]) === "tab-right" &&
    transitionDirection("LOBBY", "CLUBS", []) ===
        "tab-right");
check("13 non-tab Back still pops exact reverse",
    transitionDirection("VENUES", "LOBBY", ["LOBBY"]) ===
        "back" &&
    transitionDirection("HELP", "SETTINGS",
        ["LOBBY", "SETTINGS"]) === "back" &&
    transitionDirection("YOUR_GAME", "PROFILE",
        ["LOBBY", "PROFILE"]) === "back" &&
    transitionDirection("LOBBY", "VENUES", []) ===
        "forward" &&
    transitionDirection("LOBBY", "MATCH", []) === "fade" &&
    pageKeyframes("forward").incomingOnTop === true &&
    pageKeyframes("back").incomingOnTop === false);

// 14 live ViewState: tab root history + inert ghost
function fakeEl(id) {
    const el = {
        id, style: { display: "" }, attrs: {}, anims: [],
        children: [], inert: false,
        setAttribute(k, v) { this.attrs[k] = v; },
        removeAttribute(k) { delete this.attrs[k]; },
        getAttribute(k) { return this.attrs[k] || null; },
        contains() { return false; },
        querySelectorAll() { return this.children; },
        animate(keyframes, options) {
            let resolve;
            const finished = new Promise((r) => {
                resolve = r;
            });
            const anim = { keyframes, options, finished,
                cancelled: false,
                cancel() { this.cancelled = true; },
                finish() { resolve(); } };
            el.anims.push(anim);
            return anim;
        }
    };
    return el;
}
{
    const vs = new ViewState();
    const els = {};
    for (const name of ["LOBBY", "PROFILE", "LEADERBOARD",
            "VENUES"]) {
        els[name] = fakeEl(name);
        vs.register(VIEW[name], els[name]);
    }
    vs.show(VIEW.LOBBY);
    vs.show(VIEW.PROFILE);
    const ghostInert = els.LOBBY.inert === true &&
        els.LOBBY.attrs["aria-hidden"] === "true" &&
        els.LOBBY.style.pointerEvents === "none";
    els.PROFILE.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    check("14 ghost inert + aria-hidden, restored on land",
        ghostInert && els.LOBBY.inert === false &&
        !els.LOBBY.attrs["aria-hidden"] &&
        els.LOBBY.style.display === "none");
    vs.show(VIEW.LEADERBOARD);
    els.LEADERBOARD.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    vs.show(VIEW.PROFILE);
    check("15 tab revisit slides lateral, history is tab root",
        vs.lastDirection === "tab-right" &&
        vs.history.join() === "LOBBY",
        vs.lastDirection + " " + vs.history.join());
    els.PROFILE.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    vs.show(VIEW.LOBBY);
    check("16 PLAY/home from tab slides lateral, history clear",
        vs.lastDirection === "tab-left" &&
        vs.history.length === 0);
    els.LOBBY.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    vs.show(VIEW.VENUES);
    const pushed = vs.lastDirection === "forward" &&
        els.LOBBY.style.display !== "none" &&
        els.VENUES.style.display !== "none";
    els.VENUES.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    vs.show(VIEW.LOBBY);
    check("17 push then pop reverse, no ghost left",
        pushed && vs.lastDirection === "back");
    els.LOBBY.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    check("18 landed clean: one visible, styles restored",
        els.LOBBY.style.display !== "none" &&
        els.VENUES.style.display === "none" &&
        !vs.transitioning &&
        Object.values(els).every((e) =>
            !e.style.zIndex && !e.style.willChange &&
            !e.style.pointerEvents && e.inert === false));
}

// 19 reduced motion / no WAAPI = instant
{
    const plain = new ViewState();
    const a = { style: {} }, b = { style: {} };
    plain.register(VIEW.LOBBY, a);
    plain.register(VIEW.PROFILE, b);
    plain.show(VIEW.LOBBY);
    plain.show(VIEW.PROFILE);
    const motion = read("src/game3d/ui/motion.js");
    const nav = read("src/game3d/ui/PageNav.js");
    check("19 no-WAAPI instant; reduced-motion gates present",
        a.style.display === "none" &&
        b.style.display !== "none" &&
        !plain.transitioning &&
        canAnimate(a) === false &&
        /prefers-reduced-motion: reduce/.test(motion) &&
        /prefers-reduced-motion: reduce/.test(nav) &&
        /slideIndicator/.test(nav));
}

console.log(`\nSTEP459C: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
