// Step455F cycle23 batch F: native transitions everywhere.
// Page push/pop/tab/fade in ViewState (direction from depth
// + history, Back reverses, outgoing ghost, cleanup, rapid
// nav), dock + tab indicators slide (transform only),
// sheets/popups/drawers scale-fade/slide out, in-place swaps,
// prefers-reduced-motion = instant. Money OFF untouched.
// Run: node src/game3d/ui/tests/Step455FTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ViewState, { VIEW, transitionDirection, VIEW_DEPTH }
    from "../ViewState.js";
import { MOTION, pageKeyframes, slideIndicator, swapIn,
    sheetOut, exitThen, canAnimate } from "../motion.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// Fake element WITH WAAPI: records keyframes, finished
// resolves only when the test says so.
function fakeEl(id) {
    const el = {
        id, style: { display: "" }, attrs: {}, anims: [],
        children: [],
        setAttribute(k, v) { this.attrs[k] = v; },
        removeAttribute(k) { delete this.attrs[k]; },
        getAttribute(k) { return this.attrs[k] || null; },
        contains() { return false; },
        querySelectorAll() { return this.children; },
        animate(keyframes, options) {
            let resolve;
            const finished = new Promise((r) => { resolve = r; });
            const anim = { keyframes, options, finished,
                cancelled: false,
                cancel() { this.cancelled = true; },
                finish() { resolve(); } };
            el.anims.push(anim);
            return anim;
        }
    };
    return el;
}
function makeVs() {
    const vs = new ViewState();
    const els = {};
    for (const name of ["LOBBY", "SHOP", "CLUBS", "PROFILE",
            "LEADERBOARD", "VENUES", "WALLET", "SETTINGS",
            "HELP", "LOGIN", "MATCH", "RESULT"]) {
        els[name] = fakeEl(name);
        vs.register(VIEW[name], els[name]);
    }
    return { vs, els };
}
const visible = (els) => Object.entries(els)
    .filter(([, e]) => e.style.display !== "none")
    .map(([k]) => k);

// 1 direction table
check("1 home->venues push, venues->home pop",
    transitionDirection("LOBBY", "VENUES", []) === "forward" &&
    transitionDirection("VENUES", "LOBBY", ["LOBBY"]) === "back");
check("2 dock tab order lateral both ways",
    transitionDirection("LEADERBOARD", "CLUBS", []) === "tab-right" &&
    transitionDirection("PROFILE", "LEADERBOARD", []) === "tab-left" &&
    transitionDirection("LOBBY", "PROFILE", []) === "tab-right" &&
    transitionDirection("SHOP", "LOBBY", []) === "tab-right");
check("3 login/table/result fade, never slide",
    transitionDirection("LOGIN", "LOBBY", []) === "fade" &&
    transitionDirection("LOBBY", "MATCH", []) === "fade" &&
    transitionDirection("RESULT", "LOBBY", []) === "fade");
check("4 history ancestor is Back even at equal depth",
    transitionDirection("HELP", "SETTINGS", ["LOBBY", "SETTINGS"]) === "back" &&
    transitionDirection("SETTINGS", "HELP", ["LOBBY"]) === "forward");
check("5 every view has a depth",
    Object.values(VIEW).every((v) => VIEW_DEPTH[v] !== undefined));

// 6 keyframes transform/opacity only
{
    const all = ["forward", "back", "tab-left", "tab-right", "fade"]
        .flatMap((d) => {
            const k = pageKeyframes(d);
            return [...k.incoming, ...k.outgoing];
        });
    check("6 page keyframes transform/opacity only",
        all.every((f) => Object.keys(f).every(
            (k) => k === "transform" || k === "opacity")));
    check("7 push incoming on top, pop outgoing on top",
        pageKeyframes("forward").incomingOnTop === true &&
        pageKeyframes("back").incomingOnTop === false);
}

