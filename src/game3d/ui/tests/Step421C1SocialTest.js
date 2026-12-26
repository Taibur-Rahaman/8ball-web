// Step421C1 Batch C social lane pin.
// Run: node src/game3d/ui/tests/Step421C1SocialTest.js
import { readFileSync } from "node:fs";
import ClubService, {
    CLUB_MEMBER_WEEKLY_POINTS_PER_WIN
} from "../../../../server/services/ClubService.js";
import {
    kindIcon, actionLabel
} from "../NotificationsView.js";
import { openDuelCards } from "../ChatDrawer.js";

let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 421C1 SOCIAL\n");

// Friends: real invite field/copy, split honest money OFF
{
    const f = read("../FriendsView.js");
    check("F1 invite field always + honest unavailable",
        f.includes("Invite link unavailable") &&
        f.includes("Loading your invite link") &&
        f.includes("invite.invitePath"));
    check("F2 copy writes real link + tick feedback",
        f.includes("navigator.clipboard.writeText") &&
        f.includes('copy.textContent = "\\u2713"'));
    check("F3 split auto-expands first online friend",
        f.includes("ordered.find((x) => x.online)"));
    check("F4 FOR USDT money-OFF disabled SOON, no DUEL post",
        f.includes("USDT \\u00b7 SOON") &&
        f.includes("usdt.disabled = true") &&
        !f.includes('{ category: "DUEL" }'));
    check("F5 FRIENDLY real PRACTICE category",
        f.includes('{ category: "PRACTICE" }'));
}

// Clubs server: weekly points/capacity/switch-join
{
    const svc = new ClubService({
        getAccount: async () => null });
    const a = svc.createClub(
        { ownerId: "u-owner", name: "Alpha Club" });
    const b = svc.createClub(
        { ownerId: "u-other", name: "Beta Club" });
    check("C1 club shape capacity+weeklyPoints real fields",
        a.club.capacity === 50 &&
        a.club.weeklyPoints === 0 &&
        a.club.members[0].weeklyPoints === 0);
    check("C2 member points rule 10/win stated",
        CLUB_MEMBER_WEEKLY_POINTS_PER_WIN === 10);
    const joined = svc.joinClub(a.club.id, "u-member");
    check("C3 join ok", joined.ok === true);
    const switched = svc.joinClub(b.club.id, "u-member");
    check("C4 joining another club leaves this one",
        switched.ok === true &&
        svc.clubOf("u-member").id === b.club.id &&
        !svc.getClub(a.club.id).club.members
            .some((m) => m.userId === "u-member"));
    const ownerSwitch = svc.joinClub(b.club.id, "u-owner");
    check("C5 owner cannot switch/leave",
        ownerSwitch.ok === false &&
        ownerSwitch.error === "OWNER_CANNOT_LEAVE");
    const board = svc.leaderboard();
    check("C6 leaderboard capacity+weeklyPoints",
        board.every((r) => r.capacity === 50 &&
            r.weeklyPoints === 0));
    const src = read(
        "../../../../server/services/ClubService.js");
    check("C7 DB weekly pts from club_weekly_points + wins",
        src.includes("club_weekly_points p") &&
        src.includes("AS week_wins") &&
        src.includes("mt.winner_id = m.user_id"));
    const routes = read(
        "../../../../server/routes/clubs.routes.js");
    check("C8 presence injected, onlineCount real",
        routes.includes("m.presence = m.playing") &&
        routes.includes("club.onlineCount = onlineCount"));
}

// Clubs UI
{
    const c = read("../ClubsView.js");
    check("U1 titles CLUB MEMBERS / FIND A CLUB",
        c.includes('members: "CLUB MEMBERS"') &&
        c.includes('find: "FIND A CLUB"'));
    check("U2 clash weekly pts not wins",
        c.includes("pts`") &&
        c.includes("r.weeklyPoints"));
    check("U3 member CHALLENGE/WATCH/message by presence",
        c.includes("onMessageMember") &&
        c.includes('presence !== "offline"') &&
        c.includes('presence === "in a match"'));
    check("U4 JOIN not gated on no-club, FULL kept, own excluded",
        c.includes("} else if (!mine) {") &&
        c.includes('"FULL"') &&
        c.includes("Own club never listed"));
    check("U5 members/find L cols + sticky footer",
        c.includes("p3d-clubs__cols") &&
        c.includes("position:sticky") &&
        c.includes("FIND ANOTHER CLUB") &&
        c.includes("LEAVE CLUB"));
    check("U6 live search, design placeholder",
        c.includes('"Search clubs by name"') &&
        c.includes('addEventListener("input"'));
}

