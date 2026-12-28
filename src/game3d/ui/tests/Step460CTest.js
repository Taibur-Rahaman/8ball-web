// Step460C cycle28 batch C: Human Model / AI host /
// transitions regression on step459.
// Self-found defects fixed + pinned:
// 1 Host disclosure silences: "is human model paid/a
//   human", "how much is human model", "do i pay for
//   practice", "is the host human", "who is host" (help
//   menu), "do bots play money matches", "is my opponent
//   a bot" earned silence. Gate + who pattern widened,
//   bot-disclosure intent added; chatter stays silent.
// 2 Reversed host lookalikes "Host8Ball"/"HostAI"/
//   "H0st8Ball" were registrable.
// 3 Level caps were exact-string only: "pro"/" MODEL_PRO "
//   crossed wire+audit verbatim; a lowercase adaptive
//   maxLevel ("hard") silently dropped the ceiling.
// 4 Dock rides on non-tab pages (Friends/Settings/...):
//   dock tap from there pushed/popped while the pill slid
//   lateral and stacked ancestors. Landing on a non-
//   ancestor tab root now slides lateral + resets root;
//   ancestor Back and home pop unchanged. Invalid forced
//   direction falls back; ghost aria-hidden restored
//   exactly.
// Standing guards: caption exactly "Practice vs the
// computer", Human Model disclosed/never paid/no 100%,
// one "8Ball Host" + AI HOST badge, push/pop reverse,
// reduced-motion instant. Money OFF.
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
import { isReservedAiHostUsername, AI_HOST_NAME,
    AI_HOST_BADGE, isAiHostMessage }
    from "../../../../shared/chat/aiHost.js";
import { matchAiHostIntent, AI_HOST_INTENTS,
    AI_HOST_WELCOME, AI_HOST_TIPS }
    from "../../../../server/services/AiHostService.js";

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
check("2 no 100%/unbeatable claim in any host/practice copy",
    PRACTICE_LEVELS.every((l) =>
        !/100%|unbeatable|always wins/i.test(l.description)) &&
    [AI_HOST_WELCOME, ...AI_HOST_TIPS,
        ...AI_HOST_INTENTS.map((i) => i.reply)]
        .every((s) => s.length <= 200 &&
            !/100%|unbeatable/i.test(s)));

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

// 7 one AI HOST + lookalikes incl. reversed
check("7 one 8Ball Host, badge only on system host rows",
    AI_HOST_NAME === "8Ball Host" &&
    AI_HOST_BADGE === "AI HOST" &&
    isAiHostMessage({ kind: "system",
        username: "8Ball Host" }) &&
    !isAiHostMessage({ kind: "message",
        username: "8Ball Host" }) &&
    !isAiHostMessage({ kind: "message",
        username: "8Ball Host", aiHost: true }) &&
    !isAiHostMessage({ kind: "system", username: "Rafi_9" }));
check("8 reversed/padded lookalikes reserved, normals free",
    ["Host8Ball", "HostAI", "H0st8Ball", "HostAI99",
        "xHostAI", "xAIHostx", "8Ball_H0st"]
        .every(isReservedAiHostUsername) &&
    ["Rafi_9", "HostKarim", "GhostBall", "GhostAisha",
        "BallHost99", "Aisha_7", "Hostess99", "Mina_Pots"]
        .every((n) => !isReservedAiHostUsername(n)));

// 9 host disclosure answers, chatter silent
check("9 human-model paid/human/cost -> practice disclosure",
    ["is human model paid?", "is human model a human?",
        "how much is human model", "do i pay for practice",
        "practice cost?", "human model cost",
        "what is human model", "is practice free"]
        .every((q) => matchAiHostIntent(q)?.id ===
            "practice"));
check("10 host identity -> who disclosure",
    ["who is host", "who is the host?", "is the host human",
        "is host a bot", "are you a real person"]
        .every((q) => matchAiHostIntent(q)?.id === "who"));
{
    const reply = AI_HOST_INTENTS.find(
        (i) => i.id === "bot-disclosure").reply;
    check("11 bots/paid questions -> never-paid disclosure",
        ["do bots play money matches",
            "are bots in paid matches",
            "is my opponent a bot",
            "opponent human or bot?"]
            .every((q) => matchAiHostIntent(q)?.id ===
                "bot-disclosure") &&
        /never play for money or entry fees/.test(reply) &&
        /only in free Practice vs the computer/.test(reply) &&
        reply.length <= 200, String(reply.length));
}
check("12 chatter still silent",
    ["great practice game", "hello everyone",
        "host the tournament", "human model is unbeatable lol",
        "my opponent was a bot lol",
        "what a great practice game"]
        .every((q) => matchAiHostIntent(q) === null));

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
