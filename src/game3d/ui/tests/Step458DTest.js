// Step458D cycle26 batch D regression pins.
// Self-found defects fixed + pinned:
// 1 leet host lookalikes (8Ball_H0st / AIH057) registrable.
// 2 "8ball host" address alone earned the rules intent;
//   "are you human?" / "who are you" earned silence.
// 3 passportStamps lit founding stamp for garbage country
//   when called directly (caller validation was the only
//   guard on the exported honesty boundary).
// Plus standing regression guards: Human Model disclosed
// computer / no 100% claim, one AI HOST identity, UID
// 8-digit capital hex, Knockout 4/8/16 vs 1v1 distinct,
// native push/pop + dock pill vocabulary.
// Run: node src/game3d/ui/tests/Step458DTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isReservedAiHostUsername, AI_HOST_NAME,
    AI_HOST_BADGE, isAiHostMessage }
    from "../../../../shared/chat/aiHost.js";
import { matchAiHostIntent }
    from "../../../../server/services/AiHostService.js";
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
check("1 leet host lookalikes reserved",
    ["8Ball_H0st", "AIH0ST", "AI_H0ST", "AIH057",
     "8B4llHo5t", "8Ba11Host", "A1Host"].every(
        isReservedAiHostUsername));
check("2 normal names untouched by leet fold",
    ["Rafi_9", "HostKarim", "GhostBall", "Mina_Pots",
     "BallHost99", "Aisha_7", "Sakib_5"].every(
        (n) => !isReservedAiHostUsername(n)));

// 3 address tokens do not pick the intent; who-questions
//    are answered; chatter still silent
check("3 host address alone -> help, not rules",
    matchAiHostIntent("8ball host")?.id === "help" &&
    matchAiHostIntent("@host")?.id === "help" &&
    matchAiHostIntent("ai host")?.id === "help" &&
    matchAiHostIntent("@host how do I practice?")?.id ===
        "practice" &&
    matchAiHostIntent("what is 8 ball?")?.id === "rules");
check("4 are-you-human answered, chatter silent",
    matchAiHostIntent("are you human?")?.id === "who" &&
    matchAiHostIntent("who are you")?.id === "who" &&
    matchAiHostIntent("what level are you bro") === null &&
    matchAiHostIntent("host the tournament tonight?") ===
        null &&
    matchAiHostIntent("what a great practice game") ===
        null);

// 5 one host identity, badge only on system host rows
check("5 single AI HOST identity, badge gated",
    AI_HOST_NAME === "8Ball Host" &&
    AI_HOST_BADGE === "AI HOST" &&
    isAiHostMessage({ kind: "system",
        username: "8Ball Host" }) &&
    !isAiHostMessage({ kind: "message",
        username: "8Ball Host" }) &&
    !isAiHostMessage({ kind: "system",
        username: "Karim" }));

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
    displayUid("garbage", "a3f90c1b") === "A3F90C1B" &&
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
