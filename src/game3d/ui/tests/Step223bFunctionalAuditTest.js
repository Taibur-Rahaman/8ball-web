// Step 223b functional audit: dead/demo controls fixed
// honestly. Headless render + click on the fake DOM.
// Run: node src/game3d/ui/tests/Step223bFunctionalAuditTest.js
import { readFileSync } from "node:fs";
import { protoPage } from "../protoPage.js";
import LoginView from "../LoginView.js";
import ProtoPopups from "../ProtoPopups.js";
import { buildProtoHome } from "../HomeView.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const tick = () => new Promise((r) => setTimeout(r, 0));
function buttons(root, text) {
    const found = [];
    walk(root, (n) => {
        if (n.tagName === "BUTTON" &&
            allText(n).includes(text)) found.push(n);
    });
    return found;
}
const src = (f) => readFileSync(
    new URL(`../${f}`, import.meta.url), "utf8");

// A. Page chrome: no unconditional Demo, no dead buttons.
{
    const page = protoPage(makeDocument(), { title: "Ranks" });
    check("A1 no Demo text by default",
        !allText(page.root).includes("Demo"));
    check("A2 back disabled without a destination",
        page.backButton.disabled === true);
    check("A3 wallet pill is not a dead button",
        page.walletButton.tagName !== "BUTTON");
    page.setDemo(true);
    check("A4 Demo appears only when the rail says so",
        allText(page.root).includes("Demo"));
    page.setDemo(false);
    check("A5 Demo leaves again",
        !allText(page.root).includes("Demo"));
    const tabbed = protoPage(makeDocument(), {
        title: "Shop", tabs: ["Cues", "Skins"],
        onBack: () => {}
    });
    check("A6 tabs disabled without onTab",
        tabbed.tabEls.every((b) => b.disabled === true));
    check("A7 back enabled with onBack",
        tabbed.backButton.disabled !== true);
}

// B. Login: honest Demo tag while rails OFF (Step408/Step410),
// Back hidden in sign-in, shown in
// register (back to sign-in is real there).
{
    const login = new LoginView({
        document: makeDocument(),
        authClient: { login: async () => ({}) }
    });
    check("B1 login shows honest Demo text while deposits and "
        + "payouts are off (Step408 server-driven copy)",
        allText(login.element).includes("Demo") &&
        allText(login.element).includes(
            "deposits and payouts are off"));
    check("B2 sign-in Back hidden (nowhere to go)",
        login.backButton.style.display === "none");
    login.showRegister();
    check("B3 register Back shown",
        login.backButton.style.display === "");
    login.backButton.click();
    check("B4 register Back returns to sign-in",
        login.mode === "signin" &&
        login.backButton.style.display === "none");
}

// C. Popups: deposit-soon / buy-coins / gift / player watch.
{
    const calls = [];
    const pop = new ProtoPopups({
        document: makeDocument(),
        icons: {},
        getState: () => ({
            identity: { username: "me", uid: "u1" },
            balanceUnits: 0, balanceText: "0",
            moneyRails: { depositsEnabled: false,
                payoutsEnabled: false,
                demoTopupEnabled: false },
            demo: false, venues: [], league: null,
            season: null, rewards: null
        }),
        navigate: (id) => calls.push(`nav:${id}`),
        watchFriend: (f) => calls.push(`watch:${f.id}`),
        clients: {
            profile: { async getProfile(id) {
                return { ok: true, profile: {
                    id, username: "ana", level: 9 } };
            } },
            friends: { async request() {
                return { ok: true }; } }
        }
    });
    pop.mount(makeDocument().body || null);
    pop.open("deposit-soon");
    await tick();
    const depText = allText(pop.element);
    check("C1 deposit-soon: no button-states showcase",
        !depText.includes("Button states") &&
        !depText.includes("Pressed"));
    check("C2 deposit-soon: no fake notify toggle",
        !depText.includes("We will tell you") &&
        depText.includes("no deposit notice exists yet"));
    check("C3 deposit-soon: every enabled button has a handler",
        buttons(pop.element, "").every((b) =>
            b.disabled || (b.listeners.click || []).length > 0));
    pop.closeAll();
    // Step422: buy-coins/gift left the popup registry
    // (coins-gated, no live door while money is OFF) -
    // opening either is refused outright, stronger than
    // the old SOON sheet: no packs, prices or Send.
    const buyLayer = pop.open("buy-coins");
    await tick();
    const buyText = allText(pop.element);
    check("C4 buy-coins: no door, no packs or prices",
        buyLayer === null && !pop.isOpen("buy-coins") &&
        !buyText.includes("2,500") &&
        !buyText.includes("Popular"));
    pop.closeAll();
    const giftLayer = pop.open("gift",
        { id: "f1", username: "ana" });
    await tick();
    check("C5 gift off, nothing sent",
        giftLayer === null && !pop.isOpen("gift") &&
        buttons(pop.element, "Send").length === 0);
    pop.closeAll();
    pop.open("player", { id: "a", username: "ana",
        online: true });
    await tick(); await tick();
    const watch = buttons(pop.element, "Watch")[0];
    check("C6 player Watch enabled for an online player",
        Boolean(watch) && watch.disabled !== true);
    if (watch) watch.click();
    check("C7 player Watch asks the real spectate route",
        calls.includes("watch:a"), calls.join());
    pop.closeAll();
    pop.open("settings-pop");
    await tick(); await tick();
    const help = buttons(pop.element, "Help")[0];
    if (help) help.click();
    check("C8 settings Help opens Help, not Settings",
        calls.includes("nav:help"), calls.join());
}

// D. Home friend WATCH reaches the watchFriend action.
{
    const calls = [];
    const home = buildProtoHome(makeDocument(), {
        icons: {}, venues: [],
        actions: {
            open: () => {}, navigate: () => {},
            watchFriend: (f) => calls.push(f.username)
        }
    });
    home.update({ friends: { list: [
        { username: "ana", online: true, inMatch: true }
    ], incoming: 0 } });
    const watch = buttons(home.element, "WATCH")[0];
    check("D1 home friend WATCH rendered", Boolean(watch));
    if (watch) watch.click();
    check("D2 home WATCH calls watchFriend",
        calls.join() === "ana", calls.join());
}

// E. Source guards for the standing rules.
{
    const popups = src("ProtoPopups.js");
    check("E1 no invented coin packs remain",
        !popups.includes("COIN_PACKS"));
    check("E2 no fake notify/remind local toggles",
        !popups.includes("notifyDeposit") &&
        !popups.includes("remindHourly"));
    const main = readFileSync(new URL(
        "../../main3d.js", import.meta.url), "utf8");
    check("E3 wallet pills wired in main",
        (main.match(/onWallet: trustWallet/g) || [])
            .length >= 5);
    check("E4 watchFriend wired in main",
        main.includes("onWatchFriend:"));
    const rewards = src("RewardsView.js");
    check("E5 rewards UI carries no coins text",
        !rewards.includes("Coins are a free currency") &&
        !rewards.includes("} Coins`"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
