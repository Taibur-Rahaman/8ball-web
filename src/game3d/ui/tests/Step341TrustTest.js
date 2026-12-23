// Step341 batch6 contract: Trust/settings/results + newer
// 104-139 vs claude-139 chrome.json. Task pages no tab bar;
// Settings/Goals keep it. Reconnect 120s (Sir) not design 90s.
// No fake controls, reduced motion on touched screens.
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const main = read("../../main3d.js");
const trust = read("../trustShared.js");
const fair = read("../FairPlayView.js");
const settings = read("../SettingsView.js");
const notif = read("../NotificationsView.js");
const chal = read("../ChallengesBoard.js");
const offline = read("../../../../public/offline.html");

for (const v of ["NOTIFICATIONS", "YOUR_GAME", "MATCH_HISTORY",
    "REPORT_PROBLEM", "HELP", "ADD_TO_HOME", "PRIVATE_LOUNGE",
    "REPLAYS", "LOSS_CARE"]) {
    check(`${v} task page, no tab bar (chrome.json)`,
        main.includes(`[VIEW.${v}]: null`));
}
check("Settings keeps tab bar (browse page)",
    main.includes('[VIEW.SETTINGS]: "none"'));
check("Goals keeps tab bar (browse page)",
    main.includes('[VIEW.STREAK_GOALS]: "none"'));
check("reconnect 120s kept, no 90s copy in FairPlay",
    fair.includes("reconnectSeconds: 120") &&
    !fair.includes("90 seconds to come back"));
check("trust entrance + reduced motion + pinned send 14px",
    trust.includes("p3d341-in") &&
    trust.includes("prefers-reduced-motion: reduce") &&
    trust.includes("bottom:14px"));
check("settings 56px rows, lime segment, reduced motion",
    settings.includes("min-height:56px") &&
    settings.includes("background:#c6ff5a") &&
    settings.includes("prefers-reduced-motion"));
check("notifications r16 rows + reduced motion",
    notif.includes("p3d341-not-in") &&
    notif.includes("prefers-reduced-motion"));
check("waiting title wraps, never overlaps countdown",
    chal.includes("p3d341-chal-in") &&
    chal.includes("overflow-wrap:anywhere"));
check("offline design copy, balance safe, 18+ line",
    offline.includes("Can't reach the table server") &&
    offline.includes("safe on the server") &&
    offline.includes("18+ only"));
console.log(`Step341TrustTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
