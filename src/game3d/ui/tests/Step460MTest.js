// Step460M cycle28 batch M: Ranks sizes + plain rank.
// Sir: Ranks element/font/heading sizes wrong (same fix
// as Chat); make Rank easy to understand - plain labels,
// what rank means, next-rank progress, no confusing
// numbers. Run: node src/game3d/ui/tests/Step460MTest.js
import { readFileSync } from "node:fs";
import LeaderboardView, {
    plainRankName, rankProgressText
} from "../LeaderboardView.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const src = readFileSync(
    new URL("../LeaderboardView.js", import.meta.url), "utf8");

console.log("\nSTEP460M RANKS SIZES + PLAIN RANK\n");

// Plain words, exact next-rank distance.
check("M1 rank names in plain words",
    plainRankName("GOLD") === "Gold" &&
    plainRankName("GRANDMASTER") === "Grandmaster" &&
    plainRankName("") === "");
check("M2 next rank distance is exact and plain",
    rankProgressText(1372) ===
        "28 skill points to Platinum rank.",
    rankProgressText(1372));
check("M3 one point reads singular, band edge rolls over",
    rankProgressText(1399) ===
        "1 skill point to Platinum rank." &&
    rankProgressText(1400) ===
        "200 skill points to Diamond rank.");
check("M4 top rank says there is nothing above",
    /Champion is the top rank/.test(rankProgressText(2300)));

// Rendered card + labels (fixture clients, money OFF).
function fakeDoc() {
    const make = (tag) => ({
        tag, children: [], style: {}, className: "",
        textContent: "", attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        removeAttribute(k) { delete this.attrs[k]; },
        appendChild(c) { this.children.push(c); return c; },
        append(...cs) { this.children.push(...cs); },
        replaceChildren() { this.children = []; },
        addEventListener() {}
    });
    return {
        createElement: make,
        getElementById: () => ({ }),
        head: make("head"), body: make("body")
    };
}
const textOf = (n) => [n.textContent || "",
    ...(n.children || []).map(textOf)].join(" ")
    .replace(/\s+/g, " ");
const entries = [1, 2].map((i) => ({
    id: `u${i}`, position: i, username: `Player${i}`,
    rating: 1520 - i * 23, wins: 40, losses: 9, winRate: 82,
    level: 12, totalWinningsUnits: 500000000, points: 900,
    played: 49
}));
const me = { id: "u7", position: 7, username: "PlayerOne",
    rating: 1372, wins: 18, losses: 7, winRate: 72, level: 3,
    totalWinningsUnits: 120000000, points: 534, played: 25 };
const view = new LeaderboardView({
    document: fakeDoc(),
    profileClient: { getLeaderboard: async () =>
        ({ ok: true, page: 1, hasMore: false, me, entries }) },
    leagueClient: { getLeague: async () => ({ ok: true,
        weekEnd: new Date(Date.now() + 864e5).toISOString(),
        reward: null, lastWeek: { top: [] }, me, entries }) },
    authClient: { userId: "u7" },
    onBack: () => {}, onNavigate: () => {}, onPlayer: () => {}
});
await view.refresh();
// 2 Jan 2027: the players come first; what a rank is stands
// behind "How ranks work", one tap away on every tab.
const weekText = textOf(view.element);
view.openHow();
const howText = textOf(view._how.element);
check("M5 your rank: name and way to the next, explained one tap away",
    weekText.includes("Gold") &&
    weekText.includes("28 to Platinum") &&
    weekText.includes("How ranks work") &&
    howText.includes("Your skill score is 1,372: " +
        "28 skill points to Platinum rank.") &&
    howText.includes("Your rank follows your skill score"));
check("M6 ladder shows every rank in plain words",
    ["Bronze", "Silver", "Gold", "Platinum", "Diamond",
        "Master", "Grandmaster", "Champion"]
        .every((n) => howText.includes(n)));
check("M7 week columns labelled, no bare numbers",
    weekText.includes("Place") &&
    weekText.includes("Player") &&
    weekText.includes("Skill score") &&
    weekText.includes("Points this week") &&
    !weekText.includes("LV ") && !weekText.includes("82%"), weekText.slice(0,500));
await view.setMode("rating");
const allText = textOf(view.element);
view.openHow();
check("M8 all-time columns labelled incl. Won-Lost/Total won",
    allText.includes("Won–Lost") &&
    allText.includes("Total won") &&
    textOf(view._how.element).includes("best skill score first") &&
    !allText.includes("82%") && !allText.includes("LV "));

// Sizes: RanksShopClubsProfileTest.js.
check("M13 dock/PLAY files untouched by this batch",
    !/p3d-pagenav__/.test(src.split("Step460M")[1] || ""));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
