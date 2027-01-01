// Step446C Practice (Sir 27 Dec 2026, queue items 8-12):
// caption exactly "Practice vs the computer"; levels
// Easy/Medium/Hard only, no MODEL word user-facing; Pro
// hidden from UI, code NOT deleted; AI win targets
// 30/50/70 with human-like selection+hand (calibration
// evidence: step446C-summary.md sim runs); practice page
// carries the app navbar with working links. Free,
// disclosed computer opponent; money OFF untouched.
// Run: node src/game3d/ui/tests/Step446CTest.js
import { readFileSync } from "node:fs";
import {
    PRACTICE_CAPTION, PRACTICE_LEVEL, PRACTICE_LEVELS,
    ALL_PRACTICE_LEVELS, PRACTICE_WIN_TARGET,
    practiceLevel, computerName, practiceTag
} from "../../practice/practiceLevels.js";
import { LEVEL_TUNING, tuningFor, execute }
    from "../../practice/PracticeAI.js";
import {
    PracticeView, practiceModel, practiceNavItems
} from "../MissingPages223Lazy.js";
import { FirstGameView } from "../MissingPages223.js";
import { displaySeatName } from "../HudModel.js";
import { PAGE_NAV_ITEMS } from "../PageNav.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
};
const seeded = (seed) => {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};
const buttons = (root) => {
    const out = [];
    walk(root, (n) => { if (n.tagName === "BUTTON") out.push(n); });
    return out;
};

// 8. Caption exact.
check("C1 caption exactly 'Practice vs the computer'",
    PRACTICE_CAPTION === "Practice vs the computer" &&
    practiceModel().caption === PRACTICE_CAPTION);

// 9. Easy/Medium/Hard/Human Model (Step455G/456A): the
// strongest level is exactly "Human Model"; no other
// MODEL word user-facing.
check("C2 visible levels Easy/Medium/Hard/Human Model",
    PRACTICE_LEVELS.map((l) => l.label).join(",") ===
        "Easy,Medium,Hard,Human Model" &&
    PRACTICE_LEVELS.every((l) =>
        (l.id === "PRO" ? l.label === "Human Model"
            : !/model/i.test(l.label)) &&
        !/\bMODEL\b/.test(l.description)));
{
    const owned = [
        "../../practice/practiceLevels.js",
        "../../practice/PracticeAI.js",
        "../HomeShell.js", "../MissingPages223.js",
        "../MissingPages223Lazy.js", "../HudModel.js"
    ].map(read).join("\n");
    // Quoted user-facing strings only; internal MODEL_*
    // ids and comments are not printed anywhere.
    const strings = owned.match(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g) || [];
    check("C3 no MODEL word in owned user-facing strings",
        !strings.some((s) => /\bMODEL\b/.test(s) &&
            !s.includes("MODEL_")),
        strings.filter((s) => /\bMODEL\b/.test(s)).join(" "));
}
check("C4 seat COMPUTER, tag carries level name",
    computerName("MODEL_HARD") === "COMPUTER" &&
    practiceTag("MODEL_MEDIUM") === "PRACTICE · Medium" &&
    displaySeatName("COMPUTER", 2, 1) === "COMPUTER");

// 10. Human Model visible (Step455G supersedes hidden Pro).
check("C5 Human Model visible in picker lists",
    PRACTICE_LEVELS.some((l) => l.id === "PRO") &&
    practiceModel("PRO").selected === "PRO" &&
    practiceLevel("PRO")?.hidden === false &&
    practiceLevel("PRO")?.label === "Human Model" &&
    ALL_PRACTICE_LEVELS.some((l) => l.id === "PRO"));
check("C6 Pro code kept: tuning + depth-2 planner present",
    tuningFor("PRO").aimSigmaDeg === 0 &&
    /function planShotPro/.test(
        read("../../practice/PracticeAI.js")) &&
    LEVEL_TUNING.PRO.pick === "best");

// 11. Win targets + calibration parameters.
check("C7 win targets 30/50/70 recorded per level",
    PRACTICE_WIN_TARGET.MODEL_EASY === 0.30 &&
    PRACTICE_WIN_TARGET.MODEL_MEDIUM === 0.50 &&
    PRACTICE_WIN_TARGET.MODEL_HARD === 0.70 &&
    PRACTICE_LEVELS.every((l) => l.id === "PRO"
        ? l.winTarget === null
        : l.winTarget === PRACTICE_WIN_TARGET[l.id]));
check("C8 selection: Easy loose/plain, Medium best/plain, Hard plans",
    LEVEL_TUNING.MODEL_EASY.planning === "plain" &&
    LEVEL_TUNING.MODEL_EASY.pick === "loose" &&
    !LEVEL_TUNING.MODEL_EASY.throw &&
    !LEVEL_TUNING.MODEL_EASY.scratch &&
    !LEVEL_TUNING.MODEL_EASY.position &&
    LEVEL_TUNING.MODEL_MEDIUM.planning === "plain" &&
    LEVEL_TUNING.MODEL_MEDIUM.pick === "best" &&
    LEVEL_TUNING.MODEL_MEDIUM.scratch &&
    !LEVEL_TUNING.MODEL_MEDIUM.position &&
    LEVEL_TUNING.MODEL_HARD.planning === "pro" &&
    LEVEL_TUNING.MODEL_HARD.position);
