// Step 328 batch D: desktop/landscape play-flow, profile
// and social screens take the Final L artboards' shape
// (full-page Table, Practice levels+START and Spin
// hourly/win-box/odds above the fold, Friends button type
// floored, wide Chat panel, Profile season tier chips from
// the real rank ladder, logo img never src-less).
// Run: node src/game3d/ui/tests/Step328BatchDTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (name) =>
    fs.readFileSync(path.join(HERE, "..", name), "utf8");

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}`); }
};

const swipe = read("venueSwipe.js");
check("Table dlg full-page at landscape via :has(.vs-wrap)",
    swipe.includes(".dlg:has(.vs-wrap)") &&
    swipe.includes('grid-template-areas:"venue players"'));
check("venue card tall at wide, peek/dots/pill kept",
    swipe.includes("height:clamp(260px,46vh,400px)") &&
    swipe.includes(".vs-card--peek") &&
    swipe.includes(".vs-dot--on"));

const shared = read("missingPages223Shared.js");
check("Practice/Spin two-column grids at landscape/wide",
    shared.includes(".mp-grid--practice") &&
    shared.includes(".mp-grid--spin") &&
    shared.includes('"hero levels"'));
check("Incoming/FirstShot two-column at landscape/wide",
    shared.includes(".mp-incoming-seats") &&
    shared.includes(".mp-first-hero"));

const lazy = read("MissingPages223Lazy.js");
check("Practice START is its own grid area",
    lazy.includes("mp-practice-start"));
check("Spin honesty kept (SOON, no invented odds)",
    lazy.includes("SPIN · SOON") &&
    lazy.includes("oddsPrinted: false"));

const friends = read("FriendsView.js");
check("Friends buttons floored at landscape",
    friends.includes("font-size:max(14px,1.35em)"));
check("Friends avatar art painted when payload has it",
    friends.includes("paintAvatar(ava, player.avatar"));

const profile = read("ProfileView.js");
check("Season tier chips from real RANKS ladder",
    profile.includes("p3d-profile__tier-chip") &&
    profile.includes("const ladder = RANKS"));
check("Profile two-column identity/season at landscape",
    profile.includes('"identity season"'));

const chat = read("ChatDrawer.js");
check("Chat drawer wide panel at desktop",
    chat.includes("width:min(760px,58vw)"));
check("PlayerCard centred card at desktop",
    chat.includes("grid-template-columns:repeat(4,1fr)"));

for (const name of ["HomeView.js", "LobbyView.js"]) {
    check(`${name} logo img never src-less`,
        read(name).includes("data:image/gif;base64"));
}

const clubs = read("ClubsView.js");
check("Clubs tab row kept, member avatar art painted",
    clubs.includes("paintAvatar(av, member.avatar"));

console.log(`\nStep328BatchD: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
