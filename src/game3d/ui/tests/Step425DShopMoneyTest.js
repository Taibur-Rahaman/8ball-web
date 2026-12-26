// Step425D cycle2 batch D shop/money pin.
// Wallet/Deposit/Withdraw/Limits/Cues/Skins/Avatars/
// Badges/Rewards/Seasons/Ranks/Knockouts rechecked P+L
// vs Claude Final. Money OFF SOON honest, no fake prices.
// Run: node src/game3d/ui/tests/Step425DShopMoneyTest.js
import { readFileSync } from "node:fs";
import TournamentLobbyView from "../TournamentLobbyView.js";
import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const limits = read("../LimitsView.js");
const wallet = read("../WalletPanel.js");
const withdraw = read("../WithdrawView.js");
const rewards = read("../RewardsView.js");
const ranks = read("../LeaderboardView.js");
const ko = read("../TournamentLobbyView.js");
const shop = read("../ShopView.js");
const cue = read("../CueShop.js");

console.log("\nSTEP425D\n");

// 1 Limits SAVE box pinned (was clipped P+L)
check("1 SAVE flex box pinned 64px border-box",
    limits.includes("flex:0 0 64px;width:64px;max-width:64px") &&
    limits.includes(".p3d-limits__amount input{color:#EEF1E8}"));

// 2 Wallet landscape Limits under Activity, in fold
check("2 wallet L limit area right column + history cap",
    wallet.includes('"top sec" "top history" "top limit"') &&
    wallet.includes("max-height:calc(100dvh - 252px)"));

// 3 Withdraw amount big white single box
check("3 withdraw amount 34px transparent inner input",
    withdraw.includes(
        ".p3d-withdraw__field--amount input.in{font-size:34px") &&
    withdraw.includes("background:transparent;border:0;padding:0"));

// 4 Rewards back chevron not padding-clipped
check("4 rewards back padding 0 centred",
    rewards.includes("place-items:center;padding:0;text-align:center"));

// 5 Ranks landscape tabs inline (more rows, design L)
check("5 ranks L title nowrap tabs inline",
    ranks.includes(".px.p3d-board .ptitle{flex-wrap:nowrap}"));

// 6 Knockouts JOIN SOON behaviour, deposits off vs on
const rows = [{ id: "t1", name: "London", status: "REGISTRATION",
    entryFeeUnits: 1000000, maxPlayers: 4, registeredPlayers: 3,
    prizePoolUnits: 3000000, winnerGetsUnits: 3600000,
    registrationClosesAt: null }];
async function koText(rails) {
    const v = new TournamentLobbyView({
        document: makeDocument(), onBack: () => {},
        onOpen: () => {}, onConfirmJoin: () => {},
        wallet: { usdt: "USDT" },
        tournamentClient: { list: async () =>
            ({ ok: true, tournaments: rows }) } });
    v.setMoneyRails(rails);
    await v.refresh();
    return allText(v.element);
}
{
    const off = await koText(
        { depositsEnabled: false, payoutsEnabled: false });
    check("6 paid JOIN reads SOON while deposits off",
        /JOIN · 1 USDT · SOON/.test(off), off.slice(0, 200));
    const on = await koText(
        { depositsEnabled: true, payoutsEnabled: true });
    check("6 JOIN plain when deposits on (no stale SOON)",
        /JOIN · 1 USDT/.test(on) && !/JOIN · 1 USDT · SOON/.test(on));
    check("6 join--soon muted CSS present",
        ko.includes(".p3d-tour__join--soon{"));
}

// 7 Honesty invariants kept: no invented prices, SOON doors
check("7 cue price only from server priceUnits / not set yet",
    cue.includes("Price not set yet") &&
    !cue.includes("5 USDT"));
check("7 shop deposit soon + avatar prices not set",
    shop.includes("DEPOSIT SOON") &&
    shop.includes("Prices are not set yet"));
check("7 withdraw confirm soon disabled copy kept",
    withdraw.includes("Confirm withdrawal \\u00b7 SOON") &&
    withdraw.includes("Shown before you confirm"));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
