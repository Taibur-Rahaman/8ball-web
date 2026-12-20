// ============================================================
// TRUST VIEWS (Step 213, design artboards 90-103)
// ============================================================
//
//   A  Match history: rows as sent, pagination, honest
//      empty / error / load-more failure
//   B  Your game: real stats, null win rate is a dash,
//      recent form, All matches door, empty / error
//   C  Report a problem: validation, counter, submit
//      states, RECEIVED, own reports list
//   D  Help: links only when wired, honest copy
//   E  Add to Home Screen: prompt / iOS / installed /
//      fallback states over the real InstallPrompt
//   F  Reconnect overlay: self / opponent, countdown only
//      with a deadline, mm:ss formatting, aria-live
//   G  Profile + Settings doors, portrait scroll pin,
//      view registration, main3d wiring
//
// Run: node src/game3d/ui/tests/TrustViewsTest.js

import fs from "node:fs";

import {
    MatchHistoryView, YourGameView, ReportProblemView,
    HelpView, AddToHomeView, ReconnectOverlay,
    validateReport, formatCountdown, REPORT_CATEGORIES,
    REPORT_MESSAGE_MAX, HELP_LINKS, HISTORY_PAGE_SIZE,
    REPORT_REASONS, HELP_QUESTIONS, dayLabel
} from "../TrustViews.js";
import ProfileView from "../ProfileView.js";
import SettingsView from "../SettingsView.js";
import InstallPrompt from "../InstallPrompt.js";
import ViewState, { VIEW, isView } from "../ViewState.js";

