// ============================================================
// STEP445A — FRAME EQUIP UI + PROFILE AVATAR FRAME
// ============================================================
//
// Owned season frames (user_season_frames, 073) can now be
// equipped: the choice persists in users.preferences.frame
// (063, the boardDesign pattern - no migration), the server
// writes it only while a grant row proves ownership, and
// the equipped frame rings the profile avatar and the
// player-card avatar. No fake ownership anywhere: an
// unearned frame is never offered, never equipped, and a
// stored choice without the grant reads as no frame.
//
//   A  SeasonService equip/equipped against a fake db
//   B  SeasonsView YOUR FRAMES: EQUIP / IN USE / REMOVE
//   C  ProfileView avatar frame overlay
//   D  Source pins: route, client, ranking join, card paint
//
// Run: node src/game3d/ui/tests/Step445ATest.js

import fs from "node:fs";

import SeasonsView from "../SeasonsView.js";
import ProfileView from "../ProfileView.js";
import {
    equipSeasonFrame, equippedSeasonFrame
} from "../../../../server/services/SeasonService.js";
import {
    makeDocument, allText, findByClass, PROFILE,
    makeProfileClient
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? ` - ${detail}` : ""}`);
    }
}

const USER = "11111111-2222-4333-8444-555555555555";

// ============================================================
// A. SeasonService: ownership-gated equip
// ============================================================
console.log("\nA. SeasonService equip / equipped\n");

{
    const calls = [];
    const ownedDb = {
        async query(sql, params) {
            calls.push({ sql, params });
            return { rows: [{ id: USER }] };
        }
    };
    const r = await equipSeasonFrame(ownedDb, USER, "frame-gold");
    check("A1 equipping an owned frame succeeds",
        r.ok === true && r.equipped === "frame-gold");
    check("A2 the write is gated on the grant row in one statement",
        /UPDATE users/.test(calls[0].sql) &&
        /preferences/.test(calls[0].sql) &&
        /EXISTS \(\s*SELECT 1 FROM user_season_frames/.test(
            calls[0].sql) &&
        calls[0].params[0] === USER &&
        calls[0].params[1] === "frame-gold");

    const unownedDb = { async query() { return { rows: [] }; } };
    const r2 = await equipSeasonFrame(
        unownedDb, USER, "frame-diamond");
    check("A3 an unearned frame is refused, never equipped",
        r2.ok === false && r2.error === "FRAME_NOT_OWNED");

    const clearCalls = [];
    const clearDb = {
        async query(sql, params) {
            clearCalls.push({ sql, params });
            return { rows: [{ id: USER }] };
        }
    };
    const r3 = await equipSeasonFrame(clearDb, USER, null);
    check("A4 null clears the choice",
        r3.ok === true && r3.equipped === null &&
        /- 'frame'/.test(clearCalls[0].sql));

    let queried = false;
    const spyDb = {
        async query() { queried = true; return { rows: [] }; }
    };
    const r4 = await equipSeasonFrame(spyDb, USER, "Bad Frame!");
    check("A5 a malformed frame id never reaches the db",
        r4.ok === false && r4.error === "UNKNOWN_FRAME" &&
        queried === false);
    const r5 = await equipSeasonFrame(spyDb, "not-a-uuid",
        "frame-gold");
    check("A6 a non-uuid user is unauthenticated",
        r5.ok === false && r5.error === "UNAUTHENTICATED" &&
        queried === false);

    const eqDb = {
        async query(sql) {
            check("A7 equipped read joins choice to grant row",
                /user_season_frames/.test(sql) &&
                /preferences ->> 'frame'/.test(sql));
            return { rows: [{ frame_id: "frame-silver" }] };
        }
    };
    check("A8 equipped frame reads back",
        await equippedSeasonFrame(eqDb, USER) === "frame-silver");
    const noneDb = { async query() { return { rows: [] }; } };
    check("A9 stored choice without grant reads as no frame",
        await equippedSeasonFrame(noneDb, USER) === null);
    const preDb = {
        async query() {
            const e = new Error("no table");
            e.code = "42P01";
            throw e;
        }
    };
    check("A10 pre-073 database reads as no frame, no crash",
        await equippedSeasonFrame(preDb, USER) === null);
    const r6 = await equipSeasonFrame(preDb, USER, "frame-gold");
    check("A11 pre-073 equip refuses as not owned",
        r6.ok === false && r6.error === "FRAME_NOT_OWNED");
}

// ============================================================
// B. SeasonsView YOUR FRAMES equip flow
// ============================================================
console.log("\nB. SeasonsView EQUIP / IN USE / REMOVE\n");

const SEASON = {
    ok: true, seasonId: "2026-12",
    endsAt: "2027-01-01T00:00:00.000Z",
    rewards: {
        BRONZE: { coins: 500, cueSkin: null, frame: "frame-bronze" },
        SILVER: { coins: 1000, cueSkin: "midnight", frame: "frame-silver" },
        GOLD: { coins: 2500, cueSkin: "royal-gold", frame: "frame-gold" },
        DIAMOND: { coins: 5000, cueSkin: "neon", frame: "frame-diamond" }
    }
};

function makeClient(me, equipImpl) {
    return {
        equipCalls: [],
        async getSeason() { return { ...SEASON }; },
        async getMySeason() { return { ...me }; },
        async equipFrame(frameId) {
            this.equipCalls.push(frameId);
            return equipImpl
                ? equipImpl(frameId)
                : { ok: true, equipped: frameId };
        }
    };
}

const ME = {
    ok: true, seasonId: "2026-12",
    endsAt: "2027-01-01T00:00:00.000Z",
    rating: 1372, tier: "GOLD",
    reward: { coins: 2500, cueSkin: "royal-gold", frame: "frame-gold" },
    ownedFrames: [
        { seasonId: "2026-10", frameId: "frame-bronze" },
        { seasonId: "2026-11", frameId: "frame-gold" }
    ],
    equippedFrame: "frame-gold"
};

{
    const client = makeClient(ME);
    const view = new SeasonsView({
        ws5Client: client, document: makeDocument()
    });
    await view.refresh();
    const text = allText(view.element);
    check("B1 owned frames listed, equipped one IN USE",
        text.includes("YOUR FRAMES") &&
        text.includes("Bronze profile frame") &&
        text.includes("Gold profile frame") &&
        text.includes("IN USE"));
    check("B2 unearned frames get no equip button",
        findByClass(view.element,
            "p3d-seasons__frame-equip").length === 1 &&
        !text.includes("Diamond profile frame · Season"));
    check("B3 in-use row offers REMOVE, other row EQUIP",
        findByClass(view.element,
            "p3d-seasons__frame-remove").length === 1 &&
        findByClass(view.element,
            "p3d-seasons__frame--in-use").length === 1);

    const equipBtn = findByClass(view.element,
        "p3d-seasons__frame-equip")[0];
    equipBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    check("B4 EQUIP sends that frame id to the server",
        client.equipCalls.join() === "frame-bronze");
    check("B5 after equip the bronze row is IN USE",
        view.me.equippedFrame === "frame-bronze" &&
        allText(view.element).includes("IN USE"));

    const removeBtn = findByClass(view.element,
        "p3d-seasons__frame-remove")[0];
    removeBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    check("B6 REMOVE clears via null, nothing IN USE",
        client.equipCalls.join() === "frame-bronze," &&
        view.me.equippedFrame === null &&
        !allText(view.element).includes("IN USE"));
}

{
    const client = makeClient(ME, () => ({
        ok: false, reason: "FRAME_NOT_OWNED"
    }));
    const view = new SeasonsView({
        ws5Client: client, document: makeDocument()
    });
    await view.refresh();
    findByClass(view.element, "p3d-seasons__frame-equip")[0]
        .click();
    await new Promise((r) => setTimeout(r, 0));
    check("B7 a server refusal keeps the current frame",
        view.me.equippedFrame === "frame-gold" &&
        allText(view.element).includes("IN USE"));
}

{
    const client = makeClient({
        ...ME, ownedFrames: [], equippedFrame: null
    });
    const view = new SeasonsView({
        ws5Client: client, document: makeDocument()
    });
    await view.refresh();
    const text = allText(view.element);
    check("B8 no frames yet stays honest, no buttons",
        text.includes("No season frames yet") &&
        findByClass(view.element,
            "p3d-seasons__frame-btn").length === 0);
}

// ============================================================
// C. ProfileView avatar frame
// ============================================================
console.log("\nC. ProfileView avatar frame\n");

{
    const withFrame = new ProfileView({
        profileClient: makeProfileClient({
            profile: { ok: true, profile: { ...PROFILE, equippedFrame: "frame-gold" } }
        }),
        document: makeDocument()
    });
    await withFrame.refresh();
    check("C1 equipped frame rings the profile avatar",
        Boolean(withFrame.avatarFrameEl) &&
        String(withFrame.avatarFrameEl.innerHTML || "")
            .includes("<svg") &&
        withFrame.avatarFrameEl.getAttribute("aria-label") ===
            "Gold profile frame" &&
        findByClass(withFrame.element,
            "p3d-profile__avatar-frame").length === 1);

    const noFrame = new ProfileView({
        profileClient: makeProfileClient({
            profile: { ok: true, profile: { ...PROFILE, equippedFrame: null } }
        }),
        document: makeDocument()
    });
    await noFrame.refresh();
    check("C2 no equipped frame, no overlay",
        !noFrame.avatarFrameEl &&
        findByClass(noFrame.element,
            "p3d-profile__avatar-frame").length === 0);

    const bogus = new ProfileView({
        profileClient: makeProfileClient({
            profile: { ok: true, profile: { ...PROFILE, equippedFrame: "frame-platinum" } }
        }),
        document: makeDocument()
    });
    await bogus.refresh();
    check("C3 an unknown frame id draws nothing",
        !bogus.avatarFrameEl);
}

// ============================================================
// D. Source pins
// ============================================================
console.log("\nD. Source pins\n");

{
    const read = (p) => fs.readFileSync(
        new URL(p, import.meta.url), "utf8");
    const route = read(
        "../../../../server/routes/seasons.routes.js");
    check("D1 POST /me/frame equip route, token user only",
        route.includes('router.post("/me/frame"') &&
        route.includes("equipFrame(db, req.userId, frameId)") &&
        route.includes("equippedFrame:"));
    const client = read("../../../network/Ws5Client.js");
    check("D2 Ws5Client.equipFrame posts the frame id",
        client.includes('request("/seasons/me/frame"'));
    const ranking = read(
        "../../../../server/services/RankingService.js");
    check("D3 profile + weekly join frame against grant row",
        ranking.includes("EQUIPPED_FRAME_JOIN") &&
        ranking.includes("ef.equipped_frame") &&
        ranking.includes("equippedFrame: rows[0].equipped_frame"));
    const drawer = read("../ChatDrawer.js");
    check("D4 player card paints server equippedFrame",
        drawer.includes("_paintProfileFrame(w.equippedFrame)") &&
        drawer.includes("p3d-profilecard__frame"));
    const seasons = read("../SeasonsView.js");
    check("D5 seasons equip renders server answer only",
        seasons.includes("this.ws5Client.equipFrame(frameId)") &&
        seasons.includes('"IN USE"') &&
        seasons.includes('"EQUIP"'));
}

console.log(`\nStep445A: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
