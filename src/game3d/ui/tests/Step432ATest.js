// Step432A cycle6 batch A pin: auth field labels sentence
// case + no landscape ellipsis, choose landscape subtitle
// fits, home landscape ENTRY FROM label size. Money OFF /
// MODEL / masking / 1v1 kept.
// Run: node src/game3d/ui/tests/Step432ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const login = read("../LoginView.js");
check("auth field labels sentence case, straight ls0",
    login.includes("#app .px.p3d-login .p3d-field__label") &&
    login.includes("text-transform: none; letter-spacing: 0"));
check("create landscape username label never ellipsises",
    login.includes("white-space: normal;\n        overflow: visible; text-overflow: clip") &&
    !login.includes(".p3d-field__label {\n        font-size: 12px; white-space: nowrap"));
check("username label text kept (shown to other players)",
    login.includes("shown to other players"));
const swipe = read("../venueSwipe.js");
check("choose landscape subtitle 11px fits full text",
    swipe.includes('.vs-sub{\n  display:block;font-size:11px}'));
check("choose cue note still hidden only in landscape",
    swipe.includes(".p3d-table-cue-note{display:none}"));
const home = read("../HomeView.js");
check("home landscape ENTRY FROM label ~10.8px not 8.9px",
    home.includes(".fh .fh-entry .fh-elab{font-size:calc(var(--u)*1.0)}") &&
    !home.includes("fh-elab{font-size:calc(var(--u)*.83)}"));
check("home 1v1 small-v kept",
    home.includes("PLAY 1v1") && !home.includes("PLAY 1V1"));
check("deliberate deltas kept: MODEL practice, masking",
    read("../MissingPages223.js").includes("vs the computer") &&
    read("../ChallengesBoard.js").includes("p3d-chal__meta{white-space:normal"));
console.log(`\nSTEP432A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
