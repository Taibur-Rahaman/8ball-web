// Step460C cycle28 batch C: Human Model caps +
// transitions regression on step459 (host checks removed
// with the AI host; reserved-username protection kept).
// Standing guards: caption exactly "Practice vs the
// computer", Human Model disclosed/never paid/no 100%,
// push/pop reverse, reduced-motion instant. Money OFF.
// Run: node src/game3d/ui/tests/Step460CTest.js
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
check("1 caption exact, picker, seat, tag disclose computer",
    PRACTICE_CAPTION === "Practice vs the computer" &&
    PRACTICE_LEVELS.map((l) => l.label).join() ===
        "Easy,Medium,Hard,Human Model" &&
    computerName() === "COMPUTER" &&
    practiceTag("PRO") === "PRACTICE · Human Model" &&
    practiceLevel("PRO").winTarget === null &&
    /never a human opponent/.test(
        practiceLevel("PRO").description) &&
    /never paid/.test(practiceLevel("PRO").description) &&
    botMatchTag("PRO") === "Practice mode");
check("2 no 100%/unbeatable claim in practice copy",
    PRACTICE_LEVELS.every((l) =>
        !/100%|unbeatable|always wins/i.test(l.description)));

// 3 caps canonicalise forged/legacy spellings
check("3 PRO spellings cap to HARD both sides",
    ["PRO", "pro", "Pro", " PRO ", "MODEL_PRO", "model_pro"]
        .every((l) => botFillLevel(l) === "HARD" &&
            botMatchLevel(l) === "HARD") &&
    botMatchLevel("MODEL_HARD") === "HARD" &&
    botFillLevel("hard") === "HARD" &&
    botFillLevel("EASY") === "EASY" &&
    botMatchLevel(null) === null);
{
    const bot = publicBotOpponent({ level: "pro" }, {
        botId: "b1", username: "Named_Bot",
        avatar: { style: "s", seed: 1 },
        profile: { bio: "", tier: "GOLD", rank: "R" },
        trophies: 0, wins: 0, losses: 0, matches: 0,
        persona: "STEADY"
    }, { aiLevel: " MODEL_PRO " });
    check("4 public opponent never carries Human Model level",
        bot.aiLevel === "HARD");
}
{
    const capped = createAdaptiveBot({ level: "MODEL_HARD",
        maxLevel: "hard", random: () => 0.5 });
    const pro = createAdaptiveBot({ level: "pro",
        maxLevel: "HARD", random: () => 0.5 });
    for (let i = 0; i < 16; i += 1) {
        capped.observePlayerShot({ potted: true });
    }
    check("5 adaptive ceiling survives spelling variants",
        capped.currentLevel() === "HARD" &&
        capped.startLevel() === "HARD" &&
        pro.currentLevel() === "HARD");
}
{
    const fill = read("server/bots/botMatchmaking.js");
    check("6 fill free-only, paid refused under lock too",
        (fill.match(/PAID_BOT_FILL_NOT_SUPPORTED/g) || [])
            .length >= 2 &&
        /aiLevel = botFillLevel\(aiLevel\)/.test(fill));
}

// 8 reserved usernames incl. reversed, normals free
check("8 reversed/padded reserved usernames refused, normals free",
    ["Host8Ball", "HostAI", "H0st8Ball", "HostAI99",
        "xHostAI", "xAIHostx", "8Ball_H0st"]
        .every(isReservedUsername) &&
    ["Rafi_9", "HostKarim", "GhostBall", "GhostAisha",
        "BallHost99", "Aisha_7", "Hostess99", "Mina_Pots"]
        .every((n) => !isReservedUsername(n)));

// 13 transitions: tab lateral incl. from non-tab dock pages
check("13 dock landing lateral, ancestor/home pop kept",
    transitionDirection("FRIENDS", "PROFILE", ["LOBBY"]) ===
        "tab-right" &&
    transitionDirection("SETTINGS", "LEADERBOARD",
        ["LOBBY"]) === "tab-left" &&
    transitionDirection("CHALLENGES", "CLUBS", ["LOBBY"]) ===
        "tab-right" &&
    transitionDirection("COACH", "SHOP", ["LOBBY"]) ===
        "tab-left" &&
    transitionDirection("YOUR_GAME", "PROFILE",
        ["LOBBY", "PROFILE"]) === "back" &&
    transitionDirection("VENUES", "LOBBY", ["LOBBY"]) ===
        "back" &&
    transitionDirection("PROFILE", "LEADERBOARD",
        ["LOBBY", "PROFILE"]) === "tab-left" &&
    transitionDirection("LOBBY", "VENUES", []) ===
        "forward" &&
    transitionDirection("LOBBY", "MATCH", []) === "fade" &&
    pageKeyframes("forward").incomingOnTop === true &&
    pageKeyframes("back").incomingOnTop === false);

