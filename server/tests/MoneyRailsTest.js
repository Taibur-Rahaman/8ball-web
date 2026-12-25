// MoneyRailsTest - GET /api/lobby/money-rails (2026-12-14).
//
// Live-check defect: lobby/wallet DEPOSIT and WITHDRAW looked
// live while deposits/payouts were OFF server-side (empty
// allowlists, the owner's decision). The UI now asks this
// public endpoint, whose answer is derived from the same
// allowlists the money paths enforce. What this proves:
//   - no token needed (public, like /fee), 200, exact shape
//   - both booleans match the allowlists as they stand
//   - nothing else leaves: no network names, no provider
//
// Run: node server/tests/MoneyRailsTest.js
import "./support/severApplicationDatabase.js";
import express from "express";

const { createLobbyRouter } =
    await import("../routes/lobby.routes.js");
const { SUPPORTED_DEPOSIT_NETWORKS } =
    await import("../config/deposits.js");
const { SUPPORTED_PAYOUT_NETWORKS } =
    await import("../payments/PayoutProviderContract.js");
const { describeGatewayPosture } =
    await import("../config/gateway.js");

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const app = express();
app.use("/api/lobby", createLobbyRouter({
    db: { async query() { return { rows: [] }; } }
}));

const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
});

try {
    const res = await fetch(
        `http://127.0.0.1:${server.address().port}` +
        "/api/lobby/money-rails");
    const body = await res.json().catch(() => null);

    check("public: 200 without a token", res.status === 200,
        String(res.status));
    // 2026-12-17 run43 re-baseline: Wave24-C adds
    // demoTopupEnabled. Step 406 re-baseline: honest rail
    // facts for the wallet UI - sandbox boolean, policy
    // min/max/threshold amounts, fee descriptor (no invented
    // percentage). Shape is still exact and still carries no
    // network names, provider or secret.
    check("exact shape: booleans + limits + fees, nothing else",
        body !== null &&
        Object.keys(body).sort().join(",") ===
            "demoTopupEnabled,depositMaxUnits,depositMinUnits," +
            "depositsEnabled,fees,payoutInstantThresholdUnits," +
            "payoutMaxUnits,payoutMinUnits,payoutsEnabled," +
            "sandbox,success" &&
        body.success === true &&
        typeof body.depositsEnabled === "boolean" &&
        typeof body.payoutsEnabled === "boolean" &&
        typeof body.demoTopupEnabled === "boolean" &&
        body.sandbox === false &&
        body.fees.deposit.feeKnown === false &&
        !JSON.stringify(body).includes("%"),
        JSON.stringify(body));
    check("depositsEnabled is the deposit allowlist, derived",
        body.depositsEnabled ===
            (SUPPORTED_DEPOSIT_NETWORKS.length > 0));
    check("payoutsEnabled is the payout allowlist, derived",
        body.payoutsEnabled ===
            (SUPPORTED_PAYOUT_NETWORKS.length > 0));
    check("demoTopupEnabled is the gateway posture, derived",
        body.demoTopupEnabled ===
            describeGatewayPosture().demoEnabled);
    check("no network names leak",
        !/TRC|BEP|POLYGON|USDT/i.test(JSON.stringify(body)));
} finally {
    server.close();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
