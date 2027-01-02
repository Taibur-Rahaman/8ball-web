// Step460D cycle28 batch D regression pins.
// Self-found defects fixed + pinned:
// 1 Add-by-UID search inputs maxlength=36 truncated a
//   grouped legacy UID paste (39 chars, Step459D form)
//   and any "UID: ...." paste before classify saw it.
// 2 UID paste artefacts rejected: the app's own shown
//   form "UID A3F90C1B" / "UID: A3F90C1B", zero-width
//   chars and fullwidth hex from another keyboard.
// 3 Founding country in decomposed Unicode (NFD, e.g.
//   "São Tomé" pasted from macOS/iOS) rejected while the
//   precomposed form passed; garbage punctuation
//   countries ("A.", "Bangladesh-") earned the stamp.
// 4 Table name accepted invisible format chars
//   (zero-width / word joiner / soft hyphen / BOM) -
//   same spoof class as Step459D bidi overrides.
// Plus standing guards: Knockout 4/8/16 no-2 distinct
// from 1v1, marketing honest copy, UID 8 capital hex.
// Run: node src/game3d/ui/tests/Step460DTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { passportStamps, validateFoundingInterest }
    from "../MarketingViews.js";
import { normalizePublicUid, classifyUidQuery,
    displayUid, uppercaseUidTyping, PUBLIC_UID_PATTERN }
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
const v = (country, displayName = "") =>
    validateFoundingInterest({ country, displayName, agree: true });

// 1 search inputs fit grouped legacy + UID: prefix pastes
check("1 search maxlength fits grouped legacy UID",
    (() => {
        const grouped =
            "a3f9 0c1b 1234 5678 9abc def0 1234 5678";
        const friends = read("src/game3d/ui/FriendsView.js");
        const popups = read("src/game3d/ui/ProtoPopupScreens.js") +
            read("src/game3d/ui/NewChallengePage.js");
        return grouped.length === 39 &&
            ("UID: " + grouped).length <= 48 &&
            friends.includes('"maxlength", "48"') &&
            (popups.match(/maxlength: "48"/g) || []).length === 2 &&
            !/maxlength.?:? ?"36"/.test(friends + popups);
    })());

// 2 UID paste artefacts resolve to the same identity
check("2 UID prefix/zero-width/fullwidth paste ok",
    classifyUidQuery("UID A3F90C1B")?.uid === "A3F90C1B" &&
    classifyUidQuery("UID: a3f9 0c1b")?.uid === "A3F90C1B" &&
    classifyUidQuery("uid#a3f90c1b")?.uid === "A3F90C1B" &&
    normalizePublicUid("A3F9\u200B0C1B") === "A3F90C1B" &&
    normalizePublicUid("Ａ３Ｆ９０Ｃ１Ｂ") === "A3F90C1B" &&
    classifyUidQuery(
        "UID: a3f9 0c1b 1234 5678 9abc def0 1234 5678")
        ?.uuid === "a3f90c1b-1234-5678-9abc-def012345678" &&
    uppercaseUidTyping("UID a3f90c1b") === "UID A3F90C1B" &&
    classifyUidQuery("rakib_99") === null &&
    classifyUidQuery("UID rakib") === null);

// 3 decomposed country ok + stored NFC; garbage refused
check("3 NFD country ok, punctuation garbage refused",
    v("Sa\u0303o Tome\u0301").ok &&
    v("Sa\u0303o Tome\u0301").country === "São Tomé" &&
    v("U.S.A.").ok && v("St. Lucia").ok &&
    v("Timor-Leste").ok && v("Côte d’Ivoire").ok &&
    !v("A.").ok && !v("Bangladesh-").ok &&
    !v("Bangladesh..").ok && !v("Bangladesh'").ok &&
    !passportStamps({}, { country: "A." })
        .find((s) => s.id === "founding-interest").earned);

// 4 invisible format chars in table name refused
check("4 invisible table-name chars refused",
    !v("Bangladesh", "Rafi\u200BTable").ok &&
    !v("Bangladesh", "a\u2060b").ok &&
    !v("Bangladesh", "a\u00ADb").ok &&
    // BOM is whitespace-collapsed away, never stored.
    v("Bangladesh", "a\uFEFFb").displayName === "a b" &&
    !v("Bangladesh", "a\u200Eb").ok &&
    v("Bangladesh", "Rafi's Table").ok);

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
    venueFlowModes(8).map((m) => m.size).join() === "4,8,16" &&
    venueFlowLabel(16) === "16 PLAYERS" &&
    venueFlowLabel(2).includes("1v1"));

// 7 Knockout direct entry guard (live proof in qa b)
check("7 knockout direct Choose entry intact",
    (() => { const l = read("src/game3d/ui/LobbyView.js");
        const s = read("src/game3d/ui/venueSwipe.js");
        return l.includes("openKnockouts()") &&
            l.includes("cur > 2 ? cur : 4") &&
            s.includes('"4 PLAYERS"') &&
            s.includes('"8 PLAYERS"') &&
            s.includes('"16 PLAYERS"') &&
            s.includes('"JOIN KNOCKOUT'); })());

// 8 passport honest stamps + marketing honest copy
check("8 passport/marketing honest, money OFF",
    passportStamps({}, null).every((s) => !s.earned) &&
    (() => { const m = read("src/game3d/ui/MarketingViews.js");
        return m.includes("no guaranteed spot") &&
            m.includes("Saved on this device only") &&
            m.includes("FOUNDING_CAP_PER_COUNTRY = 100") &&
            !/spots left: \d|guaranteed income|earn from your table/i
                .test(m); })());

// 9 PC wide venues: money row gap + eager art on wide
check("9 wide venues money gap + eager art",
    (() => { const p = read("src/game3d/ui/ProtoVenuesLazy.js");
        return p.includes(".p3d-vcard__money { column-gap:.5em;") &&
            p.includes("column-gap:4px") &&
            p.includes(".p3d-vcard__money > span { flex:0 0 auto; }") &&
            p.includes('matchMedia?.("(min-width:1000px)")'); })());

// 10 PC wide choose: card grows, block centres (no void)
check("10 wide choose card clamp + centred",
    (() => { const s = read("src/game3d/ui/venueSwipe.js");
        return s.includes("height:clamp(440px,52vh,600px)") &&
            s.includes("justify-content:center;padding-top:28px"); })());

console.log(`\nStep460D: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
