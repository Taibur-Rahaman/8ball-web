// Step453C cycle21 batch C pin: social/profile/UID.
// Baseline probe453 (step453C-qa/before): re-entry refresh
// flashed Loading + scroll 180->0 (Profile/Clubs/Seasons/
// Stats P+L), Friends search rejected grouped/old UID,
// typed hex stayed lowercase, UID copy target 32px.
// Run: node src/game3d/ui/tests/Step453CTest.js
import { readFileSync } from "node:fs";
import { uppercaseUidTyping, classifyUidQuery }
    from "../../../../shared/identity/publicUid.js";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const profile = read("../ProfileView.js");
const friends = read("../FriendsView.js");
const clubs = read("../ClubsView.js");
const seasons = read("../SeasonsView.js");
const ranks = read("../LeaderboardView.js");
const trust = read("../TrustViews.js");
const rewards = read("../RewardsView.js");
const chat = read("../GlobalChatView.js");
const popup = read("../ProtoPopupScreens.js");
const main = read("../../main3d.js");

console.log("\nSTEP453C\n");
// UID typing: hex ALL CAPITAL, username untouched.
check("uppercaseUidTyping hex",
    uppercaseUidTyping("b7c8d9e0") === "B7C8D9E0" &&
    uppercaseUidTyping("b7c8 d9e0") === "B7C8 D9E0" &&
    uppercaseUidTyping("SearchHit") === "SearchHit" &&
    uppercaseUidTyping("rafi_88") === "rafi_88");
check("classify grouped/old UID",
    classifyUidQuery("B7C8 D9E0")?.uid === "B7C8D9E0" &&
    classifyUidQuery(
        "b7c8d9e0-1111-2222-3333-444455556666")?.kind ===
        "legacy" &&
    classifyUidQuery(
        "b7c8d9e0111122223333444455556666")?.kind ===
        "legacy");
// Friends search accepts every UID form server accepts.
check("friends search UID forms",
    /!classifyUidQuery\(query\)/.test(friends) &&
    /autocapitalize",\s*\n?\s*"characters"/.test(friends) &&
    /uppercaseUidTyping\(v\)/.test(friends) &&
    /No player has UID/.test(friends));
// Popup search: Enter + uppercase + Add becomes Sent.
check("popup search enter/uppercase/sent",
    /event\.key ===\s*\n?\s*"Enter"/.test(popup) &&
    /uppercaseUidTyping\(v\)/.test(popup) &&
    /addBtn\.textContent =\s*\n?\s*"Sent"/.test(popup) &&
    /autocapitalize: "characters"/.test(popup));
// Profile UID stays in place, 44px target, copy fallback.
check("profile UID place/target/copy",
    /UID: \$\{uid\}/.test(profile) &&
    /p3d-profile__uid\{min-height:44px/.test(profile) &&
    /execCommand/.test(profile) &&
    /displayUid\(p\.publicUid, p\.id\)/.test(profile));
// SWR re-entry: no loading flash with data on screen.
check("profile SWR", /const stale = this\.state === "ready" && this\.profile/.test(profile));
check("clubs SWR+scroll",
    /const stale = this\.state === "idle"/.test(clubs) &&
    /restoreScroll\(\)/.test(clubs));
check("seasons SWR+scroll",
    /const stale = this\.state === "idle" && this\.season/.test(seasons) &&
    /_restoreScroll453/.test(seasons));
check("ranks SWR+scroll+mode",
    /_entriesMode === this\.mode/.test(ranks) &&
    /this\.bodyEl\.scrollTop = scrollTop/.test(ranks));
check("stats SWR",
    /const stale = this\.state === "ready" && this\.yourGame/.test(trust));
check("friends/rewards stale error keeps content",
    /Couldn't refresh friends/.test(friends) &&
    /failed re-read keeps rewards/.test(rewards));
// Ranks re-entry keeps page; logo enhance stale-view guard.
check("main ranks keep page + logo guard",
    /leaderboardView\.refresh\(\);/.test(main) &&
    !/leaderboardView\.refresh\(1\)/.test(main) &&
    /viewState\.getCurrentView\(\) === name/.test(main));
// Chat history re-read reuses nodes, keeps scroll/focus.
check("chat node reuse + scroll/focus",
    /prevById/.test(chat) &&
    /reusable \|\| this\._messageNode/.test(chat) &&
    /nearBottom/.test(chat));
// Fonts: no 900 in touched views; money OFF intact.
check("no 900 / money-off",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        profile + friends + clubs + seasons + ranks) &&
    /USDT \\u00b7 SOON/.test(friends) &&
    !/depositsEnabled\s*=\s*true|payoutsEnabled\s*=\s*true/
        .test(main));
console.log(`\nSTEP453C ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
