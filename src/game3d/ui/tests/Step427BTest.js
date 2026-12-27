// Step427B deep-QA lane B pins: cue hero/row preview,
// knockout real tabs, 1v1 small-v render, settings
// note/email/muted/radiogroup, gear portrait/profile/unify.
// Run: node src/game3d/ui/tests/Step427BTest.js
import { readFileSync } from "node:fs";
import CueShop from "../CueShop.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import SettingsView, { maskAccountEmail }
    from "../SettingsView.js";
import CurrencyHud from "../CurrencyHud.js";
import ShopView from "../ShopView.js";
import RewardsView from "../RewardsView.js";
import { SETTINGS_GEAR_SVG, settingsGearEl }
    from "../glossyIcons.js";
import { LOBBY_MODES } from "../../../match/StakeConfig.js";
import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const one = (root, cls) => findByClass(root, cls)[0] || null;
const key = (node, k) => {
    for (const fn of node.listeners.keydown || []) {
        fn({ key: k, preventDefault() {} });
    }
};

console.log("\nSTEP427B\n");

// ---- C1/C2 cue hero + row preview + owned state ----
{
    const state = { equipped: "classic",
        owned: new Set(["classic", "midnight"]), calls: [] };
    const catalog = [
        { id: "classic", name: "Arena Classic", priceUnits: 0 },
        { id: "midnight", name: "Midnight", priceUnits: 1000000 },
        { id: "crimson", name: "Crimson", priceUnits: 1000000 },
        { id: "seven", name: "Seven Day", priceUnits: null,
            earned: { by: "STREAK", needs: 7 } }
    ];
    const shop = new CueShop({
        document: makeDocument(), purchasesEnabled: false,
        cuesClient: {
            async list() {
                return { ok: true, equipped: state.equipped,
                    skins: catalog.map((s) => ({ ...s,
                        owned: state.owned.has(s.id),
                        equipped: s.id === state.equipped })) };
            },
            async purchase(id) {
                state.calls.push(["purchase", id]);
                return { ok: true };
            },
            async equip(id) {
                state.calls.push(["equip", id]);
                state.equipped = id;
                return { ok: true };
            }
        }
    });
    await shop.refresh();
    const hero = () => one(shop.element, "b353-cue-hero");
    const heroName = () =>
        one(shop.element, "b353-cue-hero-name")?.textContent;
    check("C1 hero is a focusable Preview button",
        hero() && hero().getAttribute("role") === "button" &&
        hero().getAttribute("tabindex") === "0" &&
        hero().getAttribute("aria-label") ===
            "Preview Doomsday" && heroName() === "Doomsday");
    hero().click();
    check("C1 hero tap opens BUY sheet, confirm SOON off",
        shop.previewSkin?.id === "doomsday" &&
        one(shop.element, "b355c-cuebuy") &&
        shop.cueBuyButton.disabled === true &&
        /BUY/.test(shop.cueBuyButton.textContent));
    shop.cueBuyCancel.click();

    const previewBtn = (id) => {
        let found = null;
        walk(shop.element, (n) => {
            if (n.getAttribute?.("data-preview-skin") === id) {
                found = n;
            }
        });
        return found;
    };
    check("C2 every row has Preview <name> button",
        ["classic", "midnight", "crimson", "seven"]
            .every((id) => previewBtn(id) &&
                /^Preview /.test(
                    previewBtn(id).getAttribute("aria-label"))));
    previewBtn("midnight").click();
    check("C2 owned Preview updates hero, no equip/buy",
        heroName() === "Midnight" &&
        hero().getAttribute("data-hero-state") === "owned" &&
        allText(hero()).includes("YOURS") &&
        previewBtn("midnight")
            .getAttribute("aria-pressed") === "true" &&
        state.calls.length === 0,
        JSON.stringify(state.calls));
    hero().click();
    await new Promise((r) => setTimeout(r, 0));
    check("C2 owned hero tap equips, hero shows IN USE",
        state.calls.some((c) => c[0] === "equip" &&
            c[1] === "midnight") &&
        heroName() === "Midnight" &&
        hero().getAttribute("data-hero-state") === "in-use" &&
        allText(hero()).includes("IN USE"));
    previewBtn("crimson").click();
    check("C2 shop Preview updates hero, no purchase",
        heroName() === "Crimson" &&
        !state.calls.some((c) => c[0] === "purchase"));
    key(hero(), "Enter");
    check("C1 hero Enter opens sheet for previewed cue",
        shop.previewSkin?.id === "crimson" &&
        one(shop.element, "b355c-cuebuy") &&
        shop.cueBuyButton.disabled === true);
    shop.cueBuyCancel.click();
    previewBtn("seven").click();
    hero().click();
    check("C2 earned hero LOCKED, tap says how, no sheet",
        heroName() === "Seven Day" &&
        allText(hero()).includes("LOCKED") &&
        /7 days in a row/.test(shop.message) &&
        !one(shop.element, "b355c-cuebuy"));
    check("C1/C2 hero cursor + preview-btn CSS present",
        read("../CueShop.js").includes(
            ".b353-cue-hero{cursor:pointer}") &&
        read("../CueShop.js").includes(
            "p3d-cue__preview-btn"));
}

