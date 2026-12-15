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
    const nav = new PageNav({ icons: NAV_ICONS, onNavigate: (id) => went.push(id), document: makeDocument() });

    // 2026-12-13: WS5 views (SeasonsView / ClubsView /
    // ReplaysView) joined the menu the same way, so it was ten
    // entries then. 2026-12-13: NOTIFICATIONS
    // (NotificationsView, /api/notifications) joined the same
    // way, so it was eleven entries then. RE-BASELINED
    // 2026-12-15 (affiliate tracking, plan §7): INVITE
    // (AffiliateView, /api/affiliate) joined the same way,
    // last, so it is thirteen entries now - exact list and
    // per-entry icon intent preserved.
    check("A1 the lobby's thirteen entries, in the lobby's order, each with its icon",
        PAGE_NAV_ITEMS.map((i) => i.id).join() === "play,leaderboard,profile,wallet,tournament,friends,challenges,seasons,clubs,replays,coach,notifications,affiliate" &&
        PAGE_NAV_ITEMS.every((i) => typeof NAV_ICONS[i.id] === "string" && NAV_ICONS[i.id].startsWith("<svg")));
    check("A2 hidden until a page asks for it", !/--show/.test(nav.element.className));

    nav.show("wallet");
    check("A3 shown with the page being viewed marked",
        /p3d-pagenav--show/.test(nav.element.className) &&
        /--current/.test(nav.items.wallet.className) && !/--current/.test(nav.items.profile.className) &&
        nav.items.wallet.getAttribute("aria-current") === "page");

    nav.items.profile.click();
    nav.items.play.click();
    check("A4 a tap asks to go there, by id and nothing else", went.join() === "profile,play");

    nav.items.wallet.click();
    check("A5 a tap on the page already open asks for nothing", went.length === 2);

    nav.show(null);
    check("A6 and it hides again (sign-in, searching, the table, the result)",
        !/--show/.test(nav.element.className) && nav.visible === false);

    const css = read("../PageNav.js");
    check("A7 thumb-sized entries, above the phone's home bar",
        /min-height: 48px/.test(css) && /env\(safe-area-inset-bottom\)/.test(css) && PAGE_NAV_HEIGHT >= 52);
}

section("B. how the app uses it");

{
    const main = read("../../main3d.js");
    check("B1 every page behind the lobby's menu shows it, and no other screen does",
        ["PROFILE", "LEADERBOARD", "WALLET", "TOURNAMENT", "TOURNAMENT_DETAIL", "FRIENDS"]
            .every((v) => new RegExp(`\\[VIEW\\.${v}\\]: "`).test(main)) &&
        !/\[VIEW\.(MATCH|SEARCHING|LOGIN|RESULT|LOBBY)\]: "/.test(main));
    check("B2 it goes through the lobby's own handler; PLAY is the lobby",
        /if \(id === "play"\) \{\s*viewState\.show\(VIEW\.LOBBY\);/.test(main) &&
        /lobbyView\.onNavigate\(id\);/.test(main));
    check("B3 BACK TO LOBBY is no longer shown on those pages, and the page keeps room for the menu",
        /page\.backButton\.style\.display = "none"/.test(main) &&
        /`calc\(\$\{PAGE_NAV_HEIGHT\}px \+ env\(safe-area-inset-bottom, 0px\)\)`/.test(main) &&
        /element\.style\.bottom = room;/.test(main) && /card\.style\.maxHeight = "100%";/.test(main) &&
        /card\.style\.minHeight = "100%";/.test(main));
    check("B4 keeping the screen awake still hears every change of screen",
        /const afterScreenAwake = viewState\.onChange;/.test(main) &&
        /afterScreenAwake\(name\);/.test(main));
}

section("C. one header, plain words, placeholders");

{
    const theme = read("../arenaTheme.js");
    const block = theme.slice(theme.indexOf("ONE HEADER ON EVERY PAGE"));
    check("C1 the five pages share one title style and one small line above it",
        [".p3d-friends__title", ".p3d-board__title", ".p3d-tour__title", ".p3d-profile__sub", ".p3d-wallet__sub"]
            .every((c) => block.includes(c)) &&
        [".p3d-friends__eyebrow", ".p3d-board__eyebrow", ".p3d-tour__eyebrow", ".p3d-profile__brand", ".p3d-wallet__brand"]
            .every((c) => block.includes(c)));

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
    check("C5 Profile and Friends use it; the wallet's is drawn in the stylesheet",
        /buildSkeleton\(this\.doc, \{ rows: 6 \}\)/.test(read("../ProfileView.js")) &&
        /buildSkeleton\(this\.doc, \{ rows: 4 \}\)/.test(read("../FriendsView.js")) &&
        /\.p3d-wallet__body:empty::before \{\s*content: "";/.test(theme));
}

section("D. the wallet page");

{
    const theme = read("../arenaTheme.js");
    check("D1 on its page the wallet grows to its content and the page scrolls: nothing is cut off",
        /\.p3d-wallet-over \.p3d-wallet \{ max-height: none; overflow: visible; \}/.test(theme) &&
        /\.p3d-wallet-over \.p3d-wallet__history \{ max-height: none; overflow: visible; flex: 0 0 auto; \}/.test(theme));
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
