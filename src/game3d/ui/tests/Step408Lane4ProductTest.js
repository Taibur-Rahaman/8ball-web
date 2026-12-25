// STEP408 Lane4 product/QA pins (2026-12-26): signed-out money
// honesty, portrait clips (clubs tabs / home tiles / fine-aim
// label), SOON spin affordance, money OFF allowlists.
// Run: node src/game3d/ui/tests/Step408Lane4ProductTest.js
import fs from "node:fs";
import LoginView from "../LoginView.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail); }
}
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

console.log("\nSTEP408 LANE4 PRODUCT\n");
{
    const view = new LoginView({ document: makeDocument(),
        authClient: { login: async () => ({}) } });
    check("A1 unknown rails: no real-USDT claim",
        !/real USDT|for USDT/.test(view.subtitleEl.textContent) &&
        /not real money/.test(view.subtitleEl.textContent),
        view.subtitleEl.textContent);
    check("A2 unknown rails: terms say deposits not open",
        /not open yet/.test(view.termsEl.textContent) &&
        /cannot be withdrawn/.test(view.termsEl.textContent));
    check("A3 one rail open is still not live copy",
        view.setMoneyRails({ depositsEnabled: true,
            payoutsEnabled: false }) === false &&
        !/real USDT/.test(view.termsEl.textContent));
    check("A4 both rails open upgrades to real copy",
        view.setMoneyRails({ depositsEnabled: true,
            payoutsEnabled: true }) === true &&
        /real USDT/.test(view.termsEl.textContent));
    check("A5 rails closing reverts to demo copy",
        view.setMoneyRails(null) === false &&
        /not open yet/.test(view.termsEl.textContent));
    view.showRegister(); view.showSignIn();
    check("A6 register round-trip keeps demo copy",
        /not real money/.test(view.subtitleEl.textContent));
    const main = read("../../main3d.js");
    check("A7 shell wires loginView into rails fan-out",
        /loginView\.setMoneyRails\(result\)/.test(main));
}
{
    check("B1 clubs tabs 11px portrait (Leaderboard fits)",
        /max-width:700px\)\{\.px \.tb\.p3d-clubs__tabs button\{font-size:9.5px!important/
            .test(read("../ClubsView.js")));
    check("B2 home tile title fits KNOCKOUTS at 390px",
        /fh-tile-t\{[^}]*font-size:calc\(var\(--u\)\*1\.58\)/
            .test(read("../HomeView.js")));
    check("B3 fine-aim label centred, not clipped",
        /p3d-fineaim::before\{content:"FINE AIM"[^}]*translateX\(-50%\)/
            .test(read("../FineAim.js")));
    check("B4 wallet 3-action labels fit portrait",
        /p3d-wallet__action-label\{font-size:11\.5px!important/
            .test(read("../WalletPanel.js")));
    check("B5 SOON lime button muted when disabled",
        /\.mp-btn--lime\[disabled\]\{opacity:\.35;filter:grayscale/
            .test(read("../missingPages223Shared.js")));
}
{
    check("C1 deposit allowlist still empty (money OFF)",
        /SUPPORTED_DEPOSIT_NETWORKS = Object\.freeze\(\[\]\)/
            .test(read("../../../../server/config/deposits.js")));
    check("C2 payout allowlist still empty (money OFF)",
        /SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\)/
            .test(read("../../../../server/payments/PayoutProviderContract.js")));
    check("C3 reconnect window still 120s",
        /RECONNECT_WINDOW_SECONDS = 120/
            .test(read("../ReconnectOverlay.js")));
}
console.log(`\nStep408Lane4: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
