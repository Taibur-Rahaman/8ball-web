// Step496: other-pages audit vs claude-139 (not table/shop).
// Measured in a headless harness at 390x844 / 844x390 /
// 1440x900 against specs/chrome.json before/after:
// 1 Friends/Clubs browse back row (16,85)->(16,74),
//   title (74,91)->(74,80); design (16,74)/(74,79).
// 2 Notifications title scrollWidth 227>194 ellipsised;
//   now 193=193, one line beside Mark all read.
// 3 Knockouts close off-screen (x392-438 on 390,
//   x859-903 on 844); now inside, back 46x46 at (16,85).
// 4 Terms title wrapped 2 lines pushing back to y25;
//   now one line, back (16,14), title (74,24) = design.
// 5 Deposit amount/presets 25/[10,25,50,100] ->
//   design FinalDepositP 20/[10,20,50,100].
import { readFileSync } from "node:fs";

let p = 0, f = 0;
const ok = (n, c) => {
    c ? p++ : f++;
    console.log((c ? " PASS " : " FAIL ") + n);
};
const read = (rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");

// 1. Browse-page chrome offset lives in protoPage supplement.
{
    const src = read("../protoPage.js");
    ok("browse Friends/Clubs title row raised to design",
        src.includes(".px.p3d-friends .ptitle, .px.p3d-clubs .ptitle") &&
        src.includes("padding-top: 3px; min-height: 59px"));
}

// 2. Notifications title fits beside Mark all read.
{
    const src = read("../NotificationsView.js");
    ok("notifications title 25px nowrap, strong selector",
        src.includes(
            ".px.p3d-notifications .ptitle > .h.p3d-notifications__title") &&
        src.includes("font-size: 25px; letter-spacing: 0"));
}

// 3. Knockouts head row fits; close inside the screen.
{
    const src = read("../TournamentLobbyView.js");
    ok("knockouts head row fit overrides present",
        src.includes(".px.b328-ko .pt .bk{width:46px;height:46px") &&
        src.includes(".px.b328-ko .b328-ko__close{margin-left:0;flex:none}") &&
        src.includes(".px.b328-ko .pt .h{min-width:0;overflow:hidden"));
}

// 4. Terms title one line at design size.
{
    const src = read("../RemainingScreens.js");
    ok("terms title one line 23px nowrap",
        src.includes(".px.p3d345-terms .ptitle > .h{font-size:23px") &&
        src.includes("white-space:nowrap"));
}

// 5. Deposit design amount + presets (behaviour pinned
//    by DepositViewTest A1: GET ADDRESS FOR 20 USDT).
{
    const src = read("../DepositView.js");
    ok("deposit default amount is design 20 USDT",
        src.includes(": 20;"));
    ok("deposit presets are design 10/20/50/100",
        src.includes("for (const v of [10, 20, 50, 100])"));
}

console.log(`\nStep496OtherPagesAuditTest: ${p} passed, ${f} failed`);
process.exit(f ? 1 : 0);
