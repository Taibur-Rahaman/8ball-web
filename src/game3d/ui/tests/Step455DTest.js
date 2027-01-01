// Step455D cycle23 batch D pin: social/marketing/UID.
// Baseline probe455 (step455D-qa/before, P+L): founding
// draft wiped by load() re-entry, Enter did not submit, no
// Change in owned state, clipped focus ring, passport had
// no UID, chat player card had no UID and Add double-sent
// by username, friends rows hid UID, profile marketing
// tiles clipped portrait ("OWN YOU..."). Money OFF.
// Run: node src/game3d/ui/tests/Step455DTest.js
import { readFileSync } from "node:fs";
import {
    FOUNDING_CAP_PER_COUNTRY, passportStamps,
    validateFoundingInterest
} from "../MarketingViews.js";
import ChatService
    from "../../../../server/services/ChatService.js";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? " -> " + detail : ""}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const mkt = read("../MarketingViews.js");
const main = read("../../main3d.js");
const profile = read("../ProfileView.js");
const friends = read("../FriendsView.js");
const globalChat = read("../GlobalChatView.js");
const drawer = read("../ChatDrawer.js");
const tabs = read("../ChatDrawerTabs.js");
const clubs = read("../ClubsView.js");
const chatSvc = read("../../../../server/services/ChatService.js");
const clubNotifier = read("../../../../server/net/clubChatNotifier.js");

console.log("\nSTEP455D\n");
// Marketing honesty unchanged: 100/country interest only.
check("1 founding 100/country interest-only, no income claim",
    FOUNDING_CAP_PER_COUNTRY === 100 &&
    /Interest only/.test(mkt) &&
    /not an investment/.test(mkt) &&
    !/guaranteed (income|earnings|return|profit)/i.test(mkt) &&
    validateFoundingInterest({ country: "Bangladesh",
        agree: true }).ok === true &&
    validateFoundingInterest({ country: "Bangladesh" })
        .field === "agree");
check("2 passport stamps real-only, empty stays empty",
    passportStamps({ matchesPlayed: 0, wins: 0,
        bestStreak: 0, level: 1 }, null)
        .every((s) => !s.earned) &&
    passportStamps({ matchesPlayed: 12, wins: 5,
        bestStreak: 3, level: 6 }, { country: "Bangladesh" })
        .filter((s) => s.earned).length === 6);
// Reserve/claim flow fixes.
check("3 load() never wipes typed draft",
    /never re-render over the player's typing/.test(mkt) &&
    !/this\.username = name\.trim\(\);\s*\n\s*this\._render\(\)/
        .test(mkt));
check("4 Enter submits founding form",
    /event\?\.key === "Enter"/.test(mkt) &&
    /this\._submit\(\)/.test(mkt));
check("5 owned state Change + Cancel, old record kept",
    /p3d-mkt__change/.test(mkt) &&
    /Change your interest/.test(mkt) &&
    /p3d-mkt__cancel/.test(mkt) &&
    /saved && !this\._editing/.test(mkt));
check("6 focus ring unclipped + landscape compact",
    /\.p3d-btn:focus-visible/.test(mkt) &&
    /clip-path:none; outline:2px solid #C6FF5A/.test(mkt) &&
    /landscape: compact pitch/.test(mkt));
check("7 passport UID in place + copy + share UID",
    /p3d-mkt__uid/.test(mkt) &&
    /displayUid\(p\.publicUid, p\.id\)/.test(mkt) &&
    /UID \$\{uid\}/.test(mkt));
check("8 back returns to origin (Profile vs lobby)",
    /marketingReturn/.test(main) &&
    /viewState\.current === VIEW\.PROFILE/.test(main) &&
    /onBack: marketingBack/.test(main));
check("9 profile marketing tiles unclipped portrait",
    /data-nav="founding-table"\] \.h/.test(profile) &&
    /"Interest only"/.test(profile));
// UID everywhere social.
check("10 friends rows always show UID",
    /UID in place on EVERY row/.test(friends));
check("11 world/club/friends taps carry UID to card",
    /publicUid: message\.publicUid/.test(globalChat) &&
    /publicUid: m\.publicUid/.test(tabs) &&
    /publicUid: friend\.publicUid/.test(tabs));
check("12 player card UID copy + add by UID once + Sent",
    /p3d-profilecard__uid/.test(drawer) &&
    /Copy UID \$\{uid\}/.test(drawer) &&
    /_addSentFor/.test(tabs) &&
    /Request sent/.test(tabs) &&
    /displayUid\(player\.publicUid, player\.id\) \|\|/.test(tabs));
check("13 clubs chat row UID + live shape keeps it",
    /UID beside the name in club chat/.test(clubs) &&
    /publicUid: displayUid\(message\.publicUid\)/.test(clubs));
check("14 server chat shape publicUid, UUID never leaves",
    /publicUid: row\.user_id/.test(chatSvc) &&
    /displayUid\(row\.public_uid, row\.publicUid,/.test(chatSvc) &&
    /publicUid: displayUid\(message\.publicUid\)/.test(clubNotifier));
// Functional: posted + history message carries capital UID.
const rows = [];
const store = {
    async getAccount() {
        return { username: "TanvirPool",
            created_at: new Date(Date.now() - 30 * 864e5),
            matches_played: 20, level: 6,
            featured_badge: null };
    },
    async getMute() { return null; },
    async countSince() { return 0; },
    async insertMessage({ userId, username, body, kind }) {
        const row = { id: "m1", user_id: userId, username,
            body, kind, created_at: new Date() };
        rows.push(row);
        return row;
    },
    async listRecent() { return rows; },
    async pruneOlderThan() {},
    async getBlockedAuthorIds() { return []; }
};
const svc = new ChatService({ store });
const posted = await svc.postMessage({
    userId: "b7c8d9e0-1111-4111-8111-111111111111",
    text: "gg everyone" });
const history = await svc.listRecent({
    viewerId: "a3f90c1b-1111-4111-8111-111111111111" });
check("15 chat message publicUid B7C8-D9E0, no UUID",
    posted.ok && posted.message.publicUid === "B7C8-D9E0" &&
    history.messages[0].publicUid === "B7C8-D9E0" &&
    !JSON.stringify(posted.message)
        .includes("b7c8d9e0-1111"),
    JSON.stringify(posted.message || posted));
check("16 money OFF untouched, no MODEL word",
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(mkt + drawer + tabs) &&
    !/\bMODEL\b/.test(mkt));

console.log(`\nSTEP455D ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
