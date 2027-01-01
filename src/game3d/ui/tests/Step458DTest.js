// Step458D cycle26 batch D regression pins (host checks
// removed with the AI host; reserved-username protection
// kept): leet official-looking usernames reserved,
// passportStamps founding-stamp validation, Human Model
// disclosed computer / no 100% claim, UID 8-digit capital
// hex, Knockout 4/8/16 vs 1v1 distinct, native push/pop.
// Run: node src/game3d/ui/tests/Step458DTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isReservedUsername }
    from "../../../../shared/chat/reservedUsernames.js";
import { passportStamps, loadFoundingInterest,
    FOUNDING_STORAGE_KEY } from "../MarketingViews.js";
import { normalizePublicUid, classifyUidQuery,
    displayUid, PUBLIC_UID_PATTERN }
    from "../../../../shared/identity/publicUid.js";
import { PRACTICE_CAPTION, PRACTICE_LEVELS,
    computerName, practiceTag }
    from "../../practice/practiceLevels.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// 1 leet lookalikes reserved, normal names untouched
check("1 leet official-looking usernames reserved",
    ["8Ball_H0st", "AIH0ST", "AI_H0ST", "AIH057",
     "8B4llHo5t", "8Ba11Host", "A1Host"].every(
        isReservedUsername));
check("2 normal names untouched by leet fold",
    ["Rafi_9", "HostKarim", "GhostBall", "Mina_Pots",
     "BallHost99", "Aisha_7", "Sakib_5"].every(
        (n) => !isReservedUsername(n)));

// 6 passport founding stamp validates on its own
check("6 garbage founding record earns no stamp",
    passportStamps({}, { country: "x" })
        .find((s) => s.id === "founding-interest")
        .earned === false &&
    passportStamps({}, { country: "Bangladesh123" })
        .find((s) => s.id === "founding-interest")
        .earned === false &&
    passportStamps({}, { country: "Bangladesh" })
        .find((s) => s.id === "founding-interest")
        .earned === true &&
    passportStamps({}, null).every((s) => !s.earned) &&
    loadFoundingInterest({ getItem: (k) =>
        k === FOUNDING_STORAGE_KEY
            ? JSON.stringify({ country: "x" }) : null })
        === null);
check("7 marketing honest money-OFF copy kept",
    (() => { const m = read(
        "src/game3d/ui/MarketingViews.js");
        return m.includes("does not hold a place in line") &&
            m.includes("None - not an investment") &&
            m.includes("Interest only") &&
            m.includes("width:min(1180px,100%)"); })());

// 8 Human Model disclosed computer, no 100% claim
check("8 Human Model disclosed, winTarget null",
    PRACTICE_CAPTION === "Practice vs the computer" &&
    computerName() === "COMPUTER" &&
    practiceTag("PRO") === "PRACTICE · Human Model" &&
    PRACTICE_LEVELS.map((l) => l.label).join(",") ===
        "Easy,Medium,Hard,Human Model" &&
    PRACTICE_LEVELS.at(-1).winTarget === null &&
    /computer, never a human opponent/.test(
        PRACTICE_LEVELS.at(-1).description) &&
    !/100%/.test(PRACTICE_LEVELS.map(
        (l) => l.description).join(" ")));

// 9 UID 8-digit capital hex everywhere it is derived
check("9 UID normalise/classify capital 8-hex",
    PUBLIC_UID_PATTERN.test(normalizePublicUid("a3f90c1b")) &&
    normalizePublicUid("A3F9 0C1B") === "A3F90C1B" &&
    normalizePublicUid(
        "a3f90c1b-1234-5678-9abc-def012345678") ===
        "A3F90C1B" &&
    classifyUidQuery("a3f9 0c1b")?.uid === "A3F90C1B" &&
    classifyUidQuery("a3f90c1b123456789abcdef012345678")
        ?.kind === "legacy" &&
    displayUid("garbage", "a3f90c1b") === "A3F9-0C1B" &&
    normalizePublicUid("zzzzzzzz") === null);

// 10 Knockout direct 4/8/16, 1v1 distinct (source guard;
//    live seg proof in step458D-qa/c probe)
check("10 knockout/1v1 distinct flows intact",
    (() => { const v = read("src/game3d/ui/venueSwipe.js");
        const l = read("src/game3d/ui/LobbyView.js");
        return v.includes(
            '[data-format-size="2"] .sg button:nth-child(n+2)') &&
            v.includes('"4 PLAYERS"') &&
            v.includes('"16 PLAYERS"') &&
            v.includes('"JOIN KNOCKOUT') &&
            l.includes("openKnockouts()") &&
            l.includes("cur > 2 ? cur : 4"); })());

// 11 native transitions vocabulary intact
check("11 push/pop reverse + pill continuity intact",
    (() => { const m = read("src/game3d/ui/motion.js");
        return m.includes("currentVisual") &&
            m.includes("cancelMotion") &&
            m.includes('case "forward"') &&
            m.includes('case "back"') &&
            m.includes("slideIndicator") &&
            m.includes("watchIndicator"); })());

console.log(`\nStep458D: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
