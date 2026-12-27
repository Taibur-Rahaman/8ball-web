// Step433A cycle7 batch A pin: auth social/or sentence case
// straight Barlow, create title straight, bracket round
// labels straight, venues PLAY chip straight. Money OFF /
// MODEL / masking / 1v1 kept.
// Run: node src/game3d/ui/tests/Step433ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const typo = read("../arenaTypography.js");
check("social buttons sentence-case straight Barlow",
    typo.includes("#app .px.p3d-login .p3d-login__social-btn") &&
    typo.includes("text-transform:none!important"));
check("or-divider sentence case straight",
    typo.includes("#app .px.p3d-login .p3d-login__or .lb"));
check("create title straight condensed",
    typo.includes("#app .px.p3d-login .p3d-login__title{font-style:normal!important}"));
check("bracket round labels straight subheadings",
    typo.includes("#app .px.p3d-tdet .sec .h{font-style:normal!important}"));
check("venues PLAY chip straight (beats .b.l italic)",
    typo.includes("#app .px .b.s.p3d-vcard__play{font-style:normal!important}"));
check("primary CTA stays italic display, no 900 token",
    typo.includes("#app .px .b.l,#app .px .b.xl") &&
    !typo.includes("font-weight:900"));
check("home 1v1 small-v + MODEL + masking kept",
    read("../HomeView.js").includes("PLAY 1v1") &&
    read("../MissingPages223.js").includes("vs the computer") &&
    read("../LoginView.js").includes("shown to other players"));
console.log(`\nSTEP433A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
