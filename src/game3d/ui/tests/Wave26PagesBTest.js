// Wave 26 Group 3: prototype pages B11-B17 + chat A20/B13.
// Run: node src/game3d/ui/tests/Wave26PagesBTest.js
import SettingsView from "../SettingsView.js";
import NotificationsView, { mailCategory }
    from "../NotificationsView.js";
import ChallengesBoard from "../ChallengesBoard.js";
import FriendsView from "../FriendsView.js";
import ClubsView from "../ClubsView.js";
import ChatDrawer from "../ChatDrawer.js";
import GlobalChatView from "../GlobalChatView.js";
import TournamentBracket from "../TournamentBracket.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const has = (root, token) => findByClass(root, token).length > 0;
function buttons(root, label) {
    const out = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON" &&
                String(node.textContent).includes(label)) {
            out.push(node);
        }
        for (const child of node.children || []) walk(child);
    };
    walk(root);
    return out;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

console.log("\nWAVE 26 PAGES B\n");

// B17 Settings: px page, cards, real wallet only.
{
    const view = new SettingsView({
        document: makeDocument(),
        wallet: { usdt: "12.50 USDT", coins: "300" }
    });
    check("B17 root is px ly pg",
        view.element.className.includes("px ly pg"));
    // RE-BASELINED Step357b: first card is "At the table".
    check("B17 At-the-table/Sound/Privacy cards",
        ["At the table", "Sound", "Device", "Privacy"].every(
            (t) => allText(view.element).includes(t)));
    check("B17 wallet pill shows supplied values",
        allText(view.element).includes("12.50 USDT"));
    const bare = new SettingsView({ document: makeDocument() });
    check("B17 no demo balance without wallet data",
        allText(bare.element).includes("Wallet") &&
        !allText(bare.element).includes("USDT"));
}

// B16 Mail: categories + tab filter + detail/open.
{
    // RE-BASELINED Step357b: tabs are All/Matches/Wallet/
    // Friends; unknown kinds still fall back to all.
    check("B16 mailCategory mapping",
        mailCategory("SEASON_REWARD") === "wallet" &&
        mailCategory("FRIEND_REQUEST") === "friends" &&
        mailCategory("YOUR_TURN") === "matches" &&
        mailCategory("OTHER") === "all");
    const nav = [];
    const items = [
        { id: "n1", kind: "SEASON_REWARD", title: "Reward",
            body: "Coins sent", createdAt: new Date().toISOString(),
            readAt: null },
        { id: "n2", kind: "FRIEND_REQUEST", title: "Friend",
            body: "Mina added you",
            createdAt: new Date().toISOString(), readAt: null }
    ];
    const view = new NotificationsView({
        notificationClient: {
            async list() { return { ok: true, notifications: items }; },
            async markRead() { return { ok: true }; },
            async markAllRead() { return { ok: true }; }
        },
        onNavigate: (v) => nav.push(v),
        document: makeDocument()
    });
    await view.refresh();
    check("B16 tabs All/Matches/Wallet/Friends",
        ["All", "Matches", "Wallet", "Friends"].every(
            (t) => buttons(view.element, t).length > 0) &&
        Object.keys(view.tabButtons).sort().join() ===
            "all,friends,matches,wallet");
    view.tabButtons.wallet.click();
    check("B16 wallet filter hides friends row",
        view.tab === "wallet" &&
        allText(view.element).includes("Reward") &&
        !allText(view.element).includes("Mina added you"));
    view.tabButtons.friends.click();
    check("B16 friends filter hides wallet row",
        view.tab === "friends" &&
        allText(view.element).includes("Mina added you"));
}

// B14 Challenges: Open/Mine, king empty honest, filters.
{
    const king = {
        id: "k1", category: "KING", tier: "GOLD",
        entryFeeUnits: 5000000, size: 8, slotsFilled: 3,
        status: "OPEN", expiresAt:
            new Date(Date.now() + 3600e3).toISOString(),
        players: []
    };
    const board = new ChallengesBoard({
        challengeClient: {
            async list() { return { ok: true, challenges: [king] }; },
            async mine() { return { ok: true, challenges: [] }; }
        },
        document: makeDocument()
    });
    await board.refresh();
    check("B14 Open/Mine tabs + king card from real data",
        buttons(board.element, "Open").length > 0 &&
        allText(board.element).includes("King of the Table") &&
        buttons(board.element, "Take the table").length > 0);
    board.tabButtons.mine.click();
    check("B14 mine tab selected", board.tab === "mine");
}

