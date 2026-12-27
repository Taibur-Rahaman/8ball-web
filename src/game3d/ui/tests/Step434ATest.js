// Step434A cycle8 batch A pin: challenges row buttons +
// King subheading straight, choose "30 s" source case,
// home medal number straight, venues portrait crowd chip,
// home landscape CHALLENGE tap height. Money OFF / MODEL /
// masking / 1v1 / reconnect120 kept.
// Run: node src/game3d/ui/tests/Step434ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const typo = read("../arenaTypography.js");
const home = read("../HomeView.js");
check("challenges row buttons straight (ACCEPT/PLAY like DECLINE)",
    typo.includes("#app .px.b328-chal .p3d-btn{font-style:normal!important}"));
check("NEW CHALLENGE stays italic display (not .p3d-btn)",
    read("../ChallengesBoard.js").includes("p3d-chal__new") &&
    !typo.includes("p3d-chal__new{font-style:normal"));
check("King card title straight subheading, source case",
    typo.includes("#app .px .h.p3d-chal__king-title") &&
    read("../ChallengesBoard.js")
        .includes('"h p3d-chal__king-title", "King of the Table"'));
check("choose money/stat values keep source case (30 s)",
    typo.includes("#app .px .p3d-table-stat .h{\n text-transform:none!important}") &&
    read("../ProtoPopupScreens.js").includes('statBox("Shot", "30 s")'));
check("home medal rank number straight, no italic",
    home.includes("color:#2A1E02;font-family:'Barlow Condensed',sans-serif;font-style:normal;"));
check("venues portrait crowd chip scrim like landscape",
    read("../ProtoVenuesLazy.js").includes(
        ".p3d-vcard__crowd{font-size:11px;background:rgba(5,8,5,.72)"));
check("home landscape CHALLENGE tap height >=38px token",
    home.includes(".fh .fh-fact{min-height:max(44px,calc(var(--u)*3.6));"));
check("no weight 900 token, primary CTA italic kept",
    !typo.includes("font-weight:900") &&
    typo.includes("#app .px .b.l,#app .px .b.xl"));
check("money OFF + 1v1 small-v + MODEL + reconnect120 kept",
    home.includes("DEPOSIT SOON") && home.includes("PLAY 1v1") &&
    read("../MissingPages223.js").includes("vs the computer") &&
    read("../ReconnectOverlay.js")
        .includes("RECONNECT_WINDOW_SECONDS = 120"));
console.log(`\nSTEP434A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
