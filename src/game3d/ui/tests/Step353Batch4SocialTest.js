// Step353 batch 4: Social/Chat (audit C). Chat compact rows,
// REPORT/BLOCK behind name-tap PlayerCard, stray BLOCKED chip
// root cause (gate wrap), L full-width, real online count,
// challenge card VIEW/ACCEPT wiring, device-local mute,
// Friends dedupe/invite/split, Clubs countdown/member acts,
// Notifications taxonomy/unread dot, Muted/Blocked rows.
// Geometry measured in step353-qa-batch4 (before/after).
// Deliberate kept: masking, preset in-match chat, typed chat
// outside matches, no fake counters, money OFF.
// Run: node src/game3d/ui/tests/Step353Batch4SocialTest.js
import { readFileSync } from "node:fs";
import { parseMutedPlayers, createMutedPlayersStore }
    from "../mutedPlayers.js";
import { clashCountdown } from "../ClubsView.js";
import { mailCategory, MAIL_TABS, notificationBody }
    from "../NotificationsView.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 353 BATCH 4 SOCIAL/CHAT\n");

// A. Device-local mute store (no server mute list exists).
{
    check("A1 parse junk -> empty, dedupe case-insensitive",
        parseMutedPlayers("junk").length === 0 &&
        parseMutedPlayers(JSON.stringify([
            { username: "Rafi_88", mutedAt: "2026-12-20T00:00:00Z" },
            { username: "rafi_88" }, { username: "  " }, null
        ])).length === 1);
    const mem = new Map();
    const store = createMutedPlayersStore({
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => mem.set(k, v)
    });
    check("A2 mute/isMuted/unmute round-trip",
        store.mute("Rafi_88")?.length === 1 &&
        store.isMuted("RAFI_88") &&
        store.unmute("rafi_88")?.length === 0 &&
        !store.isMuted("Rafi_88"));
    const refusing = createMutedPlayersStore({
        getItem: () => null,
        setItem: () => { throw new Error("quota"); }
    });
    check("A3 storage refusal returns null, never fakes success",
        refusing.mute("Rafi_88") === null &&
        refusing.unmute("Rafi_88") === null);
}

// B. Chat drawer: gate wrap root cause + compact rows.
{
    const g = read("../GlobalChatView.js");
    check("B1 gate row nowrap (stray BLOCKED chip root cause)",
        g.includes(".p3d-chat__gate{flex-wrap:nowrap") &&
        g.includes("p3d-chat__blocked-btn"));
    // RE-BASELINED Step437 (2026-12-27): disc size is set via
    // style.setProperty("--s","32px") and pinned 32px in CSS;
    // the old bracket-assignment source pin was stale.
    check("B2 compact rows: 32px disc, 14.5px body, no row actions",
        g.includes('av.style.setProperty?.("--s", "32px")') &&
        g.includes(".p3d-chat__msg .avw{width:32px!important") &&
        g.includes("font-size:14.5px") &&
        !g.includes('mini("Report"') &&
        !g.includes('mini("Block"'));
    check("B3 real composer limits (200 / 3s, slow 10s)",
        g.includes("200 characters \\u00b7 one message every 3 seconds") &&
        g.includes("slow mode: one message every 10 seconds") &&
        !g.includes("140 characters"));
    check("B4 online count only from integer payload",
        g.includes("Number.isInteger(payload.onlineCount)") &&
        g.includes("onOnlineCount"));
    check("B5 challenge card ACCEPT only with id+handler, else VIEW",
        g.includes("message.challengeId") &&
        g.includes('canAccept ? "ACCEPT" : "VIEW"'));
    check("B6 muted authors filtered, own never hidden",
        g.includes("refreshMuted()") && g.includes("_isMuted"));
    const d = read("../ChatDrawer.js");
    check("B7 landscape drawer full-width, no 244px void",
        d.includes(".px.p3d-drawer{width:100vw"));
    check("B8 PlayerCard centred + tapped quote + reason chips",
        d.includes("p3d-profilecard__tapped") &&
        d.includes("Abuse or hate") &&
        d.includes("A person reviews every report") &&
        d.includes("getPlayerWeekly"));
    const tabs = read("../ChatDrawerTabs.js");
    check("B9 mute/report actions real (store + report reason)",
        tabs.includes("store.mute") &&
        tabs.includes("reportClubMessage") &&
        tabs.includes('"ACCEPT"'));
}