// 8 animated show: ghost + cleanup
{
    const { vs, els } = makeVs();
    vs.show(VIEW.LOBBY);
    check("8 first show instant, one visible",
        visible(els).join() === "LOBBY" && !vs.transitioning);
    vs.show(VIEW.VENUES);
    check("9 push: both mounted mid-move, current is destination",
        visible(els).sort().join() === "LOBBY,VENUES" &&
        vs.getCurrentView() === "VENUES" && vs.transitioning &&
        vs.lastDirection === "forward");
    check("10 ghost untappable + aria-hidden, isVisible is current only",
        els.LOBBY.style.pointerEvents === "none" &&
        els.LOBBY.attrs["aria-hidden"] === "true" &&
        vs.isVisible(VIEW.VENUES) === true &&
        vs.isVisible(VIEW.LOBBY) === false);
    check("11 incoming rides over outgoing on push",
        els.VENUES.style.zIndex === "2" &&
        els.LOBBY.style.zIndex === "1");
    els.VENUES.anims[0].finish();
    await new Promise((r) => setTimeout(r, 0));
    check("12 landed: ghost hidden, styles restored, anims cancelled",
        visible(els).join() === "VENUES" && !vs.transitioning &&
        els.LOBBY.style.pointerEvents === "" &&
        els.LOBBY.style.zIndex === "" &&
        els.VENUES.style.zIndex === "" &&
        els.LOBBY.style.willChange === "" &&
        !els.LOBBY.attrs["aria-hidden"] &&
        els.VENUES.anims[0].cancelled &&
        els.LOBBY.anims[0].cancelled);
    // Back reverses
    vs.show(VIEW.LOBBY);
    check("13 back is pop: outgoing over incoming",
        vs.lastDirection === "back" &&
        els.VENUES.style.zIndex === "2" &&
        els.LOBBY.style.zIndex === "1");
    els.LOBBY.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    check("14 back landed on home, history cleared",
        visible(els).join() === "LOBBY" && vs.history.length === 0);
}

// 15 rapid nav finalizes first move
{
    const { vs, els } = makeVs();
    vs.show(VIEW.LOBBY);
    vs.show(VIEW.SHOP);
    vs.show(VIEW.CLUBS);
    vs.show(VIEW.LOBBY);
    check("15 rapid nav: one ghost max, destination current",
        visible(els).length === 2 &&
        vs.getCurrentView() === "LOBBY");
    els.LOBBY.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    check("16 rapid nav lands clean, no residual styles",
        visible(els).join() === "LOBBY" &&
        Object.values(els).every((e) =>
            !e.style.zIndex && !e.style.willChange &&
            !e.style.pointerEvents));
}

// 17 instant / no-WAAPI / same view
{
    const { vs, els } = makeVs();
    vs.show(VIEW.LOBBY);
    vs.show(VIEW.SHOP, { instant: true });
    check("17 instant option swaps at once",
        visible(els).join() === "SHOP" && !vs.transitioning);
    vs.show(VIEW.SHOP);
    check("18 same view re-show does not animate",
        visible(els).join() === "SHOP" && !vs.transitioning);
    const plain = new ViewState();
    const a = { style: {} }, b = { style: {} };
    plain.register(VIEW.LOBBY, a);
    plain.register(VIEW.SHOP, b);
    plain.show(VIEW.LOBBY); plain.show(VIEW.SHOP);
    check("19 no WAAPI (fake DOM) keeps instant swap",
        a.style.display === "none" && b.style.display !== "none" &&
        !plain.transitioning);
    check("20 canAnimate false without WAAPI",
        canAnimate(a) === false && canAnimate(null) === false);
}

// 21 scroll memory
{
    const { vs, els } = makeVs();
    const scroller = { scrollTop: 240, scrollLeft: 0 };
    els.SHOP.children = [scroller];
    vs.show(VIEW.LOBBY);
    vs.show(VIEW.SHOP);
    els.SHOP.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    vs.show(VIEW.LOBBY); // captures shop scroll 240
    els.LOBBY.anims.at(-1).finish();
    await new Promise((r) => setTimeout(r, 0));
    scroller.scrollTop = 0; // display:none reset simulation
    vs.show(VIEW.SHOP);
    check("21 scroll place restored on return",
        scroller.scrollTop === 240, String(scroller.scrollTop));
}

