// Step440A cycle11 batch A pin: knockouts carousel nav
// between art and ENTRY panel (was under tab bar/offscreen),
// peek shows next venue art, intro pot line + refund under
// JOIN, L float layout JOIN in frame, venues first 8 art
// eager (landscape row 2 painted black when lazy).
// Money OFF / 1v1 / no-900 kept.
// Run: node src/game3d/ui/tests/Step440ATest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const ko = read("../TournamentLobbyView.js");
const venues = read("../ProtoVenuesLazy.js");
check("ko nav passed into featured card, not appended after",
    ko.includes("this._buildCard(featured, true,") &&
    ko.includes("this._koNav(inSize.length) : null)") &&
    !ko.includes("this.featuredEl.appendChild(\n                    this._koNav"));
check("ko nav inserted after art inside card",
    ko.includes("card.appendChild(art);\n            if (nav) card.appendChild(nav);"));
check("ko peek carries next venue art img + name span",
    ko.includes("b328-ko__peekimg") &&
    ko.includes("venueSlotForName(next.name)") &&
    ko.includes(".b328-ko__peek img{position:absolute"));
check("ko intro pot line only, refund under JOIN",
    ko.includes("the refund line sits under JOIN") &&
    ko.includes("b328-ko__refund") &&
    ko.includes("Leave before it starts and your whole "));
check("ko portrait art 220 + nav arrows 40 centred",
    ko.includes(".px.b328-ko .b328-ko__art{height:220px}") &&
    ko.includes(".b328-ko__arrow{display:grid;place-items:center"));
check("ko landscape float layout, art 190, panel right",
    ko.includes(".b328-ko__art{float:left;width:252px;height:190px") &&
    ko.includes("width:min(430px,calc(100% - 266px))") &&
    ko.includes("position:static;padding:2px 15px 5px"));
check("ko landscape intro one line 10.5px nowrap",
    ko.includes("font-size:10.5px;white-space:nowrap!important"));
check("venues first 8 card art eager, rest lazy",
    venues.includes('i < 8 ? "eager" : "lazy"'));
check("no weight 900 in batch A typography",
    !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF + 1v1 small-v kept",
    read("../HomeView.js").includes("DEPOSIT SOON") &&
    read("../HomeView.js").includes("PLAY 1v1") &&
    ko.includes("p3d-tour__join--soon"));
console.log(`\nSTEP440A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
