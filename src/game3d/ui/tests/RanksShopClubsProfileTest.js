// ============================================================
// RANKS, SHOP, CLUBS AND PROFILE (2 Jan 2027)
// ============================================================
//
// The four pages behind the bottom bar were drawn again, and the
// owner approved the drawings. This file keeps what those drawings
// promised on a phone, and the seven faults that were found on the
// old pages and may not come back. What each page does is in
// its own file: LeaderboardViewTest, LeagueTabTest, CueShopViewTest,
// Step249ClubsPixelTest, Ws5UiViewsTest, ProfileViewTest.
//
// Run: node src/game3d/ui/tests/RanksShopClubsProfileTest.js

import { existsSync, readFileSync } from "node:fs";

import ClubsView from "../ClubsView.js";
import LeaderboardView from "../LeaderboardView.js";
import ProfileView from "../ProfileView.js";
import { MatchHistoryView } from "../TrustViews.js";
import { paintAvatar } from "../avatars.js";
import { paintBadgeTemplate } from "../badges.js";
import { DOCK_ROOM, DOCK_STYLE_CSS } from "../dock.js";
import { historyAmountUnits, netText } from "../matchFigures.js";
import { announceMoneyRails } from "../moneyCopy.js";
import { usePageKit } from "../pageKit.js";

