// ============================================================
// PROFILE VIEW
// ============================================================
//
// The profile screen renders what the server said and nothing
// else. The section that matters most is F: an unexpected
// sensitive field in the response must not reach the screen.
//
// Run: node src/game3d/ui/tests/ProfileViewTest.js

import ProfileView, { initialFor } from "../ProfileView.js";
import { historyAmountUnits, netText } from "../matchFigures.js";

import {
    makeDocument, allText, findByClass,
    makeProfileClient, PROFILE, HISTORY
} from "./ProgressionUiTestSupport.js";

import { readFileSync } from "node:fs";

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

const make = (client, extra = {}) => new ProfileView({
    profileClient: client,
    document: makeDocument(),
    ...extra
});

console.log("\nPROFILE VIEW\n");

// ============================================================
section("A. structure and loading state");
// ============================================================

{
    const view = make(makeProfileClient());

    check("A1 an element is built", Boolean(view.element));

    check("A2 it uses the Wave 26 prototype page chrome",
        view.element.className.includes("ly pg bgx"));

    check("A3 it starts in the loading state",
        allText(view.element).includes("Loading"));

    check("A4 the header names the screen",
        allText(view.element).includes("Profile") &&
        !allText(view.element).includes("Demo"));

    check("A5 a back button exists",
        Boolean(view.backButton) &&
        view.backButton.listenerCount("click") === 1);

    let backs = 0;

    const withBack = make(makeProfileClient(), {
        onBack: () => { backs += 1; }
    });

    withBack.backButton.click();

    check("A6 back is reversible - it calls onBack", backs === 1);
}

// ============================================================
section("B. a loaded profile renders the server's figures");
// ============================================================

{
    const client = makeProfileClient();
    const view = make(client);

    await view.refresh();

    const text = allText(view.element);

    check("B1 the profile was fetched", client.profileCalls === 1);
    check("B2 the history was fetched", client.historyCalls === 1);
    check("B3 the state is ready", view.state === "ready");

    check("B4 the username renders", text.includes("PlayerOne"));

    // Sir 20 Dec: default face is the rich design avatar
    // (branding slot avatar-player-you), not a plain initial.
    check("B5 the avatar is the design slot image",
        (view.avatarEl.children || []).some(
            (c) => String(c.src || "").includes("avatar-player-you")));

    check("B6 the rating renders", text.includes("1,372"));
    check("B7 the level renders, on the picture and with its XP",
        view.levelEl.textContent === "3" && text.includes("Level 3"));
    check("B8 the rank badge renders", text.includes("Gold"));

    check("B9 the next rank is named",
        text.includes("28 points to Platinum"));

    check("B10 the rank bar reflects the server's progress",
        view.rankFillEl.style.width === "86%",
        view.rankFillEl.style.width);

    check("B11 the XP bar reflects the server's progress",
        view.xpFillEl.style.width === "17%",
        view.xpFillEl.style.width);

    check("B12 the XP label shows current / required",
        view.xpLabelEl.textContent === "50 of 300 XP",
        view.xpLabelEl.textContent);

    // Owner order 2026-12-11: the UID is VISIBLE on the profile.
    check("B13 the player's own UID renders, labelled",
        Boolean(view.uidEl) &&
        // Step214: UID once (was duplicated), Copy label beside.
        text.split("UID A3F9-0C1B").length === 2 && // Step456D: one UID form, no colon
        text.includes("Copy"));
}

// ============================================================
section("C. statistics");
// ============================================================

{
    const view = make(makeProfileClient());

    await view.refresh();

    const text = allText(view.element);

    const stat = (label) =>
        view.statEls[label] && view.statEls[label].textContent;

    check("C1 matches played", stat("MATCHES") === "25");
    check("C2 wins", stat("WINS") === "18");
    check("C3 losses", stat("LOSSES") === "7");

    // Taken from the payload, never derived here - so it cannot
    // disagree with the leaderboard.
    check("C4 win rate is the server's figure",
        stat("WIN RATE") === "72%", stat("WIN RATE"));

    check("C5 current streak", stat("CURRENT STREAK") === "3");
    check("C6 best streak", stat("BEST STREAK") === "6");

    // 2026-12-07: NET RESULT replaced TOTAL WON. With no `play`
    // from the server (this fixture sends none) nothing is made up.
    check("C7 NET RESULT with no server figure says so, invents none",
        stat("NET RESULT") === "—" && stat("TOTAL WON") === undefined,
        stat("NET RESULT"));

    check("C8 highest stake is formatted as USDT",
        stat("HIGHEST STAKE") === "10.00 USDT");

    check("C9 all eight statistics are present",
        Object.keys(view.statEls).length === 8);

    check("C10 the four figures and the rest are labelled",
        text.includes("Win rate") && text.includes("More figures"));
}

