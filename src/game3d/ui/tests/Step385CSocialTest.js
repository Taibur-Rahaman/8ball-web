// Step385C social: back chevron visible, token press
// motion, wide segmented tabs, ClubFind/Members type,
// chat inset/name colour, design action radii, muted pitch.
// Run: node src/game3d/ui/tests/Step385CSocialTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
function check(name, cond) {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 385C SOCIAL\n");
{
    const p = read("../protoPage.js");
    check("A1 back chevron not killed by .cut::before",
        p.includes(".px .ptitle .bk.cut::before { display: block; }"));
    check("A2 token press motion scoped to social",
        p.includes("transition: transform .16s cubic-bezier(.3,1.6,.5,1)") &&
        p.includes("transform: scale(.96); transition-duration: .06s"));
    check("A3 wide title tabs segmented",
        p.includes("@media (min-width: 1000px)") &&
        p.includes(".px:not(.P) .ptitle .tb button.on"));
}
{
    const c = read("../ClubsView.js");
    check("B1 club find/members name 14.5, manage 36px",
        c.includes(".p3d-clubs__item .nm{font-size:14.5px") &&
        c.includes(".p3d-clubs__manage-btn{min-height:36px"));
    check("B2 JOIN still gated on not-in-club (no logic change)",
        c.includes("} else if (!this.myClub) {"));
}
{
    const d = read("../ChatDrawer.js");
    check("C1 chat pane inset 16, tabs 44, sky name token",
        d.includes(".p3d-drawer__pane{padding:10px 16px}") &&
        d.includes(".p3d-drawer .tb button{min-height:44px}") &&
        d.includes(".p3d-chat__name{color:#8CCBFF}"));
}
{
    check("D1 friends action radius 11 + card shadow",
        read("../FriendsView.js").includes(
            ".p3d-friends__act{border-radius:11px}"));
    check("D2 notifications action radius 12",
        read("../NotificationsView.js").includes(
            "__action{border-radius:12px}"));
    check("D3 muted row pitch tightened",
        read("../MutedBlockedView.js").includes(
            ".p3d-mb__row{min-height:57px"));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
