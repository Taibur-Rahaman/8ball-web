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
    REPORT_REASONS, HELP_QUESTIONS, dayLabel,
    venueNameForEntry, historyAmountUnits,
    formatDesignUnits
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
            ok: true, total: 3, wonTotal: 2, hasMore: true,
            offset: 0,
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
            ok: true, total: 3, wonTotal: 2, hasMore: false,
            offset: 2,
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
        text.includes("vs Pla###") && text.includes("WON") &&
        text.includes("LOST"));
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
    check("A5 design footer is the server totals",
        text.includes("3 matches in all · 2 won. " +
            "Amounts are your result on each match, " +
            "in USDT."));
    check("A6 Load more shows while hasMore",
        Boolean(one(view.element, "p3d-trust__load-more")));
    await view.loadMore();
    check("A7 second page appended at offset 2",
        calls[1][1] === 2 &&
        findByClass(view.element, "p3d-trust__history-row")
            .length === 3 &&
        allText(view.element).includes("3 matches in all"));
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
    check("B1 design 102 only: no extra profile-stats grid",
        !one(view.element, "p3d-trust__stats") &&
        !text.includes("120 USDT") &&
        !text.includes("Total winnings") &&
        text.includes("LAST 30 DAYS"));
    check("B2 recent form chips in server order",
        findByClass(view.element, "p3d-trust__form-chip--w")
            .length === 3 &&
        findByClass(view.element, "p3d-trust__form-chip--l")
            .length === 1 &&
        one(view.element, "p3d-trust__recent-form")
            .getAttribute("aria-label") ===
            "Recent form: W, L, W, W");
    check("B3 form sub-line, no non-design last-played",
        text.includes("FORM") &&
        text.includes("Last 4 matches, newest first · 3 won") &&
        !text.includes("Last played"));
    view.allMatchesButton.click();
    check("B4 Match history door reports match-history",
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
    check("B5 no invented stats on empty record",
        !one(view.element, "p3d-trust__stats"));
    check("B6 zero matches is an honest empty state",
        allText(view.element).includes("No matches yet"));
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
check("C2 validation: no reason chosen",
    validateReport({ category: null, message: "x" }) ===
        "Choose what happened.");
check("C3 validation: words are optional (design)",
    validateReport({ category: "bug", message: "  " }) ===
        null);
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
    view.reportsToggle.click(); // Step421E1 toggle
    // Step345 EmptyStates: heading + next-step sub.
    check("C6 own reports start honestly empty",
        allText(view.element).includes("No reports yet") &&
        allText(view.element).includes("listed here with"));
    check("C7 match context is shown",
        allText(view.element).includes("ABOUT THIS MATCH") &&
        allText(view.element).includes("WHAT HAPPENED") &&
        allText(view.element).includes("Match match-9"));

    await view.submit();
    check("C8 submit without a reason is refused in words",
        sent.length === 0 &&
        allText(view.element)
            .includes("Choose what happened."));

    view.chooseCategory("bug");
    // Step436E: radio rows carry aria-checked, not
    // aria-pressed (unsupported on role=radio).
    check("C9 chosen chip is checked",
        view.categoryButtons.bug
            .getAttribute("aria-checked") === "true");
    view.messageEl.value = "The table froze mid-shot.";
    view.messageEl.listeners.input[0]();
    check("C10 design placeholder, words tracked",
        view.messageEl.getAttribute("placeholder") ===
            "Tell us what you saw (optional)" &&
        view.message === "The table froze mid-shot.");
    check("C11 textarea carries the 1000 cap",
        view.messageEl.getAttribute("maxlength") === "1000");

    await view.submit();
    await flush();
    const text = allText(view.element);
    check("C12 payload: category, reason-led message, matchId",
        sent.length === 1 && sent[0].category === "bug" &&
        sent[0].message ===
            "A shot didn’t go where I aimed\n" +
            "The table froze mid-shot." &&
        sent[0].matchId === "match-9");
    check("C13 success is REPORT SENT, honest status home",
        text.includes("REPORT SENT") &&
        text.includes("Match match-9 · " +
            "A shot didn’t go where I aimed") &&
        text.includes("Its status shows below") &&
        !text.includes("answer comes to Notifications") &&
        text.includes("Reference: 7"));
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
    view.reportsToggle.click(); // Step421E1 toggle
    check("C16 reports list failure is honest",
        allText(view.element)
            .includes("Couldn't load your reports."));
    view.chooseCategory("other");
    view.message = "Something happened.";
    await view.submit();
    // Step345 FormErrors: mapped plain sentence, never the
    // raw server message verbatim.
    check("C17 server refusal words are shown",
        allText(view.element)
            .includes("Too many reports just now") &&
        !allText(view.element).includes("Hourly limit"));
}

