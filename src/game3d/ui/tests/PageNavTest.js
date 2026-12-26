// ============================================================
// THE MENU ON EVERY PAGE, AND WHAT CAME WITH IT (2026-12-08)
// ============================================================
//
// Run: node src/game3d/ui/tests/PageNavTest.js

import fs from "node:fs";

import PageNav, { PAGE_NAV_ITEMS, PAGE_NAV_HEIGHT } from "../PageNav.js";
import { NAV_ICONS } from "../LobbyView.js";
import { buildSkeleton } from "../skeleton.js";
import { makeDocument, allText } from "./ProgressionUiTestSupport.js";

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

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nTHE MENU ON EVERY PAGE\n");

section("A. the menu");

{
    const went = [];
    let moreOpened = 0;
    const nav = new PageNav({ icons: NAV_ICONS, onNavigate: (id) => went.push(id), onMore: () => { moreOpened += 1; }, document: makeDocument() });

    // Wave 24-B: five-entry bar; drawer carries the rest.
    check("A1 tab bar Leaderboard/Shop/raised PLAY/Clubs/Profile, each with its icon",
        PAGE_NAV_ITEMS.map((i) => i.id).join() === "leaderboard,shop,play,clubs,profile" &&
        /p3d-pagenav__item--play/.test(nav.items.play.className) &&
        PAGE_NAV_ITEMS.every((i) => typeof NAV_ICONS[i.id] === "string" && NAV_ICONS[i.id].startsWith("<svg")));
    check("A2 hidden until a page asks for it", !/--show/.test(nav.element.className));

    nav.show("shop");
    check("A3 shown with the page being viewed marked",
        /p3d-pagenav--show/.test(nav.element.className) &&
        /--current/.test(nav.items.shop.className) && !/--current/.test(nav.items.clubs.className) &&
        nav.items.shop.getAttribute("aria-current") === "page");

    nav.items.clubs.click();
    nav.items.play.click();
    nav.items.profile.click();
    check("A4 a tap asks to go there; PLAY one tap from a tab",
        went.join() === "clubs,play,profile" && moreOpened === 0);
    nav.show("none");
    check("A4b sub-page bar shown, no tab current, PLAY still taps",
        nav.visible === true &&
        !Object.values(nav.items).some((b) =>
            /--current/.test(b.className)));

    nav.show("shop");
    nav.items.shop.click();
    check("A5 a tap on the page already open asks for nothing", went.length === 3);

    nav.show(null);
    check("A6 and it hides again (sign-in, searching, the table, the result)",
        !/--show/.test(nav.element.className) && nav.visible === false);

    const css = read("../PageNav.js");
    check("A7 thumb-sized entries, above the phone's home bar",
        /min-height: 56px/.test(css) && /env\(safe-area-inset-bottom/.test(css) && PAGE_NAV_HEIGHT >= 52);
    // Step 328 Batch B: landscape/wide floating dock +
    // orientation-aware clearance; portrait bar unchanged.
    check("A8 landscape/wide dock, clear var, inset class",
        /--p3d-pagenav-clear: 90px/.test(css) &&
        /--p3d-pagenav-clear: 80px/.test(css) &&
        /width: min\(860px/.test(css) && /* Step421A1 */
        /p3d-pagenav-inset/.test(css) &&
        /var\(--p3d-pagenav-clear/.test(css));
    const proto = read("../protoPage.js");
    // Step353 batch 1 re-baseline: portrait top bar too
    // (chrome.json 390x71), icon-only back, bell wired.
    check("A9 design topbar chrome all orientations",
        proto.includes('"pbrand"') &&
        proto.includes('"ptop"') &&
        proto.includes("min-height: 71px") &&
        proto.includes('"pbell"'));
}

section("B. how the app uses it");

{
    const main = read("../../main3d.js");
    // Step343 re-baseline: chrome.json tabBar:true for
    // Profile/Ranks/Friends; false for Wallet/Knockouts/
    // Bracket (Step340 task pages map to null, no tab bar).
    check("B1 menu shows per chrome.json, task pages and play screens do not",
        ["PROFILE", "LEADERBOARD", "FRIENDS"]
            .every((v) => new RegExp(`\\[VIEW\\.${v}\\]: "`).test(main)) &&
        ["WALLET", "TOURNAMENT", "TOURNAMENT_DETAIL"]
            .every((v) => new RegExp(`\\[VIEW\\.${v}\\]: null`).test(main)) &&
        !/\[VIEW\.(MATCH|SEARCHING|LOGIN|RESULT|LOBBY)\]: "/.test(main));
    check("B2 it goes through the lobby's own handler; PLAY is the lobby",
        /if \(id === "play"\) \{\s*viewState\.show\(VIEW\.LOBBY\);/.test(main) &&
        /lobbyView\.onNavigate\(id\);/.test(main));
    // RE-BASELINED Step214: inset moved to applyPageNavInset
    // helper (proto headers must not get min-height:100%).
    check("B3 BACK TO LOBBY is no longer shown on those pages, and the page keeps room for the menu",
        /page\.backButton\.style\.display = "none"/.test(main) &&
        /applyPageNavInset\(element\)/.test(main));
    check("B4 keeping the screen awake still hears every change of screen",
        /const afterScreenAwake = viewState\.onChange;/.test(main) &&
        /afterScreenAwake\(name\);/.test(main));
}

section("C. one header, plain words, placeholders");

{
    const theme = read("../arenaTheme.js");
    const block = theme.slice(theme.indexOf("ONE HEADER ON EVERY PAGE"));
    // Step 291 (2026-12-22): the board/profile/wallet
    // header classes in this list (board title/eyebrow,
    // profile sub/brand, wallet sub/brand, friends
    // eyebrow) proved selector-only - those pages render
    // protoPage chrome - so their arena rules were
    // removed in the dead-class sweep. C1 now pins the
    // live friends/tour title style plus the dead
    // header rules' absence. (Step 283 had already
    // removed .p3d-tour__eyebrow the same way.)
    check("C1 the live page titles share one style; the dead header rules stay gone",
        [".p3d-friends__title", ".p3d-tour__title"]
            .every((c) => block.includes(c)) &&
        [".p3d-board__title", ".p3d-profile__sub", ".p3d-wallet__sub",
            ".p3d-friends__eyebrow", ".p3d-board__eyebrow",
            ".p3d-profile__brand", ".p3d-wallet__brand"]
            .every((c) => !block.includes(c)));

    const lobby = read("../LobbyView.js");
    check("C2 the mode cards lead with the prize in plain words",
        /`WIN \$\{modeWinnerMultiple\(mode\.size\)\}`/.test(lobby) &&
        /`of your entry · after \$\{platformFeePercentText\(\)\} fee`/.test(lobby) && !/`Pot \$\{mode\.size\}/.test(lobby));

    const { modeArtSvg } = await import("../modeArt.js");
    // 2026-12-08: the knockout cards show a rack of balls, one ball
    // for every player, where they showed a bracket diagram.
    const ballsIn = (n) => (modeArtSvg(n).match(/<g data-ball="\d+">/g) || []).length;
    const has = (n, ball) => modeArtSvg(n).includes(`<g data-ball="${ball}">`);
    check("C2b each mode has its drawing: a duel, and a rack with a ball for every player",
        /VS/.test(modeArtSvg(2)) && ballsIn(4) === 4 && ballsIn(8) === 8 && ballsIn(16) === 16 &&
        has(4, 8) && has(8, 8) && has(16, 8) && has(16, 0) && !has(4, 0) && !has(8, 0) &&
        modeArtSvg(3) === "" && modeArtSvg("16") === "");
    check("C2b2 the eight is drawn last in its rack, so it sits on top",
        [4, 8].every((n) => /<g data-ball="8">(?:(?!<g data-ball).)*<\/g><\/svg>$/.test(modeArtSvg(n))));
    check("C2c the drawings are shapes only: no script, link or outside address",
        [2, 4, 8, 16].every((n) => !/<script|href|url\(|on\w+=/i.test(modeArtSvg(n))));
    check("C2d a colour per mode, the 1v1 across the whole row, and a press you can feel",
        ["--4x { --mode: 96, 170, 255; }", "--8x { --mode: 186, 146, 255; }", "--16x { --mode: 243, 198, 73; }"]
            .every((t) => theme.includes(t)) &&
        /\.p3d-lobby__mode--2x \{\s*grid-column: 1 \/ -1;/.test(theme) &&
        /\.p3d-lobby__mode:active \{ transform: scale\(0\.97\); \}/.test(theme));

    const doc = makeDocument();
    const skel = buildSkeleton(doc, { rows: 4 });
    check("C3 a placeholder is bars for the eye and a word for a screen reader",
        skel.children.length === 5 && /Loading/.test(allText(skel)) &&
        skel.getAttribute("aria-busy") === "true");
    check("C4 it never draws a silly number of bars",
        buildSkeleton(doc, { rows: 500 }).children.length === 9 &&
        buildSkeleton(doc, { rows: -3 }).children.length === 2);
    // Step 291 (2026-12-22): C5 used to pin the wallet's
    // .p3d-wallet__body:empty placeholder. That body class
    // has no production DOM creator (protoPage chrome),
    // so the dead rule was removed. C5 now pins the
    // skeleton uses plus the placeholder's absence.
    check("C5 Profile and Friends use it; the dead wallet placeholder stays gone",
        /buildSkeleton\(this\.doc, \{ rows: 6 \}\)/.test(read("../ProfileView.js")) &&
        /buildSkeleton\(this\.doc, \{ rows: 4 \}\)/.test(read("../FriendsView.js")) &&
        !theme.includes(".p3d-wallet__body"));
}

section("D. the wallet page");

{
    const theme = read("../arenaTheme.js");
    // Step 283 (2026-12-22): D1 used to pin the
    // .p3d-wallet-over scroll rules. That wrapper class has
    // no production DOM creator (WalletPanel's root is
    // protoPage chrome), so the dead rules were removed in
    // the dead-class sweep. D1 now pins the removal itself
    // plus the live wallet surface rules that remain.
    check("D1 the dead wallet-over wrapper rules are gone; the live wallet rules stay",
        !theme.includes(".p3d-wallet-over") &&
        /\.p3d-wallet \{ background:/.test(theme) &&
        theme.includes(".p3d-wallet__history"));
}

section("E. choosing a venue");

{
    const theme = read("../arenaTheme.js");
    const lobby = read("../LobbyView.js");
    const block = theme.slice(theme.indexOf("CHOOSING A VENUE, REDESIGNED"));

    check("E1 the venue's name sits on its picture, and the picture runs to the card's edges",
        /\.p3d-lobby__track \.p3d-room__name \{\s*grid-area: preview; align-self: end;/.test(block) &&
        /\.p3d-lobby__track > \.p3d-room \{[\s\S]{0,400}padding: 0 0 14px; overflow: hidden;/.test(block));
    check("E2 entry and prize are two tiles, the prize labelled and the brighter",
        /\.p3d-room__prize::before \{ content: "WINNER GETS";/.test(block) &&
        /"preview preview" "live live" "fee prize" "play play" "lock lock"/.test(block));
    check("E3 the chosen card is full size and lit; the ones beside it step back",
        /transform: scale\(0\.94\); opacity: 0\.55;/.test(block) &&
        /\.p3d-lobby__track > \.p3d-room--active \{\s*transform: none; opacity: 1;/.test(block));
    check("E4 the dots are a ladder of stakes: each shows its venue's entry, from the tier itself",
        /dot\.setAttribute\?\.\("data-fee",\s*money\(tier\.entryFeeUnits\)\.replace\(/.test(lobby) &&
        /\.p3d-lobby__dot::after \{\s*content: attr\(data-fee\);/.test(block) &&
        /min-width: 44px; height: 36px;/.test(block));
    check("E5 the current stake is kept in view by scrolling the ladder itself, not the page",
        /ladder\.scrollTo\(\{/.test(lobby) && !/scrollIntoView/.test(lobby.slice(lobby.indexOf("Keep the current stake in view"), lobby.indexOf("Keep the current stake in view") + 700).replace(/\/\/.*$/gm, "")));
    check("E6 the play button stays inside its card",
        /\.p3d-room__play \{ grid-area: play; width: auto; min-width: 0; justify-self: stretch;/.test(block));
    check("E7 the card says which venue of how many",
        /content: counter\(venue\) " \/ 16";/.test(block) && /STAKE_TIERS/.test(lobby));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
