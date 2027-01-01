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

import {
    makeDocument, allText, findByClass,
    makeProfileClient, PROFILE, HISTORY
} from "./ProgressionUiTestSupport.js";

import { formatUsdt } from "../../../shared/money.js";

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
        view.avatarEl.tagName === "DIV" &&
        (view.avatarEl.children || []).some(
            (c) => String(c.src || "").includes("avatar-player-you")));

    check("B6 the rating renders", text.includes("1,372"));
    check("B7 the level renders", text.includes("LEVEL 3"));
    check("B8 the rank badge renders", text.includes("GOLD"));

    check("B9 the next rank is named",
        text.includes("PLATINUM") && text.includes("28"));

    check("B10 the rank bar reflects the server's progress",
        view.rankFillEl.style.width === "86%",
        view.rankFillEl.style.width);

    check("B11 the XP bar reflects the server's progress",
        view.xpFillEl.style.width === "17%",
        view.xpFillEl.style.width);

    check("B12 the XP label shows current / required",
        view.xpLabelEl.textContent === "50 / 300",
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
        stat("HIGHEST STAKE") === formatUsdt(10_000_000));

    check("C9 all eight statistics are present",
        Object.keys(view.statEls).length === 8);

    check("C10 the section is labelled", text.includes("STATISTICS"));
}

// ---- NET RESULT, from the server's play summary ----
for (const [label, netUnits, shown, tone] of [
    ["C11 one 1 USDT win up: +0.8 USDT, lime", 800_000, "+0.8 USDT", "--up"],
    ["C12 down: -3.2 USDT, red", -3_200_000, "-3.2 USDT", "--down"],
    ["C13 level: 0 USDT, plain", 0, "0 USDT", ""]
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
        (tone ? el.className.includes(`p3d-stat__value${tone}`)
            : !/--up|--down/.test(el.className)),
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

    const rows = findByClass(view.element, "p3d-history__row");

    check("D1 one row per match", rows.length === HISTORY.length);

    const first = allText(rows[0]);

    check("D2 the win is labelled WON (Final design)", first.includes("WON"));
    check("D3 the opponent is named",
        first.includes("PlayerTwo"));
    // Final design: a win shows pot minus the 10% fee
    // (20 USDT pot -> +18 USDT), not the entry stake.
    check("D4 the design prize figure renders",
        first.includes("+" + formatUsdt(18_000_000)));
    check("D5 the rating change is signed",
        first.includes("+16"));
    check("D6 the XP earned renders", first.includes("+132"));

    const second = allText(rows[1]);

    check("D7 the loss is labelled LOST (Final design)", second.includes("LOST"));
    check("D8 a negative delta keeps its sign",
        second.includes("-18"), second);
    check("D9 the losing row still shows XP",
        second.includes("+75"));

    check("D10 win and loss are visually distinguished",
        rows[0].children.some((c) =>
            c.className.includes("--win")) &&
        rows[1].children.some((c) =>
            c.className.includes("--loss")));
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
        text.includes("NO MATCHES YET"));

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
        allText(partial.element).includes("NO MATCHES YET"));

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
        allText(sparse.element).includes("SILVER"));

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
        allText(noName.element).includes("vs —"));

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
        view.logoutButton.textContent === "LOG OUT" &&
        view.logoutButton.listenerCount("click") === 1);

    check("H2 it is there while the profile is still loading",
        view.state !== "ready" &&
        findByClass(view.element, "p3d-profile__logout").length === 1);

    view.logoutButton.click();

    check("H3 it hands sign-out to the shell (onLogout), once",
        logouts === 1);

    const failing = make(makeProfileClient({
        profile: { ok: false, reason: "NETWORK" }
    }), { onLogout: () => { logouts += 1; } });

    await failing.refresh();

    check("H4 and still there when the profile failed to load",
        failing.state === "error" &&
        findByClass(failing.element, "p3d-profile__logout").length === 1);

    const loaded = make(makeProfileClient());

    await loaded.refresh();

    check("H5 a re-render of the body does not duplicate or drop it",
        loaded.state === "ready" &&
        findByClass(loaded.element, "p3d-profile__logout").length === 1);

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
section("I. Step 245 design order (backlog A5, 2026-12-21)");
// ============================================================
//
// Design (Step 223a pixel S1 #1): identity -> Season Pass ->
// stats -> 6 tiles -> last matches. Before Step 245 the DOM
// order was identity(+featured badges/avatar) -> Season Pass
// -> tiles -> stats -> history, so portrait showed tiles
// before stats and featured badges before Season Pass.

{
    const nav = [];
    const client = makeProfileClient();
    client.updateProfile = async () => ({ ok: true });
    const view = make(client, {
        onNavigate: (id) => nav.push(id)
    });

    await view.refresh();

    const order = [];
    const walk = (node) => {
        const name = node.getAttribute &&
            node.getAttribute("data-profile-section");
        if (name) order.push(name);
        for (const child of node.children || []) walk(child);
    };
    walk(view.element);

    check("I1 sections render in design order",
        order.join(",") ===
            "identity,season-pass,stats,tiles,last-matches,extra-stats",
        order.join(","));

    const text = allText(view.element);
    const at = (needle) => text.indexOf(needle);

    check("I2 Season Pass follows identity, before stats",
        at("PlayerOne") < at("SEASON PASS") &&
        at("SEASON PASS") < at("STATISTICS"));

    check("I3 stats come before the 6 tiles",
        at("STATISTICS") < at("INVITE"));

    check("I4 tiles come before last matches",
        at("SETTINGS") < at("LAST MATCHES"));

    // Step454G: + PASSPORT / OWN YOUR TABLE marketing tiles.
    check("I5 exactly the 8 tiles, in design order",
        Object.keys(view.actionButtons).join(",") ===
            "affiliate,player-passport,founding-table,shop," +
            "wallet,fair-play,limits,settings",
        Object.keys(view.actionButtons).join(","));

    check("I6 featured badges + avatar picker are preserved, " +
        "below last matches",
        at("LAST MATCHES") < at("Featured badges") &&
        at("Featured badges") < at("CHANGE AVATAR"));

    // Handlers survive the reorder: Season Pass card and a
    // tile still navigate.
    const season = findByClass(
        view.element, "p3d-profile__season")[0];
    season.click();
    view.actionButtons.wallet.click();
    check("I7 Season Pass + tile handlers still navigate",
        nav.join(",") === "seasons,wallet", nav.join(","));

    check("I8 trust doors + logout are preserved",
        Boolean(view.trustButtons["your-game"]) &&
        Boolean(view.trustButtons["match-history"]) &&
        findByClass(view.element,
            "p3d-profile__logout").length === 1);
}

{
    // No navigation wired: no tiles/trust doors (never dead
    // buttons), the rest keeps design order.
    const view = make(makeProfileClient());

    await view.refresh();

    const order = [];
    const walk = (node) => {
        const name = node.getAttribute &&
            node.getAttribute("data-profile-section");
        if (name) order.push(name);
        for (const child of node.children || []) walk(child);
    };
    walk(view.element);

    check("I9 without navigation: identity, Season Pass, " +
        "stats, last matches - and no tiles",
        order.join(",") ===
            "identity,season-pass,stats,last-matches,extra-stats",
        order.join(","));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
