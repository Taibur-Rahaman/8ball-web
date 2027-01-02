// Step421A1 batch-A auth/home P1+P2 pin.
// SignIn L subtitle/logo, CreateAccount L fold, Practice
// overflow/chrome/dock, Goals logo/balance/ticks/shield/
// icon cards, FirstShot table/rails/EXIT/no dock, Splash
// brightness, Verify expiry = server figure, Reset L
// info card, Home dock triangle, Spin (i).
// Money OFF, MODEL, Facebook SOON: untouched.
// Run: node src/game3d/ui/tests/Step421A1AuthHomeTest.js
import { readFileSync } from "node:fs";
import { PracticeView, DailySpinView }
    from "../MissingPages223Lazy.js";
import { FirstGameView } from "../MissingPages223.js";
import { StreakGoalsView } from "../MissingScreensLazy.js";
import { PAGE_NAV_ICON_SLOTS } from "../PageNav.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");
const login = read("../LoginView.js");
const mpShared = read("../missingPages223Shared.js");
const practicePage = read("../MissingPages223Lazy.js");
const msShared = read("../missingScreensShared.js");
const main = read("../../main3d.js");
const home = read("../HomeView.js");
const verify = read("../VerifyEmailView.js");
const reset = read("../ResetPasswordView.js");
const server = readFileSync(new URL(
    "../../../../server/services/AccountRecoveryService.js",
    import.meta.url), "utf8");

console.log("\nSTEP421A1 AUTH/HOME\n");

// SignIn / CreateAccount landscape
check("SignIn L subtitle hangs below wordmark",
    login.includes("top: calc(100dvh - 280px)") &&
    !login.includes("subtitle { bottom: 229px"));
check("CreateAccount L fields pair two-across",
    login.includes('"or or" "user email" "pass confirm"'));
check("Facebook SOON kept", login.includes("SOON"));

// Practice: chrome, balance, order, no sticky overlap
{
    const doc = makeDocument();
    const view = new PracticeView({
        document: doc, onBack() {}, onStart() {},
        onPracticeQueue() {}, onCoach() {},
        onWallet() {}, onNotifications() {} });
    view.setBalances({ usdt: "42" });
    const text = allText(view.element);
    check("Practice title PRACTICE + MODEL kept",
        text.includes("PRACTICE") &&
        text.includes("Practice vs the computer"));
    check("Practice top chrome real balance 42 USDT",
        text.includes("42 USDT") &&
        findByClass(view.element, "mp-topbar").length === 1);
    const startAt = text.indexOf("Start practice");
    const onlineAt = text.indexOf("Play practice online");
    check("Practice START before PLAY PRACTICE ONLINE",
        startAt >= 0 && onlineAt > startAt);
    // 2 Jan 2027 (owner: venue selection in Practice): the table
    // cards give way, so table, level and START are all on the
    // first screen. START stays in sight while the rest scrolls.
    check("Practice START in sight, two columns on its side",
        practicePage.includes(".pr-go{position:sticky") &&
        practicePage.includes('"tables levels" "tables go" "more more"'));
    check("Practice table cards take what the rest leaves over",
        practicePage.includes("--tcard:clamp(132px,calc(100dvh - 548px"));
}

// Goals: one logo, ticks/TODAY, shield card, icon cards
{
    const doc = makeDocument();
    const view = new StreakGoalsView({
        document: doc,
        leagueClient: { async getStreak() {
            return { ok: true, streak: 3, best: 6,
                next: { name: "Seven Day cue",
                    daysLeft: 4 } }; } },
        profileClient: {
            async getYourGame() {
                return { ok: true, yourGame: {
                    longestRun: 5, potRate: 0.42 } }; },
            async getHistory() {
                const rows = [0, 1, 2].map((d) => {
                    const at = new Date();
                    at.setHours(12, 0, 0, 0);
                    at.setDate(at.getDate() - d);
                    return { playedAt: at.toISOString(),
                        won: true };
                });
                return { ok: true, history: rows }; } },
        onBack() {}, onPractice() {},
        onWallet() {}, onNotifications() {} });
    await view.refresh();
    let text = allText(view.element);
    check("Goals balance honest SOON before feed",
        text.includes("USDT · SOON") &&
        !text.includes("— USDT"));
    view.setBalances({ usdt: "42" });
    text = allText(view.element);
    check("Goals real balance after feed",
        text.includes("42 USDT"));
    check("Goals single 8BALLX logo",
        (text.match(/8BALL/g) || []).length === 1, text.slice(0, 200));
    check("Goals STREAK AND GOALS + DAY STREAK uppercase",
        text.includes("STREAK AND GOALS") &&
        text.includes("DAY STREAK"));
    check("Goals day ticks + TODAY label",
        text.includes("✓") && text.includes("TODAY"));
    check("Goals shield card honest SOON",
        text.includes("Streak shield · SOON") &&
        findByClass(view.element, "ms-shield")
            .filter((n) => n.className === "ms-shield")
            .length === 1);
    check("Goals icon cards x3, no reward invented",
        findByClass(view.element, "ms-goal-ic").length === 3 &&
        text.includes("no promised reward"));
    check("Goals PRACTICE NOW present",
        /Practice now/i.test(text));
}

