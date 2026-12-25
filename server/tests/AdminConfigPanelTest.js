// AdminConfigPanelTest - P1-3 admin config panel UI.
//
// The Config tab in public/admin/index.html is the operator
// surface for the already-audited admin config API (fee,
// win-target bands, level tiers, venue strictness, spectate
// delay, partner enable/cap). No database: the page's pure
// client validators are extracted and cross-checked against
// the server validators they mirror, and the wiring / gating /
// shipped-defaults are pinned from source.
import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import vm from "vm";
import { fileURLToPath } from "url";
import {
    validatePlatformFeeBps,
    validateAiWinTargetBands,
    validateLevelTierConfig,
    validateVenueStrictness,
    validateSpectateBroadcastDelay,
    DEFAULT_PLATFORM_CONFIG
} from "../services/PlatformConfigService.js";
import { validateInfluencerConfigField }
    from "../services/InfluencerService.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const page = fs.readFileSync(
    path.join(ROOT, "public/admin/index.html"), "utf8");
const script = page.match(/<script>([\s\S]*)<\/script>/)[1];
const cfgSection = page.slice(page.indexOf("// ---------- platform config"), page.indexOf("// ---- Step414 launch ops ----"));

// Extract + run the pure validator block exactly as shipped.
const block = page.match(
    /\/\* config-validators:start \*\/([\s\S]*?)\/\* config-validators:end \*\//)[1];
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(block + `
;globalThis.__cfg = { cfgFeeBps, cfgBands, cfgLevelTiers,
  cfgVenue, cfgSpectate, cfgInfluencer, cfgUnitsToUsdt };`, sandbox);
const C = sandbox.__cfg;

section("A. page + gating");
let compiles = true;
try { new vm.Script(script); } catch { compiles = false; }
check("A1 admin page script compiles", compiles);
check("A2 Config nav tab exists beside Partners",
    /data-tab="partners"/.test(page) && /data-tab="config"/.test(page) &&
    /views\.config = async/.test(page));
check("A3 non-admin still signed out at boot (403 gate unchanged)",
    /not a platform admin/.test(page) && /signOut\(\)/.test(page));
check("A4 config tab talks only to gated admin endpoints",
    /api\("\/admin\/config"\)/.test(cfgSection) &&
    /api\("\/admin\/influencers\/config"\)/.test(cfgSection) &&
    /\/admin\/config\/audit\?limit=20/.test(cfgSection) &&
    !/\/wallet|\/payments|deposit|withdraw/i.test(
        cfgSection.replace(/deposits &amp; payouts are not controlled[^\n]*/g, "")
                  .replace(/deposits\/payouts are not touched[^\n]*/g, "")));
check("A5 no emoji icons in config section",
    !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(cfgSection));

section("B. every setting has current value + save wiring");
for (const [label, id] of [
    ["fee", "cfgFeeBps"], ["fee save", "cfgFeeSave"],
    ["band min", "cfgBand-"], ["band save", "cfgBandSave"],
    ["tier enable", "cfgTierEnabled"], ["tier window", "cfgTierWindow"],
    ["cutoff", "cfgCutoff-"], ["tier save", "cfgTierSave"],
    ["venue enable", "cfgVenueEnabled"], ["venue threshold", "cfgVenue-"],
    ["venue save", "cfgVenueSave"],
    ["delay", "cfgDelaySeconds"], ["delay practice", "cfgDelayPractice"],
    ["delay friendly", "cfgDelayFriendly"], ["delay save", "cfgDelaySave"],
    ["partner enable", "cfgInfEnabled"], ["partner cap", "cfgInfCap"],
    ["partner save", "cfgInfSave"], ["audit card", "cfgAudit"]
]) check(`B ${label} field wired (${id})`, cfgSection.includes(id));
check("B saves PUT partial bodies to /admin/config",
    /method:"PUT", body: JSON\.stringify\(body\)/.test(cfgSection) &&
    ["platformFeeBps", "aiWinTargetBands", "levelTierConfig",
     "venueStrictness", "spectateBroadcastDelay"]
        .every(k => cfgSection.includes(`{ ${k}:`)));
check("B partner save prompts audited reason, sends only enable+cap",
    /Reason \(required, audited\)/.test(cfgSection) &&
    /programEnabled: input\?\.programEnabled === true, winTargetCap: cap/
        .test(cfgSection) &&
    !/badgeLabel:/.test(cfgSection.slice(cfgSection.indexOf("cfgInfSave"))));
check("B success + error feedback per section, server detail surfaced",
    /Audit row written/.test(cfgSection) &&
    /already at that value/.test(cfgSection) &&
    /Not saved:/.test(cfgSection) &&
    /j\.detail \?/.test(page));

section("C. shipped defaults unchanged (nothing pre-enabled)");
check("C1 server defaults still disabled/zero",
    DEFAULT_PLATFORM_CONFIG.levelTierConfig.enabled === false &&
    Object.values(DEFAULT_PLATFORM_CONFIG.levelTierConfig.cutoffs)
        .every(v => v === null) &&
    DEFAULT_PLATFORM_CONFIG.venueStrictness === null &&
    DEFAULT_PLATFORM_CONFIG.spectateBroadcastDelay.seconds === 0 &&
    DEFAULT_PLATFORM_CONFIG.platformFeeBps === 1000);
check("C2 panel renders current values, invents no cutoff/threshold",
    /lt\.cutoffs\?\.\[id\] \?\? ""/.test(cfgSection) &&
    /cfgUnitsToUsdt\(vs\?\.\[f\]\)/.test(cfgSection) &&
    !/value="(8|64|512)"/.test(cfgSection));

section("D. client validation mirrors server");
const agree = (name, client, serverOk) =>
    check(name, client.ok === serverOk,
        `client=${client.ok} server=${serverOk} ${client.detail || ""}`);

for (const raw of ["0", "1000", "5000", "5001", "-1", "10.5", "abc", ""])
    agree(`D fee "${raw}"`, C.cfgFeeBps(raw),
        validatePlatformFeeBps(Number(raw)).ok && /^-?\d+$/.test(raw.trim()));

const goodBands = { PRACTICE: {min:"30",max:"40"}, BRONZE: {min:"30",max:"40"},
    SILVER: {min:"25",max:"35"}, GOLD: {min:"15",max:"25"},
    DIAMOND: {min:"10",max:"20"} };
const cb = C.cfgBands(goodBands);
check("D default bands pass client + server, percents -> fractions",
    cb.ok && cb.value.DIAMOND.min === 0.1 &&
    validateAiWinTargetBands(cb.value).ok);
for (const [label, rows] of [
    ["inverted", { ...goodBands, GOLD: {min:"30",max:"40"} }],
    ["min>=max", { ...goodBands, SILVER: {min:"35",max:"35"} }],
    ["diamond floor <1%", { ...goodBands, DIAMOND: {min:"0.5",max:"20"} }],
    ["max>=100", { ...goodBands, PRACTICE: {min:"30",max:"100"} }]
]) {
    const v = C.cfgBands(rows);
    check(`D bands ${label} refused client-side`, !v.ok, JSON.stringify(v));
}

const tierIn = (over) => ({ enabled: false, window: "5",
    cutoffs: { SILVER:"", GOLD:"", DIAMOND:"", TITANIUM:"" },
    bronzeBlockedVs: ["DIAMOND", "TITANIUM"], ...over });
let v = C.cfgLevelTiers(tierIn());
check("D tiers disabled+null valid both sides",
    v.ok && validateLevelTierConfig(v.value).ok &&
    v.value.titaniumFeeFloor === null);
v = C.cfgLevelTiers(tierIn({ enabled: true }));
check("D tiers enable without cutoffs refused", !v.ok);
v = C.cfgLevelTiers(tierIn({ enabled: true, cutoffs:
    { SILVER:"10", GOLD:"25", DIAMOND:"50", TITANIUM:"80" } }));
check("D tiers enable with increasing cutoffs valid both sides",
    v.ok && validateLevelTierConfig(v.value).ok);
v = C.cfgLevelTiers(tierIn({ cutoffs:
    { SILVER:"25", GOLD:"10", DIAMOND:"", TITANIUM:"" } }));
check("D tiers non-increasing cutoffs refused", !v.ok);
v = C.cfgLevelTiers(tierIn({ window: "101" }));
check("D tiers window >100 refused", !v.ok);

v = C.cfgVenue({ enabled: false, thresholds: {} });
check("D venue OFF -> null (disabled), server agrees",
    v.ok && v.value === null && validateVenueStrictness(v.value).ok);
v = C.cfgVenue({ enabled: true, thresholds:
    { shortGuideMinUnits:"8", cueOnlyGuideMinUnits:"64",
      noGuideMinUnits:"512", pocketPreconditionMinUnits:"64" } });
check("D venue USDT -> smallest units, server agrees",
    v.ok && v.value.shortGuideMinUnits === 8_000_000 &&
    v.value.noGuideMinUnits === 512_000_000 &&
    validateVenueStrictness(v.value).ok);
v = C.cfgVenue({ enabled: true, thresholds:
    { shortGuideMinUnits:"64", cueOnlyGuideMinUnits:"8",
      noGuideMinUnits:"", pocketPreconditionMinUnits:"" } });
check("D venue inverted ladder refused", !v.ok);
v = C.cfgVenue({ enabled: true, thresholds: {} });
check("D venue ON with no threshold refused (not silently OFF)", !v.ok);
v = C.cfgVenue({ enabled: true, thresholds:
    { shortGuideMinUnits:"0.0000001" } });
check("D venue sub-unit amount refused", !v.ok);
check("D venue units display round-trips",
    C.cfgUnitsToUsdt(64_000_000) === "64" && C.cfgUnitsToUsdt(null) === "");

v = C.cfgSpectate({ seconds:"30", practiceSeconds:"0", friendlySeconds:"10" });
check("D spectate delay valid both sides",
    v.ok && validateSpectateBroadcastDelay(v.value).ok);
for (const bad of ["601", "-1", "1.5", ""])
    check(`D spectate "${bad}" refused`,
        !C.cfgSpectate({ seconds: bad, practiceSeconds:"0",
            friendlySeconds:"0" }).ok);

v = C.cfgInfluencer({ programEnabled: false, cap: "" });
check("D partner OFF + no cap valid, server agrees",
    v.ok && v.value.winTargetCap === null &&
    validateInfluencerConfigField("programEnabled", false).ok &&
    validateInfluencerConfigField("winTargetCap", null).ok);
v = C.cfgInfluencer({ programEnabled: true, cap: "0.70" });
check("D partner cap 0.70 valid both sides",
    v.ok && validateInfluencerConfigField("winTargetCap", v.value.winTargetCap).ok);
for (const bad of ["1", "0", "-0.5", "abc"])
    check(`D partner cap "${bad}" refused`,
        !C.cfgInfluencer({ programEnabled: true, cap: bad }).ok);

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;