{
    const view = new ReportProblemView({
        document: makeDocument()
    });
    await view.refresh();
    view.reportsToggle.click(); // Step421E1 toggle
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
    // Step345: Support categories vs Report are distinct
    // doors now, plus Terms and privacy.
    check("D2 links report their ids in order",
        nav.join(",") ===
            "support,match-history,fair-play" /* Step421E1 design three */);
    check("D3 design headings, 120s window open by default",
        text.includes("COMMON QUESTIONS") &&
        text.includes("STILL STUCK?") &&
        text.includes("Message support") &&
        text.includes("120 seconds") &&
        !text.includes("90 seconds") &&
        !text.includes("answer comes to Notifications"));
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
    check("E3 iOS shows the design Share steps",
        view.state === "ios" &&
        text.includes("ADD 8BALLX TO YOUR HOME SCREEN") &&
        text.includes("Tap Share in the browser bar") &&
        text.includes("Choose Add to Home Screen") &&
        text.includes("Opens full screen, without the " +
            "browser bars") &&
        !text.includes("Alerts when") &&
        !text.includes("We ask once") &&
        text.includes("Not now hides this for 14 days. " +
            "It stays in Settings.") &&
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
    check("F3 self variant: design copy at 120s",
        overlay.visible === true &&
        overlay.variant === "self" &&
        text.includes("RECONNECTING") &&
        text.includes("Your connection dropped. " +
            "Trying again.") &&
        text.includes("The server is holding the table") &&
        text.includes("Not back within 120 seconds: " +
            "the match goes to your opponent.") &&
        !text.includes("90 seconds") &&
        overlay.retryButton.style.display === "none");
    check("F4 no deadline, no countdown",
        overlay.countdownEl.style.display === "none" &&
        overlay.countdownEl.textContent === "");

    overlay.showOpponent({
        name: "Pla###", deadline: nowMs + 90_000
    });
    text = allText(overlay.element);
    check("F5 opponent variant with masked name as received",
        overlay.variant === "opponent" &&
        text.includes("Pla### lost connection") &&
        text.includes("Play on. Not back in time: " +
            "the match goes to you.") &&
        !text.includes("you win"));
    check("F6 deadline shows design seconds countdown",
        overlay.countdownEl.style.display === "" &&
        overlay.countdownEl.textContent === "90 s");
    nowMs += 31_000;
    tickFn();
    check("F7 countdown ticks down",
        overlay.countdownEl.textContent === "59 s");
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
        text.includes("Help and support") /* Step353 batch6 design label */ &&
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
    // Step 261: the five pages load lazily (dynamic
    // TrustViews import); only the reconnect overlay is a
    // static import, so it paints instantly on disconnect.
    // Step 269: SupportClient (sole shell use is the lazy
    // Report page) loads dynamically with that page too.
    check("G11 main3d lazy-loads TrustViews + SupportClient, eager overlay",
        main.includes('import("./ui/TrustViews.js")') &&
        !main.includes('from "./ui/TrustViews.js"') &&
        main.includes('from "./ui/ReconnectOverlay.js"') &&
        !main.includes(
            'import SupportClient from "../network/SupportClient.js"') &&
        main.includes(
            'import("../network/SupportClient.js")'));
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
    check("G14b retry/prize/deadline/opponent/report wired",
        main.includes("network.socket.connect()") &&
        main.includes("opponentName: opponentSeatName()") &&
        main.includes("prizeUnits: currentPrizeUnits()") &&
        main.includes('"pool:playerReconnectDeadline"') &&
        main.includes("deadline: deadlineClientMs(payload)") &&
        main.includes('id === "match-history"'));
    check("G15 add-to-home adopts the shared install prompt",
        main.includes(
            "addToHomeView.setInstallPrompt(installPrompt)"));
    check("G16 overlay is mounted, never registered",
        main.includes("reconnectOverlay.mount(container)") &&
        !main.includes("register(VIEW.RECONNECT"));
}

section("H. design-extraction details + coins hidden");
{
    check("H1 design reasons mapped to backend categories",
        REPORT_REASONS.map((r) => r.category).join(",") ===
            "bug,payment,match,match,match,other");
    check("H2 six help questions, 120s not 90s",
        HELP_QUESTIONS.length === 6 &&
        HELP_QUESTIONS[2].a.includes("120 seconds") &&
        !JSON.stringify(HELP_QUESTIONS).includes("90 seconds"));
    check("H3 day labels",
        dayLabel(new Date().toISOString()) === "Today" &&
        dayLabel(new Date(Date.now() - 86400000).toISOString()) === "Yesterday");
    // Step 261: the shared sheet moved to trustShared.js
    // (eager, with the overlay); same rules, new home.
    const trust = read("../trustShared.js");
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
        (home.includes('coinsPill.node.style.display = "none"') ||
            home.includes('refs.coinsPillEl = el("div", "fh-hidden"')) &&
        wallet.includes('coinsCard.style.display = "none"'));
    check("H6 home venue strip hidden (mode before table)",
        home.includes('ven.style.display = "none"') ||
        home.includes('refs.venueTrack = el("div", "fh-hidden")'));
    const popups = read("../ProtoPopupScreens.js"); // Step 275: bodies moved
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
                potRateDelta: 0.03,
                pottingShotsInWindow: 21, shotsInWindow: 50,
                successfulBreaksInWindow: 1,
                breaksInWindow: 2 } }; } }
    });
    await yg.refresh();
    const ygText = allText(yg.element);
    check("H8 design shot cards: values, delta words, sublines",
        ygText.includes("LAST 30 DAYS · 9 MATCHES") &&
        yg.shotStatEls["POT RATE"].textContent === "42%" &&
        yg.shotStatEls["BREAK SUCCESS"].textContent === "—" &&
        yg.shotStatEls["AVERAGE SHOT TIME"].textContent ===
            "8.4 s" &&
        yg.shotStatEls["LONGEST RUN"].textContent ===
            "5 balls" &&
        ygText.includes("Up 3 points") &&
        ygText.includes("21 of 50 shots potted") &&
        ygText.includes("A ball down on 1 of 2 breaks") &&
        ygText.includes("Out of your 30 seconds") &&
        ygText.includes("From your last 30 days: 9 " +
            "matches. Arrows compare with the 30 days " +
            "before. With this few matches, the numbers " +
            "move a lot."));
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
    check("H9 day group + design tap detail",
        allText(hist.element).includes("TODAY") &&
        allText(hist.element).includes("Won · vs Rah###") &&
        allText(hist.element).includes("REPORT A PROBLEM"));
    hist.replayButton.click(); hist.reportMatchButton.click();
    check("H10 Replay/Report callbacks carry the match",
        replayed && replayed.matchId === "m1" &&
        reported && reported.matchId === "m1");
}