// FirstShot: rails outside table, EXIT, one skip, no dock
{
    const doc = makeDocument();
    let backs = 0;
    const view = new FirstGameView({
        document: doc, onBack() { backs += 1; },
        onStart() {}, onSkip() {} });
    view.show({ username: "PlayerOne" });
    const text = allText(view.element);
    check("FirstShot EXIT present and wired",
        text.includes("EXIT"));
    const exit = findByClass(view.element, "mp-first-exit")[0];
    if (exit && exit.listeners && exit.listeners.click) {
        exit.listeners.click.forEach((fn) => fn());
    } else if (exit && exit.click) exit.click();
    check("FirstShot EXIT calls onBack", backs === 1,
        `backs=${backs}`);
    check("FirstShot one Skip only",
        (text.match(/Skip, I know pool/g) || []).length === 1);
    check("FirstShot MODEL EASY + START kept",
        /Easy/.test(text) && !text.includes("MODEL") &&
        /Start free practice/i.test(text));
    check("FirstShot table aspect kept (no crop stretch)",
        mpShared.includes("aspect-ratio:960/1767") &&
        mpShared.includes("aspect-ratio:1767/960"));
    check("main3d FirstShot no dock, Practice dock",
        main.includes("[VIEW.FIRST_GAME]: null") &&
        main.includes("[VIEW.PRACTICE]: null"));
    check("main3d Practice balance feed + chrome doors",
        main.includes("practiceView.setBalances") &&
        main.includes("onWallet: trustWallet"));
}

// Splash / Verify / Reset / Home / Spin P2s
check("Splash art design-bright (opacity .88)",
    mpShared.includes("object-fit:cover;opacity:.88"));
check("Server code TTL is 10 minutes",
    server.includes("CODE_TTL_MS = 10 * 60_000"));
check("Verify expiry copy from server expiresInSeconds",
    verify.includes("r.expiresInSeconds") &&
    verify.includes("expiresInSeconds / 60") &&
    !verify.includes("works for 15"));
check("Reset info card honest 30-min once link",
    reset.includes("p3d-acct__reset-info") &&
    reset.includes("It works once, for 30 minutes."));
check("Home dock PLAY triangle, not 8-ball art",
    home.includes('icon("play", 2.6)') &&
    !home.includes('img("avatar-doomsday-8ball", "fh-tabimg")'));
check("PageNav PLAY no art slot (triangle SVG)",
    !("play" in PAGE_NAV_ICON_SLOTS));
{
    const doc = makeDocument();
    let fair = 0;
    const view = new DailySpinView({
        document: doc, onBack() {},
        onFairPlay() { fair += 1; },
        walletClient: { async getMyWallet() {
            return { ok: true,
                availableBalance: 42_000_000 }; } } });
    await view.refresh();
    const info = findByClass(view.element, "mp-info-btn")[0];
    check("Spin (i) info button present", Boolean(info));
    if (info && info.listeners && info.listeners.click) {
        info.listeners.click.forEach((fn) => fn());
    } else if (info && info.click) info.click();
    check("Spin (i) opens Fair play", fair === 1);
    const text = allText(view.element);
    check("Spin SOON honest, no fake odds",
        text.includes("SPIN · SOON") &&
        !/%/.test(text.replace("42.00 USDT", "")));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