// ---- K1/K2/K3 knockout tabs ----
{
    const rows = [
        { id: "a16", name: "Sixteen A", status: "REGISTRATION",
            entryFeeUnits: 1000000, maxPlayers: 16,
            registeredPlayers: 3, prizePoolUnits: 1,
            winnerGetsUnits: 1, registrationClosesAt: null },
        { id: "a4", name: "Four A", status: "REGISTRATION",
            entryFeeUnits: 1000000, maxPlayers: 4,
            registeredPlayers: 3, prizePoolUnits: 1,
            winnerGetsUnits: 1, registrationClosesAt: null },
        { id: "b4", name: "Four B", status: "REGISTRATION",
            entryFeeUnits: 1000000, maxPlayers: 4,
            registeredPlayers: 2, prizePoolUnits: 1,
            winnerGetsUnits: 1, registrationClosesAt: null },
        { id: "a8", name: "Eight A", status: "REGISTRATION",
            entryFeeUnits: 1000000, maxPlayers: 8,
            registeredPlayers: 2, prizePoolUnits: 1,
            winnerGetsUnits: 1, registrationClosesAt: null }
    ];
    const v = new TournamentLobbyView({
        document: makeDocument(), onBack: () => {},
        onOpen: () => {}, onConfirmJoin: () => {},
        wallet: { usdt: "1" },
        tournamentClient: { list: async () =>
            ({ ok: true, tournaments: rows }) } });
    await v.refresh();
    const tabs = () => {
        const found = [];
        walk(v.element, (n) => {
            if (String(n.className).split(" ")
                    .includes("b328-ko__tab")) found.push(n);
        });
        return found;
    };
    check("K3 default tab is 4 even when 16 listed first",
        v._koSize === 4 &&
        tabs()[0].getAttribute("aria-selected") === "true");
    check("K1 real tablist/tab/panel wiring",
        v.koTabsEl.getAttribute("role") === "tablist" &&
        v.koTabsEl.getAttribute("aria-label") ===
            "Bracket size" &&
        tabs().every((t) =>
            t.getAttribute("role") === "tab" &&
            t.getAttribute("aria-controls") ===
                "b328-ko-panel") &&
        tabs()[0].tabIndex === 0 && tabs()[1].tabIndex === -1 &&
        v.koLayoutEl.getAttribute("role") === "tabpanel" &&
        v.koLayoutEl.getAttribute("aria-labelledby") ===
            "b328-ko-tab-4");
    check("K3 intro is size-aware (4: 2 rounds, 3.6x, fee)",
        /Win 2 rounds and take the pot: 3\.6 times/.test(
            v.koIntroEl.textContent) &&
        /after the 10% fee/.test(v.koIntroEl.textContent),
        v.koIntroEl.textContent);
    let text = allText(v.element);
    check("K2 Coming up filters to 4 (no 8/16 cards)",
        text.includes("Four B") &&
        !text.includes("Eight A") &&
        !text.includes("Sixteen A"), text.slice(0, 300));
    key(tabs()[0], "ArrowRight");
    text = allText(v.element);
    check("K1 ArrowRight selects 8, focus follows, panel labels",
        v._koSize === 8 &&
        tabs()[1].getAttribute("aria-selected") === "true" &&
        tabs()[1].focused === true &&
        v.koLayoutEl.getAttribute("aria-labelledby") ===
            "b328-ko-tab-8" &&
        /Win 3 rounds/.test(v.koIntroEl.textContent) &&
        text.includes("Eight A") &&
        !text.includes("Four A") &&
        !text.includes("Sixteen A"));
    key(tabs()[1], "End");
    check("K1 End selects 16, Coming up empty/hidden",
        v._koSize === 16 &&
        allText(v.element).includes("Sixteen A") &&
        v.comingSection.style.display === "none");
    key(tabs()[2], "Home");
    check("K1 Home returns to 4", v._koSize === 4);
}

