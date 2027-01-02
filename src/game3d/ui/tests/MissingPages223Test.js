// STEP 223D MISSING PAGES (5/6 spin, 13/14 first game,
// 34/35 splash, 66/67 incoming challenge) + Profile invite
// door. Pure logic + rendered honest states + wiring pins.

import { readFileSync } from "node:fs";
import {
    FirstGameView, IncomingChallengeView,
    SplashOverlay, incomingModel,
    shouldShowFirstGame, firstGameSeen, markFirstGameSeen
} from "../MissingPages223.js";
// Step 263 (A11 phase 6): DailySpin/Practice + models
// moved verbatim to the lazy module; imports follow.
import {
    DailySpinView, PracticeView, practiceModel, spinModel
} from "../MissingPages223Lazy.js";
import { VIEW, isView } from "../ViewState.js";
import { makeDocument, allText, findByClass, walk }
    from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../../main3d.js");
const lobby = read("../LobbyView.js");
const board = read("../ChallengesBoard.js");
const profile = read("../ProfileView.js");
const settings = read("../SettingsView.js");
// Step 263: the sheet/base and lazy pages live in their
// own modules now; source pins read all three together.
const moduleSrc = read("../MissingPages223.js") +
    read("../MissingPages223Lazy.js") +
    read("../missingPages223Shared.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const buttons = (root) => {
    const out = [];
    walk(root, (n) => { if (n.tagName === "BUTTON") out.push(n); });
    return out;
};
const slots = (root) => {
    const out = [];
    walk(root, (n) => {
        const s = n.getAttribute && n.getAttribute("data-brand-slot");
        if (s) out.push(s);
    });
    return out;
};

console.log("A. daily spin is honest SOON, hourly/win-box inside");
{
    const model = spinModel();
    check("A1 spin not live, no odds printed",
        model.live === false && model.oddsPrinted === false);
    const doc = makeDocument();
    const view = new DailySpinView({
        document: doc,
        walletClient: {
            getMyWallet: async () => ({
                ok: true, wallet: { availableBalance: 12_400_000 } }) // Step454D real WalletClient shape
        },
        onFairPlay: () => {}
    });
    await view.refresh();
    const text = allText(view.element);
    check("A2 page names spin/hourly/win box, never USDT prize",
        text.includes("Daily spin") &&
        text.includes("Hourly bonus") &&
        text.includes("Win box") &&
        text.includes("Never USDT") &&
        text.includes("NOT LIVE YET"), text.slice(0, 300));
    check("A3 no invented odds/prize figures",
        !/%/.test(text) && !/50 SEASON|2 \/ 5/.test(text));
    const btns = buttons(view.element);
    const soon = btns.filter((b) =>
        allText(b).includes("SOON"));
    check("A4 every SOON action disabled",
        soon.length === 3 && soon.every((b) => b.disabled));
    // RE-BASELINED Step437 (2026-12-27): Step431D moved the
    // spin balance to formatUsdt fixed2 (12.40 USDT, design
    // rows); the Step357b trim pin (12.4) was stale. Still
    // the server figure, demo-labelled while money is OFF.
    check("A5 real balance shown",
        text.includes("Your demo balance") && // Step425A money OFF
        text.includes("12.40 USDT") &&
        view.balanceUnits === 12_400_000, text.slice(0, 300));
    check("A6 branding slotUrl images",
        slots(view.element).includes("spin-wheel-face") &&
        slots(view.element).includes("spin-wheel-frame") &&
        slots(view.element).includes(
            "icon-hourly-bonus-lightning") &&
        slots(view.element).includes("icon-win-box-chest"));
    check("A7 no coins UI", !/coin/i.test(text));
}