import {
    makeDocument, makeNode, allText, findByClass,
    makeProfileClient, PROFILE, HISTORY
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

const file = (name) => new URL(`../${name}`, import.meta.url);
const read = (name) => readFileSync(file(name), "utf8");
const KIT = read("pageKit.js");
const PAGES = ["LeaderboardView.js", "ShopPages.js", "ClubsView.js", "ProfileView.js"];
const SHEETS = ["pageKit.js", "LeaderboardView.js", "shopPagesStyle.js", "ClubsView.js", "ProfileView.js"];

console.log("\nRANKS, SHOP, CLUBS AND PROFILE\n");

// ------------------------------------------------------------
// The frame
// ------------------------------------------------------------

check("A1 the four pages wear one frame",
    PAGES.every((name) => /usePageKit\(/.test(read(name))));

{
    const doc = makeDocument();
    const root = makeNode("section");

    root.className = "ly pg px";
    usePageKit(doc, root, "ranks");
    usePageKit(doc, makeNode("section"), "shop");

    check("A2 a page keeps its classes and gets its own name",
        root.className === "ly pg px np np-ranks");
    check("A3 and the shared sheet is there once",
        doc.head.children.length === 1);
}

{
    const small = SHEETS.flatMap((name) =>
        [...read(name).matchAll(/(?:font-size:\s*|font:\s[^;{}]*?)([\d.]+)px/g)]
            .filter((m) => Number(m[1]) < 12)
            .map((m) => `${name} ${m[1]}px`));

    check("A4 nothing on the four pages is smaller than 12 px",
        small.length === 0, small.join(", "));
}

check("A5 a tab is 44 px high, upright and sideways",
    /#app \.px\.np \.tb button \{[^}]*height: 44px; min-height: 44px/.test(KIT) &&
    !/\.tb button \{[^}]*height: (?:[1-3]\d|4[0-3])px/.test(KIT));

check("A6 on a phone on its side logo, title, tabs and balance share one bar",
    /\.ptop, #app \.px\.np:not\(\.P\) \.ptitle \{ display: contents; \}/.test(KIT) &&
    /@media \$\{SIDEWAYS\} \{[\s\S]{0,420}\.pt \{ height: 54px/.test(KIT));

check("A7 the page ends above the bottom bar, whose room is the bar's own measure",
    KIT.includes("padding-bottom: calc(var(--p3d-pagenav-clear, 90px) + env(safe-area-inset-bottom, 0px)) !important") &&
    DOCK_STYLE_CSS.includes(`:root { --p3d-pagenav-clear: ${DOCK_ROOM.uprightPx}px; }`) &&
    DOCK_STYLE_CSS.includes(`:root { --p3d-pagenav-clear: ${DOCK_ROOM.floatingPx}px; }`));

{
    const faces = read("fonts/archivo.css");
    const files = [...faces.matchAll(/url\("\.\/([\w-]+\.woff2)"\)/g)].map((m) => m[1]);

    check("A8 every font file of the sheet is there and is a font",
        files.length === 8 && files.every((name) =>
            existsSync(file(`fonts/${name}`)) &&
            readFileSync(file(`fonts/${name}`)).subarray(0, 4).toString("latin1") === "wOF2"),
        files.join(", "));
    check("A9 and the licence lies beside them",
        /SIL OPEN FONT LICENSE/i.test(read("fonts/OFL.txt")));
}

// ------------------------------------------------------------
// Ranks: players first, the own place always in sight
// ------------------------------------------------------------

{
    const entries = Array.from({ length: 12 }, (_, i) => ({
        position: i + 1, id: `u${i + 1}`, username: `Player ${i + 1}`,
        rating: 1900 - i * 20, avatar: i === 4 ? "knight" : null
    }));
    const view = new LeaderboardView({
        profileClient: makeProfileClient({ leaderboard: {
            ok: true, page: 1, pageSize: 20, hasMore: true, entries,
            me: { position: 214, id: "me-1", username: "MyPlayer", rating: 1208 }
        } }),
        authClient: { userId: "me-1" }, document: makeDocument()
    });

    view.setMode("rating");
    await view.refresh();

    check("B1 the own place stands outside the list that scrolls",
        view.youSlot.parentNode === view.element &&
        view.bodyEl.parentNode !== view.element &&
        allText(view.youSlot).includes("214") &&
        !allText(view.bodyEl).includes("214"),
        allText(view.youSlot));
    check("B2 the explanation is behind a word in the bar, not over the players",
        allText(view.element).includes("How ranks work") &&
        !allText(view.bodyEl).includes("How ranks work"));
}

// ------------------------------------------------------------
// The faults
// ------------------------------------------------------------

// 1. Sideways in the Shop, gold leaves lay over the prices.
check("C1 no drawn frame lies over a card of the Shop any more",
    !existsSync(file("royalCrestStyle.js")) &&
    !/royal-card-frame|royalCrestStyle/.test(read("ShopPages.js") + read("shopPagesStyle.js")));

// 2. Sideways in the club chat, the bottom bar covered the message box.
{
    const clubs = read("ClubsView.js");

    check("C2 the messages scroll, the box to write in keeps its place under them",
        /\.nc-room > \.nc-all \{[^}]*flex: 1 1 0;[^}]*overflow-y: auto/.test(clubs) &&
        /\.nc-write \{ display: flex; flex: none;/.test(clubs) &&
        /room\.append\(all, this\._composer\(\)\)/.test(clubs));
}

// 3. "Members online" listed people who were not.
{
    const members = [
        { userId: "a", username: "Here", online: true, presence: "available" },
        { userId: "b", username: "Busy", online: true, playing: true, presence: "in a match" },
        { userId: "c", username: "Gone", online: false, presence: "offline" }
    ];
    const view = new ClubsView({
        ws5Client: {
            getMyClub: async () => ({ ok: true, club: {
                id: "c1", name: "Rack Kings", memberCount: 3, members } }),
            getClubLeaderboard: async () => ({ ok: true, leaderboard: [] }),
            getClubChat: async () => ({ ok: true, messages: [] }),
            getClubChallenges: async () => ({ ok: true, challenges: [] })
        },
        document: makeDocument(), myUserId: "a"
    });

    await view.refresh();

    const home = allText(view.element);

    view.tabButtons.members.click();

    const row = (name) => findByClass(view.element, "nc-person")
        .map((one) => allText(one)).find((text) => text.includes(name)) || "";

    check("C3 the Club tab counts who is there, of all",
        home.includes("2 online, 3 in all") && !/members online/i.test(home));
    check("C4 and each member says what is true of them",
        row("Here").includes("Online") && row("Busy").includes("In a match") &&
        row("Gone").includes("Offline") && !row("Gone").includes("Online"),
        [row("Here"), row("Busy"), row("Gone")].join(" / "));
}

// 4. The knight of the Shop was a shark fin in Ranks and on the profile.
// 7. An avatar was black when a hidden page held a copy of it.
{
    const one = makeNode("span");
    const two = makeNode("span");
    const other = makeNode("span");
    const grounds = (node) => [...String(node.innerHTML).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    const uses = (node) => [...String(node.innerHTML).matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);

    paintAvatar(one, "shark", "P");
    paintAvatar(two, "shark", "P");
    paintAvatar(other, "knight", "P");

    check("C5 a knight is a knight, a shark is a shark",
        one.innerHTML.length > 100 &&
        other.innerHTML.replace(/av-[\w-]+/g, "") !== one.innerHTML.replace(/av-[\w-]+/g, "") &&
        two.innerHTML.replace(/av-[\w-]+/g, "") === one.innerHTML.replace(/av-[\w-]+/g, ""));
    check("C6 every painted copy of an avatar has colours of its own",
        grounds(one).length > 0 &&
        !grounds(one).some((id) => grounds(two).includes(id)) &&
        uses(one).every((id) => grounds(one).includes(id)) &&
        uses(two).every((id) => grounds(two).includes(id)),
        `${grounds(one)} / ${grounds(two)}`);

    const first = makeNode("span");
    const second = makeNode("span");

    paintBadgeTemplate(first, "first-win");
    paintBadgeTemplate(second, "first-win");

    check("C7 and so has every copy of a badge",
        uses(first).every((id) => grounds(first).includes(id)) &&
        !grounds(first).some((id) => grounds(second).includes(id)),
        `${grounds(first)} / ${grounds(second)}`);
}

// 5. This week's ranks showed strangers' whole names, All time did not:
//    server/tests/LeagueStreakTest.js, E9b to E9d.
check("C8 the week's names are starred on the server, before they leave it",
    /E9b a friend's name is whole, a stranger's is starred/.test(
        readFileSync(new URL("../../../../server/tests/LeagueStreakTest.js", import.meta.url), "utf8")));

// 6. One win read "+1.8 USDT" on the profile and "+0.80" in Match history.
{
    const won = { ...HISTORY[0], entryFeeUnits: 1_000_000, potUnits: 2_000_000 };
    const lost = { ...HISTORY[1], entryFeeUnits: 1_000_000, potUnits: 2_000_000 };
    const client = makeProfileClient({ history: { ok: true, history: [won, lost] } });
    const profile = new ProfileView({ profileClient: client, document: makeDocument() });
    const history = new MatchHistoryView({ profileClient: client, document: makeDocument() });

    await profile.refresh();
    await history.refresh();

    const both = [allText(profile.element), allText(history.element)];

    check("C9 what a match brought: the prize less the entry, or the entry lost",
        netText(historyAmountUnits(won)) === "+0.80" &&
        netText(historyAmountUnits(lost)) === "\u22121.00" &&
        netText(historyAmountUnits({ ...won, void: true })) === "0.00" &&
        netText(historyAmountUnits({ won: true })) === "\u2014");
    check("C10 and both pages say the same",
        both.every((text) => text.includes("+0.80") && text.includes("\u22121.00") &&
            !/\+1\.80?\b/.test(text)),
        both.map((text) => (text.match(/[+\u2212][\d.]+/g) || []).join(" ")).join(" / "));
}

// ------------------------------------------------------------
// Profile: three short pages in place of one of six screens
// ------------------------------------------------------------

{
    const view = new ProfileView({
        profileClient: makeProfileClient({ profile: { ok: true, profile: {
            ...PROFILE, season: { tier: "GOLD" } } } }),
        document: makeDocument(), onNavigate: () => {}
    });

    await view.refresh();

    const open = () => ["overview", "matches", "collection"].filter((id) =>
        findByClass(view.element, `nf-pane--${id}`).some((pane) => /\bis-on\b/.test(pane.className)));

    check("D1 Overview first, and one page at a time", open().join() === "overview", open().join());
    view.showTab("collection");
    check("D2 Collection takes its place", open().join() === "collection", open().join());
    check("D3 the season is a numbered stage, so it cannot be taken for the rank",
        /Stage \d of 4/.test(allText(view.element)) &&
        !/season tier/i.test(allText(view.element)));
    check("D4 a balance that is not known is never a dash before USDT",
        !allText(view.element).includes("\u2014 USDT"));
}

{
    const view = new ProfileView({
        profileClient: makeProfileClient({ profile: { ok: true, profile: PROFILE, cosmetics: {
            badges: [{ id: "season-bronze-2026-12", name: "Season Bronze 2026-12",
                rarity: "common", earnType: "season", seasonId: "2026-12" }],
            featuredBadges: ["season-bronze-2026-12"], avatars: [] } } }),
        document: makeDocument(), onNavigate: () => {}
    });

    await view.refresh();

    const texts = findByClass(view.element, "nf-badge").map((one) => allText(one));

    check("D5 a month badge says its month once, in words",
        texts.some((text) => text.includes("Season Bronze") && text.includes("December 2026")) &&
        !allText(view.element).includes("2026-12"),
        texts.join(" / "));
}

// ------------------------------------------------------------
// The word before the balance: one for all pages
// ------------------------------------------------------------

{
    const word = (view) => view._page.usdtText.textContent;
    const room = (view) => findByClass(view.element, "ptop")[0].getAttribute("data-room");
    const ranks = new LeaderboardView({
        profileClient: makeProfileClient(), document: makeDocument() });

    ranks._page.setBalances({ usdt: "5" });
    check("E1 until the server has spoken a balance is a demo one",
        word(ranks) === "Demo 5 USDT", word(ranks));

    announceMoneyRails({ sandbox: true, depositsEnabled: true, payoutsEnabled: false });

    const clubs = new ClubsView({ ws5Client: {}, document: makeDocument(), myUserId: "a" });
    const profile = new ProfileView({
        profileClient: makeProfileClient(), document: makeDocument() });

    clubs._page.setBalances({ usdt: "5" });
    profile._page.setBalances({ usdt: "1,234.56" });
    check("E2 on test payments every page says Sandbox, whether it was there before or not",
        word(ranks) === "Sandbox 5 USDT" && word(clubs) === word(ranks) &&
        word(profile) === "Sandbox 1,234.56 USDT",
        [word(ranks), word(clubs), word(profile)].join(" / "));
    check("E3 a long balance is marked, so that a narrow phone makes room for it",
        room(ranks) === "mid" && room(profile) === "long",
        `${room(ranks)} ${room(profile)}`);
    check("E4 and there the logo and the coin give way, not the bell",
        /\.ptop\[data-room=long\] \.wm \.am\.u \.i\{display:none/.test(read("phone-fixes.css")));

    announceMoneyRails({ sandbox: false, depositsEnabled: true, payoutsEnabled: true });
    check("E5 real money needs no word",
        word(ranks) === "5 USDT" && word(clubs) === "5 USDT", word(ranks));
    announceMoneyRails(null);
}

console.log(`\nRanks, Shop, Clubs and Profile: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
