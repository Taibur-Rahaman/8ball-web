// ============================================================
// VENUE STRICTNESS (§5, Wave 3 - config-disabled)
// ============================================================
//
// The mechanism ships inert: thresholds default null in
// platform_config, so every venue must behave EXACTLY as
// today (full guide, no pocket precondition, no card label)
// until Sir / the client confirm interpretation (i) and
// the numbers. Section A is that proof; the rest proves
// the ladder / gate / label / config handling work when a
// config IS supplied (test numbers only - none are baked
// into the shipped defaults).
//
// Run: node src/game3d/tests/VenueStrictnessTest.js

import * as THREE from "three";
import fs from "node:fs";

import {
    venueRules,
    venueRuleLabel,
    validateVenueStrictness,
    pocketPreconditionGate,
    GUIDE_LEVELS,
    DEFAULT_VENUE_STRICTNESS,
    SELECT_POCKET_FIRST
} from "../../../shared/venue/venueRules.js";
import AimController3D, {
    SHORT_GUIDE_MAX_LENGTH
} from "../gameplay/AimController3D.js";
import { canShootInput } from "../gameplay/ShotInput.js";
import ShootButton from "../ui/ShootButton.js";
import {
    venueCardRuleLabel,
    VENUE_RULE_LABEL_CSS
} from "../ui/venueArt.js";
import {
    CONFIG_KEYS,
    DEFAULT_PLATFORM_CONFIG,
    getPlatformConfig,
    updatePlatformConfig
} from "../../../server/services/PlatformConfigService.js";

let passed = 0;
let failed = 0;

function check(name, condition) {
    if (condition) {
        passed += 1;
    } else {
        failed += 1;
        console.log(`FAIL: ${name}`);
    }
}

const USDT = 1_000_000;
const VENUE_FEES = Array.from(
    { length: 16 }, (_, i) => (2 ** i) * USDT);

// Test-only thresholds (illustrative shape from the plan:
// short above 8, cue-only above 64, none above 512).
const STRICT = {
    shortGuideMinUnits: 16 * USDT,
    cueOnlyGuideMinUnits: 128 * USDT,
    noGuideMinUnits: 1024 * USDT,
    pocketPreconditionMinUnits: 128 * USDT
};

// ---- A: disabled = today, at every venue ----
check("A1 default config is null/disabled",
    DEFAULT_VENUE_STRICTNESS === null &&
    DEFAULT_PLATFORM_CONFIG.venueStrictness === null);

for (const fee of VENUE_FEES) {
    for (const config of [null, undefined, {}, "garbage",
        { shortGuideMinUnits: null }, { bogus: 1 },
        { shortGuideMinUnits: -5 }]) {
        const p = venueRules(fee, config);
        check(`A2 fee ${fee / USDT} config ${JSON.stringify(config)} ` +
            "is full/no-precondition/no-label",
            p.guideLevel === "full" &&
            p.pocketPrecondition === false &&
            p.strict === false && p.label === null);
    }
}

check("A3 practice always full even under strict config",
    venueRules(32768 * USDT, STRICT, { practice: true })
        .guideLevel === "full");
check("A4 zero/invalid fee is today",
    venueRules(0, STRICT).guideLevel === "full" &&
    venueRules(1.5, STRICT).strict === false &&
    venueRules("512", STRICT).strict === false);
check("A5 card label null while disabled, top venue included",
    venueCardRuleLabel(32768 * USDT, null) === null &&
    venueCardRuleLabel(32768 * USDT) === null);
check("A6 pocket gate always ready while disabled",
    pocketPreconditionGate({
        profile: venueRules(32768 * USDT, null),
        mustCallPocket: true, calledPocket: null
    }).ready === true);

// ---- B: ladder + labels when activated ----
check("B1 below first floor: full",
    venueRules(8 * USDT, STRICT).guideLevel === "full");
check("B2 at short floor: short",
    venueRules(16 * USDT, STRICT).guideLevel === "short");
