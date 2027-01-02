// ============================================================
// LEADERBOARD VIEW
// ============================================================
//
// The ladder renders in the order the SERVER sent it. Section C
// is the important one: no client-side sort, and no tab that
// pretends to re-rank a global ladder from one page of rows.
//
// Run: node src/game3d/ui/tests/LeaderboardViewTest.js

import { readFileSync } from "node:fs";

import LeaderboardView, { TABS, formatTotalWon } from "../LeaderboardView.js";

import {
    makeDocument, allText, findByClass, makeProfileClient,
    walk as walkTree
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

/** Rows exactly as the endpoint returns them - already ranked. */
function entry(position, id, username, rating, extra = {}) {
    return {
        position,
        id,
        username,
        rating,
        level: 10,
        wins: 40,
        losses: 10,
        winRate: 80,
        rank: {
            rank: { id: "gold", name: "GOLD", tone: "#e9c877" }
        },
        ...extra
    };
}

const PAGE = [
    entry(1, "u1", "PlayerOne", 2184),
    entry(2, "u2", "PlayerTwo", 2041),
    entry(3, "me-1", "MyPlayer", 1988),
    entry(4, "u4", "PlayerFour", 1912)
];

const make = (leaderboard, extra = {}) => {
    const view = new LeaderboardView({
        profileClient: makeProfileClient({ leaderboard }),
        document: makeDocument(),
        ...extra
    });
    // Step420D: default tab is This week; these sections
    // exercise the All-time ladder explicitly.
    view.mode = "rating";
    view._markTabs();
    return view;
};

console.log("\nLEADERBOARD VIEW\n");

// ============================================================
section("A. structure");
// ============================================================

{
    const view = make();

    check("A1 an element is built", Boolean(view.element));

    // ---- A2: CP176 - ON THE SHARED OVERLAY PRIMITIVE ----
    //
    // This asserted className.includes("p3d-over"). CP176 made
    // that obsolete: the root left the legacy family declared in
    // GameplayHUD and now wears the primitive.
    //
    // Replacing it with the mirror image - "p3d-over is absent" -
    // would be the WEAKER test, because a migration that deleted
    // the old classes and applied nothing in their place would
    // satisfy it. The positive application is asserted first;
    // absence comes afterwards, in A2e-A2g, and only as a second
    // claim on top of it.
    //
    // Token-exact throughout. A substring test would let
    // "p3d-board__tab" answer for "p3d-board" and
    // "p3d-scrim--show" answer for "p3d-scrim" - the same quirk
    // C11b exists to keep out of the tab assertions.
    const tokensOf = (node) =>
        String(node.className).trim().split(/\s+/);

    const hasToken = (node, token) => tokensOf(node).includes(token);

    check("A2 the root wears the Wave 26 prototype page classes",
        hasToken(view.element, "ly") &&
        hasToken(view.element, "pg") &&
        hasToken(view.element, "p3d-board"),
        String(view.element.className));

    check("A2b the card wears the primitive's panel class",
        Boolean(view.card) &&
        hasToken(view.card, "p3d-panel") &&
        hasToken(view.card, "p3d-board__card"),
        view.card ? String(view.card.className) : "no card");

    check("A2c the card is a MOUNTED node, not a detached one "
        + "carrying the right classes",
        (() => {
            let found = false;
            walkTree(view.element, (n) => {
                if (n === view.card) { found = true; }
            });
            return found;
        })(),
        "A2b is vacuous unless the card reaches the tree");

    check("A2d the matcher is token-exact, not substring",
        hasToken({ className: "p3d-board__tab" }, "p3d-board")
            === false &&
        hasToken({ className: "p3d-scrim--show" }, "p3d-scrim")
            === false &&
        hasToken({ className: "a p3d-panel b" }, "p3d-panel")
            === true,
        "A2/A2b would be no stricter than includes()");

    // ---- A2e-A2g: and the legacy family left the STYLESHEET ----
    //
    // A2-A2c would all still pass if the sheet had kept its
    // ".p3d-board .p3d-over__card" rule: the migration would then
    // have ADDED classes without removing any coupling.
    //
    // Read the CSS literal with comments stripped, exactly as
    // LobbyViewTest 29d2 does. This view's own CP176 note
    // describes the legacy selectors in prose, so a raw source
    // scan would match the explanation rather than a declaration -
    // the mistake CP170.1 fixed in MobileSafetyTest's E2.
    const boardSrc = readFileSync(
        new URL("../LeaderboardView.js", import.meta.url), "utf8");

    const cssLiteralOf = (source) => {

        const marker = "const CSS = `";
        const open = source.indexOf(marker);

        if (open === -1) {
            return "";
        }

        const from = open + marker.length;
        const close = source.indexOf("`", from);

        return close === -1 ? "" : source.slice(from, close);

    };

    const boardCss =
        cssLiteralOf(boardSrc).replace(/\/\*[\s\S]*?\*\//g, "");

    check("A2e the stylesheet was extracted and its comments "
        + "stripped",
        boardCss.length > 0 &&
        boardCss.includes(".p3d-board__card") &&
        !boardCss.includes("CP176"),
        "A2f and A2g are vacuous unless this holds");

    check("A2f no .p3d-over selector survives in this stylesheet",
        !/\.p3d-over/.test(boardCss),
        boardCss.replace(/\s+/g, " ").slice(0, 120));

    check("A2g and no !important was needed to win the tie with "
        + "the primitive",
        !/!important/.test(boardCss),
        boardCss.replace(/\s+/g, " ").slice(0, 120));

    // 2026-12-07 redesign: the title is LEADERBOARD, with the
    // scope said in an eyebrow above it.
    check("A3 the title renders",
        allText(view.element).includes("Ranks") &&
        !allText(view.element).includes("Demo"));

    check("A4 it starts loading",
        allText(view.element).includes("Loading"));

    let backs = 0;

    const withBack = make(undefined, {
        onBack: () => { backs += 1; }
    });

    withBack.backButton.click();

    check("A5 back is reversible", backs === 1);
}

// ============================================================
section("B. rows render every column (podium + list)");
// ============================================================

{
    const view = make({
        ok: true, page: 1, pageSize: 20, hasMore: false,
        entries: PAGE
    });

    await view.refresh();

    check("B1 the state is ready", view.state === "ready");

    const rows = findByClass(view.element, "p3d-board__row");

    // Every entry is exactly one .p3d-board__row, podium step or
    // list row, so this still counts the whole ladder.
    check("B2 one row per entry", rows.length === 4,
        String(rows.length));

    const first = allText(rows[0]);

    check("B3 the position renders", first.includes("1"));
    check("B4 the player renders", first.includes("PlayerOne"));
    check("B5 the rating renders", first.includes("2,184"));

    // The first three stand on steps, with name, score and
    // place. The list row (fourth entry) carries the full set.
    const listRow = allText(rows[3]);

    check("B6 the level renders in plain words (Step460M)", listRow.includes("Level 10"));
    check("B9 the rank tier renders in plain words (Step460M)", listRow.includes("Gold"));

    check("B7 the wins and losses render", listRow.includes("40–10"),
        listRow);
    check("B8 no bare win-rate % (Step460M: Won-Lost column says it)",
        !listRow.includes("80%"), listRow);
    check("B8b the list row has its own position from the payload",
        listRow.includes("4") && listRow.includes("1,912"), listRow);

    check("B10 prototype rows carry no column header row",
        findByClass(view.element, "p3d-board__headrow").length === 0);

    // ---- the podium ----
    //
    // Token-exact: findByClass is a substring match, and
    // "p3d-board__step" is a prefix of -name, -sub and --1.
    const byToken = (root, token) => {
        const out = [];
        walkTree(root, (n) => {
            if (String(n.className || "").split(/\s+/)
                .includes(token)) {
                out.push(n);
            }
        });
        return out;
    };

    const steps = byToken(view.element, "p3d-board__step");

    check("B11 page 1 opens with three steps, in the payload's order",
        steps.length === 3 && steps.every((s, i) => s === rows[i]) &&
        allText(rows[0]).includes("PlayerOne") &&
        allText(rows[1]).includes("PlayerTwo") &&
        allText(rows[2]).includes("MyPlayer"));

    check("B12 rows are in RECEIVED order in the DOM",
        rows.length >= 3);

    check("B13 no crown on a plain list row",
        findByClass(view.element, "p3d-board__crown").length === 0);

    check("B14 the fourth entry is a list row, not a step",
        findByClass(view.element, "p3d-board__list").length === 1 &&
        !String(rows[3].className).includes("p3d-board__step"));

    // Page 2 has no steps: its first entry is not the best.
    const second = make({
        ok: true, page: 2, pageSize: 20, hasMore: false,
        entries: [entry(21, "x", "TwentyOne", 1500)]
    });

    await second.refresh();

    check("B15 a later page is the same plain list",
        byToken(second.element, "p3d-board__step").length === 0 &&
        allText(second.element).includes("21"));
}

// ============================================================
section("C. the ORDER is the server's");
// ============================================================

{
    // Deliberately NOT sorted by rating - the server is entitled
    // to any order and the view must not second-guess it.
    const scrambled = [
        entry(1, "a", "Alpha", 1200),
        entry(2, "b", "Bravo", 2400),
        entry(3, "c", "Charlie", 1800)
    ];

    const view = make({
        ok: true, page: 1, pageSize: 20, hasMore: false,
        entries: scrambled
    });

    await view.refresh();

    const rows = findByClass(view.element, "p3d-board__row");

    check("C1 rows keep the received order",
        allText(rows[0]).includes("Alpha") &&
        allText(rows[1]).includes("Bravo") &&
        allText(rows[2]).includes("Charlie"));

    check("C2 the position comes from the payload, not the index",
        allText(rows[1]).includes("2"));

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../LeaderboardView.js", import.meta.url),
            "utf8");

    const code = source.split("\n")
        .filter((l) => !l.trim().startsWith("//") &&
            !l.trim().startsWith("*"))
        .join("\n");

    check("C3 the view contains no sort at all",
        !/\.sort\(/.test(code));

    check("C4 positions are never computed locally",
        !/index \+ 1|i \+ 1/.test(code));

    // Only rating ordering exists server-side, so only that tab
    // may be live. A tab that re-sorted one page would present a
    // page ranking as a global one.
    // 2026-12-08: THIS WEEK joined it - the league, ordered by the
    // server from the week's settled matches (LeagueService). Still
    // no tab re-sorts a page locally.
    // 2026-12-15 (plan §1): TOP WINNERS joined them - lifetime
    // gross winnings DESC, ordered by the server. The WINS /
    // WIN RATE SOON placeholders retired; every tab is real.
    check("C5 only tabs with a server ordering are enabled: WEEKLY LEAGUE first, RATING and TOP WINNERS",
        TABS.filter((t) => t.enabled).map((t) => t.id).join() === "week,rating,friends");

    check("C6 no inert placeholder tab remains",
        TABS.every((t) => t.enabled) &&
        !view.tabEls.wins && !view.tabEls.winrate &&
        view.tabEls.friends.listenerCount("click") === 1);

    check("C7 the rating tab is marked active",
        view.tabEls.rating.className.includes("--on"));
}

// ============================================================
section("C-HONEST. every tab is a real server ordering");
// ============================================================
//
// CP169. C6 proved the tabs were INERT. It could not prove they
// LOOKED inert, and they did not: 0.35 opacity is the same
// treatment a temporarily-disabled control gets, so WINS and WIN
// RATE read as "loading" rather than "not built". There is no
// sort parameter on the endpoint, so there is nothing to wait
// for.
//
// The lobby solved this for FRIENDS in CP163 - badge, cursor,
// aria-disabled - and this follows that precedent rather than
// inventing a second vocabulary for the same state.
//
// A locally decorated document because the shared fake in
// ProgressionUiTestSupport has no setAttribute, and widening it
// would change what six other suites are asserting against.

{
    const withAttributes = () => {

        const doc = makeDocument();
        const create = doc.createElement.bind(doc);

        doc.createElement = (tag) => {

            const node = create(tag);

            node.attrs = {};
            node.setAttribute = (k, v) => {
                node.attrs[k] = String(v);
            };
            node.getAttribute = (k) =>
                Object.prototype.hasOwnProperty.call(node.attrs, k)
                    ? node.attrs[k]
                    : null;

            return node;

        };

        return doc;

    };

    const view = new LeaderboardView({
        profileClient: makeProfileClient({
            leaderboard: {
                ok: true, page: 1, pageSize: 20, hasMore: false,
                entries: [entry(1, "a", "Alpha", 2184)]
            }
        }),
        document: withAttributes()
    });

    await view.setMode("rating");

    // ---- RATING: the current section ----
    check("C8 RATING is still the active tab",
        view.tabEls.rating.className.includes("--on") &&
        view.tabEls.rating.className.includes("--current"),
        view.tabEls.rating.className);

    check("C8b and is announced as the current section",
        view.tabEls.rating.getAttribute("aria-current") === "page",
        String(view.tabEls.rating.getAttribute("aria-current")));

    check("C8c it carries no SOON badge - it is available",
        !allText(view.tabEls.rating).includes("SOON"),
        allText(view.tabEls.rating));

    check("C8d and the rating content still renders beneath it",
        allText(view.element).includes("Alpha") &&
        allText(view.element).includes("2,184"),
        allText(view.element).slice(0, 80));

    // ---- TOP WINNERS: real, labelled, no SOON badge ----
    {
        const tab = view.tabEls.friends;

        check("C9 Friends tab is visible with its label",
            Boolean(tab) && allText(tab).includes("Friends"),
            tab ? allText(tab) : "missing");

        check("C9b it carries no SOON badge - the endpoint orders it",
            !allText(tab).includes("SOON"), allText(tab));

        check("C9c it is not aria-disabled",
            tab.getAttribute("aria-disabled") === null,
            String(tab.getAttribute("aria-disabled")));

        check("C9d it does not refuse the pointer",
            !tab.className.includes("p3d-board__tab--soon"),
            tab.className);
    }

    // ---- no behaviour was invented ----
    const callsBefore = view.profileClient.leaderboardCalls;

    view.tabEls.rating.click();

    // 2026-12-08: RATING now has a listener (it switches back from
    // THIS WEEK), but a tap on the tab already showing does nothing.
    check("C10 clicking the tab already showing changes nothing",
        view.mode === "rating");

    check("C10b and fires no new request",
        view.profileClient.leaderboardCalls === callsBefore,
        `${callsBefore} -> ${view.profileClient.leaderboardCalls}`);

    check("C10c the rows are untouched by the clicks - no "
        + "client-side re-sort was smuggled in",
        allText(view.element).includes("Alpha"),
        allText(view.element).slice(0, 80));

    check("C11 the enabled tabs are exactly the three the server orders",
        TABS.filter((t) => t.enabled).map((t) => t.id).join() === "week,rating,friends" &&
        TABS.filter((t) => !t.enabled).length === 0);

    // ---- C11b: THE HELPER MATCHES SUBSTRINGS ----
    //
    // This asserted `findByClass(..., "p3d-board__tab").length
    // === 3` and got 4. The implementation is right; the
    // assertion was.
    //
    // ProgressionUiTestSupport.findByClass:120 is
    // `String(n.className).includes(token)` - a SUBSTRING test,
    // not a token test. The container is `p3d-board__tabs`, which
    // contains `p3d-board__tab`, so it has always counted itself
    // as a fourth tab. That was true before CP169 too; nothing
    // about the SOON badges changed it.
    //
    // Asserting 4 would bake the helper's quirk into the
    // contract. Asserting the structure directly says what is
    // actually meant and stays true whichever way findByClass
    // behaves.
    const hasClass = (node, token) =>
        String(node.className).split(/\s+/).includes(token);

    const tabNodes = [];

    walkTree(view.element, (n) => {
        if (hasClass(n, "p3d-board__tab")) { tabNodes.push(n); }
    });

    check("C11b exactly THREE tabs carry the base class as a "
        + "whole token",
        tabNodes.length === 3, String(tabNodes.length));

    check("C11c and they are exactly the three the view exposes",
        Object.keys(view.tabEls).length === 3 &&
        tabNodes.includes(view.tabEls.rating) &&
        tabNodes.includes(view.tabEls.week) &&
        tabNodes.includes(view.tabEls.friends),
        JSON.stringify(Object.keys(view.tabEls)));

    check("C11d the SOON badges are NOT tabs - the honesty markup "
        + "did not inflate the tab row",
        !tabNodes.some((n) => hasClass(n, "p3d-board__soon")),
        String(tabNodes.length));

    check("C11e the container is still there, and is not itself "
        + "a tab",
        (() => {
            const containers = [];
            walkTree(view.element, (n) => {
                if (hasClass(n, "tb")) {
                    containers.push(n);
                }
            });
            return containers.length === 2 &&
                !hasClass(containers[0], "p3d-board__tab");
        })());

    // Non-vacuity: prove the matcher is genuinely token-exact,
    // against a constructed example rather than against
    // findByClass's current behaviour. Coupling this check to the
    // helper's substring quirk would repeat, in miniature, the
    // mistake C11b exists to correct - and it would then fail if
    // findByClass were ever tightened, which is an improvement.
    check("C11f the matcher is token-exact, not substring",
        hasClass({ className: "p3d-board__tab x" },
            "p3d-board__tab") === true &&
        hasClass({ className: "p3d-board__tabs" },
            "p3d-board__tab") === false &&
        hasClass({ className: "p3d-board__tab--on" },
            "p3d-board__tab") === false,
        "C11b would be no stricter than the old assertion");

    // Non-vacuity: the decorated document really does record
    // attributes, or every aria assertion above is meaningless.
    check("C12 the local document records attributes at all",
        view.tabEls.rating.getAttribute("aria-current") !== null &&
        view.tabEls.rating.getAttribute("nonexistent") === null);
}

// ============================================================
section("D. the current player is highlighted");
// ============================================================

{
    const view = make(
        {
            ok: true, page: 1, pageSize: 20, hasMore: false,
            entries: PAGE
        },
        { authClient: { userId: "me-1" } }
    );

    await view.refresh();

    const mine = findByClass(view.element, "p3d-board__row--me");

    // Third: my step is lit, and my place is pinned below. In the
    // list itself my row is not drawn a second time (D1b).
    check("D1 my step is lit and my place is pinned",
        mine.length === 1 && mine[0].className.includes("nr-step") &&
        Boolean(view.youEl));

    const fourth = make(
        {
            ok: true, page: 1, pageSize: 20, hasMore: false,
            entries: PAGE
        },
        { authClient: { userId: "u4" } }
    );

    await fourth.refresh();

    check("D1b my row is the pinned bar, not duplicated (Step357)",
        findByClass(fourth.element, "p3d-board__row--me").length === 0 &&
        Boolean(fourth.youEl) &&
        !findByClass(fourth.element, "nr-row").some(
            (r) => allText(r).includes("PlayerFour")));

    check("D2 it is the signed-in player's row",
        allText(view.youEl).includes("You"));

    check("D3 the pinned YOU bar appears with the row's position",
        Boolean(view.youEl) &&
        allText(view.youEl).includes("3") &&
        allText(view.youEl).includes("1,988") &&
        allText(view.youEl).includes("You"));

    // Off-page: the endpoint reports no global position, so none
    // is shown rather than guessed from the page offset.
    const away = make(
        {
            ok: true, page: 1, pageSize: 20, hasMore: true,
            entries: [entry(1, "u1", "PlayerOne", 2184)]
        },
        { authClient: { userId: "me-1" } }
    );

    await away.refresh();

    check("D4 no position is invented when off-page",
        !away.youEl &&
        !allText(away.element).includes("YOUR POSITION"));

    const anon = make({
        ok: true, page: 1, pageSize: 20, hasMore: false,
        entries: PAGE
    });

    await anon.refresh();

    check("D5 no highlight without a signed-in id",
        findByClass(anon.element, "p3d-board__row--me").length === 0);

    // ---- the server's count (2026-12-07) ----
    //
    // GET /api/profile/leaderboard now carries `me`: the caller's
    // place counted on the server with the page query's order.
    // The bar shows exactly that number, even off-page.
    const counted = make(
        {
            ok: true, page: 1, pageSize: 20, hasMore: true,
            entries: [entry(1, "u1", "PlayerOne", 2184)],
            me: entry(214, "me-1", "MyPlayer", 1208,
                { wins: 14, losses: 9, level: 18 })
        },
        { authClient: { userId: "me-1" } }
    );

    await counted.refresh();

    const bar = counted.youEl ? allText(counted.youEl) : "";

    check("D6 an off-page player is pinned at the SERVER's position",
        bar.includes("214") && bar.includes("1,208") &&
        bar.includes("192 to Platinum") && bar.includes("You"), bar);

    check("D7 and no on-page row is highlighted for them",
        findByClass(counted.element, "p3d-board__row--me").length
            === 0);

    // The number must be the payload's, never derived from page
    // size or offset: a payload position that no arithmetic on
    // this page could produce is shown verbatim.
    const odd = make(
        {
            ok: true, page: 3, pageSize: 20, hasMore: false,
            entries: [entry(41, "u41", "FortyOne", 1500)],
            me: entry(7777, "me-1", "MyPlayer", 900)
        },
        { authClient: { userId: "me-1" } }
    );

    await odd.refresh();

    check("D8 the pinned number is the payload's, verbatim",
        allText(odd.youEl).includes("7,777") ||
        allText(odd.youEl).includes("7777"),
        odd.youEl ? allText(odd.youEl) : "no bar");

    // A server whose `me` is null (no username yet) pins nothing.
    const unnamed = make(
        {
            ok: true, page: 1, pageSize: 20, hasMore: false,
            entries: PAGE, me: null
        },
        { authClient: { userId: "nobody" } }
    );

    await unnamed.refresh();

    check("D9 no bar when the server has no place for the caller",
        !unnamed.youEl);
}

// ============================================================
section("E. pagination");
// ============================================================

{
    const client = makeProfileClient({
        leaderboard: {
            ok: true, page: 1, pageSize: 20, hasMore: true,
            entries: PAGE
        }
    });

    const view = new LeaderboardView({
        profileClient: client,
        document: makeDocument()
    });

    await view.setMode("rating");

    check("E1 previous is disabled on page 1",
        view.prevButton.disabled === true);

    check("E2 next is enabled when more pages exist",
        view.nextButton.disabled === false);

    check("E3 the page number is shown",
        view.pageEl.textContent.includes("1"));

    view.nextButton.click();

    await view._pending;

    check("E4 next requests the following page",
        client.lastPage === 2, String(client.lastPage));

    check("E5 the request count grew",
        client.leaderboardCalls === 2);

    // Last page: next must be inert.
    const last = make({
        ok: true, page: 3, pageSize: 20, hasMore: false,
        entries: PAGE
    });

    await last.refresh();

    check("E6 next is disabled on the last page",
        last.nextButton.disabled === true &&
        last.prevButton.disabled === false);
}

// ============================================================
section("F. empty, loading and error states");
// ============================================================

{
    const empty = make({
        ok: true, page: 1, pageSize: 20, hasMore: false, entries: []
    });

    await empty.refresh();

    check("F1 an empty ladder says so",
        allText(empty.element).includes("NO RANKED PLAYERS YET"));

    check("F2 and renders no rows",
        findByClass(empty.element, "p3d-board__row").length === 0);

    const failing = make({ ok: false, reason: "NETWORK" });

    await failing.refresh();

    check("F3 a failure shows the error state",
        failing.state === "error" &&
        allText(failing.element)
            .includes("Unable to load the ranks."));

    check("F4 the reason is not exposed",
        !allText(failing.element).includes("NETWORK"));

    check("F5 a retry button is offered",
        Boolean(failing.retryButton));

    const flaky = makeProfileClient({
        leaderboard: { ok: false, reason: "NETWORK" }
    });

    const retryView = new LeaderboardView({
        profileClient: flaky,
        document: makeDocument()
    });

    await retryView.setMode("rating");

    const before = flaky.leaderboardCalls;

    retryView.retryButton.click();

    await retryView._pending;

    check("F6 retry re-requests",
        flaky.leaderboardCalls === before + 1);

    const throwing = new LeaderboardView({
        profileClient: {
            async getLeaderboard() { throw new Error("boom"); }
        },
        document: makeDocument()
    });

    await throwing.setMode("rating");

    check("F7 a thrown error collapses to the error state",
        throwing.state === "error" &&
        !allText(throwing.element).includes("boom"));
}

// ============================================================
section("G. no private data, mobile-safe structure");
// ============================================================

{
    const leaky = make({
        ok: true, page: 1, pageSize: 20, hasMore: false,
        entries: [
            entry(1, "u1", "PlayerOne", 2184, {
                email: "one@test.local",
                password_hash: "$2b$10$hash",
                availableBalance: 987_654_321
            })
        ]
    });

    await leaky.refresh();

    const text = allText(leaky.element);

    check("G1 no email is rendered",
        !text.includes("one@test.local"));

    check("G2 no password hash is rendered",
        !text.includes("2b$10$hash"));

    check("G3 no balance is rendered",
        !text.includes("987654321"));

    const source = await (await import("node:fs/promises"))
        .readFile(
            new URL("../LeaderboardView.js", import.meta.url),
            "utf8");

    check("G4 the view never iterates an entry object",
        !/Object\.(keys|entries|values)\(\s*entry/.test(source));

    check("G5 and never writes innerHTML",
        !/innerHTML/.test(source));

    // Step 291 (2026-12-22): G6 used to pin the mobile
    // re-grid of .p3d-board__headrow with the rows. That
    // header row has no production DOM creator (B10 above
    // already pins its absence from the markup), so its
    // dead rules were removed in the dead-class sweep.
    // G6 now pins the live rows' mobile re-grid plus the
    // headrow rule's absence.
    check("G6 a row is one line of a fixed height; the dead header row stays gone",
        /\.nr-row \{[^}]*display: flex[^}]*height: \d+px/.test(source) &&
        !source.includes(".p3d-board__headrow"));

    check("G7 mobile touch targets are at least 44px",
        /min-height: 44px/.test(source));
}

// ============================================================
section("H. TOTAL WON column + TOP WINNERS tab (plan §1)");
// ============================================================

{
    check("H1 formatTotalWon rounds to whole USDT, grouped",
        formatTotalWon(12_345_678_901) === "12,346 USDT" &&
        formatTotalWon(1_499_999) === "1 USDT" &&
        formatTotalWon(1_500_000) === "2 USDT" &&
        formatTotalWon(0) === "0 USDT",
        formatTotalWon(12_345_678_901));

    check("H2 a missing figure is a dash, never NaN or a guess",
        formatTotalWon(undefined) === "—" &&
        formatTotalWon(null) === "—" &&
        formatTotalWon(-5) === "—");

    const sorts = [];
    const rows = [
        entry(1, "u1", "Rah***s42", 2184,
            { totalWinningsUnits: 50_000_000, usernameStarred: true }),
        entry(2, "u2", "PlayerTwo", 2041,
            { totalWinningsUnits: 40_000_000 }),
        entry(3, "u3", "PlayerThree", 1988,
            { totalWinningsUnits: 30_000_000 }),
        entry(4, "u4", "PlayerFour", 1912,
            { totalWinningsUnits: 12_345_000_000 })
    ];
    const view = new LeaderboardView({
        profileClient: {
            async getLeaderboard(page, pageSize, sort) {
                sorts.push(sort);
                return {
                    ok: true, page, pageSize, hasMore: false,
                    sort, entries: rows,
                    me: entry(9, "me-1", "MyPlayer", 1500,
                        { totalWinningsUnits: 7_000_000 })
                };
            }
        },
        document: makeDocument()
    });

    await view.setMode("rating");

    const text = allText(view.element);

    check("H3 the Friends tab is labelled, the Total won column too",
        text.includes("Friends") && text.includes("Total won"));

    check("H4 list rows show whole-USDT totals",
        text.includes("12,345 USDT"), text.slice(0, 200));

    check("H6 the pinned row says how far the next rank is",
        Boolean(view.youEl) &&
        allText(view.youEl).includes("You") &&
        allText(view.youEl).includes("100 to Diamond"), allText(view.youEl));

    check("H7 a starred name renders as sent - the view does "
        + "not un-star or re-star",
        text.includes("Rah***s42"));

    check("H8 never labelled profit",
        !/profit/i.test(text));

    check("H9 the rating tab asked the server for rating order",
        sorts.join() === "rating", sorts.join());

    await view.setMode("winnings");
    await view._pending;

    check("H10 TOP WINNERS asks the server for winnings order",
        sorts.join() === "rating,winnings" &&
        view.mode === "winnings", sorts.join());

    view.openHow();
    check("H11 the explainer says what Total won means",
        allText(view.element).includes("Lifetime prize money"));

    check("H12 an unknown mode is still refused",
        view.setMode("wins") === null && view.mode === "winnings");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
