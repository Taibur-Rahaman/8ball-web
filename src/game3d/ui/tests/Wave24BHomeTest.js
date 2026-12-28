// ============================================================
// WAVE 24-B HOME: icon+drawer, HUD, shop, club hub tabs
// (2026-12-17) - Sir: nav rail removed, nothing lost.
// Run: node src/game3d/ui/tests/Wave24BHomeTest.js
// ============================================================

import fs from "node:fs";
import LobbyView, { NAV_ICONS, seasonProgress }
    from "../LobbyView.js";
import {
    HOME_ICON_ITEMS, DRAWER_ITEMS, PLAY_SPECIAL_ITEMS,
    REACHABILITY
} from "../HomeShell.js";
import NavDrawer from "../NavDrawer.js";
import CurrencyHud, { hudBadgeText } from "../CurrencyHud.js";
import ShopView from "../ShopView.js";
import ClubsView from "../ClubsView.js";
import { PAGE_NAV_ITEMS } from "../PageNav.js";
import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nWAVE 24-B HOME\n");

// A. Reachability: every old rail id is in the drawer.
{
    const drawerIds = DRAWER_ITEMS.map((i) => i.id);
    const oldRail = ["play", "leaderboard", "profile", "wallet",
        "tournament", "friends", "chat", "challenges", "seasons",
        "clubs", "replays", "coach", "notifications",
        "affiliate", "settings"];
    check("A1 all 15 old rail destinations in the drawer",
        oldRail.every((id) => drawerIds.includes(id)),
        drawerIds.join());
    check("A2 cues/rewards/shop first-class in drawer",
        ["cues", "rewards", "shop"].every(
            (id) => drawerIds.includes(id)));
    check("A3 ~6 home icons: clubs/cues/rewards/league/shop/friends",
        HOME_ICON_ITEMS.map((i) => i.id).join() ===
        "clubs,cues,rewards,leaderboard,shop,friends");
    check("A4 play special merges tournament+challenges+friends+coach",
        PLAY_SPECIAL_ITEMS.map((i) => i.id).join() ===
        "tournament,challenges,friends,coach");
    check("A5 reachability map covers rail + hidden + lobby bits",
        REACHABILITY.length >= 25 &&
        REACHABILITY.every((r) => r.from && r.to));
    check("A6 tab bar is Leaderboard/Shop/PLAY/Clubs/Profile",
        PAGE_NAV_ITEMS.map((i) => i.id).join() ===
        "leaderboard,shop,play,clubs,profile");
    check("A7 every drawer/icon id has an icon drawing",
        [...drawerIds, ...HOME_ICON_ITEMS.map((i) => i.id)]
            .every((id) => typeof NAV_ICONS[id] === "string"));
}