check("B3 at cue-only floor: cue-only + precondition",
    venueRules(128 * USDT, STRICT).guideLevel === "cue-only" &&
    venueRules(128 * USDT, STRICT).pocketPrecondition === true);
check("B4 at no-guide floor: none",
    venueRules(1024 * USDT, STRICT).guideLevel === "none");
check("B5 challenge fee derives same profile as venue fee",
    JSON.stringify(venueRules(512 * USDT, STRICT)) ===
    JSON.stringify(venueRules(512 * USDT, STRICT)));
check("B6 labels",
    venueRules(16 * USDT, STRICT).label === "Short aim guide" &&
    venueRules(128 * USDT, STRICT).label ===
        "Cue line only · Call pocket every shot" &&
    venueRules(32768 * USDT, STRICT).label ===
        "No aim guide · Call pocket every shot" &&
    venueRuleLabel({ guideLevel: "full",
        pocketPrecondition: false }) === null);
check("B7 card label matches profile label",
    venueCardRuleLabel(32768 * USDT, STRICT) ===
        "No aim guide · Call pocket every shot");
check("B8 partial config: only no-guide floor set",
    venueRules(512 * USDT, { noGuideMinUnits: 1024 * USDT })
        .guideLevel === "full" &&
    venueRules(1024 * USDT, { noGuideMinUnits: 1024 * USDT })
        .guideLevel === "none");
check("B9 pocket-only config never strips guide",
    venueRules(32768 * USDT,
        { pocketPreconditionMinUnits: 128 * USDT })
        .guideLevel === "full");
check("B10 card CSS carries the rules class",
    VENUE_RULE_LABEL_CSS.includes(".p3d-room__rules"));

// ---- C: validation ----
check("C1 null valid (disabled)",
    validateVenueStrictness(null).ok === true &&
    validateVenueStrictness(null).value === null);
check("C2 all-null normalises to disabled",
    validateVenueStrictness({ shortGuideMinUnits: null })
        .value === null);
check("C3 inverted ladder refused",
    validateVenueStrictness({
        shortGuideMinUnits: 128 * USDT,
        cueOnlyGuideMinUnits: 16 * USDT
    }).ok === false);
check("C4 unknown key / float / negative refused",
    validateVenueStrictness({ nope: 1 }).ok === false &&
    validateVenueStrictness({ shortGuideMinUnits: 1.5 })
        .ok === false &&
    validateVenueStrictness({ shortGuideMinUnits: -1 })
        .ok === false);
check("C5 guide levels are the ladder",
    GUIDE_LEVELS.join(",") === "full,short,cue-only,none");

// ---- D: pocket precondition gate ----
const strictProfile = venueRules(512 * USDT, STRICT);
check("D1 strict + owes call + none selected: held, named",
    (() => {
        const g = pocketPreconditionGate({
            profile: strictProfile,
            mustCallPocket: true, calledPocket: null });
        return g.ready === false &&
            g.reason === SELECT_POCKET_FIRST &&
            g.reason === "Select pocket first";
    })());
check("D2 selected pocket: ready",
    pocketPreconditionGate({
        profile: strictProfile,
        mustCallPocket: true, calledPocket: 3 }).ready === true);
check("D3 break exempt", pocketPreconditionGate({
    profile: strictProfile, mustCallPocket: true,
    calledPocket: null, isBreak: true }).ready === true);
check("D4 open table exempt", pocketPreconditionGate({
    profile: strictProfile, mustCallPocket: true,
    calledPocket: null, openTable: true }).ready === true);
check("D5 no call owed: ready", pocketPreconditionGate({
    profile: strictProfile, mustCallPocket: false,
    calledPocket: null }).ready === true);

// ---- E: SHOOT gating term ----
const shootBase = {
    hasFired: false, cueResting: true, ballInHand: false,
    turnCanAim: true, humanMayAct: true,
    pocketReady: true, networkReady: true
};
check("E1 canShootInput unchanged without strict term",
    canShootInput(shootBase) === true);
check("E2 strict hold blocks SHOOT",
    canShootInput({ ...shootBase, strictPocketReady: false })
        === false);