function fakeEl(id, aria = null) {
    const el = {
        id, style: { display: "" }, attrs: {}, anims: [],
        children: [], inert: false,
        setAttribute(k, v) { this.attrs[k] = v; },
        removeAttribute(k) { delete this.attrs[k]; },
        getAttribute(k) {
            return k in this.attrs ? this.attrs[k] : null;
        },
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
    if (aria !== null) el.attrs["aria-hidden"] = aria;
    return el;
}
const land = async (el) => {
    el.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
};
{
    const vs = new ViewState();
    const els = {};
    for (const name of ["LOBBY", "PROFILE", "LEADERBOARD",
            "FRIENDS", "VENUES"]) {
        els[name] = fakeEl(name);
        vs.register(VIEW[name], els[name]);
    }
    vs.show(VIEW.LOBBY);
    vs.show(VIEW.FRIENDS);
    await land(els.FRIENDS);
    // Dock tap Friends -> Profile: lateral, root history.
    vs.show(VIEW.PROFILE);
    const ghostOk = els.FRIENDS.inert === true &&
        els.FRIENDS.attrs["aria-hidden"] === "true";
    check("14 non-tab dock tap slides lateral, root history",
        vs.lastDirection === "tab-right" &&
        vs.history.join() === "LOBBY" && ghostOk,
        vs.lastDirection + " " + vs.history.join());
    await land(els.PROFILE);
    check("15 ghost restored on land, one visible",
        els.FRIENDS.inert === false &&
        !els.FRIENDS.attrs["aria-hidden"] &&
        els.FRIENDS.style.display === "none" &&
        els.PROFILE.style.display !== "none" &&
        !vs.transitioning);
    // Invalid forced direction falls back, never crashes.
    vs.show(VIEW.LEADERBOARD, { direction: 123 });
    check("16 invalid forced direction inferred instead",
        vs.lastDirection === "tab-left");
    await land(els.LEADERBOARD);
    vs.show(VIEW.LOBBY, { direction: "sideways" });
    check("17 typo direction inferred (tab slide home)",
        vs.lastDirection === "tab-right" &&
        vs.history.length === 0);
    await land(els.LOBBY);
    // Push/pop exact reverse.
    vs.show(VIEW.VENUES);
    const pushed = vs.lastDirection === "forward";
    await land(els.VENUES);
    vs.show(VIEW.LOBBY);
    check("18 push then pop reverse", pushed &&
        vs.lastDirection === "back");
    await land(els.LOBBY);
}
{
    // Prior aria-hidden on the ghost survives the slide.
    const vs = new ViewState();
    const a = fakeEl("LOBBY", "true");
    const b = fakeEl("PROFILE");
    vs.register(VIEW.LOBBY, a);
    vs.register(VIEW.PROFILE, b);
    vs.show(VIEW.LOBBY);
    vs.show(VIEW.PROFILE);
    await land(b);
    check("19 prior aria-hidden restored exactly",
        a.attrs["aria-hidden"] === "true" &&
        a.style.display === "none");
}
// 20 reduced motion / no WAAPI = instant
{
    const plain = new ViewState();
    const a = { style: {} }, b = { style: {} };
    plain.register(VIEW.LOBBY, a);
    plain.register(VIEW.PROFILE, b);
    plain.show(VIEW.LOBBY);
    plain.show(VIEW.PROFILE);
    const motion = read("src/game3d/ui/motion.js");
    check("20 no-WAAPI instant; reduced-motion gate present",
        a.style.display === "none" &&
        b.style.display !== "none" &&
        !plain.transitioning &&
        canAnimate(a) === false &&
        /prefers-reduced-motion: reduce/.test(motion));
}

console.log(`\nSTEP460C: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
