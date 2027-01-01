// Step506 defects 5,6,7,8,9,10,12 (this agent's slice).
// Run: node src/game3d/ui/tests/Step506DefectsTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    SHOP_FEATURED, SHOP_BALLS, SHOP_CUES, formatShopPrice
} from "../shopAssets.js";
import WalletPanel from "../WalletPanel.js";
import {
    depositStage, listDeposits
} from "../../../../server/payments/DepositRailService.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// 5 Friends Suggested empty state + banner wraps
{
    const friends = read("src/game3d/ui/FriendsView.js");
    const popup = read("src/game3d/ui/ProtoPopupScreens.js");
    const popups = read("src/game3d/ui/ProtoPopups.js");
    check("5a FriendsView Suggested empty state",
        friends.includes("No suggestions yet. Search by name") &&
        friends.includes("p3d-friends__suggested-empty"));
    check("5b FriendsView status banner wraps in flow",
        friends.includes("overflow-wrap:anywhere") &&
        friends.includes("p3d-friends__status--bad{color:#ff9a9a"));
    check("5c popup Suggested empty + failed-search banner",
        popup.includes("No suggestions yet. Search by username") &&
        popup.includes("Couldn't ") &&
        popup.includes('role: "alert"'));
    check("5d toast wraps instead of clipping",
        popups.includes('toast.style.whiteSpace = "normal"'));
}

// 6 AI HOST auto-close on navigation
{
    const host = read("src/game3d/ui/HostChatSheet.js");
    const main = read("src/game3d/main3d.js");
    check("6a sheet closes on hash/popstate/Escape",
        host.includes('"hashchange"') &&
        host.includes('"popstate"') &&
        host.includes('e.key === "Escape"'));
    check("6b view navigation closes the panel",
        main.includes("if (shown && hostChatSheet) hostChatSheet.close();") &&
        main.includes("hostChatSheet = new HostChatSheet"));
}

// 7 Shop pricing / disabled buy / insufficient balance
{
    const bySlug = new Map(SHOP_FEATURED.map((i) => [i.slug, i]));
    const consistent = [...SHOP_BALLS, ...SHOP_CUES]
        .filter((i) => bySlug.has(i.slug))
        .every((i) => i.action === bySlug.get(i.slug).action &&
            i.usdt === bySlug.get(i.slug).usdt);
    check("7a same item, same price/action on every tab",
        consistent &&
        SHOP_BALLS.find((i) => i.slug === "high_tide").usdt === "12" &&
        SHOP_CUES.find((i) => i.slug === "polar_lance").action ===
            "locked" &&
        SHOP_CUES.find((i) => i.slug === "jade_viper").usdt === "25");
    check("7b prices read two decimals",
        formatShopPrice("2.4") === "2.40 USDT" &&
        formatShopPrice("12") === "12.00 USDT" &&
        read("src/game3d/ui/ShopPages.js")
            .includes("formatShopPrice(item.usdt)") &&
        read("src/game3d/ui/ShopView.js")
            .includes("formatShopPrice(item.usdt)"));
    const cue = read("src/game3d/ui/CueShop.js");
    check("7c insufficient balance disables BUY with shortfall",
        cue.includes("shortfallUnits > 0") &&
        cue.includes('"NOT ENOUGH BALANCE"') &&
        cue.includes('kv("Still needed"') &&
        !cue.includes("Math.max(0,\n                            this.balanceUnits"));
    check("7d sheet BUY·SOON is disabled + aria-disabled",
        read("src/game3d/ui/ShopPages.js")
            .includes('button.setAttribute("aria-disabled", "true")'));
}

// 8 Wallet Demo/Sandbox label + deposit history incl expired
{
    const panel = Object.create(WalletPanel.prototype);
    panel.moneyRails = { depositsEnabled: true,
        payoutsEnabled: true, demoTopupEnabled: false,
        sandbox: true };
    check("8a sandbox rails tag Sandbox, not live/no tag",
        panel._moneyTag() === "Sandbox");
    panel.moneyRails = { depositsEnabled: true,
        payoutsEnabled: true, demoTopupEnabled: false,
        sandbox: false };
    check("8b both real rails live -> no Demo tag",
        panel._moneyTag() === null);
    panel.moneyRails = null;
    check("8c unknown rails fail closed to Demo",
        panel._moneyTag() === "Demo");
    check("8d expired stage wins over ACTIVE status",
        depositStage({ status: "ACTIVE", is_expired: true,
            event_count: 0, pay_address: "x" }) === "EXPIRED");
    const db = { query: async () => ({ rows: [{
        id: "i1", status: "ACTIVE", currency: "USDT",
        amount: "10000000", expires_at: "2027-01-01",
        created_at: "2027-01-01", network: "USDT_TRON",
        pay_currency: "usdttrc20", is_expired: true,
        event_count: 0, pay_address: true
    }] }) };
    const listed = await listDeposits("u1", { pool: db });
    check("8e listDeposits returns expired intent, no address",
        listed.length === 1 && listed[0].stage === "EXPIRED" &&
        !("payAddress" in listed[0]));
    const wallet = read("src/game3d/ui/WalletPanel.js");
    check("8f wallet history merges uncredited deposits",
        wallet.includes("Deposit · Expired") &&
        wallet.includes("Expired, not credited") &&
        read("src/network/WalletClient.js")
            .includes("/payments/intents?limit=20") &&
        read("server/routes/paymentIntents.routes.js")
            .includes('router.get("/intents", authenticate'));
}

// 9 Admin overview expired not open + Live accuracy
{
    const admin = read("server/routes/admin.routes.js");
    check("9a overview open excludes expired deposits",
        admin.includes(
            "status = 'ACTIVE' AND expires_at > now()"));
    check("9b deposits list reports effective EXPIRED",
        admin.includes("THEN 'EXPIRED' ELSE d.status END"));
    check("9c live count only PLAYING board-backed matches",
        admin.includes('s.status !== "PLAYING"') &&
        admin.includes("live.poolGames.get(s.matchId)") &&
        read("server/server.js").includes(
            "getLiveState: () => ({ io, paidGameSessions, poolGames })"));
}

// 10 Login Terms/Privacy links in 18+ label
{
    const login = read("src/game3d/ui/LoginView.js");
    check("10 social 18+ label has Terms + Privacy links",
        login.includes('consentLink("Terms", "terms")') &&
        login.includes('consentLink("Privacy Policy", "privacy")') &&
        login.includes("this.onTerms(tab)"));
    check("10b Privacy link opens Privacy tab",
        read("src/game3d/main3d.js")
            .includes('tab === "privacy"') &&
        read("src/game3d/ui/RemainingScreens.js")
            .includes('tab === "terms" || tab === "privacy"'));
}

// 12 Practice ball numbers + stray tracks
{
    const balls = read("src/game3d/balls/BallTextures.js");
    check("12a number discs at quarter turns",
        balls.includes("[0, 0.25, 0.5, 0.75]"));
    check("12b hidden tracks are visibility-hidden",
        read("src/game3d/ui/AimPowerUI.js")
            .includes("visibility: hidden") &&
        read("src/game3d/ui/CueBallEnglishUI.js")
            .includes("visibility: hidden") &&
        read("src/game3d/ui/arenaTheme.js")
            .includes("#app.p3d-off-table .p3d-power__label"));
}

console.log(`\nStep506Defects: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