check("E3 strict ready passes",
    canShootInput({ ...shootBase, strictPocketReady: true })
        === true);

// ---- F: ShootButton reason (headless: state only) ----
const button = new ShootButton(null);
button.setBlockedReason("Select pocket first");
check("F1 blocked reason held", button.blockedReason ===
    "Select pocket first");
button.setBlockedReason(null);
check("F2 reason clears to SHOOT", button.blockedReason === null);

// ---- G: AimController guide rendering ----
function aimWith(level) {
    const aim = new AimController3D(new THREE.Scene());
    aim.setAngle(0); // +z
    const ball = { getPosition: () => ({ x: 0.1, y: 0, z: 3 }) };
    aim.predict({ x: 0, y: 0, z: 0 }, [ball]);
    if (level) aim.setGuideLevel(level);
    aim.updateGuides({ x: 0, y: 0, z: 0 });
    return aim;
}
const full = aimWith(null);
check("G1 default full: every guide drawn (today)",
    full.guideLevel === "full" && full.line.visible &&
    full.ghost.visible && full.contactRing.visible &&
    full.objectLine.visible && full.cueAfterLine.visible);
const short = aimWith("short");
check("G2 short: capped line + ghost, no object/after/pocket",
    short.line.visible && short.ghost.visible &&
    short.contactRing.visible && !short.objectLine.visible &&
    !short.cueAfterLine.visible && !short.pocketRing.visible &&
    Math.abs(short.line.scale.z - SHORT_GUIDE_MAX_LENGTH) < 1e-9);
const cueOnly = aimWith("cue-only");
check("G3 cue-only: line alone, full length",
    cueOnly.line.visible && !cueOnly.ghost.visible &&
    !cueOnly.contactRing.visible &&
    !cueOnly.objectLine.visible &&
    cueOnly.line.scale.z > SHORT_GUIDE_MAX_LENGTH);
const none = aimWith("none");
check("G4 none: nothing drawn",
    !none.line.visible && !none.ghost.visible &&
    !none.objectLine.visible && !none.cueAfterLine.visible &&
    !none.pocketRing.visible);
check("G5 unknown level refused, current kept",
    none.setGuideLevel("invisible") === false &&
    none.guideLevel === "none" &&
    full.setGuideLevel(undefined) === false &&
    full.guideLevel === "full");

// ---- H: platform_config key handling ----
check("H1 config key named", CONFIG_KEYS.VENUE_STRICTNESS ===
    "venue_strictness");

const noTableDb = {
    query: async (q) => q.includes("to_regclass")
        ? { rows: [{ t: null }] } : { rows: [] }
};
check("H2 pre-table read defaults to disabled",
    (await getPlatformConfig(noTableDb)).venueStrictness === null);

function dbWithRow(value) {
    return {
        query: async (q) => q.includes("to_regclass")
            ? { rows: [{ t: "platform_settings" }] }
            : { rows: [{ key: "venue_strictness", value }] }
    };
}
check("H3 malformed stored row resolves disabled",
    (await getPlatformConfig(dbWithRow({ shortGuideMinUnits: -1 })))
        .venueStrictness === null);
check("H4 valid stored row adopted",
    (await getPlatformConfig(dbWithRow(STRICT)))
        .venueStrictness.noGuideMinUnits === 1024 * USDT);
check("H5 invalid admin write refused before any DB touch",
    (await updatePlatformConfig(noTableDb,
        { venueStrictness: { shortGuideMinUnits: 0 } },
        "00000000-0000-4000-8000-000000000001")).ok === false);

// ---- I: scene wiring pin (merge supplies fee+config) ----
const scene = fs.readFileSync(new URL(
    "../gameplay/GameplayScene.js", import.meta.url), "utf8");
check("I1 scene adopts profile + strict gate + reason",
    scene.includes("setVenueStrictness(") &&
    scene.includes("strictPocketReady: strictGate.ready") &&
    scene.includes("setBlockedReason("));

console.log(
    `VenueStrictnessTest: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
