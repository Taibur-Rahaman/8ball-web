// Step431A cycle5 batch A pin: venues refresh + L fit,
// challenges meta wrap, KO intro wrap, bracket subtitle
// wrap, choose cue-note L. Money OFF / MODEL / 1v1 kept.
// Run: node src/game3d/ui/tests/Step431ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const venues = read("../ProtoVenuesLazy.js");
check("venues manual refresh button wired to refreshActivity",
    venues.includes("p3d-venues-refresh") &&
    venues.includes('"Refresh venue counts"') &&
    venues.includes("this.refreshActivity()"));
check("venues L money row fits Entry128 + DEPOSIT SOON",
    venues.includes(".p3d-vcard__money{flex-wrap:nowrap;font-size:10px}") &&
    venues.includes(".p3d-vcard__crowd span{font-size:10px}"));
check("venues counts text kept (playing/waiting, last known)",
    venues.includes("playing \\u00b7 ") &&
    venues.includes("last known"));
const chal = read("../ChallengesBoard.js");
check("challenges meta wraps, no ellipsis",
    chal.includes(".p3d-chal__meta{white-space:normal") &&
    chal.includes(".p3d-chal__meta{white-space:normal;overflow:visible;"));
const ko = read("../TournamentLobbyView.js");
check("knockouts intro wraps full height + 4/8/16 tabs",
    ko.includes(".b328-ko__intro{white-space:normal!important;overflow:visible!important") &&
    ko.includes("tablist"));
const detail = read("../TournamentDetailView.js");
check("bracket subtitle wraps winner amount",
    detail.includes(".p3d-tdet__subtitle{display:block") &&
    detail.includes("overflow-wrap:anywhere"));
const swipe = read("../venueSwipe.js");
check("choose cue note hidden only in landscape",
    swipe.includes(".p3d-table-cue-note{display:none}"));
check("deliberate deltas kept: 1v1, MODEL, masking",
    read("../ProtoPopupScreens.js").includes('"1v1"') &&
    read("../MissingPages223.js").includes("vs the computer"));
console.log(`\nSTEP431A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
