// ============================================================
// THE CUE SHOP IN THE PROFILE (2026-12-08)
// ============================================================
//
// The shop draws what the server sent, sends a skin id, and never
// decides a price, a balance or who owns what.
//
// Run: node src/game3d/ui/tests/CueShopViewTest.js

import fs from "node:fs";

import CueShop, { cueMessage, CONFIRM_MS } from "../CueShop.js";
import ProfileView from "../ProfileView.js";
import CueSkin from "../CueSkin.js";
import { CUE_PALETTES, cuePalette, DEFAULT_CUE_SKIN } from "../cuePalettes.js";

import {
    makeDocument, allText, findByClass, makeProfileClient
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const USDT = 1_000_000;

/** A server: a balance, what is owned, what is in use. */
function makeServer({ balance = 5 * USDT, fail = null } = {}) {

    const catalog = [
        ["classic", "Arena Classic", 0], ["midnight", "Midnight", USDT],
        ["crimson", "Crimson", USDT], ["ocean", "Ocean", USDT],
        ["royal-gold", "Royal Gold", 3 * USDT], ["neon", "Neon Pulse", 3 * USDT]
    ];
    const state = { balance, owned: new Set(), equipped: "classic", calls: [], fail };

    const client = {
        async list() {
            state.calls.push(["list"]);
            if (state.fail === "list") {
                return { ok: false, reason: "NETWORK" };
            }
            return {
                ok: true, equipped: state.equipped,
                password_hash: "x", balanceUnits: 999,
                skins: catalog.map(([id, name, priceUnits]) => ({
                    id, name, priceUnits,
                    owned: priceUnits === 0 || state.owned.has(id),
                    equipped: id === state.equipped,
                    secret: "never drawn"
                }))
            };
        },
        async purchase(id) {
            state.calls.push(["purchase", id]);
            if (state.fail === "timeout") {
                // the server did it, the answer was lost
                state.owned.add(id);
                return { ok: false, reason: "TIMEOUT" };
            }
            const price = catalog.find((c) => c[0] === id)[2];
            if (state.owned.has(id)) {
                return { ok: false, reason: "ALREADY_OWNED" };
            }
            if (state.balance < price) {
                return { ok: false, reason: "INSUFFICIENT_BALANCE", shortfallUnits: price - state.balance };
            }
            state.balance -= price;
            state.owned.add(id);
            return { ok: true, skinId: id, priceUnits: price, availableUnits: state.balance };
        },
        async equip(id) {
            state.calls.push(["equip", id]);
            if (id !== "classic" && !state.owned.has(id)) {
                return { ok: false, reason: "NOT_OWNED" };
            }
            state.equipped = id;
            return { ok: true, equipped: id };
        }
    };

    return { client, state };

}

const timers = () => {
    const list = [];
    return {
        list,
        set: (fn, ms) => { list.push({ fn, ms }); return list.length; },
        clear: (id) => { if (list[id - 1]) { list[id - 1].cleared = true; } }
    };
};

const makeShop = (server, extra = {}) => {
    const t = timers();
    const shop = new CueShop({
        cuesClient: server.client, purchasesEnabled: true, document: makeDocument(),
        setTimeout: t.set, clearTimeout: t.clear, ...extra
    });
    return { shop, t };
};

console.log("\nTHE CUE SHOP IN THE PROFILE\n");

section("A. what it shows");

{
    const server = makeServer();
    const equippedSeen = [];
    const { shop } = makeShop(server, { onEquipped: (id) => equippedSeen.push(id) });

    check("A1 before the list arrives it says it is loading", /Loading cues/.test(allText(shop.element)));

    await shop.refresh();
    const text = allText(shop.element);

    check("A2 six cards, each with its name", findByClass(shop.element, "p3d-cue__picture").length === 6 &&
        ["Arena Classic", "Midnight", "Crimson", "Ocean", "Royal Gold", "Neon Pulse"].every((n) => text.includes(n)));
    check("A3 the prices are the server's, in USDT", text.includes("1 USDT") && text.includes("3 USDT"));
    check("A4 the free cue is IN USE and has no button",
        text.includes("IN USE") && text.includes("Everyone has this one") && !shop.buttons.classic);
    check("A5 every other cue offers its server price pill (Step353 batch5 design)",
        ["midnight", "crimson", "ocean"].every((id) => shop.buttons[id].textContent === "1 USDT") &&
        ["royal-gold", "neon"].every((id) => shop.buttons[id].textContent === "3 USDT"));
    check("A6 it says a skin is a look only", /Looks only/.test(text) && /same power, aim and spin/.test(text));
    check("A7 fields the shop does not name never reach the screen",
        !text.includes("never drawn") && !text.includes("999"));
    check("A8 it tells the table which cue is in use", equippedSeen.join() === "classic");
    check("A9 buttons are big enough for a thumb and say what they do",
        /min-height: 44px/.test(fs.readFileSync(new URL("../CueShop.js", import.meta.url), "utf8")) &&
        shop.buttons.neon.getAttribute("aria-label") === "Buy Neon Pulse for 3 USDT");
}

section("B. buying takes two taps");

{
    const server = makeServer();
    const bought = [];
    const equippedSeen = [];
    const { shop, t } = makeShop(server, {
        onPurchased: () => bought.push(1), onEquipped: (id) => equippedSeen.push(id)
    });
    await shop.refresh();

    await shop.press("midnight");
    check("B1 the first tap buys nothing: the button asks to confirm, with the price",
        !server.state.calls.some((c) => c[0] === "purchase") &&
        shop.buttons.midnight.textContent === "CONFIRM" &&
        /Buy Midnight for 1 USDT from your balance/.test(allText(shop.element)));
    check("B2 the confirm lapses after a few seconds",
        t.list.length === 1 && t.list[0].ms === CONFIRM_MS && CONFIRM_MS >= 3000);

    await shop.press("ocean");
    check("B3 tapping another card moves the confirm there, still nothing bought",
        shop.buttons.ocean.textContent === "CONFIRM" && shop.buttons.midnight.textContent === "1 USDT" &&
        !server.state.calls.some((c) => c[0] === "purchase"));

    t.list[t.list.length - 1].fn();
    check("B4 when it lapses the button is the price pill again",
        shop.buttons.ocean.textContent === "1 USDT" && shop.confirming === null);

    await shop.press("midnight");
    await shop.press("midnight");
    const text = allText(shop.element);
    check("B5 the second tap buys it, once",
        server.state.calls.filter((c) => c[0] === "purchase").length === 1 && server.state.balance === 4 * USDT);
    check("B6 it is put on the table straight away and the list is read again from the server",
        server.state.equipped === "midnight" && server.state.calls.at(-1)[0] === "list" &&
        equippedSeen.at(-1) === "midnight");
    check("B7 the card now says IN USE and Owned, and the shop says so",
        !shop.buttons.midnight && text.includes("Midnight is yours.") && text.includes("Owned"));
    check("B8 the lobby is told to read the balance again", bought.length === 1);
    check("B9 the free cue can be taken back with USE",
        shop.buttons.classic.textContent === "USE");

    await shop.press("classic");
    check("B10 USE needs one tap and spends nothing",
        server.state.equipped === "classic" && server.state.balance === 4 * USDT &&
        equippedSeen.at(-1) === "classic" && shop.buttons.midnight.textContent === "USE");
}

section("C. when it cannot be bought");

{
    const server = makeServer({ balance: 400_000 });
    const { shop } = makeShop(server);
    await shop.refresh();
    await shop.press("crimson");
    await shop.press("crimson");
    const text = allText(shop.element);
    check("C1 not enough balance: it says how much more, and nothing is marked owned",
        /You need 0\.6 USDT more/.test(text) && shop.buttons.crimson.textContent === "1 USDT" &&
        server.state.equipped === "classic");

    const lost = makeServer({ fail: "timeout" });
    const b = makeShop(lost);
    await b.shop.refresh();
    await b.shop.press("ocean");
    await b.shop.press("ocean");
    check("C2 a lost answer: the shop re-reads the list and shows what the server holds",
        lost.state.calls.at(-1)[0] === "list" && b.shop.buttons.ocean.textContent === "USE" &&
        /never charged twice/.test(allText(b.shop.element)));

    const down = makeServer({ fail: "list" });
    const c = makeShop(down);
    await c.shop.refresh();
    check("C3 the list failing shows a retry, not an empty shop",
        /Unable to load the cues/.test(allText(c.shop.element)) && c.shop.retryButton);

    check("C4 every refusal has plain words",
        ["INSUFFICIENT_BALANCE", "ALREADY_OWNED", "NOT_OWNED", "UNKNOWN_SKIN", "TIMEOUT", "whatever"]
            .every((r) => cueMessage(r).length > 10) && !/undefined|NaN/.test(cueMessage("INSUFFICIENT_BALANCE")));

    const busy = makeServer();
    const d = makeShop(busy);
    await d.shop.refresh();
    await d.shop.press("neon");
    const first = d.shop.press("neon");
    const second = d.shop.press("neon");
    await Promise.all([first, second]);
    check("C5 a tap while a purchase is on its way does nothing",
        busy.state.calls.filter((x) => x[0] === "purchase").length === 1);
}

section("D. in the profile, and on the table");

{
    const server = makeServer();
    const seen = [];
    const view = new ProfileView({
        profileClient: makeProfileClient(), cuesClient: server.client,
        onCueEquipped: (id) => seen.push(id), document: makeDocument()
    });
    await view.refresh();
    await new Promise((r) => setTimeout(r, 0));
    check("D1 the profile has a CUES section with the cards",
        /CUES/.test(allText(view.element)) && findByClass(view.element, "p3d-cue__picture").length === 6);

    const plain = new ProfileView({ profileClient: makeProfileClient(), document: makeDocument() });
    await plain.refresh();
    check("D2 without a cue client the profile is as it was", plain.cueShop === null &&
        !/CUES/.test(allText(plain.element)));

    const broken = makeServer({ fail: "list" });
    const still = new ProfileView({
        profileClient: makeProfileClient(), cuesClient: broken.client, document: makeDocument()
    });
    await still.refresh();
    check("D3 the cues failing to load does not take the profile with them",
        still.state === "ready" && /STATISTICS/.test(allText(still.element)));

    check("D4 one palette per skin, all with the same parts",
        // nine since 2026-12-08: six in the shop and three that are earned
        Object.keys(CUE_PALETTES).length === 9 &&
        Object.values(CUE_PALETTES).every((p) =>
            JSON.stringify(Object.keys(p).sort()) === JSON.stringify(Object.keys(CUE_PALETTES.classic).sort()) &&
            Object.values(p).every((c) => /^#[0-9a-f]{6}$/i.test(c))));
    check("D5 an unknown skin is drawn as the free cue",
        cuePalette("nope") === CUE_PALETTES[DEFAULT_CUE_SKIN] && cuePalette("constructor") === CUE_PALETTES.classic);

    const looks = Object.values(CUE_PALETTES).map((p) => [p.forearm, p.wrap, p.pointMid, p.shaft].join());
    check("D6 no two skins look alike", new Set(looks).size === 9);

    // The table's cue: same mesh, same size, another painting.
    const group = { children: [], add(m) { this.children.push(m); m.parent = this; }, remove(m) { this.children = this.children.filter((c) => c !== m); } };
    const skin = new CueSkin({ group }, {});
    const geometry = skin.mesh.geometry;
    skin.setSkin("neon");
    check("D7 changing skin keeps the cue's shape and place",
        skin.skinId === "neon" && skin.mesh.geometry === geometry && group.children.length === 1);

    const main = fs.readFileSync(new URL("../../main3d.js", import.meta.url), "utf8");
    check("D8 main3d paints the cue with the server's choice and gives the profile the shop",
        /cuesClient: CuesClient/.test(main) && /applyCueSkin\(result\.equipped\)/.test(main) &&
        /onCuePurchased: \(\) => lobbyView\.refreshBalance\(\)/.test(main));

    check("D8a in an online match the cue is the shooter's: mine on my turn, theirs on theirs",
        /net\.currentPlayerId === net\.localPlayerId\) \{\s*return equippedCue;/.test(main) &&
        /p\.userId === net\.currentPlayerId/.test(main) &&
        /shooter\.cueSkin/.test(main) && /skinFor: cueSkinForTurn/.test(main) &&
        // RE-BASELINED 2026-12-15 (Wave 3, section 2) and
        // 2026-12-20 (Step214 missing screens): the two
        // intervals in main3d are the presentation-switch
        // recheck and the ball-in-hand overlay poll,
        // neither a cue poll; a third one fails here.
        // Step420A issue 1: third interval is the All
        // Venues activity poll, still not a cue poll.
        (main.match(/setInterval/g) || []).length === 3 &&
        /presentationTimer = setInterval/.test(main) &&
        /venuesActivityTimer = setInterval/.test(main) &&
        /bihTimer = setInterval/.test(main));

    // the cue asks whose it is as it is drawn, and keeps each painting
    let whose = "classic";
    const g2 = { children: [], add(m) { this.children.push(m); }, remove() {} };
    const turnSkin = new CueSkin({ group: g2 }, { skinFor: () => whose });
    whose = "ocean";
    turnSkin.mesh.onBeforeRender();
    const firstOcean = turnSkin.skinId;
    whose = "classic";
    turnSkin.mesh.onBeforeRender();
    check("D8c the stick changes hands with the turn",
        firstOcean === "ocean" && turnSkin.skinId === "classic");

    const shopSrc = fs.readFileSync(new URL("../CueShop.js", import.meta.url), "utf8");
    const code = shopSrc.split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n");
    // with the real timers, as in a browser
    const real = new CueShop({ cuesClient: makeServer().client, document: makeDocument() });
    await real.refresh();
    let threw = false;
    try { await real.press("ocean"); real._clearConfirm(); } catch { threw = true; }
    check("D8b the default timers are not called as the shop's own methods",
        !threw && /\(fn, ms\) => setTimeout\(fn, ms\)/.test(shopSrc));

    check("D9 the shop holds no balance and does no sums on money",
        !/balance\s*[-+]=|availableUnits|priceUnits\s*[-+*]/.test(code));

    const gameplay = ["../../gameplay/CueController3D.js", "../../gameplay/GameplayScene.js"]
        .map((f) => fs.readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
    check("D10 the gameplay code never reads a skin", !/cuePalettes|CueShop|skinId|equippedCue/.test(gameplay));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