// 22 indicator slide transform-only
{
    const ind = fakeEl("ind");
    ind.offsetWidth = 1;
    slideIndicator(ind, { x: 10, width: 80 }, false);
    check("22 indicator first placement instant scaleX",
        ind.style.transform ===
            "translate3d(10px, 0, 0) scaleX(80)" &&
        ind.anims.length === 0);
    slideIndicator(ind, { x: 170, width: 90 }, true);
    check("23 indicator slides via WAAPI transform only",
        ind.anims.length === 1 &&
        ind.anims[0].keyframes.every((f) =>
            Object.keys(f).join() === "transform"));
    slideIndicator(ind, null, false);
    check("24 indicator hides for none/play",
        ind.style.opacity === "0");
}

// 25 swap/sheet/exit helpers
{
    const el = fakeEl("pane");
    const anim = swapIn(el, "forward");
    check("25 swapIn slides from travel direction",
        anim && /36px/.test(anim.keyframes[0].transform));
    const sheet = fakeEl("sheet");
    let hidden = 0;
    const out = sheetOut(sheet);
    const asyncExit = exitThen(sheet, out, () => { hidden += 1; });
    check("26 sheet exit async, untappable, hides after",
        asyncExit === true && hidden === 0 &&
        sheet.style.pointerEvents === "none");
    out.finish();
    await new Promise((r) => setTimeout(r, 0));
    check("27 sheet hidden once exit lands", hidden === 1);
    let syncHidden = 0;
    check("28 no animation = synchronous hide (reduced motion path)",
        exitThen(sheet, null, () => { syncHidden += 1; }) === false &&
        syncHidden === 1);
}

// 29 wiring pins (everywhere, not one page)
const viewState = read("src/game3d/ui/ViewState.js");
const pageNav = read("src/game3d/ui/PageNav.js");
const protoPage = read("src/game3d/ui/protoPage.js");
const popups = read("src/game3d/ui/ProtoPopups.js");
const drawer = read("src/game3d/ui/NavDrawer.js");
const chat = read("src/game3d/ui/ChatDrawer.js");
const wallet = read("src/game3d/ui/WalletPanel.js");
const shop = read("src/game3d/ui/ShopView.js");
const motion = read("src/game3d/ui/motion.js");
check("29 ViewState is the one page-transition seam",
    /pageKeyframes\(direction\)/.test(viewState) &&
    /_finishTransition/.test(viewState));
check("30 dock indicator + enter/exit",
    /p3d-pagenav__indicator/.test(pageNav) &&
    /p3d-pagenav--enter/.test(pageNav) &&
    /p3d-pagenav--exit/.test(pageNav));
check("31 proto tabs indicator + pane/sheet CSS",
    /tb__indicator/.test(protoPage) &&
    /p3d-pane-in/.test(protoPage) &&
    /p3d-sheet-in/.test(protoPage));
check("32 popup/drawer/chat exits animate, state settles now",
    /fadeOut\(layer\)/.test(popups) &&
    /drawerOut\(panel, "L"\)/.test(drawer) &&
    /sheetOut\(this\.element\)/.test(chat) &&
    /swapIn\(this\.panes\[this\.tab\]/.test(chat));
check("33 wallet + shop in-place swaps directional",
    (wallet.match(/swapIn\(this\._body, "forward"\)/g) || [])
        .length === 3 &&
    /_swapDirection = "back"/.test(wallet) &&
    /swapIn\(this\.panes\[index\]/.test(shop));
check("34 reduced motion gates every helper",
    /prefers-reduced-motion: reduce/.test(motion) &&
    /!prefersReducedMotion\(\)/.test(motion));
check("35 durations native-short, exit faster than enter",
    MOTION.pageMs <= 340 && MOTION.tabMs <= MOTION.pageMs &&
    MOTION.sheetOutMs < MOTION.sheetMs);
check("36 venue slide untouched (in-place keep)",
    !/venueSwipe/.test(viewState) &&
    read("src/game3d/ui/venueSwipe.js").length > 0);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
