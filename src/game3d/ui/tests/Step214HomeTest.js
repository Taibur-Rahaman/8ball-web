// Step 214 Final Home (FinalHomeP/L): structure, honest
// data, standing rules. Run: node .../Step214HomeTest.js
import { readFileSync } from "node:fs";
import { buildProtoHome } from "../HomeView.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";
import { applyBranding, resetBranding }
    from "../branding.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const src = readFileSync(
    new URL("../HomeView.js", import.meta.url), "utf8");

const opened = [], went = [];
const home = buildProtoHome(makeDocument(), {
    icons: {},
    venues: [],
    actions: {
        open: (id) => opened.push(id),
        navigate: (id) => went.push(id),
        chat: () => went.push("chat")
    }
});
const text = allText(home.element);

check("A1 design sections present",
    ["fh-head", "fh-hero", "fh-modes", "fh-week",
        "fh-promo", "fh-live", "fh-friends", "fh-spin",
        "fh-chat", "fh-tabs"].every((c) =>
        findByClass(home.element, c).length > 0));
// Step480 cycle48 (2026-12-30) re-baseline: Step456D
// deliberately replaced the PRACTICE tile sub "Free vs CPU"
// with "vs the computer" (Sir caption ruling: "Practice vs
// the computer", never "CPU" jargon; Step456DTest pins the
// absence). Pin the new copy and keep the old copy out.
check("A2 exact design copy",
    ["8-BALL · 1v1", "PLAY 1v1", "ENTRY FROM",
        "PLAY NOW", "CHALLENGE", "Play a friend",
        "KNOCKOUTS", "4, 8 or 16 players", "PRACTICE",
        "vs the computer", "THIS WEEK", "LIVE NOW",
        "Matches you can watch", "FRIENDS", "LEAGUE",
        "DAILY SPIN", "WORLD CHAT", "SEASON PASS"]
        .every((l) => text.includes(l)) &&
    !text.includes("Free vs CPU"),
    "missing: " + ["8-BALL · 1v1", "PLAY 1v1", "ENTRY FROM",
        "PLAY NOW", "CHALLENGE", "Play a friend",
        "KNOCKOUTS", "4, 8 or 16 players", "PRACTICE",
        "vs the computer", "THIS WEEK", "LIVE NOW",
        "Matches you can watch", "FRIENDS", "LEAGUE",
        "DAILY SPIN", "WORLD CHAT", "SEASON PASS"]
        .filter((l) => !text.includes(l)).join(", "));
check("A3 no design sample figures at boot",
    !text.includes("12.40") && !text.includes("48 points") &&
    !text.includes("1,246") && !text.includes("38 here") &&
    !text.includes("Nadia_K") && !text.includes("Rafi_88"));
check("A4 coins hidden, DEPOSIT SOON shown",
    home.refs.coinsPillEl.className.includes("fh-hidden") &&
    home.refs.depositLabelEl.textContent ===
        "DEPOSIT SOON");
check("A5 tab bar order Ranks/Shop/PLAY/Clubs/Profile",
    allText(home.refs.dockEl)
        .indexOf("Ranks") <
        allText(home.refs.dockEl).indexOf("Shop") &&
    allText(home.refs.dockEl).indexOf("PLAY") <
        allText(home.refs.dockEl).indexOf("Clubs"));
check("A6 portrait+landscape geometry in CSS",
    src.includes("height:calc(var(--u)*23.6)") &&
    src.includes("grid-template-columns:calc(var(--u)*21)") &&
    src.includes("@media (orientation:landscape)") &&
    src.includes("#C6FF5A") && src.includes("#070A07"));

