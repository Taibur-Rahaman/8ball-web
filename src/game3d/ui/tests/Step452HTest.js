// ============================================================
// STEP452H - PUBLIC UID: 8 HEX DIGITS, ALL CAPITAL
// (Sir 2026-12-28, correction: UID stays where it is,
//  NOT moved to Home)
// ============================================================
//   A  shared mapping: stored / old UUID / 32-hex -> 8 caps
//   B  query classification: public / legacy / neither
//   C  FriendshipService.search accepts UID + old UID,
//      ranks exact UID first, username search untouched
//   D  FriendshipService.request resolves by UID / old UID
//   E  ProfileView shows + copies the 8-hex UID in place
//   F  pins: migration 084, display sites, Home stays hidden
//
// Run: node src/game3d/ui/tests/Step452HTest.js

import fs from "node:fs";

import {
    PUBLIC_UID_PATTERN, normalizePublicUid, displayUid,
    classifyUidQuery
} from "../../../../shared/identity/publicUid.js";
import FriendshipService
    from "../../../../server/services/FriendshipService.js";
import ProfileView from "../ProfileView.js";
import {
    makeDocument, allText, PROFILE, makeProfileClient
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}  ${detail}`);
    }
}
const read = (p) => fs.readFileSync(
    new URL(`../../../../${p}`, import.meta.url), "utf8");

const UUID = "a3f90c1b-4d2e-4f6a-8b1c-9d0e1f2a3b4c";

// ---- A. mapping ----
check("A1 stored uid capitalised",
    normalizePublicUid("a3f90c1b") === "A3F90C1B");
check("A2 old UUID -> head 8, capital",
    normalizePublicUid(UUID) === "A3F90C1B");
check("A3 32-hex -> head 8, capital",
    normalizePublicUid(UUID.replace(/-/g, "")) === "A3F90C1B");
check("A4 grouped typing tolerated",
    normalizePublicUid("a3f9 0c1b") === "A3F90C1B");
check("A5 non-hex / empty / non-string -> null",
    normalizePublicUid("u-9") === null &&
    normalizePublicUid("") === null &&
    normalizePublicUid(null) === null &&
    normalizePublicUid(12345678) === null);
check("A6 displayUid: stored wins over derived",
    displayUid("BEEFCAFE", UUID) === "BEEF-CAFE" &&
    displayUid(null, UUID) === "A3F9-0C1B" &&
    displayUid(null, "nope") === null);
check("A7 pattern is exactly 8 capital hex",
    PUBLIC_UID_PATTERN.test("A3F90C1B") &&
    !PUBLIC_UID_PATTERN.test("a3f90c1b") &&
    !PUBLIC_UID_PATTERN.test("A3F90C1") &&
    !PUBLIC_UID_PATTERN.test("A3F90C1BG"));

// ---- B. classification ----
check("B1 8-hex any case = public",
    classifyUidQuery("a3f90c1b")?.uid === "A3F90C1B");
check("B2 old UUID = legacy verbatim",
    classifyUidQuery(UUID.toUpperCase())?.uuid === UUID);
check("B3 32-hex = legacy re-hyphenated",
    classifyUidQuery(UUID.replace(/-/g, ""))?.uuid === UUID);
check("B4 username / junk = neither",
    classifyUidQuery("rakib_99") === null &&
    classifyUidQuery("ab") === null &&
    classifyUidQuery("") === null);

// ---- C/D. friend search + request against a fake db ----
const ME = "11111111-2222-4333-8444-555555555555";
function fakeDb(rows) {
    const calls = [];
    return {
        calls,
        async query(sql, params) {
            calls.push({ sql, params });
            if (/INSERT INTO friendships/.test(sql)) {
                return { rows: [{ id: "f1" }] };
            }
            if (/FROM friendships/.test(sql) &&
                /status = 'PENDING'/.test(sql)) {
                return { rows: [] };
            }
            return { rows };
        }
    };
}
const ROW = {
    id: UUID, public_uid: "A3F90C1B", username: "rakib",
    avatar: null, level: 3, exp: 0, rating: 1000, wins: 0,
    losses: 0, matches_played: 0, current_streak: 0,
    best_streak: 0, total_winnings: 0, highest_stake: 0,
    created_at: new Date(), featured_badge: null,
    status: null, requester_id: null
};

{
    const db = fakeDb([ROW]);
    const r = await FriendshipService.search(db, ME, "a3f90c1b");
    const q = db.calls[0];
    check("C1 search by 8-hex UID (lowercase typed) hits",
        r.ok && r.players[0].publicUid === "A3F9-0C1B" &&
        q.params[3] === "A3F90C1B" && q.params[4] === null,
        JSON.stringify(q.params));
    check("C2 exact UID ranks before username prefix",
        /ORDER BY[\s\S]*public_uid = \$4[\s\S]*THEN 0 ELSE 1/.test(q.sql));
}
{
    const db = fakeDb([ROW]);
    const r = await FriendshipService.search(db, ME, UUID);
    const q = db.calls[0];
    check("C3 search by OLD full UUID still works",
        r.ok && q.params[4] === UUID && q.params[1] === null,
        JSON.stringify(q.params));
}
{
    const db = fakeDb([ROW]);
    const r = await FriendshipService.search(
        db, ME, UUID.replace(/-/g, ""));
    check("C4 search by old 32-hex still works",
        r.ok && db.calls[0].params[4] === UUID);
}
{
    const db = fakeDb([ROW]);
    const r = await FriendshipService.search(db, ME, "rak");
    const q = db.calls[0];
    check("C5 username prefix search unchanged",
        r.ok && q.params[1] === "rak%" &&
        q.params[3] === null && q.params[4] === null);
}
{
    const db = fakeDb([]);
    const r = await FriendshipService.search(db, ME, "!!");
    check("C6 junk query still rejected, no db hit",
        !r.ok && r.error === "INVALID_QUERY" &&
        db.calls.length === 0);
}
{
    const db = fakeDb([ROW]);
    const r = await FriendshipService.request(db, ME, "a3f90c1b");
    const q = db.calls[0];
    check("D1 add-friend request by UID resolves target",
        q.params[1] === "A3F90C1B" &&
        (r.ok || r.error !== "INVALID_USERNAME"),
        JSON.stringify(r));
}
{
    const db = fakeDb([ROW]);
    await FriendshipService.request(db, ME, UUID);
    check("D2 add-friend request by OLD UID resolves",
        db.calls[0].params[2] === UUID);
}

// ---- E. profile shows + copies in place ----
{
    const doc = makeDocument();
    let copied = null;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { clipboard: {
            writeText: async (t) => { copied = t; }
        } }
    });
    const view = new ProfileView({
        document: doc, profileClient: makeProfileClient()
    });
    await view.refresh();
    const text = allText(view.element);
    check("E1 profile shows UID A3F9-0C1B once",
        text.split("UID A3F9-0C1B").length === 2, text.slice(0, 200));
    view.uidEl.click();
    await new Promise((r) => setTimeout(r, 10));
    check("E2 tap copies exactly the XXXX-XXXX UID + feedback",
        copied === "A3F9-0C1B" &&
        allText(view.uidEl).includes("Copied"),
        String(copied));
    check("E3 fixture profile carries publicUid",
        PROFILE.publicUid === "A3F90C1B");
}

// ---- F. pins ----
{
    const mig = read("database/migrations/084_public_uid.sql");
    check("F1 migration: column, backfill seed, unique, check",
        /ADD COLUMN IF NOT EXISTS public_uid CHAR\(8\)/.test(mig) &&
        /substr\(replace\(r\.id::text, '-', ''\), 1, 8\)/.test(mig) &&
        /CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_uid/.test(mig) &&
        /public_uid ~ '\^\[0-9A-F\]\{8\}\$'/.test(mig) &&
        /SET NOT NULL/.test(mig));
    check("F2 migration: insert trigger, no id/key change",
        /BEFORE INSERT ON users/.test(mig) &&
        !/ALTER TABLE users\s+ALTER COLUMN id/.test(mig) &&
        !/DROP COLUMN/.test(mig));

    const home = read("src/game3d/ui/HomeView.js");
    check("F3 UID does NOT move to Home (compat node hidden)",
        /refs\.uidButton = el\("button", "fh-hidden"/.test(home) &&
        home.includes("displayUid(idn.uid)"));

    for (const [file, needle] of [
        ["src/game3d/ui/ProfileView.js",
            "displayUid(p.publicUid, p.id)"],
        ["src/game3d/ui/NavDrawer.js", "uid = displayUid(uid)"],
        ["src/game3d/ui/LobbyView.js", "displayUid("],
        ["src/game3d/ui/ProtoPopups.js", "displayUid("],
        ["src/game3d/ui/ProtoPopupScreens.js",
            "displayUid(idn.uid, prof.publicUid, prof.id)"],
        ["src/game3d/main3d.js",
            "uid: prof.publicUid ?? prof.id ?? null"],
        ["server/services/RankingService.js",
            "publicUid: displayUid(row.public_uid, row.id)"],
        ["src/game3d/ui/FriendsView.js",
            '"Find a player by username or UID"']
    ]) {
        check(`F4 ${file} wired`, read(file).includes(needle));
    }
}

console.log(`\nStep452H: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
