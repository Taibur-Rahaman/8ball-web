// ============================================================
// COMPLIANCE POLICY TEST SUPPORT - CP222
// ============================================================
//
// CP222 put one fail-closed eligibility boundary in front of every
// real-money action. The production policy is UNCONFIGURED, so it
// refuses every account - which means a suite exercising a
// deposit, a withdrawal, a match entry or a tournament entry sees
// a 503 and nothing else.
//
// That would delete the coverage proving those paths WORK when
// permitted, rather than adding safety. So suites install a policy
// override: an approved policy, a freshness window, and a record
// whose eight checks all PASS.
//
// ---- IT CANNOT LEAK INTO PRODUCTION ----
//
// __setPolicyForTests writes a module-level variable that is null
// unless a suite sets it, is never read from an environment
// variable or a request, and is reset here. The production
// constants are untouched, and ComplianceEligibilityTest P1-P4
// assert a fresh process resolves them fail-closed.
//
// Not a *Test.js file, so the runner does not execute it.

import { ALL_CHECKS } from "../../compliance/ComplianceModel.js";

/** A record whose every required check says PASS. */
export const CLEAR_RECORD = Object.freeze({
    checkedAt: new Date().toISOString(),
    checks: Object.freeze(Object.fromEntries(
        ALL_CHECKS.map((c) => [c, "PASS"])))
});

/** An approved policy, one hour of freshness, a clear record. */
export const PERMISSIVE_POLICY = Object.freeze({
    configured: true,
    maxAgeMs: 60 * 60 * 1000,
    record: CLEAR_RECORD
});

/** Installs it. Call in a suite's setup. */
export async function allowRealMoneyForTests() {

    const m = await import("../../compliance/EligibilityService.js");

    m.__setPolicyForTests({
        ...PERMISSIVE_POLICY,
        record: {
            ...CLEAR_RECORD,
            checkedAt: new Date().toISOString()
        }
    });

}

/** Removes it. */
export async function resetRealMoneyForTests() {
    const m = await import("../../compliance/EligibilityService.js");
    m.__resetPolicyForTests();
}
