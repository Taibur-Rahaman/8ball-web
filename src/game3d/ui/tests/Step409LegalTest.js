// Step409 launch lane 5: legal/trust draft + request flows.
// Pins: draft markers (no invented entity/jurisdiction),
// money OFF, 18+ (not under-13), geo fail-closed, delete /
// self-exclusion are receipt-only requests, public pages
// mirror the in-app sections.
// Run: node src/game3d/ui/tests/Step409LegalTest.js
import fs from "node:fs";
import {
    AccountView, TERMS_SECTIONS, PRIVACY_SECTIONS
} from "../RemainingScreens.js";
import { HELP_QUESTIONS } from "../TrustViews.js";
import {
    describeLegalPosture, evaluateGeoEligibility,
    parseCountryList, isSelfExclusionDays
} from "../../../../server/config/legal.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? " -> " + detail : ""}`);
    }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const termsText = TERMS_SECTIONS.map(
    (s) => `${s.title} ${s.body}`).join("\n");
const privacyText = PRIVACY_SECTIONS.map(
    (s) => `${s.title} ${s.body}`).join("\n");
const allLegal = `${termsText}\n${privacyText}`;

// ---- draft honesty ----
check("terms+privacy are launch drafts, not in effect",
    termsText.includes("launch draft") &&
    privacyText.includes("launch draft") &&
    allLegal.includes("not in effect"));
check("fill markers present for entity/jurisdiction/law/contact",
    (allLegal.match(/\[Sir\/legal fill:/g) || []).length >= 15 &&
    allLegal.includes("[Sir/legal fill: legal entity") &&
    allLegal.includes("[Sir/legal fill: governing law") &&
    allLegal.includes("[Sir/legal fill: support email"));
check("money OFF stated, no payout promise",
    termsText.includes("deposits are OFF") &&
    termsText.includes("payouts are OFF") &&
    termsText.includes("no cash value"));
check("18+ everywhere, under-13 staging copy gone",
    termsText.includes("at least 18") &&
    privacyText.includes("18+") &&
    !allLegal.includes("under 13"));
check("fair play + responsible + refund + KYC/AML + geo covered",
    ["Fair play", "Responsible play", "refunds",
        "KYC and anti-money-laundering",
        "allowed countries", "self-exclusion",
        "deposit limit", "24 hours", "120 seconds",
        "never placed undisclosed in paid matches"]
        .every((w) => termsText.includes(w)));
check("privacy: rights, deletion request, retention markers",
    privacyText.includes("Your rights") &&
    privacyText.includes("does not delete anything by itself") &&
    privacyText.includes("retention periods"));

// ---- public pages mirror in-app ----
for (const [file, sections] of [
    ["../../../../public/terms.html", TERMS_SECTIONS],
    ["../../../../public/privacy.html", PRIVACY_SECTIONS]
]) {
    const html = read(file);
    check(`${file} mirrors every section title + draft banner`,
        sections.every((s) => html.includes(
            s.title.replace(/&/g, "&amp;"))) &&
        html.includes("launch draft, not in effect yet") &&
        html.includes("[Sir/legal fill:"));
}

// ---- legal config: fail closed ----
{
    const empty = describeLegalPosture({});
    check("empty env: not launch-ready, blockers named",
        empty.launchReady === false &&
        empty.entityName === null &&
        empty.minAge === 18 &&
        empty.ageGateMode === "self_declaration" &&
        empty.ageGateImplemented === true &&
        empty.blockers.includes("legal entity name") &&
        empty.blockers.includes("geo allowed-country list"));
    check("geo with no allowlist is never eligible",
        evaluateGeoEligibility("BD", empty).eligible === false &&
        evaluateGeoEligibility("BD", empty).reason ===
            "GEO_NOT_CONFIGURED");
    const configured = describeLegalPosture({
        GEO_ALLOWED_COUNTRIES: "bd, US",
        GEO_BLOCKED_COUNTRIES: "US",
        LEGAL_MIN_AGE: "13",
        AGE_GATE_MODE: "document_kyc"
    });
    check("min age cannot drop below 18; unbuilt mode flagged",
        configured.minAge === 18 &&
        configured.ageGateImplemented === false &&
        configured.blockers.some((b) => b.includes("not built")));
    check("geo allow/block/unknown decisions",
        evaluateGeoEligibility("BD", configured).eligible &&
        evaluateGeoEligibility("US", configured).reason ===
            "GEO_BLOCKED" &&
        evaluateGeoEligibility("FR", configured).reason ===
            "GEO_NOT_ALLOWED" &&
        evaluateGeoEligibility("", configured).reason ===
            "GEO_UNKNOWN");
    check("country list parsing drops junk",
        JSON.stringify(parseCountryList("bd, XX1, us,bd")) ===
            JSON.stringify(["BD", "US"]));
    check("self-exclusion durations are the offered set",
        isSelfExclusionDays(30) && !isSelfExclusionDays(3));
}

// ---- request routes: receipt only ----
{
    const routes = read(
        "../../../../server/routes/support.routes.js");
    const client = read("../../../network/SupportClient.js");
    check("delete + self-exclusion request routes exist",
        routes.includes('"/delete-account-request"') &&
        routes.includes('"/self-exclusion-request"') &&
        routes.includes("deletionPerformed: false") &&
        routes.includes("exclusionApplied: false") &&
        routes.includes("CONFIRMATION_REQUIRED"));
    check("client methods wired, no fake outcome claimed",
        client.includes("deleteAccountRequest") &&
        client.includes("selfExclusionRequest"));
    const main = read("../../main3d.js");
    check("main wires delete + self-exclusion handlers",
        main.includes("onDeleteAccountRequest") &&
        main.includes("SupportClient.deleteAccountRequest()") &&
        main.includes("SupportClient.selfExclusionRequest(days)"));
}

// ---- account delete UI flow ----
{
    let calls = 0;
    const view = new AccountView({
        doc: makeDocument(),
        getAccount: () => ({ username: "Pat_1" }),
        onDeleteAccountRequest: async () => {
            calls += 1;
            return { ok: true };
        }
    });
    const btn = () =>
        findByClass(view.element, "p3d345-delete")[0];
    check("wired delete button enabled, honest label",
        btn().disabled === false &&
        allText(view.element).includes(
            "REQUEST ACCOUNT DELETION") &&
        allText(view.element).includes(
            "does not delete anything by itself"));
    await view._deleteTap();
    check("first tap only arms confirmation",
        calls === 0 && view.deleteState === "confirm" &&
        allText(view.element).includes(
            "YES, SEND DELETE REQUEST"));
    await view._deleteTap();
    check("second tap files request, says not deleted yet",
        calls === 1 && view.deleteState === "sent" &&
        allText(view.element).includes(
            "Your account is not deleted yet"));
}

// ---- help FAQ no longer overclaims a pause ----
check("help play-less answer is request, not instant pause",
    HELP_QUESTIONS.at(-1).a.includes("self-exclusion") &&
    HELP_QUESTIONS.at(-1).a.includes("not instant") &&
    !HELP_QUESTIONS.at(-1).a.includes("pause paid matches"));

console.log(
    `\nStep409LegalTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