// Chat full page + ACCEPT card + PlayerCard
{
    const d = read("../ChatDrawer.js");
    check("H1 full page default + CHAT header + no foot",
        d.includes("this.fullMode = true") &&
        d.includes('"CHAT"') &&
        d.includes(".p3d-drawer--full .df{display:none}"));
    check("H2 L left tab column / right pane",
        d.includes("grid-template-columns:230px") &&
        d.includes(".p3d-drawer__pane{grid-column:2"));
    check("H3 ACCEPT card real list, USDT disabled SOON",
        d.includes("refreshOpenChallenge") &&
        d.includes("openDuelCards(result?.challenges)") &&
        d.includes("USDT entry \\u00b7 SOON") &&
        d.includes("accept.disabled = !free"));
    check("H4 player icon rows + report chips",
        d.includes("p3d-profilecard__icon") &&
        d.includes('"Abuse or hate"') &&
        d.includes('"Spam or selling"') &&
        d.includes('"Asking for money"') &&
        d.includes('"Something else"'));
    check("H5 weekly stats real fetch, no rating delta claim",
        d.includes("getPlayerWeekly") &&
        d.includes("this week") &&
        !d.includes("weeklyForm"));
    check("H6 openDuelCards excludes private/closed",
        openDuelCards([
            { id: "1", status: "OPEN", category: "PRACTICE" },
            { id: "2", status: "OPEN", category: "DUEL",
              isPrivate: true },
            { id: "3", status: "FULL", category: "DUEL" }
        ]).length === 1);
    const rank = read(
        "../../../../server/services/RankingService.js");
    check("H7 server weekly wins/losses Mon UTC",
        rank.includes("getPlayerWeekly") &&
        rank.includes("m.winner_id = u.id"));
}

// Notifications
{
    check("N1 per-type icons differ",
        kindIcon("CHALLENGE_INVITED") !==
            kindIcon("FRIEND_REQUEST") &&
        kindIcon("YOUR_TURN") !== kindIcon("SEASON_REWARD") &&
        kindIcon("CLUB_CHALLENGE") !==
            kindIcon("AFFILIATE_FIRST_MATCH"));
    check("N2 ANSWER for invited + club challenge",
        actionLabel({ kind: "CHALLENGE_INVITED" }) ===
            "ANSWER" &&
        actionLabel({ kind: "CLUB_CHALLENGE" }) ===
            "ANSWER" &&
        actionLabel({ kind: "YOUR_TURN" }) ===
            "GO TO MATCH");
    const n = read("../NotificationsView.js");
    check("N3 ACCEPT/DECLINE wired to friendAction",
        n.includes("this.friendAction.accept(id)") &&
        n.includes("this.friendAction.remove(id)") &&
        n.includes('"ACCEPTED"'));
    check("N4 L list padding clear of tab bar",
        n.includes("padding-bottom:calc(84px"));
    const main = read("../../main3d.js");
    check("N5 main wires friendAction + club message + weekly",
        main.includes("friendAction: FriendsClient") &&
        main.includes("onMessageMember:") &&
        main.includes("playerWeeklyClient: ProfileClient"));
}

// Stats / Muted / Profile P2
{
    const t = read("../TrustViews.js");
    check("S1 form capped 10, sub-captions, worth+PRACTICE",
        t.includes(".slice(0, 10)") &&
        t.includes("shots potted") &&
        t.includes("WORTH PRACTISING") &&
        t.includes('"PRACTICE"') &&
        t.includes("Not enough shots yet"));
    const shared = read("../trustShared.js");
    check("S2 L history right column",
        shared.includes(".p3d-trust__all-matches{grid-column:2"));
    const yg = read(
        "../../../../server/services/YourGameStatsService.js");
    check("S3 best-ever run real from shot records",
        yg.includes("bestLongestRun") &&
        yg.includes("match_shot_records"));
    const m = read("../MutedBlockedView.js");
    check("M1 muted title uppercase + honest copy",
        m.includes('"MUTED & BLOCKED"') &&
        m.includes("in global chat, club chat or in a match") &&
        !m.includes("does not stop matchmaking"));
    const p = read("../ProfileView.js");
    check("P1 season TIER n/ladder + big shield art",
        p.includes("TIER ${band0 + 1} / ${ladder0.length}") &&
        p.includes("width:104px!important"));
}

// Money OFF / masking / preset guards untouched in lane files
{
    const all = ["../FriendsView.js", "../ClubsView.js",
        "../ChatDrawer.js", "../NotificationsView.js"]
        .map(read).join("\n");
    check("G1 no deposit/payout/NOWPayments introduced",
        !/NOWPayments|requestPayout|deposit\(/.test(all));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
