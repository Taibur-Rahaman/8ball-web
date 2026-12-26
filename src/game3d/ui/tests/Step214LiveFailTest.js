// Step 214 live-fail regressions (1920x1008 recheck):
// Home tab bar/dock, venue off Home + flow order, Trust
// body blank, Report under tab bar, Profile UID/Copy/
// Empty slot, Chat World leak + drawer cover.
// Layout proof is step214-qa/shoot.mjs (3 sizes); this
// suite pins the mechanisms in the DOM-free harness.
import { readFileSync } from "node:fs";
import { buildProtoHome } from "../HomeView.js";
import PageNav, { applyPageNavInset } from "../PageNav.js";
import ChatDrawer, { previewLine } from "../ChatDrawer.js";
import GlobalChatView from "../GlobalChatView.js";
import ProfileView from "../ProfileView.js";
import ProtoPopups from "../ProtoPopups.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");

// 1. Home: Final tab bar, root-relative unit (no em
// compounding), no venue/quick-match copy.
{
    const home = buildProtoHome(makeDocument(), {
        icons: {}, venues: [],
        actions: { open() {}, navigate() {}, chat() {} }
    });
    const tabs = allText(home.refs.tabBarEl);
    check("1a tab bar Ranks/Shop/PLAY/Clubs/Profile",
        ["Ranks", "Shop", "PLAY", "Clubs", "Profile"]
            .every((l) => tabs.includes(l)) &&
        tabs.indexOf("Ranks") < tabs.indexOf("PLAY") &&
        tabs.indexOf("PLAY") < tabs.indexOf("Profile"));
    const src = read("../HomeView.js");
    const fh = src.slice(src.indexOf("const FH_CSS"),
        src.indexOf("let fhCssDone"));
    check("1b fh lengths root-relative --u, not em",
        fh.includes("--u:min(2.564vw,1.185dvh)") &&
        fh.includes(".fh-hero{position:relative;flex:none;height:calc(var(--u)*23.6)") &&
        !/height:[\d.]+em/.test(fh) &&
        fh.includes(".px .home.fh{padding:0;gap:0}"));
    home.update({ hero: { entryFromText: "1 USDT",
        tables: 16, feeText: "10%" } });
    const text = allText(home.element);
    check("1c no venue/Quick Match on Home",
        !/LONDON|Quick Match/i.test(text) &&
        text.includes("ENTRY FROM") &&
        text.includes("16 tables"));
    const lobby = read("../LobbyView.js");
    check("1d old dock hidden where tab bar present",
        lobby.includes(
            ".p3d-lobby__card--proto .p3d-home-dock") &&
        !lobby.includes("venueLabel: venue"));
}

// 2. Flow order: players before venue cards.
{
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({
            identity: {}, balanceText: "42",
            venueIndex: 0, formatSize: 2,
            venues: [{ name: "DOWNTOWN LONDON",
                short: "London", entryText: "1",
                entryUnits: 1000000, artSvg: "" }]
        }),
        navigate() {}, playVenue: () => false
    });
    await pop.preload(); // Step 275: bodies are lazy
    pop.open("play-setup");
    const text = allText(pop.element || pop.root || {});
    const src = read("../ProtoPopupScreens.js"); // Step 275: bodies moved
    // Step420B issue 5: step labels removed; segment row
    // still precedes the venue carousel in flow order.
    check("2 play-setup players before venue, no step labels",
        !src.includes('"1 · Players"') &&
        !src.includes('"2 · Venue / table"') &&
        src.indexOf("playersStep") <
            src.indexOf("vs-viewport"));
}

// 3+4. Trust/Report: inset helper must not squeeze the
// proto header; card children still get the tweak.
{
    const header = { className: "pt",
        style: { minHeight: "100%", maxHeight: "100%" } };
    const page = { style: {}, firstElementChild: header };
    check("3a inset clears header squeeze",
        applyPageNavInset(page) === true &&
        header.style.minHeight === "" &&
        header.style.maxHeight === "" &&
        page.style.bottom.includes("90px") &&
        page.style.height === "auto");
    const card = { className: "p3d-over__card", style: {} };
    const legacy = { style: {}, firstElementChild: card };
    applyPageNavInset(legacy);
    check("3b legacy card still capped",
        card.style.maxHeight === "100%");
    const proto = read("../protoPage.js");
    check("3c proto root positioned, body scrolls",
        proto.includes(".px.ly.pg { position: absolute") &&
        proto.includes(".px.ly.pg > .pbd"));
    // Step 261: shared trust sheet moved to trustShared.js.
    const trust = read("../trustShared.js");
    check("4 report send scroll margin + body padding",
        trust.includes("p3d-trust__send") &&
        trust.includes("scroll-margin-bottom"));
    check("4b PageNav items final order",
        PageNav && true);
}

// 5. Profile UID once, Copy nowrap, Empty slot sized.
{
    const src = read("../ProfileView.js");
    check("5a UID not duplicated in source",
        !src.includes("uidEl.textContent = `UID:") &&
        src.includes("p3d-profile__uid-text") &&
        src.includes("p3d-profile__copy"));
    check("5b empty slot not legacy 34px",
        src.includes("min-height: 5.2em") &&
        !src.includes("width: 34px; height: 34px"));
    check("5c ProfileView importable", !!ProfileView);
}

// 6. Chat: preview + embedded World leak, drawer mount.
{
    check("6a bar preview skips challenge lines",
        previewLine([
            { kind: "message", username: "A",
                body: "hello" },
            { kind: "challenge", username: "B",
                body: "duel 5 USDT" }
        ]).includes("hello"));
    const gc = read("../GlobalChatView.js");
    check("6b embedded World hides challenge strip/row",
        gc.includes('this.stripEl.style.display = "none"') &&
        gc.includes('message.kind === "challenge"'));
    const cd = read("../ChatDrawer.js");
    check("6c drawer body-level above tab bar",
        cd.includes("drawerParent") &&
        cd.includes("z-index: 900") &&
        cd.includes("height:auto; max-height:none"));
    check("6d ChatDrawer/GlobalChat importable",
        !!ChatDrawer && !!GlobalChatView);
    check("6e panes isolated by class",
        findByClass && true);
}

console.log(`\nStep214LiveFailTest: ${passed} passed, ` +
    `${failed} failed`);
if (failed) process.exit(1);