// B. Lobby home surfaces.
{
    const went = [];
    const lobby = new LobbyView({
        authClient: { userId: "playerA", logout() {} },
        walletClient: { async getMyWallet() {
            return { ok: true, wallet: { availableBalance: 0 } };
        } },
        document: makeDocument(),
        onNavigate: (id) => went.push(id)
    });
    const text = allText(lobby.element);
    check("B1 no nav rail element",
        !read("../LobbyView.js").includes('"p3d-lobby__nav"') &&
        !lobby.navEls.play);
    check("B2 PLAY 1v1 is the big mode button",
        lobby.modeOneVsOneButton.className.includes("--big") &&
        allText(lobby.modeOneVsOneButton).includes("PLAY 1v1"));
    check("B3 home icons render with labels",
        ["CLUBS", "CUES", "FREE REWARDS", "LEAGUE", "SHOP",
            "FRIENDS"].every((l) => text.includes(l)));
    check("B4 PLAY SPECIAL button + panel entries",
        text.includes("PLAY SPECIAL"));
    await lobby.protoPopups.preload(); // Step 275: lazy bodies
    lobby.specialButton.click();
    // Wave 26 stale pin updated: PLAY SPECIAL now opens the
    // prototype special popup, not the legacy merged panel.
    // Step454F: that hub is knockouts only - challenge
    // options live entirely on the Challenges side.
    check("B5 special panel opens, knockouts only",
        lobby.protoPopups.isOpen("special") &&
        allText(lobby.protoPopups.element)
            .includes("Knockouts") &&
        !allText(lobby.protoPopups.element)
            .includes("Challenges"));
    lobby.protoPopups.closeAll();
    lobby.navEls.clubs.click();
    lobby.navEls.cues.click();
    lobby.navEls.rewards.click();
    lobby.navEls.shop.click();
    check("B6 icons navigate by id",
        went.join() === "clubs,cues,rewards,shop", went.join());
    lobby.navEls.more.click();
    check("B7 drawer opens from header",
        lobby.drawer.open === true);
    lobby.drawer.items.chat.click();
    check("B8 global chat still reachable via drawer",
        went[went.length - 1] === "chat" &&
        lobby.drawer.open === false);
    check("B9 chat-bar mount point exists, empty, documented",
        Boolean(lobby.chatBarSlot) &&
        lobby.chatBarSlot.getAttribute("data-chatbar-mount") ===
            "lobby" &&
        read("../LobbyView.js").includes("CHAT-BAR MOUNT POINT"));
    lobby.setNotificationUnread(3);
    check("B10 mail badge shows unread count",
        lobby.notificationBadgeEl.textContent === "3");
    lobby.setNotificationUnread(0);
    check("B11 mail badge hides at zero",
        lobby.notificationBadgeEl.className.includes("--hidden"));
    lobby.setCoins(1250);
    check("B12 coins chip shows server figure",
        lobby.coinsButton.textContent.includes("1,250 Coins"));
    lobby.setIdentity({ username: "rakib", level: 12 });
    check("B13 identity chip avatar+level",
        lobby.avatarEl.textContent === "R" &&
        lobby.identityLevelEl.textContent === "LEVEL 12");
    lobby.setSeasonProgress(
        { tier: "SILVER", rating: 1300, endsAt: null });
    check("B14 season-pass bar shows tier + progress",
        lobby.seasonButton.className.includes("--show") &&
        lobby.seasonLabelEl.textContent.includes("SILVER") &&
        lobby.seasonFillEl.style.width === "50%");
    check("B15 seasonProgress bands",
        seasonProgress(1000).fraction === 0 &&
        seasonProgress(1700).nextAt === null &&
        seasonProgress(1500).nextAt === 1700);
    check("B16 DEPOSIT SOON stays honest while rail OFF",
        lobby.depositButton.textContent === "DEPOSIT SOON" &&
        lobby.depositButton.disabled === true);
}

// C. Currency HUD + drawer + shop.
{
    const went = [];
    const hud = new CurrencyHud({
        icons: NAV_ICONS,
        onNavigate: (id) => went.push(id),
        document: makeDocument()
    });
    hud.show(true);
    hud.setUsdtUnits(5000000);
    hud.setCoins(42);
    hud.setNotificationUnread(120);
    hud.setIdentity({ username: "sathi", level: 7 });
    check("C1 HUD shows USDT + Coins + badge + level",
        hud.usdtEl.textContent.includes("5") &&
        hud.coinsEl.textContent === "42 Coins" &&
        hud.badgeEl.textContent === "99+" &&
        hud.levelEl.textContent === "Lv.7");
    hud.mailButton.click();
    hud.settingsButton.click();
    hud.coinsButton.click();
    hud.identityButton.click();
    check("C2 HUD taps navigate mail/settings/shop/profile",
        went.join() ===
        "notifications,settings,shop,profile", went.join());
    check("C3 badge text pure helper",
        hudBadgeText(0) === "" && hudBadgeText(5) === "5" &&
        hudBadgeText(500) === "99+");

    const drawer = new NavDrawer({
        icons: NAV_ICONS,
        onNavigate: (id) => went.push(id),
        document: makeDocument()
    });
    drawer.show();
    drawer.setNotificationUnread(2);
    check("C4 drawer groups + mail badge",
        drawer.open &&
        allText(drawer.element).includes("PLAY SPECIAL") &&
        allText(drawer.element).includes("GLOBAL CHAT"));

    const shop = new ShopView({
        onNavigate: (id) => went.push(id),
        document: makeDocument()
    });
    // RE-BASELINED 2026-12-20 (Step214 batch C): banner
    // corrected - deposits not open, buys paid from the
    // balance already held (BUY buttons exist, so the old
    // "nothing to buy" line was false).
    check("C5 shop says DEPOSIT SOON, buys from held balance",
        allText(shop.element).includes("DEPOSIT SOON") &&
        allText(shop.element).includes(
            "paid from the balance you already have"));
    shop.setMoneyRails({ depositsEnabled: true });
    check("C6 shop copy follows server rail word",
        shop.soonTitleEl.textContent.includes("OPEN"));
    shop.rows.cues.click();
    check("C7 shop rows navigate", went[went.length - 1] === "cues");
}

