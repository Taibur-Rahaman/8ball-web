// Step457E cycle25 batch E pin: all-pages deep QA
// (P420x912 + L912x420, harness fixtures, NOT Sir phone).
// Baseline defects found in step456: PracticeView level
// name+note condensed italic, goals/lounge/search page
// titles off 28P/24L token, sub-44px taps (result buttons,
// report reason rows, hello chips, chat BLOCKED,
// settings/practice switches). Money OFF.
// Run: node src/game3d/ui/tests/Step457ETest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? " -> " + detail : ""}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const typo = read("../arenaTypography.js");
const wallet = read("../WalletPanel.js");

console.log("\nSTEP457E\n");
// 1. Practice level name/note straight; display italic kept.
// (2 Jan 2027: the page is new, its level names are .pr-name.)
check("1 practice level name+note straight, title token intact",
    /\.pr-name\{display:block;font:700 15px/.test(read("../MissingPages223Lazy.js")) &&
    /\.pr-small\{display:block;font:500 13px\/1\.35 var\(--np-t\)/.test(read("../MissingPages223Lazy.js")) &&
    /--type-title-size:28px/.test(typo) &&
    /--type-title-size:24px/.test(typo) &&
    !/font-weight:900/.test(typo));
// 2. Goals/lounge/search titles on 28P/24L token.
check("2 goals/lounge/search titles use title-size token",
    /#app \.ms-screen-goals \.ms-title,#app \.ms-screen-lounge \.ms-title,\n#app \.px\.p3d-mm:not\(\[data-found="1"\]\) h1\.h\{\n font-size:var\(--type-title-size\)!important/.test(typo));
// 3. 44px hit areas, drawn size unchanged.
check("3 result/reason/chip/blocked 44px ::after hit areas",
    /#app \.px\.p3d-result \.p3d-btn::after/.test(typo) &&
    /p3d-trust__reason-row::after/.test(typo) &&
    /p3d-mm-hellochip::after/.test(typo) &&
    /p3d-chat__blocked-btn::after/.test(typo) &&
    /height:44px;transform:translateY\(-50%\)/.test(typo));
// 4. Switches use ::before (knob owns ::after).
check("4 settings/practice switch 44px ::before hit area",
    /#app \.px \.p3d-settings__switch::before,#app \.mp-switch::before/.test(typo));
// 5. Money OFF honesty retained, no leak introduced.
check("5 wallet SOON + withdrawals-soon honesty retained",
    /Real deposits are not open yet/.test(wallet) &&
    /Withdrawals are not open yet/.test(wallet) &&
    /Cash \\u00b7 withdrawals soon/.test(wallet));

console.log(`\nSTEP457E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
