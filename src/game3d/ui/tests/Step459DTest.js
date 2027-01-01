// Step459D cycle27 batch D regression pins.
// Self-found defects fixed + pinned:
// 1 Côte d’Ivoire (curly apostrophe, autocorrect form)
//   rejected by the founding country check.
// 2 Table name accepted control / bidi-override chars
//   that can spoof the saved-card honest copy.
// 3 saveFoundingInterest stored any record: garbage
//   country returned true yet loaded back null.
// 4 Grouped legacy UID ("a3f9 0c1b 1234 ...") rejected
//   while grouped 8-digit and bare 32-hex were accepted.
// Plus standing guards: Knockout 4/8/16 no-2 distinct
// from 1v1, marketing honest copy, UID 8 capital hex,
// passport stamps real-record only.
// Run: node src/game3d/ui/tests/Step459DTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { passportStamps, validateFoundingInterest,
    saveFoundingInterest, loadFoundingInterest }
    from "../MarketingViews.js";
import { normalizePublicUid, classifyUidQuery,
    displayUid, PUBLIC_UID_PATTERN }
    from "../../../../shared/identity/publicUid.js";
import { venueFlow, venueFlowModes, venueFlowLabel }
    from "../ProtoVenuesLazy.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const mem = () => { const m = {}; return {
    getItem: (k) => m[k] ?? null,
    setItem: (k, v) => { m[k] = v; },
    removeItem: (k) => { delete m[k]; } }; };

// 1 curly-apostrophe country accepted, junk still refused
check("1 curly apostrophe country ok",
    validateFoundingInterest(
        { country: "Côte d’Ivoire", agree: true }).ok &&
    validateFoundingInterest(
        { country: "Côte d'Ivoire", agree: true }).ok &&
    !validateFoundingInterest(
        { country: "Bangladesh\u202Eevil", agree: true }).ok &&
    !validateFoundingInterest(
        { country: "..", agree: true }).ok);

// 2 bidi/control table name refused, plain name ok
check("2 bidi/control table name refused",
    !validateFoundingInterest({ country: "Bangladesh",
        displayName: "a\u202Eb", agree: true }).ok &&
    !validateFoundingInterest({ country: "Bangladesh",
        displayName: "a\u0007b", agree: true }).ok &&
    validateFoundingInterest({ country: "Bangladesh",
        displayName: "Rafi's Table", agree: true }).ok);

// 3 save validates + normalises; garbage never stored
check("3 save boundary validates",
    (() => { const s = mem();
        return saveFoundingInterest({ country: "x" }, s) ===
                false &&
            loadFoundingInterest(s) === null &&
            saveFoundingInterest(
                { country: "  United   States ",
                  displayName: "  Rafi  ",
                  savedAt: "2026-12-28" }, s) === true &&
            loadFoundingInterest(s).country ===
                "United States" &&
            loadFoundingInterest(s).displayName === "Rafi" &&
            saveFoundingInterest(null, s) === false &&
            loadFoundingInterest(s).country ===
                "United States"; })());

// 4 grouped legacy UID = same identity everywhere
check("4 grouped legacy UID accepted",
    normalizePublicUid(
        "a3f9 0c1b 1234 5678 9abc def0 1234 5678") ===
        "A3F90C1B" &&
    classifyUidQuery(
        "a3f9 0c1b 1234 5678 9abc def0 1234 5678")
        ?.uuid ===
        "a3f90c1b-1234-5678-9abc-def012345678" &&
    classifyUidQuery("a3f9 0c1b")?.kind === "public");

// 5 UID shape standing guard
check("5 UID 8 capital hex in place",
    PUBLIC_UID_PATTERN.test(normalizePublicUid(displayUid("a3f90c1b"))) &&
    displayUid("a3f9 0c1b") === "A3F9-0C1B" &&
    normalizePublicUid("zzzzzzzz") === null &&
    normalizePublicUid("a3f90c1") === null);

// 6 Knockout distinct: 4/8/16 only, 1v1 only size 2
check("6 knockout 4/8/16 distinct from 1v1",
    venueFlow(2) === "1v1" &&
    [4, 8, 16].every((s) => venueFlow(s) === "knockout") &&
    venueFlowModes(2).map((m) => m.size).join() === "2" &&
    venueFlowModes(8).map((m) => m.size).join() ===
        "4,8,16" &&
    venueFlowLabel(16) === "16 PLAYERS" &&
    venueFlowLabel(2).includes("1v1"));

// 7 Knockout direct entry guard (live proof in qa b/d)
check("7 knockout direct Choose entry intact",
    (() => { const l = read("src/game3d/ui/LobbyView.js");
        const v = read("src/game3d/ui/venueSwipe.js");
        return l.includes("openKnockouts()") &&
            l.includes("cur > 2 ? cur : 4") &&
            v.includes('"4 PLAYERS"') &&
            v.includes('"8 PLAYERS"') &&
            v.includes('"16 PLAYERS"') &&
            v.includes('"JOIN KNOCKOUT'); })());

// 8 passport stamps: new player 0, real record only
check("8 passport honest stamps",
    passportStamps({}, null).every((s) => !s.earned) &&
    passportStamps({ matchesPlayed: 1, wins: 1,
        bestStreak: 1, level: 1 }, null)
        .filter((s) => s.earned).length === 2 &&
    !passportStamps({}, { country: "x" })
        .find((s) => s.id === "founding-interest").earned);

// 9 marketing honest copy intact, money OFF wording
check("9 marketing honest copy intact",
    (() => { const m = read(
            "src/game3d/ui/MarketingViews.js");
        return m.includes("no guaranteed spot") &&
            m.includes("Saved on this device only") &&
            m.includes("FOUNDING_CAP_PER_COUNTRY = 100") &&
            m.includes("Nothing here is") &&
            !/spots left: \d|guaranteed income|earn from your table/i
                .test(m); })());

console.log(`\nStep459D: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