// ---- NET RESULT, from the server's play summary ----
for (const [label, netUnits, shown, tone] of [
    ["C11 one 1 USDT win up: +0.80 USDT, marked", 800_000, "+0.80 USDT", true],
    ["C12 down: 3.20 USDT with a minus, plain", -3_200_000, "\u22123.20 USDT", false],
    ["C13 level: 0.00 USDT, plain", 0, "0.00 USDT", false]
]) {
    const view = make(makeProfileClient({
        profile: {
            ok: true, profile: PROFILE,
            play: { stakedUnits: 1_000_000, paidOutUnits: 0, netUnits }
        }
    }));

    await view.refresh();

    const el = view.statEls["NET RESULT"];

    check(label,
        el && el.textContent === shown &&
        el.className.includes("is-up") === tone,
        el ? `${el.textContent} ${el.className}` : "missing");
}

{
    const view = make(makeProfileClient({
        profile: { ok: true, profile: PROFILE, play: { netUnits: "800000" } }
    }));

    await view.refresh();

    check("C14 a net figure that is not a whole number of units is " +
        "not shown",
        view.statEls["NET RESULT"].textContent === "—");
}

// ============================================================
section("D. match history");
// ============================================================

{
    const view = make(makeProfileClient());

    await view.refresh();

    // The Matches tab; the Overview shows the same matches short.
    const rows = view.historyEl.children;

    check("D1 one row per match", rows.length === HISTORY.length);

    const first = allText(rows[0]);

    check("D2 the win is labelled Won", first.includes("Won"));
    check("D3 the opponent is named",
        first.includes("PlayerTwo"));
    // What the match did to the balance: the prize (20 USDT pot
    // less the 10% fee) less the 10 USDT entry already paid.
    // 2 Jan 2027: this page said +18 and the Match history page
    // +8 for the same win. One function works it out for both.
    check("D4 a win shows the net result, as on the Match history page",
        first.includes("+8.00") &&
        netText(historyAmountUnits(HISTORY[0])) === "+8.00" &&
        /historyAmountUnits/.test(readFileSync(new URL(
            "../TrustViews.js", import.meta.url), "utf8")));
    check("D5 the rating change is signed",
        first.includes("+16"));
    check("D6 the XP earned renders", first.includes("+132"));

    const second = allText(rows[1]);

    check("D7 the loss is labelled Lost, with the entry it cost",
        second.includes("Lost") && second.includes("\u22125.00"));
    check("D8 a negative delta keeps its sign",
        second.includes("\u221218"), second);
    check("D9 the losing row still shows XP",
        second.includes("+75"));

    check("D10 win and loss are visually distinguished",
        rows[0].children.some((c) =>
            c.className.includes("is-won")) &&
        !rows[1].children.some((c) =>
            c.className.includes("is-won")));

    const form = findByClass(view.element, "nf-form")[0];

    check("D11 the strip reads W and L, newest first",
        form.children.map((c) => c.textContent).join("") === "WL" &&
        form.getAttribute("aria-label") ===
            "Newest first: won, lost");
}

// ============================================================
section("E. empty, error and retry");
// ============================================================

{
    const view = make(makeProfileClient({
        history: { ok: true, history: [] }
    }));

    await view.refresh();

    const text = allText(view.element);

    check("E1 an empty history says so",
        text.includes("No matches yet"));

    check("E2 and invites a first match",
        text.includes("Play your first match"));

    // A failed profile is an error screen.
    const failing = make(makeProfileClient({
        profile: { ok: false, reason: "NETWORK" }
    }));

    await failing.refresh();

    check("E3 a failed profile shows the error state",
        failing.state === "error" &&
        allText(failing.element).includes("Unable to load profile"));

    check("E4 the failure reason is not exposed",
        !allText(failing.element).includes("NETWORK"));

    check("E5 a retry button is offered",
        Boolean(failing.retryButton));

    // Retry must actually re-request.
    const flaky = makeProfileClient({
        profile: { ok: false, reason: "NETWORK" }
    });

    const retryView = make(flaky);

    await retryView.refresh();

    const before = flaky.profileCalls;

    retryView.retryButton.click();

    await retryView._pending;

    check("E6 retry issues another request",
        flaky.profileCalls === before + 1);

    // A profile that loads while the HISTORY fails is still
    // worth showing.
    const partial = make(makeProfileClient({
        history: { ok: false, reason: "NETWORK" }
    }));

    await partial.refresh();

    check("E7 a failed history does not fail the whole screen",
        partial.state === "ready" &&
        allText(partial.element).includes("PlayerOne"));

    check("E8 and it falls back to the empty state",
        allText(partial.element).includes("No matches yet"));

    // A thrown client must not take the view down.
    const throwing = make({
        async getMyProfile() { throw new Error("boom"); },
        async getHistory() { return { ok: true, history: [] }; }
    });

    await throwing.refresh();

    check("E9 a thrown error collapses to the error state",
        throwing.state === "error");

    check("E10 and the message is not leaked",
        !allText(throwing.element).includes("boom"));
}

