// Step502 (Sir 2027-01-01): UID display XXXX-XXXX everywhere;
// search/lookup/input accepts hyphen AND no-hyphen forms.
// Run: node src/game3d/ui/tests/Step502UidFormatTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    displayUid, formatPublicUid, normalizePublicUid,
    classifyUidQuery, PUBLIC_UID_PATTERN,
    PUBLIC_UID_DISPLAY_PATTERN
} from "../../../../shared/identity/publicUid.js";
import FriendshipService
    from "../../../../server/services/FriendshipService.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// 1 display always XXXX-XXXX, whatever the input form
check("1 display hyphenated from every form",
    displayUid("A3F90C1B") === "A3F9-0C1B" &&
    displayUid("a3f90c1b") === "A3F9-0C1B" &&
    displayUid("A3F9-0C1B") === "A3F9-0C1B" &&
    displayUid("a3f9-0c1b") === "A3F9-0C1B" &&
    displayUid("a3f9 0c1b") === "A3F9-0C1B" &&
    displayUid(null, "beefcafe") === "BEEF-CAFE" &&
    displayUid("nope") === null &&
    PUBLIC_UID_DISPLAY_PATTERN.test(displayUid("a3f90c1b")) &&
    formatPublicUid("A3F90C1B") === "A3F9-0C1B");

// 2 storage/matching stays canonical 8-char
check("2 normalize canonical, both inputs same identity",
    normalizePublicUid("A3F9-0C1B") === "A3F90C1B" &&
    normalizePublicUid("a3f90c1b") === "A3F90C1B" &&
    PUBLIC_UID_PATTERN.test(normalizePublicUid("a3f9-0c1b")) &&
    classifyUidQuery("A3F9-0C1B")?.uid === "A3F90C1B" &&
    classifyUidQuery("a3f90c1b")?.uid === "A3F90C1B" &&
    classifyUidQuery("UID A3F9-0C1B")?.uid === "A3F90C1B" &&
    classifyUidQuery("UID: a3f90c1b")?.uid === "A3F90C1B");

// 3 friend search + add accept both forms (fake db captures
//    the public_uid parameter actually queried)
{
    const me = "11111111-1111-4111-8111-111111111111";
    const seen = [];
    const db = { query: async (sql, params) => {
        seen.push(params);
        return { rows: [] };
    } };
    await FriendshipService.search(db, me, "A3F9-0C1B");
    await FriendshipService.search(db, me, "a3f90c1b");
    check("3 friend search both forms query canonical UID",
        seen.length === 2 &&
        seen.every((p) => p.includes("A3F90C1B")));
    seen.length = 0;
    await FriendshipService.request(db, me, "A3F9-0C1B");
    await FriendshipService.request(db, me, "a3f90c1b");
    check("4 friend add both forms query canonical UID",
        seen.length === 2 &&
        seen.every((p) => p.includes("A3F90C1B")));
}

// 5 admin search accepts both + shows hyphenated UID
check("5 admin search/display wired",
    /classifyUidQuery\(q\)/.test(read("server/routes/admin.routes.js")) &&
    /u\.public_uid =/.test(read("server/routes/admin.routes.js")) &&
    /publicUid: displayUid\(r\.public_uid/.test(
        read("server/routes/admin.routes.js")) &&
    read("public/admin/index.html").includes("UID (XXXX-XXXX)") &&
    read("public/admin/index.html").includes("UID ${esc(r.publicUid)}"));

// 6 profile weekly lookup accepts UID both forms; club
//    notifier emits display form, never drops hyphenated
check("6 weekly lookup + club notifier",
    /classifyUidQuery\(username\)/.test(
        read("server/services/RankingService.js")) &&
    /publicUid: displayUid\(message\.publicUid\)/.test(
        read("server/net/clubChatNotifier.js")));

// 7 no surface bypasses displayUid with a raw 8-char regex
check("7 no raw-shape UID gate left outside storage pattern",
    !/\[0-9A-F\]\{8\}/.test(
        read("server/net/clubChatNotifier.js") +
        read("src/game3d/ui/FriendsView.js")));

console.log(`Step502UidFormatTest: ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