section("I. Step 214 pixel-pass design rows");
{
    check("I1 venue from exact entry fee, none for custom stake",
        venueNameForEntry(1_000_000) === "Downtown London" &&
        venueNameForEntry(2_000_000) ===
            "Sydney Harbour Lounge" &&
        venueNameForEntry(3_000_000) === "" &&
        venueNameForEntry(null) === "");
    check("I2 design amount is NET +0.80 / -1 at 1 USDT",
        historyAmountUnits({ won: true, entryFeeUnits: 1_000_000,
            potUnits: 2_000_000 }) === 800_000 &&
        historyAmountUnits({ won: false,
            entryFeeUnits: 1_000_000,
            potUnits: 2_000_000 }) === -1_000_000 &&
        historyAmountUnits({ won: true }) === null &&
        historyAmountUnits(null) === null);
    const hist = new MatchHistoryView({
        document: makeDocument(),
        profileClient: { async getHistory() { return { ok: true,
            history: [
                { matchId: "w1",
                    playedAt: new Date().toISOString(),
                    opponent: "Rah###", won: true,
                    entryFeeUnits: 1_000_000,
                    potUnits: 2_000_000, ratingDelta: 16,
                    xpAwarded: 132 },
                { matchId: "l1",
                    playedAt: new Date().toISOString(),
                    opponent: "Sak###", won: false,
                    entryFeeUnits: 1_000_000,
                    potUnits: 2_000_000, ratingDelta: -18,
                    xpAwarded: 40 }
            ], total: 2, wonTotal: 1, hasMore: false,
            offset: 0, limit: 20 }; } }
    });
    await hist.refresh();
    const text = allText(hist.element);
    check("I3 rows WON/LOST, venue·time only, net amount",
        text.includes("WON") && text.includes("LOST") &&
        text.includes("Downtown London ·") &&
        !text.includes("Entry 1") &&
        !text.includes("Pot 2") &&
        !text.includes("Rating") &&
        text.includes("+0.80") &&
        text.includes("−1.00") &&
        text.includes("2 matches in all · 1 won."));
}

