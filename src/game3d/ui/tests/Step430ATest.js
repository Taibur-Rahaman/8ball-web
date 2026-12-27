// Step430A cycle4 batch A pin: names/amounts straight,
// venues index top-right, bracket prize wrap, KO L peek.
// Run: node src/game3d/ui/tests/Step430ATest.js
import { readFileSync } from "node:fs";
import { TYPOGRAPHY_CSS } from "../arenaTypography.js";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
check("chal name straight Barlow 700 15px, no title leak",
    TYPOGRAPHY_CSS.includes(".p3d-chal__title") &&
    TYPOGRAPHY_CSS.includes("font-size:15px!important") &&
    TYPOGRAPHY_CSS.includes("text-transform:none!important"));
check("tour value + choose amounts straight",
    TYPOGRAPHY_CSS.includes(".p3d-tour__value") &&
    TYPOGRAPHY_CSS.includes(".p3d-table-money .h") &&
    TYPOGRAPHY_CSS.includes(".p3d-table-stat .h"));
check("no 900 in typography sheet",
    !/font-weight:\s*900|800 900/.test(TYPOGRAPHY_CSS));
const venues = read("../ProtoVenuesLazy.js");
check("venues index absolute top-right",
    venues.includes(".p3d-vcard .tn{position:absolute;top:8px;right:10px"));
const detail = read("../TournamentDetailView.js");
check("bracket prize kv wraps two columns",
    detail.includes("grid-template-columns:1fr 1fr"));
const lobby = read("../TournamentLobbyView.js");
check("knockouts landscape peek hidden",
    lobby.includes(".b328-ko__peek{display:none}"));
check("1v1 small-v kept, MODEL kept",
    read("../ProtoPopupScreens.js").includes('"1v1"') &&
    read("../MissingPages223.js").includes("vs the computer"));
console.log(`\nSTEP430A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