console.log("B. first game guide: computer disclosed, gate honest");
{
    check("B1 gate: new+unseen shows, veteran/seen does not",
        shouldShowFirstGame({ seen: false, matchesPlayed: 0 }) &&
        shouldShowFirstGame({ seen: false, matchesPlayed: null }) &&
        !shouldShowFirstGame({ seen: false, matchesPlayed: 3 }) &&
        !shouldShowFirstGame({ seen: true, matchesPlayed: 0 }));
    const store = new Map();
    const storage = {
        getItem: (k) => store.get(k) || null,
        setItem: (k, v) => store.set(k, v)
    };
    check("B2 seen flag round-trips",
        !firstGameSeen(storage) &&
        (markFirstGameSeen(storage), firstGameSeen(storage)));
    const doc = makeDocument();
    const calls = [];
    const view = new FirstGameView({
        document: doc,
        onStart: () => calls.push("start"),
        onSkip: () => calls.push("skip")
    });
    view.show({ username: "SirPlayer" });
    const text = allText(view.element);
    check("B3 Easy vs computer, no USDT, real username",
        !text.includes("MODEL") && text.includes("Easy") &&
        text.includes("Practice vs the computer") &&
        text.includes("No USDT in or out") &&
        text.includes("SirPlayer") &&
        text.includes("Drag on the table to aim") &&
        text.includes("Pull the power bar down"));
    check("B4 never calls the computer human",
        !/human opponent|real player/i.test(text));
    check("B5 first-shot art via slotUrl",
        slots(view.element).includes("table-first-shot-portrait"));
    const start = buttons(view.element).find((b) =>
        allText(b).includes("Start free practice"));
    const skip = buttons(view.element).find((b) =>
        allText(b).includes("Skip, I know pool"));
    start.click(); skip.click();
    check("B6 start/skip wired",
        calls.join(",") === "start,skip");
}

console.log("C. incoming challenge: real money maths, real actions");
{
    const now = Date.now();
    const challenge = {
        id: "c1", entryFeeUnits: 1_000_000, size: 2,
        creatorUsername: "Rafi_88", creatorRating: 1187,
        canJoin: true, canDecline: true,
        expiresAt: new Date(now + 521_000).toISOString()
    };
    const model = incomingModel(challenge, now);
    check("C1 pot/fee/winner = 2 / 0.2 / 1.8 USDT units",
        model.potUnits === 2_000_000 &&
        model.feeUnits === 200_000 &&
        model.winnerUnits === 1_800_000 &&
        model.countdown === "08:41", JSON.stringify(model));
    check("C2 free challenge invents no prize",
        incomingModel({ id: "c2", entryFeeUnits: 0 }).winnerUnits
            === 0);
    check("C3 expired cannot accept",
        incomingModel({ ...challenge,
            expiresAt: new Date(now - 1000).toISOString() }, now)
            .canAccept === false);
    const doc = makeDocument();
    const calls = [];
    const view = new IncomingChallengeView({
        document: doc,
        onBack: () => calls.push("back"),
        onAccept: async () => { calls.push("accept"); return { ok: true }; },
        onDecline: async () => ({ ok: false, reason: "EXPIRED" })
    });
    view.show(challenge, { balanceUnits: 12_400_000, myRating: 1234 });
    const text = allText(view.element);
    check("C4 page shows venue/ratings/money/balance/countdown",
        text.includes("Rafi_88") && text.includes("1,187") &&
        text.includes("1,234") && text.includes("1.80 USDT") &&
        text.includes("12.40 USDT") &&
        text.includes("left to answer"), text.slice(0, 400));
    const accept = buttons(view.element).find((b) =>
        allText(b).includes("ACCEPT"));
    check("C5 accept label carries real entry",
        allText(accept).includes("1 USDT") && !accept.disabled);
    accept.click();
    await new Promise((r) => setTimeout(r, 10));
    check("C6 accept calls handler then returns to board",
        calls.join(",") === "accept,back");
    view.stop();
}

console.log("D. splash: branding art, connecting, 18+");
{
    const doc = makeDocument();
    const splash = new SplashOverlay({ document: doc });
    const host = doc.createElement("div");
    splash.mount(host);
    const text = allText(splash.element);
    check("D1 wordmark/tag/connecting/18+ copy",
        text.includes("COMPETITIVE POOL") &&
        text.includes("Connecting to the table server") &&
        text.includes("18+ only"));
    check("D2 portrait+landscape splash slots",
        slots(splash.element).includes("splash-portrait") &&
        slots(splash.element).includes("splash-landscape"));
    check("D3 hide once, second hide no-op",
        splash.hide() === true && splash.hide() === false);
    // Step 235 (F2): one <picture>, landscape as <source>
    // media - only the matching orientation is fetched.
    const pics = [], sources = [], bgImgs = [];
    walk(splash.element, (n) => {
        if (n.tagName === "PICTURE") pics.push(n);
        if (n.tagName === "SOURCE") sources.push(n);
        if (n.tagName === "IMG" &&
            n.getAttribute("data-brand-slot")?.startsWith(
                "splash-")) bgImgs.push(n);
    });
    check("D4 splash is one picture, one bg img (F2)",
        pics.length === 1 && bgImgs.length === 1 &&
        bgImgs[0].getAttribute("data-brand-slot") ===
            "splash-portrait" &&
        bgImgs[0].getAttribute("decoding") === "async" &&
        !moduleSrc.includes("mp-splash__bg--landscape"));
    check("D5 landscape is a media source, not an img (F2)",
        sources.length === 1 &&
        sources[0].getAttribute("media") ===
            "(orientation: landscape)" &&
        sources[0].getAttribute("data-brand-slot") ===
            "splash-landscape" &&
        (sources[0].getAttribute("srcset") || "")
            .includes("splash-landscape"));
}

