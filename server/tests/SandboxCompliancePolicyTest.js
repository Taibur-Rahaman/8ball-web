// SandboxCompliancePolicyTest - the development-only pass policy.
//
// Proves the sandbox policy opens the money routes under
// NODE_ENV=development and under nothing else, and that it never
// outranks an explicit policy or the suites' override.
import "./support/severApplicationDatabase.js";
import {
    requireRealMoneyEligibility,
    sandboxPolicy,
    describeCompliancePosture,
    SANDBOX_POLICY_ENV,
    __setPolicyForTests,
    __resetPolicyForTests
} from "../compliance/EligibilityService.js";
import { MONEY_ACTION, ELIGIBILITY } from "../compliance/ComplianceModel.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}

const original = process.env.NODE_ENV;
try {
    check("A1 the sandbox env is development, nothing broader", SANDBOX_POLICY_ENV === "development");
    check("A2 no policy for test", sandboxPolicy({ NODE_ENV: "test" }) === null);
    check("A3 no policy for production", sandboxPolicy({ NODE_ENV: "production" }) === null);
    check("A4 no policy when NODE_ENV is unset", sandboxPolicy({}) === null && sandboxPolicy(null) === null);
    const sb = sandboxPolicy({ NODE_ENV: "development" });
    check("A5 development yields a configured, frozen, pass-everything policy",
        sb !== null && sb.sandbox === true && sb.configured === true && Object.isFrozen(sb) &&
        Object.values(sb.record.checks).every((v) => v === "PASS"));

    process.env.NODE_ENV = "test";
    const refused = await requireRealMoneyEligibility("u", MONEY_ACTION.WITHDRAWAL_CREATE);
    check("B1 under test the production policy still refuses", refused.allowed === false && refused.status === ELIGIBILITY.UNAVAILABLE);

    process.env.NODE_ENV = "development";
    for (const action of Object.values(MONEY_ACTION)) {
        const r = await requireRealMoneyEligibility("u", action);
        check(`B2 development allows ${action}`, r.allowed === true && r.status === ELIGIBILITY.ELIGIBLE && r.reasons.length === 0, JSON.stringify(r));
    }
    check("B3 an unknown action is still refused in development",
        (await requireRealMoneyEligibility("u", "SOMETHING_NEW")).allowed === false);
    check("B4 an explicit policy outranks the sandbox",
        (await requireRealMoneyEligibility("u", MONEY_ACTION.DEPOSIT_INTENT, { policy: { configured: false } })).allowed === false);
    __setPolicyForTests({ configured: false });
    check("B5 the suites' override outranks the sandbox",
        (await requireRealMoneyEligibility("u", MONEY_ACTION.DEPOSIT_INTENT)).allowed === false);
    __resetPolicyForTests();
    check("C1 posture names the source", describeCompliancePosture({ NODE_ENV: "development" }).source === "SANDBOX_DEVELOPMENT" &&
        describeCompliancePosture({ NODE_ENV: "production" }).source === "PRODUCTION" &&
        describeCompliancePosture({ NODE_ENV: "production" }).configured === false);
} finally {
    process.env.NODE_ENV = original;
    __resetPolicyForTests();
}
console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