check("C9 hand ordered, Hard nonzero, think time human-like",
    LEVEL_TUNING.MODEL_EASY.aimSigmaDeg >
        LEVEL_TUNING.MODEL_MEDIUM.aimSigmaDeg &&
    LEVEL_TUNING.MODEL_MEDIUM.aimSigmaDeg >
        LEVEL_TUNING.MODEL_HARD.aimSigmaDeg &&
    LEVEL_TUNING.MODEL_HARD.aimSigmaDeg > 0 &&
    LEVEL_TUNING.MODEL_EASY.powerSigma >
        LEVEL_TUNING.MODEL_MEDIUM.powerSigma &&
    LEVEL_TUNING.MODEL_MEDIUM.powerSigma >
        LEVEL_TUNING.MODEL_HARD.powerSigma &&
    LEVEL_TUNING.MODEL_EASY.thinkMs[0] >= 1200 &&
    LEVEL_TUNING.MODEL_HARD.thinkMs[1] <= 2000 &&
    LEVEL_TUNING.MODEL_EASY.looseStrokeChance > 0);
{
    // Executed aim error, seeded Monte Carlo of execute():
    // mean |angle error| must order Easy > Medium > Hard,
    // Pro exactly zero. (Win-rate evidence is the full
    // analytic sim in the summary, not this unit check.)
    const plan = { kind: "POT", direction: { x: 0, z: -1 },
        power: 0.6 };
    const meanErr = (level) => {
        const random = seeded(446);
        let sum = 0;
        for (let i = 0; i < 4000; i += 1) {
            const played = execute(plan, { level, random });
            sum += Math.abs(Math.atan2(
                played.direction.x, -played.direction.z));
        }
        return sum / 4000;
    };
    const [e, m, h, pro] = ["MODEL_EASY", "MODEL_MEDIUM",
        "MODEL_HARD", "PRO"].map(meanErr);
    check("C10 executed error Easy>Medium>Hard>0, Pro=0",
        e > m && m > h && h > 0 && pro === 0,
        `${e.toFixed(4)} ${m.toFixed(4)} ${h.toFixed(4)} ${pro}`);
}

// 12. Navbar on the practice page, working links.
{
    const calls = [];
    const items = practiceNavItems({
        onNavigate: (id) => calls.push(id) });
    check("C11 navbar = app navbar entries (PageNav source)",
        items.map((i) => i.id).join(",") ===
            PAGE_NAV_ITEMS.map((i) => i.id).join(",") &&
        items.find((i) => i.id === "play")?.play === true);
    items.find((i) => i.id === "play").go();
    items.find((i) => i.id === "profile").go();
    check("C12 navbar links fire onNavigate with ids",
        calls.join(",") === "play,profile");
    const fb = [];
    const fallback = practiceNavItems({
        onBack: () => fb.push("home"),
        onCoach: () => fb.push("coach"),
        onWallet: () => fb.push("wallet"),
        onNotifications: () => fb.push("mail") });
    fallback.forEach((i) => i.go());
    check("C13 fallback navbar uses existing callbacks only",
        fallback.map((i) => i.label).join(",") ===
            "Home,Coach,Wallet,Mail" &&
        fb.join(",") === "home,coach,wallet,mail");
}
{
    const doc = makeDocument();
    const calls = [];
    const view = new PracticeView({
        document: doc,
        onBack: () => calls.push("back"),
        onStart: (id) => calls.push(`start:${id}`),
        onPracticeQueue: () => calls.push("queue"),
        onCoach: () => calls.push("coach"),
        onNavigate: (id) => calls.push(`nav:${id}`)
    });
    view.show();
    const text = allText(view.element);
    check("C14 page: caption, 4 levels incl Human Model, free",
        text.includes("Practice vs the computer") &&
        !/\bMODEL\b/.test(text) && !/\bPRO\b/.test(text) &&
        text.includes("Easy") && text.includes("Medium") &&
        text.includes("Hard") &&
        text.includes("Human Model") &&
        text.includes("Free · Unranked") &&
        text.includes("a house computer can play if nobody " +
            "joins within 10 seconds"),
        text.slice(0, 240));
    const navBtns = buttons(view.element).filter((b) =>
        b.getAttribute("data-nav"));
    check("C15 navbar rendered once with 5 working links",
        navBtns.length === 5 &&
        navBtns.map((b) => b.getAttribute("data-nav"))
            .join(",") === "leaderboard,shop,play,clubs,profile");
    navBtns.find((b) =>
        b.getAttribute("data-nav") === "play").click();
    view.select("MODEL_HARD");
    const navBtns2 = buttons(view.element).filter((b) =>
        b.getAttribute("data-nav"));
    check("C16 nav click wired; re-render keeps single navbar",
        calls.includes("nav:play") && navBtns2.length === 5 &&
        view.levelId === "MODEL_HARD");
    check("C17 Human Model can be selected on the page",
        view.select("PRO") === true &&
        view.levelId === "PRO");
}
{
    const doc = makeDocument();
    const view = new FirstGameView({
        document: doc, onStart: () => {}, onSkip: () => {} });
    view.show({ username: "SirPlayer" });
    const text = allText(view.element);
    check("C18 first-game teach: caption + Easy, no MODEL",
        text.includes("Practice vs the computer") &&
        text.includes("Easy") && !/\bMODEL\b/.test(text));
}
check("C19 practice isolation: no money/server import path",
    !/from\s+["'][^"']*(server|wallet|matchmaking|socket)/.test(
        read("../../practice/PracticeAI.js") +
        read("../../practice/practiceLevels.js") +
        read("../MissingPages223Lazy.js")));
check("C20 HomeShell reachability uses exact caption",
    read("../HomeShell.js").includes(
        "Practice vs the computer (lobby card)"));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