// ---- V1/V2 1v1 small-v ----
{
    check("V2 knockout titles are 1v3/1v7/1v15",
        LOBBY_MODES.map((m) => m.title).join("|") ===
            "1v1 · 2 PLAYERS|1v3 · 4 PLAYERS|" +
            "1v7 · 8 PLAYERS|1v15 · 16 PLAYERS");
    const mr = read("../MatchResultView.js");
    const ms = read("../MissingScreens.js");
    const shared = read("../missingScreensShared.js");
    check("V1 result mode span exempt from uppercase",
        mr.includes(".p3d-result__mode { text-transform:none; }") &&
        mr.includes("_modePill") &&
        !/1V\d/.test(mr.replace(/1V1/g, "")) );
    check("V1 loss pill mode span exempt from uppercase",
        shared.includes(
            ".ms-loss-pill .ms-mode{text-transform:none}") &&
        ms.includes('"ms-mode", "1v1"'));
}

// ---- S1/S2/S3 settings ----
{
    check("S2 maskAccountEmail first-char+bullets+domain",
        maskAccountEmail("javed@example.com") ===
            "j•••••@example.com" &&
        maskAccountEmail(null) === null &&
        maskAccountEmail("nope") === null);
    const patches = [];
    const view = new SettingsView({
        document: makeDocument(),
        onChange: (p) => patches.push(p),
        onBack: () => {}, onNavigateTrust: () => {},
        accountEmailMasked: "j•••••@gmail.com", mutedCount: 3
    });
    const text = allText(view.element);
    check("S1 iPhone Home Screen note exactly once",
        text.split("On iPhone, add 8BallX to your Home " +
            "Screen first.").length === 2 &&
        one(view.element, "p3d-settings__alerts-note"));
    const values = findByClass(view.element,
        "p3d-settings__value").map((n) => n.textContent);
    check("S2 masked email + muted count right-side values",
        values.includes("j•••••@gmail.com") &&
        values.includes("3"), JSON.stringify(values));
    const bare = new SettingsView({
        document: makeDocument(), onNavigateTrust: () => {} });
    check("S2 unknown email/count render no invented value",
        findByClass(bare.element, "p3d-settings__value")
            .length === 0 &&
        allText(bare.element).includes(
            "Email, password and sign out"));
    view.setAccountInfo({ mutedCount: 5 });
    check("S2 setAccountInfo updates muted count",
        findByClass(view.element, "p3d-settings__value")
            .some((n) => n.textContent === "5"));

    let groups = [];
    walk(view.element, (n) => {
        if (n.getAttribute?.("role") === "radiogroup") {
            groups.push(n);
        }
    });
    const radios = (g) => g.children.filter((c) =>
        c.getAttribute?.("role") === "radio");
    check("S3 segments are radiogroup/radio, roving tabindex",
        groups.length >= 2 &&
        groups.every((g) => radios(g).length === 3 &&
            radios(g).filter((r) => r.tabIndex === 0)
                .length === 1 &&
            radios(g).every((r) =>
                ["true", "false"].includes(
                    r.getAttribute("aria-checked")))));
    const orient = groups.find((g) =>
        g.getAttribute("aria-label") === "Table orientation");
    const before = patches.length;
    key(radios(orient).find((r) =>
        r.getAttribute("aria-checked") === "true"),
        "ArrowRight");
    check("S3 ArrowRight moves+selects orientation, focus follows",
        patches.length === before + 1 &&
        patches[patches.length - 1].orientation ===
            "landscape" &&
        view._controls["orientation-landscape"].focused ===
            true &&
        view._controls["orientation-landscape"]
            .getAttribute("aria-checked") === "true");
    const main = read("../../main3d.js");
    check("S2 main3d feeds masked email + real block count",
        main.includes("maskSettingsEmail(knownEmail)") &&
        main.includes("ChatClient.listBlocks()") &&
        main.includes("mutedCount:"));
}

