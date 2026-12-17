// ============================================================
// WAVE 24-B CLUB HUB (server): roles, search, league helpers
// Run: node server/tests/Wave24BClubHubTest.js
// DB-backed gift/league/claim flows are exercised against a
// disposable Postgres in the wave summary (migration 076);
// this suite pins the pure rules + in-memory role/search path
// so it runs anywhere.
// ============================================================

import ClubService, {
    canSetRole, canKick, clubWeekStart, clubWeekEnd,
    CLUB_ROLE_LABELS, CLUB_LEAGUE_PRIZES, CLUB_GIFT_COINS
} from "../services/ClubService.js";
import {
    COIN_EARN_SOURCES, COIN_USES
} from "../config/rewards.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

console.log("\nWAVE 24-B CLUB HUB\n");

// A. Role matrix.
{
    check("A1 leader promotes to co-leader/officer/member",
        canSetRole("owner", "member", "co_leader") &&
        canSetRole("owner", "co_leader", "officer") &&
        canSetRole("owner", "officer", "member"));
    check("A2 nobody makes a second leader here",
        !canSetRole("owner", "member", "owner"));
    check("A3 leader cannot be demoted",
        !canSetRole("owner", "owner", "member") &&
        !canSetRole("co_leader", "owner", "member"));
    check("A4 co-leader manages officer/member only",
        canSetRole("co_leader", "member", "officer") &&
        !canSetRole("co_leader", "member", "co_leader") &&
        !canSetRole("co_leader", "co_leader", "member"));
    check("A5 officer/member manage nobody",
        !canSetRole("officer", "member", "officer") &&
        !canSetRole("member", "member", "officer"));
    check("A6 kick is strictly lower rank, officer+",
        canKick("owner", "co_leader") &&
        canKick("co_leader", "officer") &&
        canKick("officer", "member") &&
        !canKick("officer", "officer") &&
        !canKick("member", "member") &&
        !canKick("co_leader", "owner"));
    check("A7 labels Leader/Co-Leader/Officer/Member",
        CLUB_ROLE_LABELS.owner === "Leader" &&
        CLUB_ROLE_LABELS.co_leader === "Co-Leader" &&
        CLUB_ROLE_LABELS.officer === "Officer" &&
        CLUB_ROLE_LABELS.member === "Member");
}

// B. Week + prize constants (Coins, never USDT).
{
    // 2026-12-17 is a Thursday; week starts Mon 2026-12-14.
    check("B1 week start is Monday UTC",
        clubWeekStart(new Date("2026-12-17T10:00:00Z")) ===
            "2026-12-14" &&
        clubWeekEnd("2026-12-14") === "2026-12-21");
    check("B2 prizes are Coins amounts, gift is 50",
        CLUB_LEAGUE_PRIZES.join() === "500,300,150" &&
        CLUB_GIFT_COINS === 50);
    check("B3 coin sources/uses allowlisted, no USDT path",
        COIN_EARN_SOURCES.includes("CLUB_GIFT") &&
        COIN_EARN_SOURCES.includes("CLUB_LEAGUE") &&
        COIN_USES.CLUB_GIFT.coins === 50);
}

// C. In-memory roles + search end to end.
{
    const svc = new ClubService({
        getAccount: async (id) => ({
            username: id, created_at: new Date(),
            matches_played: 0 })
    });
    const created = svc.createClub(
        { ownerId: "leader1", name: "Rack Kings" });
    const clubId = created.club.id;
    svc.joinClub(clubId, "member1");
    svc.joinClub(clubId, "member2");
    const other = svc.createClub(
        { ownerId: "leader2", name: "Cue Crew" });
    check("C1 club created, leader role labelled",
        created.ok &&
        created.club.members[0].roleLabel === "Leader");

    let r = await svc.setMemberRole(
        clubId, "leader1", "member1", "co_leader");
    check("C2 leader promotes co-leader",
        r.ok && r.club.members.find(
            (m) => m.userId === "member1").role === "co_leader");
    r = await svc.setMemberRole(
        clubId, "member1", "member2", "officer");
    check("C3 co-leader promotes officer", r.ok);
    r = await svc.setMemberRole(
        clubId, "member2", "member1", "member");
    check("C4 officer cannot demote co-leader",
        !r.ok && r.error === "FORBIDDEN_ROLE");
    r = await svc.setMemberRole(
        clubId, "leader1", "leader1", "member");
    check("C5 leader cannot change own role",
        !r.ok && r.error === "CANNOT_CHANGE_OWN_ROLE");
    r = await svc.kickMember(clubId, "member2", "member1");
    check("C6 officer cannot kick co-leader", !r.ok);
    r = await svc.kickMember(clubId, "member1", "member2");
    check("C7 co-leader kicks officer",
        r.ok && !r.club.members.some(
            (m) => m.userId === "member2"));
    r = await svc.searchClubs("rack");
    check("C8 search finds by name",
        r.ok && r.clubs.length === 1 &&
        r.clubs[0].name === "Rack Kings");
    r = await svc.searchClubs("");
    check("C9 empty search = recommended (all, ranked)",
        r.ok && r.clubs.length === 2);
    r = await svc.weeklyLeague();
    check("C10 league without DB is honest unavailable",
        r.ok && r.unavailable === true &&
        r.prizesCoins.join() === "500,300,150");
    r = await svc.requestGift(clubId, "leader1");
    check("C11 gift without DB refuses, never fakes",
        !r.ok && r.error === "UNAVAILABLE");
    check("C12 other club untouched",
        other.ok && other.club.memberCount === 1);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