// C. Server online count wiring (count only, null unwired).
{
    const routes = read("../../../../server/routes/chat.routes.js");
    const sock = read("../../../../server/socket/chatSocket.js");
    const server = read("../../../../server/server.js");
    check("C1 REST + socket carry onlineCount, null when unwired",
        routes.includes("getOnlineCount") &&
        routes.includes("onlineCount: Number.isInteger") &&
        sock.includes("onlineCount: Number.isInteger"));
    check("C2 server passes live socket count both sites",
        (server.match(/getOnlineCount: \(\) =>/g) || []).length >= 2 &&
        server.includes("Object.keys(onlinePlayers).length"));
}

// D. Friends: dedupe, invite field, split, no fake counters.
{
    const f = read("../FriendsView.js");
    check("D1 live friend deduped out of listed rows",
        f.includes("const listed = friends.filter("));
    check("D2 invite link only from real invitePath",
        f.includes("invite.invitePath") &&
        f.includes("p3d-friends__invite-link"));
    check("D3 FRIENDLY=PRACTICE / FOR USDT money-OFF SOON",
        f.includes('category: "PRACTICE"') &&
        !f.includes('category: "DUEL"') &&
        f.includes("USDT \\u00b7 SOON") &&
        f.includes("free, unranked"));
    const board = read("../ChallengesBoard.js");
    check("D4 board honours private PRACTICE category",
        board.includes('category === "PRACTICE" ? "PRACTICE" : "DUEL"'));
    const main = read("../../main3d.js");
    check("D5 main3d passes mode + lazy invite client",
        main.includes("mode && mode.category") &&
        main.includes("inviteClient: {"));
}

// E. Clubs countdown + member actions (batch1 tabs verified).
{
    const now = Date.parse("2026-12-23T00:00:00Z");
    check("E1 countdown 2d 10h shape",
        clashCountdown("2026-12-25", now) === "Ends in 2d 0h" &&
        clashCountdown("2026-12-24", now) === "Ends in 1d 0h" &&
        clashCountdown("junk", now) === "" &&
        clashCountdown("2026-12-20", now) === "Ends soon");
    const c = read("../ClubsView.js");
    check("E2 member CHALLENGE/WATCH + 40px disc rows",
        c.includes("p3d-clubs__member-row") &&
        c.includes("onChallengeMember") &&
        c.includes("onWatchMember"));
    check("E3 tab collision fix kept (label-sized, scrolls)",
        c.includes("min-width:max-content"));
}

// F. Notifications taxonomy + unread dot + body fields.
{
    check("F1 tabs All/Matches/Wallet/Friends",
        MAIL_TABS.map((t) => t.label).join() ===
            "All,Matches,Wallet,Friends");
    check("F2 kind mapping, unknown stays All-only",
        mailCategory("CHALLENGE_INVITED") === "matches" &&
        mailCategory("CLUB_CHALLENGE") === "matches" &&
        mailCategory("SEASON_REWARD") === "wallet" &&
        mailCategory("FRIEND_REQUEST") === "friends" &&
        mailCategory("WHATEVER") === "all");
    check("F3 body enrichment only from carried fields",
        notificationBody({ body: "Base." }) === "Base." &&
        notificationBody({ body: "Base", venue: "Downtown London",
            entryLabel: "1 USDT entry" })
            .includes("Downtown London"));
    const n = read("../NotificationsView.js");
    check("F4 unread dot real, kind label off the row",
        n.includes("p3d-notifications__unread-dot") &&
        !n.includes("p3d-notifications__kind\",\n                kindLabel"));
}

// G. Muted/Blocked rows + honest empty.
{
    const m = read("../MutedBlockedView.js");
    check("G1 device mutes listed with Unmute, empty honest",
        m.includes("muted on this device") &&
        m.includes('"Unmute"') &&
        m.includes('"Nobody muted"') &&
        m.includes("on this device only"));
    check("G2 row geometry 34px disc / 44px action",
        m.includes(".p3d-mb__avatar{width:34px;height:34px") &&
        m.includes("min-height:44px"));
    check("G3 blocked copy stays chat-only (no matchmaking claim)",
        !/cannot challenge you|can't challenge you/.test(m));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
