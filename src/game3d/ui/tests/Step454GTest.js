// Step454G cycle22 batch G: Own Your Table founding-table
// interest (100 planned per country, interest only, no
// payment, no investment/income/earnings claim, saved on
// device only) + Player Passport stamps from real profile
// data only (honest empty, no fake stamps). Money OFF.
// Run: node src/game3d/ui/tests/Step454GTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    FOUNDING_CAP_PER_COUNTRY, passportStamps,
    validateFoundingInterest, loadFoundingInterest,
    saveFoundingInterest, clearFoundingInterest
} from "../MarketingViews.js";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const mkt = read("src/game3d/ui/MarketingViews.js");
const main = read("src/game3d/main3d.js");

check("1 cap is 100 per country, stated as planned",
    FOUNDING_CAP_PER_COUNTRY === 100 &&
    /100 founding/.test(mkt) === false &&
    /FOUNDING_CAP_PER_COUNTRY\} founding tables/.test(mkt) &&
    /does not hold a place in line/.test(mkt)); // Step457D
check("2 no earnings/income/investment promise in copy",
    /not an investment/.test(mkt) &&
    /no ownership, no income/.test(mkt) &&
    !/guaranteed (income|earnings|return|profit)/i.test(mkt) &&
    !/earn (money|income|from your table)/i.test(mkt) &&
    !/spots left: \d|only \d+ (spots|left)/i.test(mkt));
check("3 interest only, no payment, device-only honesty",
    /Interest only/.test(mkt) &&
    /None - no card, no deposit/.test(mkt) &&
    /Saved on this device only/.test(mkt) &&
    /does not guarantee a spot/.test(mkt) &&
    !/type = "password"|card number|pay now/i.test(mkt));
check("4 validation: country + agree required, name capped",
    validateFoundingInterest({ country: "Bangladesh",
        agree: true }).ok === true &&
    validateFoundingInterest({ country: "",
        agree: true }).field === "country" &&
    validateFoundingInterest({ country: "Bangladesh" })
        .field === "agree" &&
    validateFoundingInterest({ country: "Bangladesh",
        displayName: "x".repeat(31), agree: true })
        .field === "displayName" &&
    validateFoundingInterest({ country: "BD123",
        agree: true }).ok === false);
const mem = new Map();
const store = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k)
};
check("5 save/load/clear round-trip, junk reads as null",
    saveFoundingInterest({ country: "Bangladesh",
        displayName: "PlayerOne", savedAt: "2026-12-28" },
        store) === true &&
    loadFoundingInterest(store).country === "Bangladesh" &&
    (mem.set([...mem.keys()][0], "{junk"),
        loadFoundingInterest(store) === null) &&
    clearFoundingInterest(store) === true &&
    loadFoundingInterest(store) === null);
check("6 new player: zero stamps earned, honest empty",
    passportStamps({ matchesPlayed: 0, wins: 0,
        bestStreak: 0, level: 1 }, null)
        .every((s) => !s.earned) &&
    passportStamps(null, null).every((s) => !s.earned) &&
    /No stamps yet/.test(mkt));
const stamps = passportStamps({ matchesPlayed: 12, wins: 5,
    bestStreak: 3, level: 6 }, { country: "Bangladesh" });
check("7 stamps follow the real record exactly",
    stamps.filter((s) => s.earned).map((s) => s.id).join(",") ===
        "first-match,first-win,ten-matches,streak-3," +
        "level-5,founding-interest" &&
    stamps.find((s) => s.id === "fifty-matches").detail ===
        "12 / 50 played");
check("8 views registered + routed, no orphan",
    /FOUNDING_TABLE: "FOUNDING_TABLE"/.test(
        read("src/game3d/ui/ViewState.js")) &&
    /PLAYER_PASSPORT: "PLAYER_PASSPORT"/.test(
        read("src/game3d/ui/ViewState.js")) &&
    /register\(\s+VIEW\.FOUNDING_TABLE/.test(main) &&
    /register\(\s+VIEW\.PLAYER_PASSPORT/.test(main) &&
    /id === "founding-table"/.test(main) &&
    /id === "player-passport"/.test(main));
check("9 reachable: drawer + profile tiles + cross-links",
    /id: "founding-table", label: "OWN YOUR TABLE"/.test(
        read("src/game3d/ui/HomeShell.js")) &&
    /id: "player-passport", label: "PLAYER PASSPORT"/.test(
        read("src/game3d/ui/HomeShell.js")) &&
    /\["player-passport", "book-user", "Passport"/.test(
        read("src/game3d/ui/ProfileView.js")) &&
    /\["founding-table", "table-2", "Own your table"/.test(
        read("src/game3d/ui/ProfileView.js")) &&
    /_crossLink\("player-passport"/.test(mkt) &&
    /_crossLink\("founding-table"/.test(mkt));
check("10 dock + exit inventory + back/Escape",
    /\[VIEW\.FOUNDING_TABLE\]: "none"/.test(main) &&
    /\[VIEW\.PLAYER_PASSPORT\]: "none"/.test(main) &&
    /FOUNDING_TABLE:\s+\{ back: true, dock: true/.test(
        read("src/game3d/ui/PageNav.js")) &&
    /event\.key !== "Escape"/.test(mkt) &&
    /aria-label", "Back"/.test(mkt));
check("11 font rule: italic condensed title, straight body",
    /italic 800 28px\/1 "Barlow Condensed"/.test(mkt) &&
    /p3d-mkt__title/.test(
        read("src/game3d/ui/arenaTypography.js")) &&
    !/font-weight:900|800 38px/.test(mkt));
check("12 money OFF guards kept, no MODEL word",
    /Deposits are OFF/.test(read("public/terms.html")) &&
    !/\bMODEL\b/.test(mkt) &&
    /Money play is off in this beta/.test(mkt));

console.log(`Step454G: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