import {
    makeDocument, allText, findByClass, walk,
    makeProfileClient
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const one = (root, token) => findByClass(root, token)[0];
const flush = () => new Promise((r) => setTimeout(r, 0));

console.log("\nTRUST VIEWS\n");

// ============================================================
section("A. match history");
// ============================================================

{
    const calls = [];
    const pages = {
        0: {
            ok: true, total: 3, hasMore: true, offset: 0,
            limit: HISTORY_PAGE_SIZE,
            history: [
                { matchId: "m1", playedAt: "2026-08-24T10:00:00Z",
                    opponent: "Pla###", won: true,
                    entryFeeUnits: 10_000_000,
                    potUnits: 20_000_000, ratingDelta: 16,
                    xpAwarded: 132 },
                { matchId: "m2", playedAt: "2026-08-23T10:00:00Z",
                    opponent: "<img src=x onerror=1>", won: false,
                    entryFeeUnits: 5_000_000,
                    potUnits: 10_000_000, ratingDelta: -18,
                    xpAwarded: 75 }
            ]
        },
        2: {
            ok: true, total: 3, hasMore: false, offset: 2,
            limit: HISTORY_PAGE_SIZE,
            history: [
                { matchId: "m3", playedAt: "2026-08-22T10:00:00Z",
                    opponent: "Opp###", won: true,
                    entryFeeUnits: 2_000_000,
                    potUnits: 4_000_000, ratingDelta: 9,
                    xpAwarded: 60 }
            ]
        }
    };
    const view = new MatchHistoryView({
        document: makeDocument(),
        profileClient: {
            async getHistory(limit, offset) {
                calls.push([limit, offset]);
                return pages[offset];
            }
        }
    });
    await view.refresh();
    const text = allText(view.element);
    check("A1 rows render masked opponent as received",
        text.includes("vs Pla###") && text.includes("WIN") &&
        text.includes("LOSS"));
    check("A2 opponent text is textContent, never markup",
        one(view.element, "p3d-trust__opponent") !== undefined &&
        findByClass(view.element, "p3d-trust__history-row")
            .length === 2 &&
        text.includes("<img src=x onerror=1>"));
    let markupLeak = false;
    walk(view.element, (n) => {
        if (typeof n.innerHTML === "string" &&
            n.innerHTML.includes("onerror")) markupLeak = true;
    });
    check("A3 no user text reaches innerHTML", !markupLeak);
    check("A4 first page asked with limit and offset 0",
        JSON.stringify(calls[0]) ===
            JSON.stringify([HISTORY_PAGE_SIZE, 0]));
    check("A5 count line is the server total",
        text.includes("2 of 3 matches"));
    check("A6 Load more shows while hasMore",
        Boolean(one(view.element, "p3d-trust__load-more")));
    await view.loadMore();
    check("A7 second page appended at offset 2",
        calls[1][1] === 2 &&
        findByClass(view.element, "p3d-trust__history-row")
            .length === 3 &&
        allText(view.element).includes("3 of 3 matches"));
    check("A8 Load more gone when hasMore is false",
        !one(view.element, "p3d-trust__load-more"));
}

{
    const view = new MatchHistoryView({
        document: makeDocument(),
        profileClient: {
            async getHistory() {
                return { ok: true, history: [], total: 0,
                    hasMore: false, offset: 0 };
            }
        }
    });
    await view.refresh();
    check("A9 honest empty state",
        allText(view.element).includes("No matches yet") &&
        !one(view.element, "p3d-trust__load-more"));
}

{
    let fail = true;
    const view = new MatchHistoryView({
        document: makeDocument(),
        profileClient: {
            async getHistory() {
                return fail
                    ? { ok: false, reason: "NETWORK" }
                    : { ok: true, history: [], total: 0,
                        hasMore: false, offset: 0 };
            }
        }
    });
    await view.refresh();
    check("A10 failed load says so with a retry",
        allText(view.element)
            .includes("Couldn't load your matches."));
    fail = false;
    one(view.element, "p3d-trust__error")
        .children.forEach((c) => {
            if (c.listeners && c.listeners.click) c.click();
        });
    await flush();
    check("A11 retry recovers to the empty state",
        allText(view.element).includes("No matches yet"));
}

{
    // Load-more failure keeps the rows already on screen.
    let page = 0;
    const view = new MatchHistoryView({
        document: makeDocument(),
        profileClient: {
            async getHistory() {
                page += 1;
                return page === 1
                    ? { ok: true, total: 5, hasMore: true,
                        offset: 0, history: [{ won: true,
                            opponent: "Aaa###" }] }
                    : { ok: false, reason: "NETWORK" };
            }
        }
    });
    await view.refresh();
    await view.loadMore();
    check("A12 load-more failure keeps rows and says so",
        findByClass(view.element, "p3d-trust__history-row")
            .length === 1 &&
        allText(view.element)
            .includes("Couldn't load more matches."));
}

// ============================================================
section("B. your game");
// ============================================================

{
    const nav = [];
    const view = new YourGameView({
        document: makeDocument(),
        onNavigate: (id) => nav.push(id),
        profileClient: {
            async getYourGame() {
                return { ok: true, yourGame: {
                    matchesPlayed: 25, wins: 18, losses: 7,
                    winRate: 72, rating: 1372, level: 3,
                    xp: 350, currentStreak: 3, bestStreak: 6,
                    totalWinningsUnits: 120_000_000,
                    recentForm: ["W", "L", "W", "W"],
                    lastPlayedAt: "2026-08-24T10:00:00Z"
                } };
            }
        }
    });
    await view.refresh();
    const text = allText(view.element);
    check("B1 real stats render as sent",
        view.statEls.Matches.textContent === "25" &&
        view.statEls.Wins.textContent === "18" &&
        view.statEls["Win rate"].textContent === "72%" &&
        view.statEls.Rating.textContent === "1372" &&
        text.includes("120 USDT"));
    check("B2 recent form chips in server order",
        findByClass(view.element, "p3d-trust__form-chip--w")
            .length === 3 &&
        findByClass(view.element, "p3d-trust__form-chip--l")
            .length === 1 &&
        one(view.element, "p3d-trust__recent-form")
            .getAttribute("aria-label") ===
            "Recent form: W, L, W, W");
    check("B3 last played renders",
        text.includes("Last played"));
    view.allMatchesButton.click();
    check("B4 All matches door reports match-history",
        nav[0] === "match-history");
}

{
    const view = new YourGameView({
        document: makeDocument(),
        profileClient: {
            async getYourGame() {
                return { ok: true, yourGame: {
                    matchesPlayed: 0, wins: 0, losses: 0,
                    winRate: null, rating: 1000, level: 1,
                    xp: 0, currentStreak: 0, bestStreak: 0,
                    totalWinningsUnits: 0, recentForm: [],
                    lastPlayedAt: null
                } };
            }
        }
    });
    await view.refresh();
    check("B5 null win rate is a dash, never 0%",
        view.statEls["Win rate"].textContent === "—");
    check("B6 zero matches is an honest empty state",
        allText(view.element).includes("No matches yet") &&
        allText(view.element).includes("Last played —"));
    check("B7 no All matches door when unwired",
        !one(view.element, "p3d-trust__all-matches"));
}

{
    const view = new YourGameView({
        document: makeDocument(),
        profileClient: {
            async getYourGame() {
                return { ok: false, reason: "NETWORK" };
            }
        }
    });
    await view.refresh();
    check("B8 failed load says so, no invented stats",
        allText(view.element)
            .includes("Couldn't load your game.") &&
        !one(view.element, "p3d-trust__stats"));
}

// ============================================================
section("C. report a problem");
// ============================================================

check("C1 categories are the contract five",
    REPORT_CATEGORIES.map((c) => c.id).join(",") ===
        "match,payment,account,bug,other");
check("C2 validation: no category",
    validateReport({ category: null, message: "x" }) ===
        "Choose what this is about.");
check("C3 validation: empty message",
    validateReport({ category: "bug", message: "  " }) ===
        "Tell us what happened.");
check("C4 validation: over the cap",
    validateReport({ category: "bug",
        message: "x".repeat(REPORT_MESSAGE_MAX + 1) }) !== null);
check("C5 validation: a real report passes",
    validateReport({ category: "match",
        message: "The shot froze." }) === null);

{
    const sent = [];
    let reports = [];
    const view = new ReportProblemView({
        document: makeDocument(),
        matchId: "match-9",
        supportClient: {
            async reportProblem(payload) {
                sent.push(payload);
                reports = [{
                    id: 7, category: payload.category,
                    status: "received",
                    createdAt: "2026-12-20T10:00:00Z",
                    message: payload.message
                }];
                return { ok: true, report: {
                    id: 7, category: payload.category,
                    status: "received",
                    createdAt: "2026-12-20T10:00:00Z" } };
            },
            async myReports() {
                return { ok: true, reports };
            }
        }
    });
    await view.refresh();
    check("C6 own reports start honestly empty",
        allText(view.element).includes("No reports yet."));
    check("C7 match context is shown",
        allText(view.element).includes("About this match") &&
        allText(view.element).includes("Match match-9"));

    await view.submit();
    check("C8 submit without a category is refused in words",
        sent.length === 0 &&
        allText(view.element)
            .includes("Choose what this is about."));

    view.chooseCategory("bug");
    check("C9 chosen chip is pressed",
        view.categoryButtons.bug
            .getAttribute("aria-pressed") === "true");
    view.messageEl.value = "The table froze mid-shot.";
    view.messageEl.listeners.input[0]();
    check("C10 counter follows the message",
        view.counterEl.textContent ===
            `${"The table froze mid-shot.".length} / 1000`);
    check("C11 textarea carries the 1000 cap",
        view.messageEl.getAttribute("maxlength") === "1000");

    await view.submit();
    await flush();
    const text = allText(view.element);
    check("C12 payload is category, message, matchId",
        sent.length === 1 && sent[0].category === "bug" &&
        sent[0].message === "The table froze mid-shot." &&
        sent[0].matchId === "match-9");
    check("C13 success shows RECEIVED and the reference",
        text.includes("Report received.") &&
        text.includes("Reference: 7") &&
        Boolean(one(view.element, "p3d-trust__received")));
    check("C14 the report joins Your reports from the server",
        text.includes("Something broke") &&
        one(view.element, "p3d-trust__report-status")
            .textContent === "RECEIVED");
    check("C15 message clears after sending",
        view.message === "");
}

{
    const view = new ReportProblemView({
        document: makeDocument(),
        supportClient: {
            async reportProblem() {
                return { ok: false, reason: "RATE_LIMITED",
                    message: "Hourly limit reached." };
            },
            async myReports() {
                return { ok: false, reason: "NETWORK" };
            }
        }
    });
    await view.refresh();
    check("C16 reports list failure is honest",
        allText(view.element)
            .includes("Couldn't load your reports."));
    view.chooseCategory("other");
    view.message = "Something happened.";
    await view.submit();
    check("C17 server refusal words are shown",
        allText(view.element)
            .includes("Hourly limit reached."));
}

{
    const view = new ReportProblemView({
        document: makeDocument()
    });
    await view.refresh();
    view.chooseCategory("account");
    view.message = "Locked out.";
    await view.submit();
    check("C18 no client, no pretend success",
        allText(view.element)
            .includes("Reporting isn't available right now.") &&
        allText(view.element)
            .includes("Your reports aren't available"));
}

// ============================================================
section("D. help");
// ============================================================

{
    const nav = [];
    const view = new HelpView({
        document: makeDocument(),
        onNavigate: (id) => nav.push(id)
    });
    const text = allText(view.element);
    check("D1 every help link renders",
        HELP_LINKS.every(({ label }) => text.includes(label)));
    for (const { id } of HELP_LINKS) {
        view.linkButtons[id].click();
    }
    check("D2 links report their ids in order",
        nav.join(",") ===
            "fair-play,limits,muted,report,add-to-home");
    check("D3 honest copy: 120s window, MODEL labelled",
        text.includes("120 seconds") &&
        text.includes("labelled") && text.includes("MODEL"));
    check("D4 no fake support hours or response promise",
        !/24\/7|within \d+ hours|response time/i.test(text));

    const bare = new HelpView({ document: makeDocument() });
    check("D5 unwired help has no dead rows",
        !one(bare.element, "p3d-trust__help-links"));
}

// ============================================================
section("E. add to home screen");
// ============================================================

const fakeWin = (standalone = false) => ({
    listeners: {},
    addEventListener(type, fn) {
        (this.listeners[type] ||= []).push(fn);
    },
    matchMedia: () => ({ matches: standalone })
});
const desktopNav = {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
    platform: "Linux x86_64", maxTouchPoints: 0
};

{
    const view = new AddToHomeView({
        document: makeDocument(),
        window: fakeWin(), navigator: desktopNav
    });
    check("E1 no offer is an honest fallback",
        view.state === "fallback" &&
        allText(view.element)
            .includes("hasn't offered an install option"));
}

{
    const view = new AddToHomeView({
        document: makeDocument(),
        window: fakeWin(true), navigator: desktopNav
    });
    check("E2 already installed says so",
        view.state === "installed" &&
        allText(view.element)
            .includes("already playing as an app"));
}

{
    const view = new AddToHomeView({
        document: makeDocument(),
        window: fakeWin(),
        navigator: { userAgent: "Mozilla/5.0 (iPhone)",
            platform: "iPhone", maxTouchPoints: 5 }
    });
    const text = allText(view.element);
    check("E3 iOS shows the Share steps",
        view.state === "ios" &&
        text.includes("Share") &&
        text.includes("Add to Home Screen") &&
        one(view.element, "p3d-trust__ios-steps")
            .children.length === 3);
}

{
    // The real InstallPrompt, offered by the browser.
    const win = fakeWin();
    const storage = {
        data: {},
        getItem(k) { return this.data[k] ?? null; },
        setItem(k, v) { this.data[k] = String(v); }
    };
    const prompt = new InstallPrompt({
        window: win, document: makeDocument(),
        navigator: desktopNav, storage
    }).start();
    let prompted = 0;
    for (const fn of win.listeners.beforeinstallprompt || []) {
        fn({
            preventDefault() {},
            async prompt() { prompted += 1; },
            userChoice: Promise.resolve({ outcome: "accepted" })
        });
    }
    const view = new AddToHomeView({
        document: makeDocument(),
        window: fakeWin(), navigator: desktopNav,
        installPrompt: prompt
    });
    check("E4 browser offer shows INSTALL",
        view.state === "prompt" &&
        Boolean(view.installButton) &&
        allText(view.element).includes("INSTALL"));
    await view.install();
    check("E5 INSTALL plays the browser offer once",
        prompted === 1);
    check("E6 accepted install lands on installed state",
        view.state === "installed" &&
        prompt.installed === true);
}

// ============================================================
section("F. reconnect overlay");
// ============================================================

check("F1 countdown formatting mm:ss",
    formatCountdown(0) === "0:00" &&
    formatCountdown(9000) === "0:09" &&
    formatCountdown(61000) === "1:01" &&
    formatCountdown(120000) === "2:00" &&
    formatCountdown(-5000) === "0:00" &&
    formatCountdown(NaN) === "0:00");

{
    let nowMs = 1_000_000;
    let tickFn = null;
    let cleared = 0;
    const overlay = new ReconnectOverlay({
        document: makeDocument(),
        now: () => nowMs,
        setIntervalFn: (fn) => { tickFn = fn; return 42; },
        clearIntervalFn: () => { cleared += 1; }
    });
    check("F2 hidden until shown", overlay.visible === false);

    overlay.showSelf();
    let text = allText(overlay.element);
    check("F3 self variant: title and 120s window copy",
        overlay.visible === true &&
        overlay.variant === "self" &&
        text.includes("Reconnecting") &&
        text.includes("120 seconds"));
    check("F4 no deadline, no countdown",
        overlay.countdownEl.style.display === "none" &&
        overlay.countdownEl.textContent === "");

    overlay.showOpponent({
        name: "Pla###", deadline: nowMs + 90_000
    });
    text = allText(overlay.element);
    check("F5 opponent variant with masked name as received",
        overlay.variant === "opponent" &&
        text.includes("Opponent reconnecting") &&
        text.includes("Pla### lost connection"));
    check("F6 deadline shows mm:ss countdown",
        overlay.countdownEl.style.display === "" &&
        overlay.countdownEl.textContent === "1:30");
    nowMs += 31_000;
    tickFn();
    check("F7 countdown ticks down",
        overlay.countdownEl.textContent === "0:59");
    let live = null;
    walk(overlay.element, (n) => {
        if (n.getAttribute &&
            n.getAttribute("aria-live") === "polite") live = n;
    });
    check("F8 status is aria-live polite", Boolean(live));
    overlay.hide();
    check("F9 hide clears the timer and the card",
        overlay.visible === false && cleared >= 1 &&
        overlay.variant === null);
}

// ============================================================
section("G. doors, registration, wiring");
// ============================================================

{
    const nav = [];
    const profile = new ProfileView({
        document: makeDocument(),
        profileClient: makeProfileClient(),
        onNavigate: (id) => nav.push(id)
    });
    await profile.refresh();
    check("G1 profile carries Your game + All matches",
        Boolean(profile.trustButtons["your-game"]) &&
        Boolean(profile.trustButtons["match-history"]));
    profile.trustButtons["your-game"].click();
    profile.trustButtons["match-history"].click();
    check("G2 profile doors report their ids",
        nav.join(",") === "your-game,match-history");

    const bare = new ProfileView({
        document: makeDocument(),
        profileClient: makeProfileClient()
    });
    await bare.refresh();
    check("G3 unwired profile has no dead doors",
        !one(bare.element, "p3d-profile__your-game"));
}

{
    const nav = [];
    const settings = new SettingsView({
        document: makeDocument(),
        onNavigateTrust: (id) => nav.push(id)
    });
    const text = allText(settings.element);
    check("G4 settings carries Help + Add to Home Screen",
        text.includes("Help and app") &&
        Boolean(settings._controls["trust-help"]) &&
        Boolean(settings._controls["trust-add-to-home"]));
    settings._controls["trust-help"].click();
    settings._controls["trust-add-to-home"].click();
    check("G5 settings rows report help / add-to-home",
        nav.join(",") === "help,add-to-home");
    check("G6 settings body is the .pbd scroller",
        Boolean(one(settings.element, "pbd")));
    const css = read("../SettingsView.js");
    check("G7 portrait scroll fix is pinned in CSS",
        css.includes(".p3d-settings-page .p3d-over__card") &&
        /height:\s*100%/.test(css) &&
        css.includes(".px.p3d-settings .pbd") &&
        css.includes("overflow-y: auto"));
}

{
    const views = new ViewState();
    const names = ["YOUR_GAME", "MATCH_HISTORY",
        "REPORT_PROBLEM", "HELP", "ADD_TO_HOME"];
    check("G8 all five views are known",
        names.every((n) => VIEW[n] === n && isView(n)));
    let ok = true;
    for (const name of names) {
        ok = views.register(VIEW[name], { style: {} }) && ok;
    }
    check("G9 all five register", ok);
    check("G10 show switches to a trust view",
        views.show(VIEW.HELP) === true &&
        views.getCurrentView() === "HELP" &&
        views.isVisible(VIEW.HELP));
}

{
    const main = read("../../main3d.js");
    check("G11 main3d imports TrustViews + SupportClient",
        main.includes('from "./ui/TrustViews.js"') &&
        main.includes(
            'import SupportClient from "../network/SupportClient.js"'));
    check("G12 main3d registers all five views",
        ["VIEW.YOUR_GAME", "VIEW.MATCH_HISTORY",
            "VIEW.REPORT_PROBLEM", "VIEW.HELP",
            "VIEW.ADD_TO_HOME"].every((v) =>
            main.includes(`viewState.register(${v}`) ||
            main.includes(`viewState.register(\n            ${v}`)));
    check("G13 profile ids route from the lobby router",
        main.includes('id === "your-game"') &&
        main.includes('id === "match-history"') &&
        main.includes('id === "help"') &&
        main.includes('id === "add-to-home"'));
    check("G14 reconnect overlay wired to real signals",
        main.includes("new ReconnectOverlay(") &&
        main.includes('network.socket.on("disconnect"') &&
        main.includes('"pool:playerDisconnected"') &&
        main.includes("maskUsername(name)"));
    check("G15 add-to-home adopts the shared install prompt",
        main.includes(
            "addToHomeView.setInstallPrompt(installPrompt)"));
    check("G16 overlay is mounted, never registered",
        main.includes("reconnectOverlay.mount(container)") &&
        !main.includes("register(VIEW.RECONNECT"));
}

section("H. design-extraction details + coins hidden");
{
    check("H1 reason mapping connection/opponent->match, pot->payment, bug->bug",
        REPORT_REASONS.find((r) => r.id === "connection").category === "match" &&
        REPORT_REASONS.find((r) => r.id === "opponent-behaviour").category === "match" &&
        REPORT_REASONS.find((r) => r.id === "payment-pot").category === "payment" &&
        REPORT_REASONS.find((r) => r.id === "bug-other").category === "bug");
    check("H2 six help questions, 120s not 90s",
        HELP_QUESTIONS.length === 6 &&
        HELP_QUESTIONS[0].a.includes("120 seconds") &&
        !JSON.stringify(HELP_QUESTIONS).includes("90 seconds"));
    check("H3 day labels",
        dayLabel(new Date().toISOString()) === "Today" &&
        dayLabel(new Date(Date.now() - 86400000).toISOString()) === "Yesterday");
    const trust = read("../TrustViews.js");
    check("H4 opponent gold banner + reduced motion + sheet",
        trust.includes("p3d-trust-reconnect--opponent") &&
        trust.includes("#F3C649") &&
        trust.includes("prefers-reduced-motion") &&
        trust.includes("p3d-trust-add-home .pbd"));
    const proto = read("../protoPage.js");
    const hud = read("../CurrencyHud.js");
    const home = read("../HomeView.js");
    const wallet = read("../WalletPanel.js");
    check("H5 coins hidden: proto pill, HUD, home pill, wallet card",
        proto.includes('coinsAmount.style.display = "none"') &&
        hud.includes('this.coinsButton.style.display = "none"') &&
        home.includes('coinsPill.node.style.display = "none"') &&
        wallet.includes('coinsCard.style.display = "none"'));
    check("H6 home venue strip hidden (mode before table)",
        home.includes('ven.style.display = "none"'));
    const popups = read("../ProtoPopups.js");
    check("H7 shop coins tab gone, spin claims no prizes/odds",
        popups.includes('["Cues", "Skins"]') &&
        popups.includes("nothing is paid out here") &&
        !popups.includes("Coins or a win box"));
    // Your game shot stats: nulls dash, values shown
    const yg = new YourGameView({
        document: makeDocument(),
        onNavigate: () => {},
        profileClient: { async getYourGame() { return { ok: true,
            yourGame: { matchesPlayed: 9, wins: 5, losses: 4,
                winRate: 55.6, rating: 1200, level: 3, xp: 10,
                currentStreak: 1, bestStreak: 3,
                totalWinningsUnits: 0, recentForm: ["W"],
                lastPlayedAt: null, matchesInWindow: 9,
                potRate: 0.42, breakSuccess: null,
                avgShotTimeMs: 8400, longestRun: 5,
                potRateDelta: 0.03 } }; } }
    });
    await yg.refresh();
    const ygText = allText(yg.element);
    check("H8 last-30 shot cards, dash for null, delta shown",
        ygText.includes("Last 30 days") &&
        yg.shotStatEls["Pot rate"].textContent === "42%" &&
        yg.shotStatEls["Break success"].textContent === "—" &&
        yg.shotStatEls["Average shot time"].textContent === "8.4s" &&
        yg.shotStatEls["Longest run"].textContent === "5" &&
        ygText.includes("+3% vs prior 30 days"));
    // History tap detail with Replay/Report callbacks
    let replayed = null; let reported = null;
    const hist = new MatchHistoryView({
        document: makeDocument(),
        onReplay: (m) => { replayed = m; },
        onReport: (m) => { reported = m; },
        profileClient: { async getHistory() { return { ok: true,
            history: [{ matchId: "m1", playedAt: new Date().toISOString(),
                opponent: "Rah###", won: true, entryFeeUnits: 10000,
                potUnits: 20000, ratingDelta: 12, xpAwarded: 30 }],
            total: 1, hasMore: false, offset: 0, limit: 20 }; } }
    });
    await hist.refresh();
    const row = findByClass(hist.element, "p3d-trust__history-row")[0];
    row.click();
    check("H9 day group + tap detail pot/fee/rating",
        allText(hist.element).includes("Today") &&
        allText(hist.element).includes("Match detail") &&
        allText(hist.element).includes("Entry fee"));
    hist.replayButton.click(); hist.reportMatchButton.click();
    check("H10 Replay/Report callbacks carry the match",
        replayed && replayed.matchId === "m1" &&
        reported && reported.matchId === "m1");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