console.log("E. wiring: entry points as design dictates");
{
    check("E1 views registered names exist",
        isView(VIEW.DAILY_SPIN) && isView(VIEW.FIRST_GAME) &&
        isView(VIEW.INCOMING_CHALLENGE));
    check("E2 Home collect tile -> daily spin page",
        lobby.includes("onOpenDailySpin") &&
        main.includes('openStep213Page("daily-spin", VIEW.LOBBY)'));
    check("E3 first practice gate + popup fallback",
        lobby.includes("onOpenFirstGame") &&
        lobby.includes("openPracticePopup") &&
        main.includes("maybeShowFirstGame") &&
        main.includes("matchesPlayed"));
    check("E4 Settings guide row -> first-game page",
        settings.includes('"first-game", "First game guide"') &&
        main.includes('id === "first-game"'));
    check("E5 board incoming card -> dedicated page, own handlers",
        board.includes("View challenge") &&
        board.includes("onOpenIncoming") &&
        main.includes("VIEW.INCOMING_CHALLENGE") &&
        main.includes("incomingHandlers = handlers"));
    check("E6 Profile INVITE -> real invite page",
        profile.includes(
            '["affiliate", "user-plus", "Invite"'));
    check("E7 splash mounted at boot, hidden on first view + catch",
        main.includes("new SplashOverlay") &&
        main.includes("if (shown) splash.hide()") &&
        (main.match(/splash\.hide\(\)/g) || []).length >= 2);
    check("E8 pages mounted+registered+tab-bar mapped",
        main.includes("dailySpinView.mount(container)") &&
        main.includes("firstGameView.mount(container)") &&
        main.includes("incomingChallengeView.mount(container)") &&
        main.includes("[VIEW.DAILY_SPIN]") &&
        main.includes("[VIEW.INCOMING_CHALLENGE]"));
    check("E9 standing rules in module: no coins/deposit sale",
        !/BUY COINS|deposit now|withdraw now/i.test(moduleSrc));
    // Step 235 (F5): the one lifecycle seam stops the
    // countdown on any view switch away.
    check("E10 view switch stops incoming countdown (F5)",
        main.includes("let incomingChallengeView = null;") &&
        main.includes("incomingChallengeView &&") &&
        main.includes("VIEW.INCOMING_CHALLENGE) {\n" +
            "                incomingChallengeView.stop();"));
}