section("J. Step 214 exact-copy fixtures");
{
    // Design history: +0.80 win / -2.00 loss, footer 42/24,
    // detail k/v + meta, void row.
    const hist = new MatchHistoryView({
        document: makeDocument(),
        onReplay: () => {}, onReport: () => {},
        profileClient: { async getHistory() { return { ok: true,
            history: [
                { matchId: "48213abcdef", won: true,
                    opponent: "Rafi_88",
                    entryFeeUnits: 1_000_000,
                    potUnits: 2_000_000,
                    ratingBefore: 1246, ratingAfter: 1260,
                    startedAt: "2026-12-20T18:00:00",
                    playedAt: "2026-12-20T18:06:40" },
                { matchId: "48197abcdef", won: false,
                    opponent: "Rafi_88",
                    entryFeeUnits: 2_000_000,
                    potUnits: 4_000_000,
                    ratingBefore: 1258, ratingAfter: 1246,
                    playedAt: "2026-12-20T17:20:00" },
                { matchId: "47902abcdef", won: false,
                    void: true, opponent: "Shuvo_7",
                    entryFeeUnits: 1_000_000,
                    potUnits: 2_000_000,
                    playedAt: "2026-12-19T19:02:00" }
            ], total: 42, wonTotal: 24, hasMore: false,
            offset: 0, limit: 20 }; } }
    });
    await hist.refresh();
    let text = allText(hist.element);
    check("J1 design rows + footer 42/24",
        text.includes("+0.80") && text.includes("−2.00") &&
        text.includes("VOID") && text.includes("0.00") &&
        text.includes("42 matches in all · 24 won. " +
            "Amounts are your result on each match, " +
            "in USDT."));
    findByClass(hist.element, "p3d-trust__history-row")[0]
        .click();
    text = allText(hist.element);
    check("J2 win detail design k/v + meta",
        text.includes("Pot, two entries of 1.00") &&
        text.includes("2.00") &&
        text.includes("Fee, 10%") &&
        text.includes("−0.20") &&
        text.includes("Your entry") &&
        text.includes("−1.00") &&
        text.includes("Up on this match") &&
        text.includes("+0.80 USDT") &&
        text.includes("Rating 1,246 → 1,260 · " +
            "6 min 40 s · Match 48213abc") &&
        text.includes("REPLAY"));
    findByClass(hist.element, "p3d-trust__history-row")[1]
        .click();
    text = allText(hist.element);
    check("J3 loss detail design k/v",
        text.includes("Pot, two entries of 2.00") &&
        text.includes("Rafi_88 got") &&
        text.includes("3.60") &&
        text.includes("Your entry, not returned") &&
        text.includes("−2.00 USDT"));
    check("J4 design money format",
        formatDesignUnits(800000, { sign: true }) === "+0.80" &&
        formatDesignUnits(-2000000) === "−2.00" &&
        formatDesignUnits(0) === "0.00" &&
        formatDesignUnits(1234567) === "1.234567");
}

{
    // Design stats fixture.
    const yg = new YourGameView({
        document: makeDocument(), onNavigate: () => {},
        profileClient: { async getYourGame() { return { ok: true,
            yourGame: { matchesPlayed: 42,
                matchesInWindow: 18, potRate: 0.61,
                potRateDelta: 0.04,
                pottingShotsInWindow: 148, shotsInWindow: 243,
                breakSuccess: 0.46, breakSuccessDelta: 0.08,
                successfulBreaksInWindow: 6, breaksInWindow: 13,
                avgShotTimeMs: 11200, avgShotTimeMsDelta: -1400,
                longestRun: 5, longestRunDelta: 0,
                recentForm: ["W","L","W","W","L","W","W",
                    "L","W","W"] } }; } }
    });
    await yg.refresh();
    const text = allText(yg.element);
    check("J5 design stats copy",
        text.includes("LAST 30 DAYS · 18 MATCHES") &&
        text.includes("61%") && text.includes("Up 4 points") &&
        text.includes("148 of 243 shots potted") &&
        text.includes("46%") && text.includes("Up 8 points") &&
        text.includes("A ball down on 6 of 13 breaks") &&
        text.includes("11.2 s") &&
        text.includes("1.4 s quicker") &&
        text.includes("Out of your 30 seconds") &&
        text.includes("5 balls") &&
        text.includes("No change") &&
        text.includes("Last 10 matches, newest first · " +
            "7 won") &&
        text.includes("Match history") &&
        text.includes("From your last 30 days: 18 matches."));
}