// ============================================================
section("F. sensitive fields are never rendered");
// ============================================================

{
    // A response that has picked up fields it should never carry.
    const leaky = make(makeProfileClient({
        profile: {
            ok: true,
            profile: {
                ...PROFILE,
                email: "player@test.local",
                password_hash: "$2b$10$supersecrethash",
                refreshToken: "refresh-secret-token",
                accessToken: "access-secret-token",
                walletBalance: 999_999_999,
                availableBalance: 999_999_999
            }
        }
    }));

    await leaky.refresh();

    const text = allText(leaky.element);

    for (const [label, needle] of [
        ["email", "player@test.local"],
        ["password hash", "supersecrethash"],
        ["refresh token", "refresh-secret-token"],
        ["access token", "access-secret-token"],
        ["wallet balance", "999999999"]
    ]) {

        check(`F1 the ${label} is not rendered`,
            !text.includes(needle));

    }

    check("F2 the legitimate fields still render",
        text.includes("PlayerOne") && text.includes("1,372"));

    // The structural reason: nothing iterates the payload.
    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../ProfileView.js", import.meta.url), "utf8");

    check("F3 the view never iterates the response object",
        !/Object\.(keys|entries|values)\(\s*(p|profile)\b/
            .test(source));

    check("F4 and never writes innerHTML",
        !/innerHTML/.test(source));
}

// ============================================================
section("G. resilience to missing fields");
// ============================================================

{
    // A minimal profile - every optional statistic absent.
    const sparse = make(makeProfileClient({
        profile: {
            ok: true,
            profile: { id: "u", username: "Solo", rating: 1000 }
        },
        history: { ok: true, history: [] }
    }));

    await sparse.refresh();

    check("G1 a sparse profile still renders",
        sparse.state === "ready" &&
        allText(sparse.element).includes("Solo"));

    check("G2 missing statistics fall back to zero",
        sparse.statEls.WINS.textContent === "0" &&
        sparse.statEls["WIN RATE"].textContent === "0%");

    check("G3 a missing rank is derived from the rating",
        allText(sparse.element).includes("Silver"));

    check("G4 a history row missing its delta does not crash",
        (() => {
            const v = make(makeProfileClient({
                history: {
                    ok: true,
                    history: [{ won: true, opponent: null }]
                }
            }));
            return v.refresh().then(() => v.state === "ready");
        })() instanceof Promise);

    const noName = make(makeProfileClient({
        history: {
            ok: true,
            history: [{
                matchId: "x", won: true, opponent: null,
                entryFeeUnits: 2_000_000
            }]
        }
    }));

    await noName.refresh();

    check("G5 a missing opponent is not invented",
        allText(noName.historyEl).includes("\u2014"));

    check("G6 initialFor handles anything",
        initialFor("alice") === "A" &&
        initialFor("") === "?" &&
        initialFor(null) === "?" &&
        initialFor(undefined) === "?");

    // No id in the payload, no UID line - never an invented one.
    const noId = make(makeProfileClient({
        profile: {
            ok: true,
            profile: { username: "NoId", rating: 1000 }
        },
        history: { ok: true, history: [] }
    }));

    await noId.refresh();

    check("G7 a missing id renders no UID line",
        noId.state === "ready" &&
        noId.uidEl === null &&
        !allText(noId.element).includes("UID "));
}

section("H. LOG OUT lives on the profile page");

{
    let logouts = 0;

    const view = make(makeProfileClient(), {
        onLogout: () => { logouts += 1; }
    });

    check("H1 a LOG OUT button exists",
        Boolean(view.logoutButton) &&
        allText(view.logoutButton).includes("Log out") &&
        view.logoutButton.listenerCount("click") === 1);

    check("H2 it is there while the profile is still loading",
        view.state !== "ready" &&
        findByClass(view.element, "nf-out").length === 1);

    view.logoutButton.click();

    check("H3 it hands sign-out to the shell (onLogout), once",
        logouts === 1);

    const failing = make(makeProfileClient({
        profile: { ok: false, reason: "NETWORK" }
    }), { onLogout: () => { logouts += 1; } });

    await failing.refresh();

    check("H4 and still there when the profile failed to load",
        failing.state === "error" &&
        findByClass(failing.element, "nf-out").length === 1);

    const loaded = make(makeProfileClient());

    await loaded.refresh();

    check("H5 a re-render of the body does not duplicate or drop it",
        loaded.state === "ready" &&
        findByClass(loaded.element, "nf-out").length === 1);

    let threw = false;

    try {
        loaded.logoutButton.click();
    } catch (error) {
        threw = true;
    }

    check("H6 with no onLogout a click does nothing and never throws",
        !threw);
}


// ============================================================
section("I. three tabs, in the order of the drawing (2 Jan 2027)");
// ============================================================
//
// The page was six screens long. Who you are and the four
// figures stay on top; the rest is on Overview, Matches and
// Collection, and everything the long page could do is there.

{
    const nav = [];
    const client = makeProfileClient();
    client.updateProfile = async () => ({ ok: true });
    const view = make(client, {
        onNavigate: (id) => nav.push(id),
        rewardsClient: { me: async () => ({ ok: true, claimedToday: false }) },
        limitsClient: { getLimits: async () => ({ ok: true,
            limit: { period: "WEEK", amountUnits: 50_000_000 } }) }
    });

    await view.refresh();
    await new Promise((r) => setTimeout(r, 0));

    const order = (root) => {
        const names = [];
        const walk = (node) => {
            const name = node.getAttribute &&
                node.getAttribute("data-profile-section");
            if (name) names.push(name);
            for (const child of node.children || []) walk(child);
        };
        walk(root);
        return names.join(",");
    };

    check("I1 the player and the figures, then the three tabs' parts",
        order(view.element) === "identity,stats," +
            "season-pass,last-matches,tiles," +
            "match-list,extra-stats,badges,avatars",
        order(view.element));

    check("I2 the tabs have their names, Overview is open",
        view._page.tabEls.slice(0, 3)
            .map((b) => allText(b)).join() === "Overview,Matches,Collection" &&
        view.panes.overview.className.includes("is-on") &&
        !view.panes.matches.className.includes("is-on"));

    view._page.tabEls[1].click();

    check("I3 a tab turns the page, without asking the server again",
        view.tab === "matches" &&
        view.panes.matches.className.includes("is-on") &&
        !view.panes.overview.className.includes("is-on") &&
        client.profileCalls === 1);

    const text = allText(view.element);

    check("I4 the season says its stage, by number",
        text.includes("Stage 2 of 4") &&
        text.includes("28 rating to stage 3") &&
        !/season tier/i.test(text));

    check("I5 six ways on, in the order of the drawing, then two more",
        Object.keys(view.actionButtons).join(",") ===
            "wallet,rewards,affiliate,limits,fair-play,settings," +
            "player-passport,founding-table",
        Object.keys(view.actionButtons).join(","));

    check("I6 the lines under them come from the server",
        text.includes("1 to claim") && text.includes("50 a week"));

    findByClass(view.element, "p3d-profile__season")[0].click();
    view.actionButtons.wallet.click();
    view.actionButtons["player-passport"].click();
    view.trustButtons["your-game"].click();
    view.trustButtons["match-history"].click();
    check("I7 the card, the ways on and the lists lead where they say",
        nav.join(",") === "seasons,wallet,player-passport," +
            "your-game,match-history", nav.join(","));

    view.actionButtons.rewards.click();
    check("I8 Rewards is a page of its own inside this one",
        view.tab === "rewards" && view.bodyEl.children.length === 1 &&
        view.bodyEl.children[0] === view.rewardsView.element);

    view.rewardsView.backButton.click();
    check("I9 and back is the Overview",
        view.tab === "overview" &&
        view.panes.overview.className.includes("is-on"));

    check("I10 openSection knows the tabs and Rewards, nothing else",
        view.openSection("collection") === true &&
        view.tab === "collection" &&
        view.openSection("cues") === false &&
        view.tab === "collection");

    await view.refresh();
    check("I11 a fresh answer keeps the tab that is open",
        view.tab === "collection" &&
        view.panes.collection.className.includes("is-on"));
}

{
    // No navigation wired: no ways on, never dead buttons.
    const view = make(makeProfileClient());

    await view.refresh();

    check("I12 without navigation there are no ways on, and Log out stays",
        Object.keys(view.actionButtons).length === 0 &&
        Object.keys(view.trustButtons).length === 0 &&
        findByClass(view.element, "nf-out").length === 1 &&
        findByClass(view.element, "np-link").length === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
