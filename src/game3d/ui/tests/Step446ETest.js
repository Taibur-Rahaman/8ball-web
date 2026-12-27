// Step446E lane E navigation (Sir 27 Dec 21:22, queue 18-20):
// 18 logo click anywhere -> Home (every brand instance),
// 19 generic PLAY inside any page/option -> Home only, PLAY
//    again on clean Home -> play options open,
// 20 every page has back/exit/home (inventory + Home chip).
// Plus lane A main3d wiring (deposit SOON, money OFF).
// Run: node src/game3d/ui/tests/Step446ETest.js
import fs from "node:fs";
import {
    LOGO_SELECTORS, LOGO_SELECTOR, logoNavDecision,
    playNavDecision, PAGE_EXIT_INVENTORY, needsHomeChip,
    createHomeChip, enhanceLogoTargets,
    installCentralNavigation
} from "../PageNav.js";
import { VIEW } from "../ViewState.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}` +
            (detail ? " -> " + detail : ""));
    }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const main3d = read("../../main3d.js");
const homeView = read("../HomeView.js");
const lobbyView = read("../LobbyView.js");
const navDrawer = read("../NavDrawer.js");
const pageNav = read("../PageNav.js");

// ---- 18: every brand instance covered centrally ----
for (const sel of [".fh-brand", ".p3d-home-brand", ".pbrand",
        ".ms-brand", ".mp-brand", ".p3d-chal__brand",
        ".p3d-tdet__brand", ".p3d-chud__brand",
        ".p3d-fair__brand", ".p3d-settings__brand",
        ".p3d-nc-brand", ".p3d-login__wordmark",
        "[data-brand-logo]"]) {
    check(`18 selector covers ${sel}`,
        LOGO_SELECTORS.includes(sel));
}
check("18 logo -> home on normal pages",
    ["LOBBY", "PROFILE", "SETTINGS", "AFFILIATE", "WALLET",
     "CHALLENGES", "SHOP", "VENUES"].every(
        (v) => logoNavDecision(v) === "home"));
check("18 logo inert on LOGIN/MATCH/SEARCHING",
    ["LOGIN", "MATCH", "SEARCHING"].every(
        (v) => logoNavDecision(v) === "inert"));
check("18 Home brand is Home door, not menu",
    homeView.includes('ariaLabel: "8BallX home"') &&
    homeView.includes('dataset: { go: "home" }') &&
    !homeView.includes('ariaLabel: "8BallX menu"'));
check("18 central handler installed in main3d",
    main3d.includes("installCentralNavigation(document") &&
    main3d.includes("getView: () => viewState.getCurrentView()"));
check("18 goHome closes popups/drawers/chat",
    main3d.includes("pageDrawer.close()") &&
    main3d.includes("chatDrawer.close()") &&
    lobbyView.includes("goHomeClean()") &&
    lobbyView.includes("this.protoPopups.closeAll()"));

// Fake DOM: delegated click + keyboard + enhance + chip.
function fakeEl(tag, cls) {
    const el = {
        tagName: tag.toUpperCase(), className: cls,
        dataset: {}, style: {}, attrs: {},
        classList: { add(c) {
            el.className = (el.className + " " + c).trim();
        } },
        setAttribute(k, v) { el.attrs[k] = v; },
        removeAttribute(k) { delete el.attrs[k]; },
        getAttribute(k) { return el.attrs[k] ?? null; },
        addEventListener() {},
        closest(sel) {
            return sel === LOGO_SELECTOR &&
                LOGO_SELECTORS.some((s) =>
                    s.startsWith(".") &&
                    cls.split(" ").includes(s.slice(1)))
                ? el : null;
        }
    };
    return el;
}
{
    const listeners = {};
    const doc = {
        addEventListener(t, fn) { listeners[t] = fn; },
        removeEventListener(t) { delete listeners[t]; },
        querySelectorAll: () => []
    };
    let view = "SETTINGS", homes = 0;
    const dispose = installCentralNavigation(doc, {
        getView: () => view, goHome: () => { homes += 1; }
    });
    let prevented = 0;
    const ev = (target) => ({
        target,
        preventDefault() { prevented += 1; },
        stopPropagation() {}
    });
    listeners.click(ev(fakeEl("span", "pbrand")));
    listeners.click(ev(fakeEl("button", "p3d-chud__brand")));
    listeners.click(ev(fakeEl("span", "p3d-chal__brand")));
    check("18 delegated logo clicks go Home (3 instances)",
        homes === 3 && prevented === 3, `homes=${homes}`);
    view = "LOGIN";
    listeners.click(ev(fakeEl("div", "p3d-login__wordmark")));
    view = "MATCH";
    listeners.click(ev(fakeEl("span", "pbrand")));
    view = "SEARCHING";
    listeners.click(ev(fakeEl("span", "pbrand")));
    check("18 inert views never navigate", homes === 3);
    listeners.click(ev(fakeEl("button", "bk")));
    check("18 back/modal buttons untouched", homes === 3);
    view = "PROFILE";
    const span = fakeEl("span", "pbrand");
    span.dataset.logoHome = "1";
    listeners.keydown({ key: "Enter", target: span,
        preventDefault() {} });
    check("18 keyboard Enter on span logo goes Home",
        homes === 4);
    dispose();
    check("18 dispose removes listeners",
        !listeners.click && !listeners.keydown);
}
{
    const span = fakeEl("span", "pbrand");
    span.attrs["aria-hidden"] = "true";
    const btn = fakeEl("button", "fh-brand");
    const doc = { querySelectorAll: () => [span, btn] };
    const n = enhanceLogoTargets(doc, "PROFILE");
    check("18 enhance: span becomes labelled button door",
        n === 2 && span.attrs.role === "button" &&
        span.attrs.tabindex === "0" &&
        span.attrs["aria-label"] === "8BallX home" &&
        !("aria-hidden" in span.attrs) &&
        span.className.includes("p3d-logo-home"));
    check("18 enhance: native button keeps semantics",
        !btn.attrs.role &&
        btn.attrs["aria-label"] === "8BallX home");
    check("18 enhance: inert view untouched",
        enhanceLogoTargets(doc, "LOGIN") === 0);
    check("18 enhance idempotent",
        enhanceLogoTargets(doc, "PROFILE") === 2);
}