{
    // Report: exact reasons, optional words, sent panel.
    const sent = [];
    const view = new ReportProblemView({
        document: makeDocument(),
        onNavigate: () => {},
        supportClient: {
            async reportProblem(payload) {
                sent.push(payload);
                return { ok: true, report: { id: 9 } };
            },
            async myReports() {
                return { ok: true, reports: [] };
            }
        }
    });
    view.setMatchContext({ matchId: "48213abcdef",
        won: true, opponent: "Rafi_88",
        entryFeeUnits: 1_000_000,
        playedAt: new Date().toISOString() });
    const text = allText(view.element);
    check("J6 exact six reasons + server-record copy",
        REPORT_REASONS.map((r) => r.label).join("|") ===
            "A shot didn’t go where I aimed|" +
            "The result or the payout looks wrong|" +
            "The other player was abusive in chat|" +
            "I think the other player cheated|" +
            "A connection problem cost me the match|" +
            "Something else" &&
        text.includes("Won · vs Rafi_88") &&
        text.includes("Downtown London") &&
        text.includes("The server keeps its own record " +
            "of every shot. We check your report " +
            "against it.") &&
        text.includes("SEND REPORT"));
    view.chooseReason("cheated");
    await view.submit();
    check("J7 optional words: reason alone sends",
        sent.length === 1 && sent[0].category === "match" &&
        sent[0].message ===
            "I think the other player cheated" &&
        allText(view.element).includes("REPORT SENT") &&
        allText(view.element).includes("BACK TO HISTORY") &&
        !allText(view.element).includes("NOTIFICATIONS"));
}

{
    const help = new HelpView({
        document: makeDocument(), onNavigate: () => {} });
    check("J8 exact help Q/A at 120 seconds",
        HELP_QUESTIONS.map((x) => x.q).join("|") ===
            "How is a match judged?|" +
            "What does a match cost?|" +
            "What if my connection drops?|" +
            "When does a withdrawal arrive?|" +
            "Something looked wrong in a match|" +
            "I want to play less" &&
        HELP_QUESTIONS[1].a.includes("winner gets 1.80") &&
        // Step454E: withdrawals are OFF in beta - the
        // answer must say so, not describe a live rail.
        HELP_QUESTIONS[3].a.startsWith(
            "Withdrawals are off in this beta") &&
        allText(help.element).includes("Fair play") &&
        allText(help.element).includes(
            "Every match, with the pot, the fee and " +
            "your result"));
}

{
    let retries = 0;
    const overlay = new ReconnectOverlay({
        document: makeDocument(),
        now: () => 1_000_000,
        setIntervalFn: () => 1, clearIntervalFn: () => {}
    });
    overlay.showSelf({ deadline: 1_000_000 + 72_000,
        opponentName: "Rafi_88",
        onRetry: () => { retries += 1; } });
    let text = allText(overlay.element);
    check("J9 reconnect countdown + TRY AGAIN NOW wired",
        overlay.countdownEl.textContent === "72 s" &&
        text.includes("left to get back, out of 120") &&
        text.includes("balls, turn and pot stay exactly " +
            "as they were.") &&
        text.includes("Your 30-second shot clock keeps " +
            "running. A shot that times out is a foul, " +
            "not a loss.") &&
        text.includes("If both players drop, the match " +
            "is cancelled and both entries are returned.") &&
        overlay.retryButton.style.display === "");
    overlay.retryButton.click();
    check("J10 retry tap reaches the caller", retries === 1);
    overlay.showOpponent({ name: "Rafi_88",
        deadline: 1_000_000 + 64_000,
        prizeUnits: 1_800_000 });
    text = allText(overlay.element);
    check("J11 opponent away with known prize",
        text.includes("Rafi_88 lost connection") &&
        text.includes("Play on. Not back in time: " +
            "you win 1.80 USDT") &&
        overlay.countdownEl.textContent === "64 s");
}

{
    let backs = 0;
    const view = new AddToHomeView({
        document: makeDocument(),
        window: fakeWin(),
        navigator: { userAgent: "Mozilla/5.0 (iPhone)",
            platform: "iPhone", maxTouchPoints: 5 },
        onBack: () => { backs += 1; }
    });
    const text = allText(view.element);
    check("J12 install sheet exact copy, honest omissions",
        text.includes("A few seconds. Nothing to " +
            "download from a store.") &&
        text.includes("One tap from your Home Screen " +
            "back to the table") &&
        text.includes("GOT IT") && text.includes("Not now") &&
        !text.includes("alerts only work"));
    view.gotItButton.click();
    check("J13 GOT IT leaves the sheet", backs === 1);
}


console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
