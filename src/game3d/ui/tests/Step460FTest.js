// Step460F cycle28 batch F: Season Pass native redesign.
// Sir: demo looked bad; ratio rule - PC landscape ratio,
// phone portrait ratio, no landscape option on phone.
// Honest demo/money-OFF copy, no fake rewards/payment.
// Run: node src/game3d/ui/tests/Step460FTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
const seasons = read("../SeasonsView.js");
console.log("\nSTEP460F SEASON PASS NATIVE\n");
check("A1 page titled Season Pass, free-track hero",
    seasons.includes('title: "Season Pass"') &&
    seasons.includes("SEASON PASS · FREE TRACK") &&
    seasons.includes("sp-hero") &&
    seasons.includes("sp-medallion"));
check("A2 honest copy kept verbatim + money off",
    seasons.includes(
        "Season Pass · SOON — no pass to buy. ") &&
    seasons.includes(
        "Stage rewards are free; finish in a stage to earn its reward. ") &&
    seasons.includes(
        "Money is off — no payment is taken here.") &&
    seasons.includes("sp-pass-banner"));
check("A3 no fake payment/reward claims",
    !/Unlock pass|Buy now|Claim now/i.test(seasons));
check("B1 smooth track, proto mask/skew cleared, nodes",
    seasons.includes("sp-bar") &&
    seasons.includes("-webkit-mask:none;mask:none") &&
    seasons.includes("transform:none;background:#283528") &&
    seasons.includes("sp-node") &&
    seasons.includes("is-current"));
check("B2 tier state strip, name once, bigger frame art",
    seasons.includes('el("span", "no", tier)') &&
    seasons.includes('"YOURS"') &&
    seasons.includes('"✓ REACHED"') &&
    seasons.includes('"AHEAD"') &&
    seasons.includes("sp-tier-name") &&
    seasons.includes(
        "width:56px!important;height:56px!important"));
check("B3 native grouped lists + 44px equip pills",
    seasons.includes(".px.p3d-seasons .lst{") &&
    seasons.includes("min-height:44px") &&
    seasons.includes("p3d-seasons__frame-equip") &&
    seasons.includes("transform:scale(.96)"));
check("C1 PC landscape ratio: 1060 cap, two columns",
    seasons.includes("max-width:1060px") &&
    seasons.includes("@media (min-width:1000px)") &&
    seasons.includes("grid-template-columns:1fr 1fr"));
check("C2 phone portrait ratio, no landscape layout",
    seasons.includes("Sir ratio rule") &&
    seasons.includes(
        "@media (orientation:landscape) and (max-height:560px)") &&
    seasons.includes("max-width:460px") &&
    seasons.includes(
        "grid-template-columns:repeat(2,minmax(0,1fr))!important"));
check("C3 dock clearance + reduced motion kept",
    seasons.includes("padding-bottom:calc(96px") &&
    seasons.includes("prefers-reduced-motion:reduce") &&
    seasons.includes(".sp-bar i{transition:none}"));
check("D1 data hooks unchanged (pins/equip/retry)",
    seasons.includes("p3d-seasons__frame-btn") &&
    seasons.includes("p3d-seasons__retry") &&
    seasons.includes("YOUR FRAMES") &&
    seasons.includes("rewardText(rewards[tier])"));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
