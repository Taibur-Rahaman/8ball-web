// Step436A cycle10 batch A pin: sign-in L terms clear of
// Facebook button, venues L room/money fit, challenges
// chips 38px + visible form focus, bell SVG not emoji.
// Money OFF / MODEL / masking / 1v1 / reconnect120 kept.
// Run: node src/game3d/ui/tests/Step436ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const login = read("../LoginView.js");
const venues = read("../ProtoVenuesLazy.js");
const chal = read("../ChallengesBoard.js");
const waiting = read("../MissingPages223.js");
check("sign-in L terms 12.5px bottom14 clear of social",
    login.includes("bottom: 14px; font-size: 12.5px") &&
    login.includes(".p3d-login__social { bottom: 100px; gap: 8px; }"));
check("sign-in L social buttons 46px",
    login.includes("height: 46px; min-height: 46px; }"));
check("venues L room span sized directly 10px",
    venues.includes(".px .p3d-vcard__room>span:first-child{font-size:10px}"));
check("venues L money 9.5px gap2, no 11px squeeze",
    venues.includes(".px .p3d-vcard__money{font-size:9.5px;gap:2px") &&
    !venues.includes("p3d-vcard__money{font-size:11px!important"));
check("challenges filter chips 38px tap height",
    chal.includes(".px.b328-chal .sg button { min-height:38px;"));
check("challenges form select/input visible focus",
    chal.includes(".p3d-chal__form select:focus-visible") &&
    chal.includes("outline:2px solid #c6ff5a"));
check("no bell emoji in challenges/waiting, SVG instead",
    !chal.includes("\\u{1F514}") &&
    !waiting.includes("\\u{1F514}") &&
    chal.includes('viewBox=\\"0 0 24 24\\"') &&
    waiting.includes('viewBox=\\"0 0 24 24\\"'));
check("waiting masking Raf### contract source kept",
    waiting.includes("mp-waiting-bell") &&
    read("../missingPages223Shared.js")
        .includes(".mp-waiting-bell{flex:none"));
check("no weight 900 in batch A typography",
    !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF + 1v1 small-v + MODEL + reconnect120 kept",
    read("../HomeView.js").includes("DEPOSIT SOON") &&
    read("../HomeView.js").includes("PLAY 1v1") &&
    waiting.includes("computer") &&
    read("../ReconnectOverlay.js")
        .includes("RECONNECT_WINDOW_SECONDS = 120"));
console.log(`\nSTEP436A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
