// Step445C solve-all lane C: legal placeholders honest beta.
// Pins: no user-facing [Sir/legal fill: ...] brackets, no
// invented entity/address/mailbox/jurisdiction, beta demo +
// money OFF + no cash value + 18+ + in-app Message support,
// static pages mirror in-app sections body-for-body, and the
// remaining Sir/legal fills live only in the docs note.
// Money OFF, no push/deploy.
// Run: node src/game3d/ui/tests/Step445CTest.js
import fs from "node:fs";
import { TERMS_SECTIONS, PRIVACY_SECTIONS }
    from "../RemainingScreens.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}` +
            (detail ? " -> " + detail : ""));
    }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const termsHtml = read("../../../../public/terms.html");
const privacyHtml = read("../../../../public/privacy.html");
const remaining = read("../RemainingScreens.js");
const termsText = TERMS_SECTIONS.map(
    (s) => `${s.title} ${s.body}`).join("\n");
const privacyText = PRIVACY_SECTIONS.map(
    (s) => `${s.title} ${s.body}`).join("\n");
const allLegal = `${termsText}\n${privacyText}`;
const userFacing = termsHtml + privacyHtml + remaining;

// 1 no brackets / draft / interim personal email user-facing
check("1 no [Sir/legal fill brackets user-facing",
    !userFacing.includes("[Sir/legal fill") &&
    !userFacing.includes("launch draft") &&
    !userFacing.includes("not in effect yet") &&
    !userFacing.includes("arifmjaved5@gmail.com") &&
    !userFacing.includes("mailto:"));
// 2 honest beta core in both surfaces
check("2 sandbox test open + payouts/real money OFF + no cash value",
    /beta demo terms/.test(termsHtml) &&
    /beta demo privacy/.test(privacyHtml) &&
    termsText.includes("Sandbox test deposits are open") &&
    termsText.includes("Deposits are OFF") &&
    termsText.includes("payouts are OFF") &&
    termsText.includes("no cash value") &&
    termsText.includes(
        "Do not send real crypto to a sandbox address") &&
    privacyText.includes("Sandbox test deposits are open") &&
    privacyText.includes("payouts are off") &&
    privacyText.includes("real money is off") &&
    privacyText.includes("no cash value"));
check("3 18+ + no real-money anywhere while money off",
    termsText.includes("at least 18 years old") &&
    termsText.includes(
        "does not offer real-money play in any country") &&
    privacyText.includes("18+") &&
    !allLegal.includes("under 13"));
check("4 contact via in-app Message support, no mailbox",
    termsText.includes("Message support in the app") &&
    privacyText.includes("Message support in the app") &&
    termsText.includes("no published support mailbox") &&
    privacyText.includes("no published privacy mailbox") &&
    termsHtml.includes(
        "<strong>Contact:</strong> Message support"));
check("5 no invented entity/jurisdiction/provider",
    !/operated by [A-Z]/.test(allLegal) &&
    !allLegal.includes("governed by the laws of") &&
    !allLegal.includes("registered address is") &&
    termsText.includes("updated terms published in the app") &&
    privacyText.includes("naming the responsible operator"));
check("6 computer labelled (Step446 no MODEL word), 120s, masking, fair/responsible",
    termsText.includes("labelled computer opponent") && !termsText.includes("(MODEL)") &&
    termsText.includes("120 seconds") &&
    termsText.includes("never placed undisclosed") &&
    termsText.includes("self-exclusion") &&
    termsText.includes("24 hours") &&
    privacyText.includes("first 3 characters plus ###"));
// 7 static pages mirror in-app titles AND bodies
const unescape = (h) => h.replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"').replace(/&amp;/g, "&");
for (const [name, html, sections] of [
    ["terms", termsHtml, TERMS_SECTIONS],
    ["privacy", privacyHtml, PRIVACY_SECTIONS]
]) {
    const plain = unescape(html);
    check(`7 ${name}.html mirrors every section body`,
        sections.every((s) => plain.includes(s.title) &&
            plain.includes(s.body)),
        sections.filter((s) => !plain.includes(s.body))
            .map((s) => s.title).join(","));
}
// 8 remaining fills only in docs note
const note = read(
    "../../../../docs/LEGAL_BETA_FILLS_STEP445C.md");
check("8 docs note lists remaining Sir/legal fills",
    note.includes("Remaining Sir/legal fills") &&
    note.includes("Legal entity name") &&
    note.includes("governing law") &&
    note.includes("Support email") &&
    note.includes("Retention periods") &&
    note.includes("Money stays OFF"));
// 9 legal config still fail-closed (not launch-ready)
const legalCfg = read("../../../../server/config/legal.js");
check("9 legal config blockers unchanged, fail closed",
    legalCfg.includes("launchReady: blockers.length === 0") &&
    legalCfg.includes("GEO_NOT_CONFIGURED"));

console.log(`\nStep445C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