// B15 Bracket: bkt/rnd/mtc, winner/loser, TBD words.
{
    const bracket = new TournamentBracket({
        document: makeDocument()
    });
    bracket.render({
        bracket: { rounds: 1, championId: null, matches: [
            { id: "m1", round: 1, playerA: "u1", playerB: "u2",
                resolved: true, winnerId: "u1" },
            { id: "m2", round: 1, playerA: "u3", playerB: null,
                resolved: false, winnerId: null }
        ] },
        players: [
            { userId: "u1", username: "Alice" },
            { userId: "u2", username: "Bob" },
            { userId: "u3", username: "Cid" }
        ]
    });
    check("B15 bracket prototype classes",
        has(bracket.element, "bkt") && has(bracket.element, "rnd") &&
        has(bracket.element, "mtc") && has(bracket.element, "wn") &&
        has(bracket.element, "ls"));
    check("B15 empty slot says To be decided",
        allText(bracket.element).includes("To be decided"));
}

// B12 Friends: tabs, MESSAGE only when wired, recent empty.
{
    const messaged = [];
    const client = {
        async getFriends() {
            return { ok: true, friends: [{
                id: "f1", username: "Mina", online: true
            }], incoming: [], outgoing: [] };
        }
    };
    const view = new FriendsView({
        friendsClient: client,
        onMessage: (f) => messaged.push(f.username),
        document: makeDocument()
    });
    await view.refresh();
    check("B12 four tabs",
        ["Friends", "Requests", "Find", "Recent"].every(
            (t) => allText(view.element).includes(t)));
    buttons(view.element, "MESSAGE")[0]?.click();
    check("B12 MESSAGE calls onMessage", messaged[0] === "Mina");
    view.tabButtons.recent.click();
    check("B12 recent honest empty state",
        allText(view.element).includes("No recent players"));
}

// B11 Clubs: find-first, JOIN opens apply, create popup.
{
    const joins = [];
    const view = new ClubsView({
        ws5Client: {
            async getMyClub() { return { ok: true, club: null }; },
            async getClubLeaderboard() {
                return { ok: true, leaderboard: [{
                    id: "c1", name: "Rack Kings", members: 12,
                    wins: 40, matches: 55
                }] };
            },
            async joinClub(id) {
                joins.push(id);
                return { ok: true, club: {
                    id, name: "Rack Kings", memberCount: 13,
                    members: []
                } };
            }
        },
        document: makeDocument()
    });
    await view.refresh();
    check("B11 no-club lands on Find clubs",
        view.tab === "find" &&
        allText(view.element).includes("Rack Kings"));
    buttons(view.element, "JOIN")[0]?.click();
    check("B11 JOIN opens apply popup, no instant join",
        joins.length === 0 &&
        allText(view.element).includes("Join club"));
    buttons(view.element, "JOIN CLUB")[0]?.click();
    await tick();
    check("B11 Join club calls existing join", joins[0] === "c1");
    check("B11 create popup owns name input",
        Boolean(view.createInput) &&
        buttons(view.element, "CREATE CLUB").length > 0);
}

// A20/B13 Chat drawer + full mode; World gate.
{
    const drawer = new ChatDrawer({
        document: makeDocument()
    });
    // RE-BASELINED 2026-12-20 (batch B): World tab is
    // labelled Global in FinalChat.
    // Step421C1: full page is the chat surface by default.
    // Step495: BACK/footer leave chat - no drawer shrink,
    // so the footer door reads "Close chat" in sync.
    check("A20 drawer px + four tabs + full-chat footer",
        drawer.element.className.includes("px") &&
        ["Global", "Club", "Friends", "Challenges"].every(
            (t) => buttons(drawer.element, t).length > 0) &&
        buttons(drawer.element, "Close chat").length > 0);
    drawer.open("world");
    check("B13 full mode expands to page",
        drawer.fullMode === true &&
        drawer.element.className.includes("p3d-drawer--full") &&
        buttons(drawer.element, "Close chat").length > 0);
    drawer.setFullMode(false);

    const world = new GlobalChatView({
        document: makeDocument(), embedded: true
    });
    world._applyGate({ canPost: false, minLevel: 3, level: 2 });
    check("B13 gate row shows server levels",
        allText(world.element).includes(
            "World chat opens at level 3") &&
        allText(world.element).includes("You are level 2") &&
        allText(world.element).includes(
            "Reach level 3 to post"));
    const node = world._messageNode({
        kind: "message", username: "Mina", body: "hello"
    });
    check("B13 message bubble classes",
        node.className.includes("msg") && has(node, "bub") &&
        has(node, "who"));
    const sys = world._messageNode({
        kind: "system", body: "Mina joined"
    });
    check("B13 system line class", sys.className.includes("sys"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