// ---- 19: Play two-step rule ----
check("19 PLAY inside page -> home only",
    ["PROFILE", "SETTINGS", "AFFILIATE", "CHALLENGES",
     "WALLET", "VENUES"].every(
        (v) => playNavDecision(v, false) === "home"));
check("19 PLAY with popup over Home -> home only",
    playNavDecision("LOBBY", true) === "home");
check("19 PLAY on clean Home -> options",
    playNavDecision("LOBBY", false) === "options");
check("19 main3d routes play/home/special by decision",
    main3d.includes("playNavDecision(") &&
    main3d.includes('if (id === "home")') &&
    main3d.includes("lobbyView.openPlayOptions()") &&
    main3d.includes("goHomeCentral();"));
check("19 drawer PLAY/home land clean Home in lobby",
    lobbyView.includes('id === "home" || id === "play"') &&
    lobbyView.includes("home: () => this.goHomeClean()"));
check("19 Home dock PLAY still opens play-setup",
    homeView.includes('dataset: { go: "play-setup" }'));

// ---- 20: inventory + chip + drawer HOME ----
const views = Object.values(VIEW);
check("20 inventory covers every VIEW",
    views.every((v) => PAGE_EXIT_INVENTORY[v]),
    views.filter((v) => !PAGE_EXIT_INVENTORY[v]).join(","));
check("20 every view has an exit (back/dock/logo/chip)",
    views.every((v) => {
        const r = PAGE_EXIT_INVENTORY[v];
        return r.back || r.dock || r.logo || r.chip;
    }));
check("20 only Affiliate needs the chip",
    views.filter((v) => needsHomeChip(v))
        .join(",") === "AFFILIATE");
{
    let clicked = 0;
    const doc = {
        head: null, getElementById: () => null,
        createElement: () => fakeEl("button", "")
    };
    const chip = createHomeChip(doc, () => { clicked += 1; });
    check("20 chip hidden off Affiliate, shown on it",
        chip.show("PROFILE") === false &&
        chip.element.style.display === "none" &&
        chip.show("AFFILIATE") === true &&
        chip.element.style.display === "");
    check("20 chip labelled Back to Home",
        chip.element.attrs["aria-label"] ===
            "Back to Home" &&
        chip.element.className === "p3d-homechip");
}
check("20 chip wired in main3d view change",
    main3d.includes("createHomeChip(") &&
    main3d.includes("homeChip.show(name)"));
check("20 drawer has explicit HOME row",
    navDrawer.includes("p3d-navdrawer__home") &&
    navDrawer.includes('this.onNavigate("home")'));

// ---- guards: fullscreen / money / font untouched ----
check("guard central handler is click/key only (fullscreen)",
    !pageNav.includes('addEventListener("touch') &&
    pageNav.includes('doc.addEventListener("click"'));
check("guard lane A deposit wiring, money OFF honest",
    (main3d.match(/onDeposit: \(\) => openDepositFromLobby\(\)/g)
        || []).length >= 2 &&
    main3d.includes("moneyRailsHolder.hudView") &&
    main3d.includes(".setMoneyRails?.(result)"));
check("guard chip font straight 700, no 900",
    pageNav.includes(
        'font: 700 14px/1 "Barlow Condensed"') &&
    !/font:[^;]*900/.test(pageNav));

console.log(`\nStep446ETest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
