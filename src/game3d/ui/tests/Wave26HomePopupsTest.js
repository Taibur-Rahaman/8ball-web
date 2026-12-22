// ============================================================
// WAVE 26 GROUP 1: prototype home + Part A popups/drawers
// Run: node src/game3d/ui/tests/Wave26HomePopupsTest.js
// ============================================================

import LobbyView, { NAV_ICONS } from "../LobbyView.js";
import ProtoPopups, { PROTO_POPUP_SCREENS }
    from "../ProtoPopups.js";
import NavDrawer from "../NavDrawer.js";
import CurrencyHud from "../CurrencyHud.js";
import { PROTO_PART_A } from "../HomeView.js";
import { makeDocument, allText, walk, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
function buttons(root, text) {
    const found = [];
    walk(root, (n) => {
        if (n.tagName === "BUTTON" &&
            allText(n).includes(text)) found.push(n);
    });
    return found;
}
function button(root, text) {
    return buttons(root, text)[0] || null;
}

console.log("\nWAVE 26 HOME + PART A POPUPS\n");

// Fake real-client shapes (same fields the server sends).
const calls = [];
const fakeClients = {
    profile: {
        async getMyProfile() {
            return { ok: true, profile: {
                username: "rakib", level: 12, rating: 1310,
                matchesPlayed: 40, winRate: 55,
                bestStreak: 6, featuredBadges: [] } };
        },
        async getProfile(id) {
            return { ok: true, profile: {
                id, username: "ana", level: 9, rating: 1250,
                matchesPlayed: 20, winRate: 50 } };
        }
    },
    cues: {
        async list() {
            return { ok: true, equipped: "cue-a", skins: [
                { id: "cue-a", name: "Starter cue",
                    priceUnits: 0, owned: true,
                    equipped: true },
                { id: "cue-b", name: "Gold cue",
                    priceUnits: 5_000_000, owned: false,
                    equipped: false } ] };
        },
        async purchase(id) {
            calls.push(`cue.purchase:${id}`);
            return { ok: true };
        },
        async equip(id) {
            calls.push(`cue.equip:${id}`);
            return { ok: true };
        }
    },
    rewards: {
        async me() {
            return { ok: true, claimedToday: false,
                coins: 1250, boards: [
                    { id: "board-a", name: "Felt board",
                        priceUnits: 2_000_000,
                        owned: false } ] };
        },
        async claimDaily() {
            calls.push("rewards.claimDaily");
            return { ok: true };
        },
        async purchaseBoard(id) {
            calls.push(`board.purchase:${id}`);
            return { ok: true };
        }
    },
    wallet: {
        async getMyWallet() {
            return { ok: true, wallet: {
                availableBalance: 25_000_000 } };
        },
        async demoTopup(units) {
            calls.push(`wallet.demoTopup:${units}`);
            return { ok: true };
        }
    },
    notifications: {
        async list() {
            return { ok: true, unreadCount: 1,
                notifications: [
                    { id: "n1", kind: "reward",
                        title: "Daily reward ready",
                        body: "Spin in Collect",
                        readAt: null,
                        createdAt: "2026-12-17T00:00:00Z" } ] };
        },
        async markRead(id) {
            calls.push(`mail.read:${id}`);
            return { ok: true };
        },
        async markAllRead() {
            calls.push("mail.readAll");
            return { ok: true };
        }
    },
    preferences: {
        async get() {
            return { ok: true, preferences: {
                sound: true, soundVolume: 65, haptics: true,
                orientation: "landscape", quality: "auto" } };
        },
        async patch(p) {
            calls.push(`prefs:${JSON.stringify(p)}`);
            return { ok: true, preferences: p };
        }
    },
    friends: {
        async getFriends() {
            return { ok: true,
                friends: [{ id: "f1", username: "ana",
                    online: true, level: 9 }],
                incoming: [{ id: "f2", username: "babul",
                    level: 4, rating: 1100 }] };
        },
        async search(q) {
            calls.push(`friends.search:${q}`);
            return { ok: true, players: [
                { id: "f3", username: "chand", level: 7,
                    online: false } ] };
        },
        async request(name) {
            calls.push(`friends.request:${name}`);
            return { ok: true };
        },
        async accept(id) {
            calls.push(`friends.accept:${id}`);
            return { ok: true };
        },
        async remove(id) {
            calls.push(`friends.remove:${id}`);
            return { ok: true };
        },
        async gift(id) {
            calls.push(`friends.gift:${id}`);
            return { ok: true };
        }
    },
    affiliate: {
        async getStats() {
            return { ok: true, code: "RAKIB9",
                invitePath: "/invite/RAKIB9",
                invitesJoined: 3, activeReferred: 2,
                referred: [1, 2, 3, 4] };
        }
    },
    challenge: {
        async list() {
            return { ok: true, challenges: [
                { id: "c1", category: "DUEL",
                    entryFeeUnits: 1_000_000, size: 2 } ] };
        },
        async get(id) {
            return { ok: true, challenge: {
                id, category: "DUEL",
                entryFeeUnits: 1_000_000, size: 2,
                creatorUsername: "ana" } };
        },
        async join(id) {
            calls.push(`challenge.join:${id}`);
            return { ok: true };
        },
        async create(body) {
            calls.push(`challenge.create:${body.category}:` +
                `${body.entryFeeUnits}:${body.size}:` +
                `${body.invitedUserId}`);
            return { ok: true };
        }
    },
    chat: {
        async blockUser(name) {
            calls.push(`chat.block:${name}`);
            return { ok: true };
        }
    },
    tournament: {
        async list() {
            return { ok: true, tournaments: [
                { id: "t1", name: "Weekend Cup",
                    entryFeeUnits: 2_000_000,
                    prizePoolUnits: 14_400_000,
                    registeredCount: 3, capacity: 8,
                    startsAt: Date.now() + 3600e3 } ] };
        }
    },
    ws5: {
        async getSeason() {
            return { ok: true, seasonId: 4,
                endsAt: Date.now() + 86400e3,
                rewards: { silver: "Silver frame",
                    gold: "Gold frame" } };
        },
        async getMySeason() {
            return { ok: true, tier: "silver",
                rating: 1310 };
        },
        async getClubLeague() {
            return { ok: true, endsAt: Date.now() + 86400e3 };
        },
        async getMyClub() {
            return { ok: true, club: {
                name: "Dhaka Cue Club", weeklyWins: 5 } };
        }
    }
};

const went = [];
const played = [];
const tournamentPlayed = [];
let collected = 0;
let practiceLevel = null;
const lobby = new LobbyView({
    authClient: { userId: "u-9", logout() {} },
    walletClient: fakeClients.wallet,
    friendsClient: fakeClients.friends,
    notificationsClient: fakeClients.notifications,
    protoClients: fakeClients,
    document: makeDocument(),
    onNavigate: (id) => went.push(id),
    onPlay: (fee, tier) => played.push([fee, tier.id]),
    onTournamentPlay: (req) => tournamentPlayed.push(req),
    onCollectDaily: async () => {
        collected += 1;
        return { ok: true };
    }
});
lobby.onPractice = (level) => { practiceLevel = level; };
const pop = lobby.protoPopups;
const home = lobby._protoHome;
const homeText = allText(home.element);

// A. Prototype home structure + honesty at boot.
check("A1 proto home mounted in .px app wrap",
    lobby.protoHomeWrap.className.includes("px") &&
    lobby.card.className.includes("p3d-lobby__card--proto") &&
    home.element.className.includes("home"));
// Step 214 Final Home structure (spec step214-home-spec).
check("A2 home sections head/hero/modes/week/promo/live/friends/spin/chat/tabs",
    ["fh-head", "fh-hero", "fh-modes", "fh-week",
        "fh-promo", "fh-live", "fh-friends", "fh-spin",
        "fh-chat", "fh-tabs"].every((c) =>
        findByClass(home.element, c).length > 0));
check("A3 top bar brand/deposit-soon/USDT pill/bell",
    homeText.includes("8BALL") &&
    homeText.includes("DEPOSIT SOON") &&
    homeText.includes("USDT") &&
    home.refs.mailButton !== null);
check("A4 hero + mode tiles challenge/knockouts/practice",
    homeText.includes("PLAY 1 ON 1") &&
    homeText.includes("CHALLENGE") &&
    homeText.includes("KNOCKOUTS") &&
    homeText.includes("PRACTICE") &&
    !homeText.includes("Quick match"));
check("A5 week/promo/live/friends/spin/season cards",
    homeText.includes("THIS WEEK") &&
    homeText.includes("CUES & AVATARS") &&
    homeText.includes("LIVE NOW") &&
    homeText.includes("FRIENDS") &&
    homeText.includes("DAILY SPIN") &&
    homeText.includes("SEASON PASS"));
check("A6 tab bar Ranks/Shop/PLAY/Clubs/Profile",
    ["Ranks", "Shop", "PLAY", "Clubs", "Profile"]
        .every((l) =>
        allText(home.refs.dockEl).includes(l)));
check("A7 no demo figures at boot",
    !homeText.includes("10482913") &&
    !homeText.includes("Gold II") &&
    home.refs.usdtEl.textContent === "— USDT" &&
    home.refs.coinsEl.textContent === "—");
check("A8 chat slot in World Chat row with fallback bar",
    lobby.chatBarSlot.getAttribute("data-chatbar-mount") ===
        "lobby" &&
    allText(lobby.chatBarSlot).includes("WORLD CHAT"));
check("A9 Part A screen list complete",
    PROTO_PART_A.length >= 24 &&
    PROTO_POPUP_SCREENS.every((id) =>
        PROTO_PART_A.includes(id)));

// B. Real data sync into proto home.
lobby.setIdentity({ username: "rakib", level: 12, xp: 40,
    xpNext: 100, uid: "u-9" });
lobby.setCoins(1250);
lobby.setMoneyRails({ depositsEnabled: false,
    payoutsEnabled: false, demoTopupEnabled: true });
lobby.setLeague({
    weekEnd: "2099-01-04",
    reward: { name: "League Medal", top: 3, minMatches: 3 },
    me: { id: "u-9", position: 3, points: 77 },
    entries: [
        { id: "a", username: "ana", position: 1, points: 90 },
        { id: "u-9", username: "rakib", position: 3,
            points: 77 } ]
});
lobby.setSeasonProgress({ tier: "SILVER", rating: 1310 });
lobby.setRewardsState({ claimedToday: false, coins: 1250 });
lobby.setNotificationUnread(4);
await lobby.refreshBalance();
check("B1 identity/coins/balance sync",
    home.refs.nameEl.textContent === "rakib" &&
    home.refs.levelEl.textContent === "Level 12" &&
    home.refs.uidText.textContent === "UID u-9" &&
    home.refs.coinsEl.textContent === "1,250" &&
    home.refs.usdtEl.textContent.includes("25"));
check("B2 league/season/mail/collect sync",
    home.refs.leagueMedalEl.textContent === "#3" &&
    home.refs.leaguePointsEl.textContent
        .includes("77") &&
    home.refs.seasonTierEl.textContent.includes("SILVER") &&
    home.refs.mailBadgeEl.style.display === "" &&
    home.refs.collectLabelEl.textContent
        .includes("free spin"));
check("B3 deposit still soon, demo labelled",
    home.refs.depositLabelEl.textContent ===
        "DEPOSIT SOON" &&
    home.refs.usdtDemoEl.style.display === "");

// C. Home wiring: play-setup, chat, tab nav, copy uid.
{
    home.refs.heroEl.click();
    check("C1 PLAY NOW opens play-setup, queues nothing",
        pop.isOpen("play-setup"));
    pop.closeAll();
    home.refs.knockoutsTile.click();
    check("C2 KNOCKOUTS opens special/formats",
        pop.isOpen("special"));
    pop.closeAll();
    home.refs.chatFallback.click();
    check("C3 chat bar calls existing chat navigation",
        went[went.length - 1] === "chat");
    home.refs.ranksTab.click();
    home.refs.shopButton.click();
    home.refs.clubsTab.click();
    check("C4 tab bar ranks/shop/clubs navigate real ids",
        went.slice(-3).join() ===
            "leaderboard,shop,clubs",
        went.join());
    home.refs.uidButton.click();
    check("C5 copy-uid toast",
        allText(pop.element).includes("UID copied"));
}

// D. Every Part A screen opens + renders.
const screenParams = {
    "cue-detail": { id: "cue-b", name: "Gold cue",
        priceUnits: 5_000_000, owned: false },
    "venue": 2,
    "timed": 0,
    "promo": 0,
    "player": { id: "a", username: "ana", online: true },
    "challenge-join": { id: "c1", category: "DUEL",
        entryFeeUnits: 1_000_000, size: 2,
        creatorUsername: "ana" },
    "challenge-create": { id: "f1", username: "ana" },
    "gift": { id: "f1", username: "ana", online: true }
};
for (const id of PROTO_POPUP_SCREENS) {
    if (id === "menu") continue;
    pop.closeAll();
    const layer = pop.open(id, screenParams[id] ?? null);
    await tick(); await tick();
    check(`D ${id} opens`, Boolean(layer) &&
        pop.top() && pop.top().id === id &&
        allText(pop.element).length > 10);
}
pop.closeAll();
pop.open("menu");
check("D menu delegates to NavDrawer",
    lobby.drawer.open === true);
lobby.drawer.close();

// E. Money honesty + real client wiring.
{
    pop.closeAll();
    pop.open("wallet-pop");
    await tick();
    const text = allText(pop.element);
    check("E1 wallet demo labelled, withdraw soon disabled",
        text.includes("Demo") &&
        buttons(pop.element, "Withdraw soon")
            .every((b) => b.disabled) &&
        text.includes("25"));
    const top = button(pop.element, "Add demo USDT");
    if (top) top.click();
    await tick();
    check("E2 demo top-up calls wallet client in units",
        calls.includes("wallet.demoTopup:10000000"),
        calls.join());
    pop.closeAll();
    pop.open("buy-coins");
    await tick();
    check("E3 coin packs not purchasable",
        allText(pop.element)
            .includes("Not on sale") &&
        buttons(pop.element, "Pay")
            .every((b) => b.disabled));
    pop.closeAll();
    pop.open("deposit-soon");
    check("E4 deposit-soon honest off state",
        allText(pop.element)
            .includes("Real deposits open soon"));
}
{
    pop.closeAll();
    pop.open("shop");
    await tick(); await tick();
    const text = allText(pop.element);
    check("E5 shop real cues, stats dash, USDT price",
        text.includes("Gold cue") &&
        text.includes("Force") && text.includes("—"));
    const details = buttons(pop.element, "Details")[1] ||
        buttons(pop.element, "Details")[0];
    details.click();
    await tick();
    check("E6 cue detail opens",
        pop.top().id === "cue-detail");
    const buy = button(pop.element, "Buy cue");
    if (buy) buy.click();
    await tick();
    check("E7 cue buy calls CuesClient.purchase",
        calls.some((c) => c.startsWith("cue.purchase:")),
        calls.join());
}
{
    pop.closeAll();
    pop.open("mail-drawer");
    await tick(); await tick();
    check("E8 mail drawer real notification",
        allText(pop.element)
            .includes("Daily reward ready"));
    button(pop.element, "Mark all read").click();
    await tick();
    check("E9 mark all read calls client",
        calls.includes("mail.readAll"));
    pop.closeAll();
    pop.open("settings-pop");
    await tick(); await tick();
    const text = allText(pop.element);
    const inputs = [];
    walk(pop.element, (n) => {
        if (n.tagName === "INPUT") inputs.push(n);
    });
    check("E10 settings real prefs, music soon text only",
        text.includes("Sound") && text.includes("Music") &&
        text.includes("soon") &&
        // Exactly one input: the enabled sound slider.
        // No disabled music slider/switch pretending.
        inputs.length === 1 && !inputs[0].disabled &&
        inputs[0].value === "65" &&
        buttons(pop.element, "Music").length === 0,
        `inputs=${inputs.length}`);
    inputs[0].listeners.change[0](
        { target: { value: "40" } });
    await tick();
    check("E10b sound slider patches soundVolume",
        calls.includes('prefs:{"soundVolume":40}'),
        calls.join());
}

// F. Play paths through guarded room logic.
{
    lobby.setPlayEnabled(true);
    pop.closeAll();
    pop.open("play-setup");
    await tick();
    check("F1 play-setup lists venues + pay rows",
        allText(pop.element).includes("Pick your table") &&
        allText(pop.element).includes("Winner gets") &&
        // Step 240 (A8): winner two decimals, not "1.8".
        allText(pop.element).includes("1.80 USDT") &&
        !allText(pop.element).includes("1.8 USDT"));
    button(pop.element, "Find opponent").click();
    await tick();
    check("F2 play-setup confirm plays 1v1 room",
        played.length === 1 && played[0][0] === 1_000_000,
        JSON.stringify(played));
    lobby.setPlayEnabled(true);
    pop.open("venue", 1);
    button(pop.element, "Confirm entry").click();
    await tick();
    check("F3 venue confirm plays that venue 1v1",
        played.length === 2 && played[1][0] === 2_000_000,
        JSON.stringify(played));
    lobby.setPlayEnabled(true);
    pop.open("play-setup");
    const segBtn = buttons(pop.element, "4X")
        .find((b) => allText(b).trim() === "4X");
    segBtn.click();
    button(pop.element, "Join knockout").click();
    await tick();
    check("F4 knockout confirm routes tournament play",
        tournamentPlayed.length === 1 &&
        tournamentPlayed[0].size === 4,
        JSON.stringify(tournamentPlayed));
    lobby.setPlayEnabled(true);
    pop.open("practice");
    button(pop.element, "Start practice").click();
    check("F5 practice start calls onPractice",
        Boolean(practiceLevel), String(practiceLevel));
}

// G. Social / rewards / challenges wiring.
{
    pop.closeAll();
    pop.open("friends-pop");
    await tick(); await tick();
    check("G1 friends real list + request",
        allText(pop.element).includes("ana"));
    const accept = button(pop.element, "Accept");
    if (accept) accept.click();
    await tick();
    check("G2 accept calls FriendsClient.accept",
        calls.includes("friends.accept:f2"), calls.join());
    pop.closeAll();
    pop.open("gift", { id: "f1", username: "ana" });
    const giftInputs = [];
    walk(pop.element, (n) => {
        if (n.tagName === "INPUT") giftInputs.push(n);
    });
    check("G3 gift off while coins hidden (step 223b)",
        allText(pop.element).includes("Gifts are off") &&
        !allText(pop.element).includes("50 coins") &&
        buttons(pop.element, "Send").length === 0 &&
        giftInputs.length === 0,
        `inputs=${giftInputs.length} text=` +
            allText(pop.element));
    check("G4 gift sends nothing",
        !calls.includes("friends.gift:f1"), calls.join());
    pop.closeAll();
    pop.open("invite-pop");
    await tick(); await tick();
    check("G5 invite real code/stats, no 500 promise",
        allText(pop.element).includes("RAKIB9") &&
        !allText(pop.element).includes("500 coins"));
    pop.closeAll();
    pop.open("player", { id: "a", username: "ana",
        online: true });
    await tick(); await tick();
    button(pop.element, "Add friend").click();
    await tick();
    check("G6 player add friend calls request",
        calls.includes("friends.request:ana"), calls.join());
    pop.closeAll();
    pop.open("challenge-create",
        { id: "f1", username: "ana" });
    button(pop.element, "Throw challenge").click();
    await tick();
    check("G7 challenge create maps DUEL + invitee",
        calls.some((c) =>
            c.startsWith("challenge.create:DUEL:1000000") &&
            c.endsWith(":f1")), calls.join());
    pop.closeAll();
    pop.open("challenge-join", { id: "c1",
        category: "DUEL", entryFeeUnits: 1_000_000,
        size: 2, creatorUsername: "ana" });
    await tick(); await tick();
    const join = buttons(pop.element, "Join for")[0];
    if (join) join.click();
    await tick();
    check("G8 challenge join calls client",
        calls.includes("challenge.join:c1"), calls.join());
}
{
    pop.closeAll();
    pop.open("collect");
    await tick(); await tick();
    check("G9 collect honest not-live, no promised amount",
        allText(pop.element).includes("Daily spin") &&
        allText(pop.element).includes("Not live yet") &&
        allText(pop.element).includes("nothing is paid out"));
    pop.closeAll();
    pop.open("timed", 1);
    check("G10 timed win box honest not-live",
        allText(pop.element).includes("not live yet"));
    pop.closeAll();
    pop.open("season-pop");
    await tick(); await tick();
    check("G11 season real tier rewards, pass not sold",
        allText(pop.element).includes("Silver frame") &&
        buttons(pop.element, "Unlock pass")
            .every((b) => b.disabled));
    pop.closeAll();
    pop.open("event");
    await tick(); await tick();
    check("G12 event real tournament figures",
        allText(pop.element).includes("Weekend Cup"));
    pop.closeAll();
    pop.open("league-pop");
    check("G13 league pop real rows + real reward",
        allText(pop.element).includes("ana") &&
        allText(pop.element).includes("League Medal") &&
        allText(pop.element).includes("top 3") &&
        allText(pop.element).includes("min 3 matches"),
        allText(pop.element));
    pop.closeAll();
    pop.open("special");
    await tick(); await tick();
    check("G14 special tournament/challenges cards",
        allText(pop.element).includes("Knockouts") &&
        allText(pop.element).includes("Challenges"));
    pop.closeAll();
}

// H. Drawer + HUD proto restyle.
{
    let loggedOut = false;
    const drawer = new NavDrawer({
        icons: NAV_ICONS,
        document: makeDocument(),
        onNavigate: (id) => went.push(id),
        onLogout: () => { loggedOut = true; }
    });
    drawer.setIdentity({ username: "rakib", level: 12,
        uid: "u-9" });
    drawer.setNotificationUnread(2);
    drawer.show();
    check("H1 drawer proto classes + profile + badge",
        drawer.element.className.includes("px") &&
        drawer.element.className.includes("dr") &&
        allText(drawer.element).includes("rakib") &&
        drawer.open === true);
    check("H2 drawer has no admin/index doors",
        !drawer.items.admin && !drawer.items.index);
    button(drawer.element, "Log out").click();
    check("H3 drawer logout callback", loggedOut);

    const hudWent = [];
    const hud = new CurrencyHud({
        icons: NAV_ICONS,
        document: makeDocument(),
        onNavigate: (id) => hudWent.push(id)
    });
    hud.setUsdtUnits(25_000_000);
    hud.setCoins(1250);
    hud.setIdentity({ username: "rakib", level: 12 });
    hud.setNotificationUnread(3);
    check("H4 HUD proto pills + figures",
        hud.element.className.includes("px") &&
        hud.element.className.includes("hud") &&
        allText(hud.element).includes("25") &&
        allText(hud.element).includes("1,250"));
    hud.usdtButton.click();
    hud.coinsButton.click();
    check("H5 HUD pills navigate wallet/shop",
        hudWent.join() === "wallet,shop", hudWent.join());
}

// I. Standalone ProtoPopups stack behaviour.
{
    const standalone = new ProtoPopups({
        document: makeDocument(),
        icons: NAV_ICONS,
        getState: () => ({ venues: lobby._protoVenues(),
            venueIndex: 0, formatSize: 2,
            balanceUnits: null, coins: null,
            identity: {} }),
        navigate: (id) => went.push(id),
        clients: fakeClients
    });
    standalone.open("shop");
    standalone.open("buy-coins");
    check("I1 popup stack push",
        standalone.stack.length === 2 &&
        standalone.top().id === "buy-coins");
    standalone.back();
    check("I2 popup back pops",
        standalone.top().id === "shop");
    standalone.open("wallet-pop", null, { replace: true });
    check("I3 popup replace swaps top",
        standalone.stack.length === 1 &&
        standalone.top().id === "wallet-pop");
    standalone.closeAll();
    check("I4 closeAll empties",
        standalone.stack.length === 0);
    // Step 230 M3: one dialog, Tab trap, focus restore.
    const doc3 = makeDocument();
    const opener = { isConnected: true, focused: false,
        focus() { this.focused = true; } };
    doc3.activeElement = opener;
    const modal = new ProtoPopups({
        document: doc3, icons: NAV_ICONS,
        getState: () => ({ venues: lobby._protoVenues(),
            venueIndex: 0, formatSize: 2,
            balanceUnits: null, coins: null, identity: {} }),
        navigate: () => {}, clients: fakeClients
    });
    modal.open("shop");
    let dialogs = 0;
    walk(modal.element, (n) => {
        if (n.getAttribute &&
            n.getAttribute("role") === "dialog") dialogs += 1;
        if (n.tagName === "BUTTON") {
            n.focus = () => { n._focused = true;
                doc3.activeElement = n; };
        }
    });
    check("I5 exactly one modal dialog in the layer",
        dialogs === 1, String(dialogs));
    const items = modal._focusables(modal.top().layer);
    doc3.activeElement = items[items.length - 1];
    let prevented = false;
    modal._trapTab({ shiftKey: false,
        preventDefault: () => { prevented = true; } });
    check("I6 Tab wraps last -> first inside modal",
        prevented && items[0]._focused === true);
    modal.back();
    check("I7 back restores focus to the opener",
        opener.focused === true);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