console.log("F. Step 230 a11y: focus restore, live status, splash");
{
    const focusDoc = () => {
        const d = makeDocument();
        const orig = d.createElement.bind(d);
        d.createElement = (tag) => {
            const n = orig(tag);
            n.focus = () => { n._focused = true;
                d.activeElement = n; };
            return n;
        };
        return d;
    };
    const focusable = (doc, view, text) => {
        const btn = buttons(view.element).find((b) =>
            allText(b).includes(text));
        btn.focus = () => { btn._focused = true; doc.activeElement = btn; };
        return btn;
    };
    // M1 incoming: async second show keeps Accept focus.
    const doc = focusDoc();
    const view = new IncomingChallengeView({
        document: doc, onBack: () => {},
        onAccept: async () => ({ ok: true }),
        onDecline: async () => ({ ok: false, reason: "EXPIRED" })
    });
    const challenge = {
        id: "c9", entryFeeUnits: 1_000_000, size: 2,
        creatorUsername: "Rafi_88", canJoin: true,
        canDecline: true,
        expiresAt: new Date(Date.now() + 521_000).toISOString()
    };
    view.show(challenge, {});
    const accept1 = focusable(doc, view, "ACCEPT");
    accept1.focus();
    view.show(challenge, { balanceUnits: 5_000_000, myRating: 1200 });
    const accept2 = buttons(view.element).find((b) =>
        allText(b).includes("ACCEPT"));
    check("F1 re-render refocuses equivalent Accept",
        accept2 !== accept1 && accept2._focused === true);
    // L2 + M1 decline failure: announced, focus returns.
    const decline = focusable(doc, view, "DECLINE");
    decline.focus();
    decline.click();
    await new Promise((r) => setTimeout(r, 10));
    const decline2 = buttons(view.element).find((b) =>
        allText(b).includes("DECLINE"));
    check("F2 decline failure live-announced, focus restored",
        view.statusEl.getAttribute("aria-live") === "polite" &&
        allText(view.statusEl).includes("EXPIRED") &&
        decline2._focused === true);
    // L2 expiry announced; disabled Accept falls back to Back.
    view.show({ ...challenge,
        expiresAt: new Date(Date.now() - 1000).toISOString() }, {});
    const back = buttons(view.element).find((b) =>
        allText(b).includes("Back"));
    check("F3 expiry announced, focus falls back to Back",
        allText(view.statusEl).includes("expired") &&
        back._focused === true);
    view.stop();
    // M1 daily spin refresh keeps Fair play focus.
    const doc2 = focusDoc();
    const spin = new DailySpinView({
        document: doc2,
        walletClient: { getMyWallet: async () => ({
            ok: true, wallet: { availableBalance: 1_000_000 } }) }, // Step454D
        onFairPlay: () => {}
    });
    focusable(doc2, spin, "Fair play").focus();
    await spin.refresh();
    const fair2 = buttons(spin.element).find((b) =>
        allText(b).includes("Fair play"));
    check("F4 spin refresh refocuses Fair play",
        fair2._focused === true);
    // L1/L3 splash semantics + reduced motion.
    const splash = new SplashOverlay({ document: makeDocument() });
    const statuses = [];
    walk(splash.element, (n) => {
        if (n.getAttribute && n.getAttribute("role") === "status") {
            statuses.push(n);
        }
    });
    check("F5 splash status only on connecting line",
        !splash.element.getAttribute("role") &&
        statuses.length === 1 &&
        allText(statuses[0]).includes("Connecting") &&
        allText(splash.element).includes("18+ only"));
    check("F6 splash reduced-motion block present",
        moduleSrc.includes(
            "@media (prefers-reduced-motion:reduce)") &&
        moduleSrc.includes(".mp-splash__spin{animation:none}"));
}

console.log("G. Step 235 F5: countdown timer lifecycle");
{
    const view = new IncomingChallengeView({
        document: makeDocument(), onBack: () => {},
        onAccept: async () => ({ ok: true }),
        onDecline: async () => ({ ok: true })
    });
    const challenge = {
        id: "c235", entryFeeUnits: 0, size: 2,
        creatorUsername: "Rafi_88", canJoin: true,
        canDecline: true,
        expiresAt: new Date(Date.now() + 521_000).toISOString()
    };
    view.show(challenge, {});
    check("G1 show arms the 1s countdown", view._timer !== null);
    view.stop();
    check("G2 stop clears it (view-switch path, F5)",
        view._timer === null);
    view.show(challenge, {});
    const rearmed = view._timer !== null;
    view.stop();
    check("G3 re-open re-arms, stop clears again",
        rearmed && view._timer === null);
}

