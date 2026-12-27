// Step435A cycle9 batch A pin: challenges L SENT steps
// below CANCEL (no overlap), L tabs 36px, home points
// comma-formatted, league caption grammar, create terms
// link tap area. Money OFF / MODEL / masking / 1v1 /
// reconnect120 kept.
// Run: node src/game3d/ui/tests/Step435ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const chal = read("../ChallengesBoard.js");
const home = read("../HomeView.js");
check("SENT steps grid-row 3 below button row at >=700px",
    chal.includes('[data-flow-state="waiting"] .p3d-chal__steps{\n  grid-column:1;grid-row:3;margin-top:8px}'));
check("button row selector excludes head (r sb wr)",
    chal.includes('[data-flow-state="waiting"]>.r.wr:not(.sb)'));
check("challenges landscape tabs 36px tap height",
    chal.includes(".px.b328-chal .p3d-chal__tab{min-height:36px}\n}"));
check("home league points comma-formatted like rating",
    home.includes('Number(lg.points)\n                        .toLocaleString("en-US")} points'));
check("league caption grammar + unit + comma gap",
    read("../LobbyView.js").includes(
        '`points to reach the top 3${prize}`') &&
    !read("../LobbyView.js").includes("more reach the top 3"));
check("create terms link 41px tap area, layout-neutral",
    read("../LoginView.js").includes(
        "padding: 12px 2px;\n    margin: -12px 0;"));
check("no weight 900 in batch A typography",
    !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF + 1v1 small-v + MODEL + reconnect120 kept",
    home.includes("DEPOSIT SOON") && home.includes("PLAY 1v1") &&
    read("../MissingPages223.js").includes("MODEL") &&
    read("../ReconnectOverlay.js")
        .includes("RECONNECT_WINDOW_SECONDS = 120"));
console.log(`\nSTEP435A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