home.update({
    balanceText: "12.40",
    hero: { entryFromText: "1 USDT", tables: 16,
        feeText: "10%" },
    league: { position: 5, points: 48, rating: 1246,
        fraction: 0.87,
        caption: "7 more reach the top 3 and the " +
            "League Medal cue",
        resetText: "Resets in 2d 4h left" },
    collect: { state: "ready" },
    friends: { list: [
        { username: "Rafi_88", online: true },
        { username: "Nadia_K", online: true,
            inMatch: true, venue: "Tokyo Lantern Hall" },
        { username: "TanvirPool", online: false }
    ], incoming: 0 },
    live: [{ players: [{ username: "Nadia_K" },
        { username: "Shuvo_7" }],
        venue: "Tokyo Lantern Hall", watcherCount: 3 }],
    online: 38
});
const t2 = allText(home.element);
check("B1 real data renders design figures",
    home.refs.usdtEl.textContent === "12.40 USDT" &&
    home.refs.heroEntryEl.textContent === "1 USDT" &&
    home.refs.heroTablesEl.textContent
        .includes("16 tables") &&
    home.refs.leagueMedalEl.textContent === "#5" &&
    t2.includes("48 points") && t2.includes("1,246") &&
    t2.includes("2 online") && t2.includes("38 here now") &&
    t2.includes("Tokyo Lantern Hall"));
check("B2 friend actions challenge/watch/message",
    t2.includes("CHALLENGE") && t2.includes("WATCH") &&
    t2.includes("Available") && t2.includes("Offline"));
check("B3 spin ready only from server state",
    home.refs.collectLabelEl.textContent ===
        "1 free spin ready");
home.update({ collect: { state: "unknown" },
    friends: null, live: [], online: null });
check("B4 unknown clears to honest empty states",
    home.refs.collectLabelEl.textContent === "—" &&
    allText(home.element)
        .includes("No watchable matches right now.") &&
    home.refs.chatOnlineEl.textContent === "");

home.refs.heroEl.click();
home.refs.depositButton.click();
home.refs.ranksTab.click();
check("C1 wiring play-setup/deposit-soon/leaderboard",
    opened.join() === "play-setup,deposit-soon" &&
    went.join() === "leaderboard",
    `${opened} ${went}`);

// Branding adoption (214B follow-up): zero-upload home images
// are the shipped design defaults; an admin override payload
// swaps the rendered hero + logo in place, reset restores.
{
    const walk = (n, out = []) => {
        if (!n || typeof n !== "object") return out;
        out.push(n);
        for (const c of n.children || []) walk(c, out);
        return out;
    };
    const nodes = walk(home.element);
    const branded = nodes.filter((n) =>
        n.getAttribute && n.getAttribute("data-brand-slot"));
    const hero = branded.find((n) =>
        n.getAttribute("data-brand-slot") ===
            "hero-london-table");
    const logo = branded.find((n) =>
        n.getAttribute("data-brand-slot") === "logo");
    const logoText = nodes.find((n) => n.getAttribute &&
        n.getAttribute("data-brand-logo-text") !== null);
    check("D1 zero-upload: design defaults, wordmark shown",
        branded.length >= 10 && hero &&
        hero.getAttribute("src") ===
            "/assets/design/hero-london-table.webp" &&
        logo && logo.style.display === "none" &&
        logoText && logoText.style.display !== "none" &&
        branded.every((n) =>
            n.getAttribute("data-brand-slot") === "logo" ||
            (n.getAttribute("src") || "")
                .startsWith("/assets/design/")));
    const docStub = {
        documentElement: { style: { setProperty() {} } },
        querySelectorAll: (sel) => nodes.filter((n) =>
            n.getAttribute &&
            n.getAttribute(sel.slice(1, -1)) !== null)
    };
    applyBranding({ version: 9, colours: {}, slots: {
        logo: { url: "/api/branding/assets/logo?v=9" },
        "hero-london-table": {
            url: "/api/branding/assets/hero-london-table?v=9" }
    } }, docStub);
    check("D2 override swaps hero + logo, hides wordmark",
        hero.getAttribute("src") ===
            "/api/branding/assets/hero-london-table?v=9" &&
        logo.getAttribute("src") ===
            "/api/branding/assets/logo?v=9" &&
        logo.style.display === "" &&
        logoText.style.display === "none");
    resetBranding();
    applyBranding({ version: 10, colours: {}, slots: {} },
        docStub);
    check("D3 reset restores design default + wordmark",
        hero.getAttribute("src") ===
            "/assets/design/hero-london-table.webp" &&
        logo.style.display === "none" &&
        logoText.style.display === "");
    resetBranding();
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
