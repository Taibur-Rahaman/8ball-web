// Step443C cycle14 batch C social/profile pin.
// Profile Friends Clubs ClubMembers Chat(all) PlayerCard
// Stats Ranks Notifications Seasons Rewards Challenges
// Incoming popups empty states, P420x912+L912x420 vs
// Claude (step443C-qa). Money OFF, MODEL/masking intact.
// Run: node src/game3d/ui/tests/Step443CTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const profile = read("../ProfileView.js");
const friends = read("../FriendsView.js");
const clubs = read("../ClubsView.js");
const notif = read("../NotificationsView.js");
const seasons = read("../SeasonsView.js");

console.log("\nSTEP443C\n");
// Profile L 2nd LAST MATCHES row whole above dock (356).
check("1 profile L history pitch",
    /Step443C cycle14 \(FinalProfileL\)/.test(profile) &&
    /\.p3d-profile__action\{min-height:46px;height:46px\}/.test(profile) &&
    /\.p3d-history__row\{min-height:40px;padding:5px 12px\}/.test(profile));
// Friends L TanvirPool name/sub whole, button 361 vs dock 356.
check("2 friends L next-friend pitch",
    /Step443C cycle14 \(FinalFriendsL\)/.test(friends) &&
    /\.p3d-friends__row\{min-height:36px;padding:2px 10px\}/.test(friends) &&
    /\.p3d-friends__quiet button\{min-height:30px;/.test(friends) &&
    /USDT \\u00b7 SOON|USDT · SOON/.test(friends));
// Clubs P 3rd MEMBERS ONLINE row whole above dock (842).
check("3 clubs P members pitch",
    /Step443C cycle14 \(FinalClubsP\)/.test(clubs) &&
    /\.p3d-clubs__members-card \.p3d-clubs__member-row\{min-height:44px;/.test(clubs) &&
    /\.p3d-clubs__msg-btn\{width:36px;height:36px\}/.test(clubs));
// Notifications L YESTERDAY heading whole (bottom 356 = dock top).
check("4 notifications L yesterday pitch",
    /Step443C cycle14 \(FinalNotificationsL\)/.test(notif) &&
    /\.p3d-notifications__item\{padding:6px 12px;gap:10px\}/.test(notif) &&
    /\.p3d-notifications__action\{height:34px;/.test(notif));
// Seasons L tier cards whole; P 2nd earn row whole (841 < 842).
check("5 seasons tier/earn pitch",
    /Step443C cycle14 \(no artboard\)/.test(seasons) &&
    /\.p3d-seasons \.rw\{min-height:46px;/.test(seasons) &&
    /\.p3d-seasons \.rw\{min-height:80px\}/.test(seasons));
// Font rule in touched views: no weight 900.
check("6 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        profile + friends + clubs + notif + seasons));
console.log(`\nStep443C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