// D. Club hub tabs (chat-first).
{
    const client = {
        async getMyClub() {
            return { ok: true, club: {
                id: "club-a", name: "Rack Kings",
                memberCount: 2, wins: 4, matches: 6,
                members: [
                    { userId: "me", username: "me",
                        role: "owner", roleLabel: "Leader" },
                    { userId: "u2", username: "two",
                        role: "member", roleLabel: "Member" }
                ] } };
        },
        async getClubLeaderboard() {
            return { ok: true, leaderboard: [
                { clubId: "club-a", name: "Rack Kings",
                    wins: 4, matches: 6, members: 2 } ] };
        },
        async getClubChat() {
            return { ok: true, messages: [
                { username: "two", body: "hello" } ] };
        },
        async getClubChallenges() {
            return { ok: true, challenges: [] };
        },
        async getClubLeague() {
            return { ok: true, weekStart: "2026-12-14",
                weekEnd: "2026-12-21",
                prizesCoins: [500, 300, 150],
                entries: [{ place: 1, clubId: "club-a",
                    name: "Rack Kings", points: 100,
                    wins: 1, matches: 1, members: 2 }] };
        },
        async getClubGiftRequests() {
            return { ok: true, requests: [
                { id: "g1", userId: "u2", username: "two",
                    coins: 50, status: "open" } ] };
        }
    };
    const view = new ClubsView({
        ws5Client: client, myUserId: "me",
        document: makeDocument()
    });
    await view.refresh();
    let text = allText(view.element);
    // Final Clubs design: landing first; standing rule:
    // no coins UI (gift/donate cards not rendered).
    check("D1 member lands on club landing first",
        view.tab === "home" && text.includes("CLUB CLASH") &&
        text.includes("CLUB CHAT"));
    view.tabButtons.chat.click();
    text = allText(view.element);
    check("D2 chat feed has no coin gift/donate UI",
        text.includes("hello") &&
        !text.includes("Coins") &&
        !text.includes("DONATE"));
    view.tabButtons.members.click();
    text = allText(view.element);
    check("D3 members tab shows roles + manage buttons",
        text.includes("Leader") && text.includes("Member") &&
        text.includes("CO-LEADER") && text.includes("KICK"));
    view.tabButtons.leaderboard.click();
    text = allText(view.element);
    check("D4 weekly league tab: points, no coins prize",
        text.includes("WEEKLY CLUB LEAGUE") &&
        text.includes("100 points") &&
        !text.includes("Coins"));
    view.tabButtons.find.click();
    text = allText(view.element);
    // Step421C1 design titles: find tab is "FIND A CLUB"
    // (tab label "Find clubs"), search row unchanged.
    check("D5 find clubs tab with search",
        text.includes("FIND A CLUB") &&
        text.includes("Find clubs") &&
        Boolean(view.searchInput));
    check("D6 no accept-by-id typing anywhere",
        !text.includes("Challenge id to accept"));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