console.log("H. Step 247 practice full page (A7 dedupe: spin already a page)");
{
    // Dedupe evidence: Daily Spin is already a registered
    // full page with tab bar mapped; practice was the
    // remaining popup and is now a page the same way.
    check("H1 spin already full page, practice now registered",
        isView(VIEW.DAILY_SPIN) && isView(VIEW.PRACTICE) &&
        main.includes('[VIEW.DAILY_SPIN]: "none"'));
        // Step446C: Practice carries its own navbar
        // (MissingPages223Lazy), global bar mapping is
        // coordinator wiring - not pinned here.
    const model = practiceModel();
    // Step480 cycle48 (2026-12-30) re-baseline: Step468
    // (Sir, 29 Dec 2026) deliberately added the three
    // adaptive practice models between Hard and Human
    // Model, so the picker has 7 levels, not 4. Pin the
    // exact id order (stronger than a count) and that an
    // adaptive id is selectable; default stays Medium.
    check("H2 default Medium, unknown id falls back, Human Model valid",
        model.selected === "MODEL_MEDIUM" &&
        practiceModel("NOPE").selected === "MODEL_MEDIUM" &&
        practiceModel("PRO").selected === "PRO" &&
        practiceModel("MODEL_HARD").selected ===
            "MODEL_HARD" &&
        practiceModel("ADAPTIVE_30").selected ===
            "ADAPTIVE_30" &&
        model.levels.map((l) => l.id).join() ===
            "MODEL_EASY,MODEL_MEDIUM,MODEL_HARD," +
            "ADAPTIVE_40,ADAPTIVE_30,ADAPTIVE_10,PRO" &&
        model.caption === "Practice vs the computer");
    const doc = makeDocument();
    const calls = [];
    const view = new PracticeView({
        document: doc,
        onBack: () => calls.push("back"),
        onStart: (id) => calls.push(`start:${id}`),
        onPracticeQueue: () => calls.push("queue"),
        onCoach: () => calls.push("coach")
    });
    const text = allText(view.element);
    check("H3 caption + levels incl Human Model, free/unranked, honest",
        text.includes("Practice vs the computer") &&
        !text.includes("MODEL") &&
        text.includes("Easy") &&
        text.includes("Medium") &&
        text.includes("Hard") &&
        text.includes("Human Model") &&
        text.includes("Free · Unranked") &&
        text.includes("30 s per shot") &&
        text.includes("No USDT in, none out") &&
        text.includes("a house computer can play if nobody " +
            "joins within 10 seconds") &&
        !/human opponent/i.test(text), text.slice(0, 300));
    check("H4 robot art via slotUrl, back head present",
        slots(view.element).includes("robot-practice-cpu") &&
        buttons(view.element).some((b) =>
            allText(b).includes("Back")));
    const radios = buttons(view.element).filter((b) =>
        b.getAttribute("role") === "radio");
    // Step480 cycle48: 7 radios since Step468 (see H2);
    // exact labels pinned in order via aria-labels.
    check("H5 seven level radios, Medium checked by default",
        radios.length === 7 &&
        radios.map((b) => b.getAttribute("aria-label"))
            .join() ===
            "Practice level Easy,Practice level Medium," +
            "Practice level Hard," +
            "Practice level One USDT 40/60," +
            "Practice level Two USDT 30/70," +
            "Practice level Higher USDT 10/90," +
            "Practice level Human Model" &&
        radios.filter((b) =>
            b.getAttribute("aria-checked") === "true")
            .length === 1 &&
        radios[1].getAttribute("aria-checked") === "true" &&
        radios[1].getAttribute("aria-label") ===
            "Practice level Medium");
    radios[2].click();
    const radios2 = buttons(view.element).filter((b) =>
        b.getAttribute("role") === "radio");
    check("H6 selecting HARD re-renders checked state",
        view.levelId === "MODEL_HARD" &&
        radios2[2].getAttribute("aria-checked") === "true" &&
        radios2[1].getAttribute("aria-checked") === "false");
    check("H7 unknown level refused, choice kept",
        view.select("NOPE") === false &&
        view.levelId === "MODEL_HARD");
    const switches = buttons(view.element).filter((b) =>
        b.getAttribute("role") === "switch");
    check("H8 fixed switches shown on and disabled",
        switches.length === 2 &&
        switches.every((b) => b.disabled &&
            b.getAttribute("aria-checked") === "true") &&
        text.includes("Shot clock") &&
        text.includes("Long aim guide"));
    const byText = (t) => buttons(view.element).find((b) =>
        allText(b).includes(t));
    byText("Start practice").click();
    byText("Play practice online").click();
    byText("Coach and drills").click();
    byText("Back").click();
    check("H9 start/queue/coach/back wired with chosen level",
        calls.join(",") ===
            "start:MODEL_HARD,queue,coach,back",
        calls.join(","));
    view.show();
    check("H10 re-open resets to popup default level",
        view.levelId === "MODEL_MEDIUM");
    check("H11 main wiring: mount/register/nav/HUD exclude",
        main.includes("practiceView.mount(container)") &&
        main.includes("VIEW.PRACTICE, practiceView.element") &&
        main.includes('openStep213Page("practice", VIEW.LOBBY)') &&
        main.includes("name !== VIEW.PRACTICE") &&
        main.includes("lobbyView.startPractice(levelId)") &&
        main.includes("lobbyView.startPracticeQueue()"));
    check("H12 lobby intercept + popup fallback retained",
        lobby.includes("onOpenPractice") &&
        lobby.includes('this.protoPopups.open("practice")') &&
        lobby.includes("startPractice(levelId)") &&
        lobby.includes("startPracticeQueue()"));
}

console.log(`\nMissingPages223: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