// ---- I1/I2/I3 gear ----
{
    const hud = new CurrencyHud({
        document: makeDocument(), onNavigate: () => {},
        icons: {} });
    check("I1/I3 HUD gear present, shared outline, labelled",
        hud.settingsButton &&
        hud.settingsButton.getAttribute("aria-label") ===
            "Settings" &&
        String(hud.settingsButton.className)
            .includes("p3d-chud__settings") &&
        hud.settingsButton.children.some((c) =>
            String(c.className).includes("p3d-settings-gear")));
    const chud = read("../CurrencyHud.js");
    check("I1 no portrait :last-child gear hide remains",
        !chud.includes(
            ".p3d-chud__icon-btn:last-child{display:none}") &&
        !chud.includes(
            ".p3d-chud__icon-btn:last-child{display:none!important}") &&
        chud.includes("@media (max-width:620px)") &&
        chud.includes("settingsGearEl(doc, 22)"));
    const profile = read("../ProfileView.js");
    // Step438 (2026-12-27): tile gear resized 42 -> 24 in a
    // later profile round; shared-gear intent unchanged.
    check("I2 profile SETTINGS tile is gear, not robot slot",
        !profile.includes('settings: "robot-practice-cpu"') &&
        profile.includes("settingsGearEl(this.doc, 24)"));
    const home = read("../HomeView.js");
    const lobby = read("../LobbyView.js");
    check("I3 one shared gear: Home + Lobby + HUD + Profile",
        home.includes("SETTINGS_GEAR_SVG") &&
        lobby.includes("settings: SETTINGS_GEAR_SVG") &&
        chud.includes("settingsGearEl") &&
        profile.includes("settingsGearEl") &&
        SETTINGS_GEAR_SVG.includes('stroke="currentColor"'));
    const gear = settingsGearEl(makeDocument(), 22);
    check("I3 settingsGearEl carries shared svg + marker",
        gear.getAttribute("data-icon") === "settings-gear" &&
        gear.innerHTML === SETTINGS_GEAR_SVG);
}

// ---- C3 owned board skin USE / IN USE (Step427 deep-QA) ----
{
    const state = { equipped: "classic-green", calls: [] };
    const boards = () => [
        { id: "classic-green", name: "Classic Green",
            priceUnits: 0, owned: true,
            equipped: state.equipped === "classic-green" },
        { id: "walnut", name: "Walnut Wood",
            priceUnits: 5000000, owned: true,
            equipped: state.equipped === "walnut" },
        { id: "royal-gold-board", name: "Royal Gold",
            priceUnits: 25000000, owned: false, equipped: false }
    ];
    const rewardsClient = {
        async me() {
            return { ok: true, coins: 0, boards: boards(),
                equippedBoard: state.equipped,
                temporarySkins: [] };
        },
        async equipBoard(id) {
            state.calls.push(id);
            state.equipped = id;
            return { ok: true, equipped: id };
        },
        async purchaseBoard() { return { ok: false }; }
    };
    let applied = null;
    const shop = new ShopView({
        document: makeDocument(), rewardsClient,
        onBoardEquipped: (id) => { applied = id; } });
    await shop.refresh();
    shop.setTab(1);
    const btns = () => {
        const found = [];
        walk(shop.element, (n) => {
            if (n.tagName === "BUTTON" &&
                    /^(USE|IN USE)$/.test(n.textContent || "")) {
                found.push(n);
            }
        });
        return found;
    };
    check("C3 shop owned boards show USE + IN USE, no dead Owned",
        btns().map((b) => b.textContent).join(",") ===
            "IN USE,USE" &&
        btns()[0].disabled === true &&
        btns()[1].disabled === false &&
        btns()[1].getAttribute("aria-label") ===
            "Use Walnut Wood board skin",
        btns().map((b) => b.textContent).join(","));
    btns()[1].click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    check("C3 USE tap equips via API, applies, flips to IN USE",
        state.calls.join(",") === "walnut" &&
        applied === "walnut" &&
        btns().map((b) => b.textContent).join(",") ===
            "USE,IN USE",
        JSON.stringify(state.calls) + " " +
        btns().map((b) => b.textContent).join(","));

    const rewards = new RewardsView({
        document: makeDocument(), rewardsClient,
        onBoardEquipped: (id) => { applied = id; } });
    await rewards.refresh();
    const rbtns = [];
    walk(rewards.element, (n) => {
        if (n.tagName === "BUTTON" &&
                /^(USE|IN USE|OWNED)$/.test(n.textContent || "")) {
            rbtns.push(n);
        }
    });
    check("C3 rewards owned boards USE/IN USE, never OWNED dead",
        rbtns.map((b) => b.textContent).join(",") ===
            "USE,IN USE",
        rbtns.map((b) => b.textContent).join(","));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
