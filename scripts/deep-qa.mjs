// ============================================================
// DEEP QA DETECTOR (Step427, lane C spec: step427C-audit.md)
//
// Static regression detector for the defect classes Sir found
// by eye on 2026-12-26 and Step425's one-fixture side-by-side
// could not see: font tuples vs imported files, dead hero /
// buttons, tablist semantics, uppercase "1V1", step-label
// subheadings, breakpoint/viewport coverage, route+button
// inventory vs CONNECTION-MAP (Step422), safe-area budgeting
// with real iPhone insets, and bot/pocket timing arithmetic
// through the real step loop (not the pin maths).
//
// It is deliberately dependency-free (no node_modules, no
// browser, no server, no money) so it runs in any tree:
//   node scripts/deep-qa.mjs              # this tree
//   node scripts/deep-qa.mjs --root ../step425-work
//   node scripts/deep-qa.mjs --json --only fonts,timing
// Exit 1 if any FAIL check fires. WARN never fails the run;
// it marks a known gap the checklist (docs/deep-qa-checklist.md)
// owns manually (fonts.ready in the harness, venues count
// definition, cue tail scaling, landscape ball chips).
//
// Expected state: FAIL on step425 patterns (that is the point:
// seeded-defect proof), PASS once the Step427 A/B fixes land.
// The inventory constants below are the CONNECTION-MAP graph
// encoded; adding a view/popup without updating them (and the
// map) fails here first, which is the orphan detector Step422
// had to do by hand.
// ============================================================
import { existsSync, readFileSync, readdirSync, statSync }
    from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ---- CONNECTION-MAP inventory (Step422, 2026-12-26) --------
export const EXPECTED_VIEWS = Object.freeze([
    "LOGIN", "LOBBY", "SEARCHING", "MATCH", "RESULT", "PROFILE",
    "LEADERBOARD", "WALLET", "TOURNAMENT", "TOURNAMENT_DETAIL",
    "FRIENDS", "CHALLENGES", "SEASONS", "CLUBS", "REPLAYS",
    "COACH", "NOTIFICATIONS", "AFFILIATE", "SETTINGS", "SHOP",
    "VENUES", "ADMIN_REPORTS", "YOUR_GAME", "MATCH_HISTORY",
    "REPORT_PROBLEM", "HELP", "ADD_TO_HOME", "LOSS_CARE",
    "STREAK_GOALS", "PRIVATE_LOUNGE", "BUY_AVATAR", "DAILY_SPIN",
    "FIRST_GAME", "INCOMING_CHALLENGE", "CHALLENGE_SENT",
    "PRACTICE", "ACCOUNT", "SUPPORT", "BLOCKED", "TERMS_PRIVACY",
    // Step454G marketing (money OFF, drawer/Profile/cross-link).
    "FOUNDING_TABLE", "PLAYER_PASSPORT"
]);
// Live ProtoPopups registry doors. practice/collect remain
// registered fallbacks behind their full pages (Step422 map).
export const EXPECTED_POPUPS = Object.freeze([
    "deposit-soon", "wallet-pop", "mail-drawer", "settings-pop",
    "menu", "play-setup", "special", "practice", "season-pop",
    "event", "collect", "player", "challenge-join",
    "challenge-create"
]);
// Removed Step422: bodies dormant, must stay unreachable.
export const DORMANT_POPUPS = Object.freeze([
    "profile-pop", "shop", "buy-coins", "league-pop", "venue",
    "promo", "timed", "friends-pop", "invite-pop", "gift",
    "cue-detail"
]);

// ---- Viewport matrix (audit C section 3) -------------------
// P + L + tablet + wide + every CSS breakpoint boundary
// (value and value+-1) + keyboard-open + safe-area variants.
// The detector derives breakpoints from the CSS and fails if
// this matrix stops bracketing one, so a new breakpoint
// cannot silently go unshot again.
const vp = (name, w, h, kind, extra = {}) =>
    Object.freeze({ name, w, h, kind, ...extra });
export const VIEWPORT_MATRIX = Object.freeze([
    // portrait phones (incl. design size 390 and Sir's 420)
    vp("P-320", 320, 568, "portrait"),
    vp("P-360", 360, 640, "portrait"),
    vp("P-375", 375, 667, "portrait"),
    vp("P-390-design", 390, 844, "portrait"),
    vp("P-420-sir", 420, 912, "portrait"),
    vp("P-430", 430, 932, "portrait"),
    // landscape phones (incl. design 844x390, Sir 912x420)
    vp("L-667", 667, 375, "landscape"),
    vp("L-844-design", 844, 390, "landscape"),
    vp("L-912-sir", 912, 420, "landscape"),
    vp("L-932", 932, 430, "landscape"),
    // tablet / tall landscape (min-height:521 + wide together)
    vp("T-768x1024", 768, 1024, "tablet"),
    vp("T-1024x768", 1024, 768, "tablet"),
    vp("T-1180x820", 1180, 820, "tablet"),
    // wide / admin desktop (min-width:1000/1100/1600 rules)
    vp("W-1280", 1280, 800, "wide"),
    vp("W-1440", 1440, 900, "wide"),
    vp("W-1920", 1920, 1080, "wide"),
    // boundary sweeps: width breakpoints in prod CSS
    ...[350, 351, 359, 360, 361, 374, 375, 379, 380, 381, 399, 400, 401, 419, 420, 421, 479, 480, 481, 519, 520,
        521, 559, 560, 561, 599, 600, 601, 619, 620, 621, 639,
        640, 641, 699, 700, 701, 719, 720, 721, 759, 760, 761, 819, 820, 859, 860, 861,
        899, 900, 901, 902, 959, 960, 979, 980, 981, 999, 1000, 1001,
        1023, 1024, 1025, 1079, 1080, 1081, 1099, 1100, 1101, 1239, 1240,
        1269, 1270,
        1399, 1400, 1401,
        1439, 1440, 1441, 1599, 1600, 1601, 1799, 1800, 1801]
        .map((w) => vp(`B-w${w}`, w, 800, "boundary")),
    // boundary sweeps: height breakpoints (landscape split)
    ...[335, 336, 339, 340, 341, 380, 381, 384, 385, 499, 500, 501, 519, 520, 521, 559, 560, 561, 599, 600,
        601, 699, 700, 701, 799, 800, 801, 899, 900].map((h) => vp(`B-h${h}`, 900, h, "boundary")), // Step446C practice max-height:800
    // dynamic variants the harness never emulated
    vp("P-420-safearea", 420, 912, "portrait",
        { safeArea: { top: 59, bottom: 34, left: 0, right: 0 } }),
    vp("L-912-safearea", 912, 420, "landscape",
        { safeArea: { top: 0, bottom: 21, left: 59, right: 59 } }),
    vp("P-390-keyboard", 390, 844, "portrait",
        { keyboardOpen: true, visibleH: 500 }),
    vp("L-844-keyboard", 844, 390, "landscape",
        { keyboardOpen: true, visibleH: 200 }),
    vp("P-420-zoom200", 420, 912, "portrait", { textScale: 2 })
]);

// ---- small helpers ------------------------------------------
const read = (root, rel) => {
    const p = path.join(root, rel);
    return existsSync(p) ? readFileSync(p, "utf8") : "";
};
function walkJs(dir, out = []) {
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) {
            if (name !== "tests" && name !== "node_modules") {
                walkJs(p, out);
            }
        } else if (name.endsWith(".js")) out.push(p);
    }
    return out;
}
const lineOf = (text, index) =>
    text.slice(0, index).split("\n").length;

// ---- fonts: tuples used vs files imported -------------------
const FAMILY_BY_PKG = {
    "barlow-condensed": "Barlow Condensed",
    "barlow": "Barlow",
    "jetbrains-mono": "JetBrains Mono"
};
/**
 * @param {string} arenaFontsText
 * @param {string} [ownFaces] - our own @font-face sheet, when
 *   arenaFonts imports it: a file there can carry a range of weights
 */
export function parseFontImports(arenaFontsText, ownFaces = "") {
    const set = new Set();
    for (const [, face] of ownFaces.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
        const family = face.match(/font-family:\s*"([^"]+)"/)?.[1];
        const style = face.match(/font-style:\s*(\w+)/)?.[1] || "normal";
        const [from, to] = (face.match(/font-weight:\s*([\d ]+)/)?.[1] || "400")
            .trim().split(/\s+/).map(Number);
        for (let w = from; family && w <= (to || from); w += 100) {
            set.add(`${family}|${w}|${style}`);
        }
    }
    const re = /@fontsource\/(barlow-condensed|barlow|jetbrains-mono)\/(\d+)(-italic)?\.css/g;
    for (const m of arenaFontsText.matchAll(re)) {
        set.add(`${FAMILY_BY_PKG[m[1]]}|${m[2]}|${m[3] ? "italic" : "normal"}`);
    }
    return set;
}
function familyOf(value, varMap) {
    if (!value) return null;
    if (value.includes("Barlow Condensed")) return "Barlow Condensed";
    if (value.includes("JetBrains Mono")) return "JetBrains Mono";
    if (/\bBarlow\b/.test(value)) return "Barlow";
    if (value.includes("${DISPLAY")) return "Barlow Condensed";
    if (value.includes("${BODY")) return "Barlow";
    if (value.includes("${MONO")) return "JetBrains Mono";
    const m = value.match(/var\((--[\w-]+)/);
    if (m) {
        if (varMap[m[1]]) return varMap[m[1]];
        if (/(^--fb$|-body$)/.test(m[1])) return "Barlow";
        if (/(^--fc$|-display$)/.test(m[1])) return "Barlow Condensed";
        if (/-mono$/.test(m[1])) return "JetBrains Mono";
    }
    return null;
}
export function buildVarMap(texts) {
    const varMap = {};
    // Two passes so --x: var(--arena-font-body) chains resolve.
    for (let pass = 0; pass < 2; pass += 1) {
        for (const text of texts) {
            const re = /(--[\w-]+)\s*:\s*([^;{}]+)/g;
            for (const m of text.matchAll(re)) {
                const fam = familyOf(m[2], varMap);
                if (fam) varMap[m[1]] = fam;
            }
        }
    }
    return varMap;
}
// Determinate tuples only: family + weight (+style) in the
// same CSS block, or a font: shorthand. Weight-only rules
// inherit their family from a parent the static scan cannot
// prove; those are counted, not failed (audit C section 4).
export function fontTuples(files) {
    // files: [{rel, text}]
    const varMap = buildVarMap(files.map((f) => f.text));
    const tuples = new Map(); // tuple -> [{rel,line}]
    let weightOnly = 0;
    for (const { rel, text } of files) {
        for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
            const block = m[1];
            if (!block.includes("font")) continue;
            let fam = null, weight = null, style = "normal";
            const mf = block.match(/font-family\s*:\s*([^;]+)/);
            if (mf) fam = familyOf(mf[1], varMap);
            const mw = block.match(
                /font-weight\s*:\s*(\d{3}|bold|normal)/);
            if (mw) {
                weight = mw[1] === "bold" ? 700
                    : mw[1] === "normal" ? 400 : Number(mw[1]);
            }
            if (/font-style\s*:\s*italic/.test(block)) style = "italic";
            const ms = block.match(/(?<![-\w])font\s*:\s*([^;]+)/);
            if (ms && !ms[1].includes("inherit")) {
                const v = ms[1];
                if (/\bitalic\b/.test(v.split("/")[0])) style = "italic";
                const w2 = v.match(/\b([1-9]00)\b/);
                if (w2) weight = Number(w2[1]);
                else if (/\bbold\b/.test(v)) weight = 700;
                const f2 = familyOf(v, varMap);
                if (f2) fam = f2;
                if (weight === null) weight = 400;
            }
            if (fam && weight) {
                const key = `${fam}|${weight}|${style}`;
                if (!tuples.has(key)) tuples.set(key, []);
                tuples.get(key).push(
                    { rel, line: lineOf(text, m.index) });
            } else if (weight && !fam) weightOnly += 1;
        }
    }
    return { tuples, weightOnly };
}
export function fontViolations(files, imports) {
    const { tuples, weightOnly } = fontTuples(files);
    const bad = [];
    for (const [key, hits] of tuples) {
        if (!imports.has(key)) bad.push({ tuple: key, hits });
    }
    return { bad, tuples, weightOnly };
}

// ---- bot timing: real step loop, not pin maths --------------
// Sweep steps run immediately first, then every AIM_STEP_MS:
// elapsed sweep = (steps-1)*step. Hold must cover the rest
// of the called-pocket preview (audit A section 4: 2176ms
// fire vs 2200ms popup on step425).
export function botFireMs({ sweepMs, holdBaseMs, previewMs,
    stepMs = 16, extraMs = 0, timestampBased = false,
    marginMs = 0, elapsedFormula = false,
    jitterMs = 0 }) {
    // Real loop: first sweep step runs immediately, so the
    // sweep really elapses (steps-1)*stepMs, not sweepMs.
    const steps = Math.max(1, Math.round(sweepMs / stepMs));
    const elapsed = (steps - 1) * stepMs;
    // aimHoldMs: elapsed-formula code subtracts the REAL
    // elapsed (and adds the margin); step425 code subtracted
    // the nominal sweepMs, firing 8ms early. Model what the
    // source actually says - never assume the fix.
    const hold = elapsedFormula || timestampBased
        ? Math.max(holdBaseMs,
            previewMs + marginMs - elapsed + extraMs)
        : Math.max(holdBaseMs, previewMs - sweepMs + extraMs);
    if (!timestampBased) return elapsed + hold;
    // Timestamp hold (aimHoldRemainingMs from aim start): at
    // sweep end the remaining wait is recomputed from the
    // clock, so timer jitter in the sweep cannot fire early.
    // With jitterMs of sweep delay the fire is still
    // >= preview+margin (or later, if the base hold wins).
    const actualElapsed = elapsed + jitterMs;
    const remaining = Math.max(hold,
        previewMs + marginMs - actualElapsed);
    return actualElapsed + remaining;
}
export function parseAimHold(practiceText, botText) {
    const num = (re, dflt) => {
        const m = practiceText.match(re);
        return m ? Number(m[1].replace(/_/g, "")) : dflt;
    };
    const previewMs = num(/CALL_PREVIEW_MS\s*=\s*([\d_]+)/, 2200);
    const sweepMs = num(/AIM_SWEEP_MS\s*=\s*([\d_]+)/, 520);
    const holdMs = num(/AIM_HOLD_MS\s*=\s*([\d_]+)/, 320);
    const stepM = (practiceText + botText)
        .match(/AIM_STEP_MS\s*=\s*([\d_]+)/);
    const stepMs = stepM ? Number(stepM[1]) : 16;
    const fn = practiceText.match(
        /function aimHoldMs[\s\S]{0,700}?\n\}/);
    const body = fn ? fn[0] : "";
    // Margin constant (Step427: BOT_FIRE_MARGIN_MS = 2 *
    // AIM_STEP_MS). Evaluate only number/step arithmetic.
    let marginMs = 0;
    const mm = practiceText.match(
        /BOT_FIRE_MARGIN_MS\s*=\s*([\d_]+(?:\s*\*\s*(?:[\d_]+|AIM_STEP_MS))?|AIM_STEP_MS(?:\s*\*\s*[\d_]+)?)/);
    if (mm && /BOT_FIRE_MARGIN_MS/.test(body)) {
        marginMs = mm[1].split("*").map((part) => {
            const p = part.trim();
            return p === "AIM_STEP_MS" ? stepMs
                : Number(p.replace(/_/g, ""));
        }).reduce((a, b) => a * b, 1);
    }
    // Elapsed formula: hold subtracts aimSweepElapsedMs (the
    // real (steps-1)*step), not the nominal sweepMs.
    const elapsedFormula =
        /CALL_PREVIEW_MS(?:\s*\+\s*BOT_FIRE_MARGIN_MS)?\s*-\s*aimSweepElapsedMs\(sweepMs\)/
            .test(body);
    // Timestamp-based hold is only credited when BOTH paths
    // (practice MODEL + bot) record aim start and recompute
    // the remaining hold from the clock at sweep end, and the
    // remaining function itself floors at preview+margin.
    const remainingFn = practiceText.match(
        /function aimHoldRemainingMs[\s\S]{0,700}?\n\}/);
    const timestampBased = Boolean(remainingFn) &&
        /CALL_PREVIEW_MS(?:\s*\+\s*BOT_FIRE_MARGIN_MS)?\s*-\s*elapsed/
            .test(remainingFn[0]) &&
        /const aimStartedAt = this\.now\(\)/.test(practiceText) &&
        /aimHoldRemainingMs\(\s*aimStartedAt/.test(practiceText) &&
        /const aimStartedAt = this\.now\(\)/.test(botText) &&
        /aimHoldRemainingMs\(aimStartedAt/.test(botText);
    let extraMs = 0;
    const em = body.match(
        /CALL_PREVIEW_MS\s*-\s*sweepMs\s*\+\s*([\d_]+)/);
    if (em) extraMs = Number(em[1].replace(/_/g, ""));
    if (/CALL_PREVIEW_MS\s*-\s*sweepMs\s*\+\s*AIM_STEP_MS/.test(body)) {
        extraMs += stepMs;
    }
    if (/CALL_PREVIEW_MS\s*-\s*sweepMs\s*\+\s*2\s*\*\s*AIM_STEP_MS/
        .test(body)) extraMs += stepMs; // second step (first added above if matched)
    return { previewMs, sweepMs, holdMs, stepMs, extraMs,
        marginMs, elapsedFormula,
        timestampBased, bodyFound: Boolean(fn) };
}

// ---- main detector ------------------------------------------
export async function runDeepQa(root) {
    const checks = [];
    const add = (group, id, name, ok, detail = "", warn = false) =>
        checks.push({ group, id, name,
            status: ok ? "pass" : warn ? "warn" : "fail", detail });

    const uiDir = path.join(root, "src/game3d/ui");
    const uiFiles = walkJs(uiDir).map((p) => ({
        rel: path.relative(root, p), text: readFileSync(p, "utf8")
    }));
    const gameFiles = walkJs(path.join(root, "src/game3d"))
        .map((p) => ({ rel: path.relative(root, p),
            text: readFileSync(p, "utf8") }));
    const main3d = read(root, "src/game3d/main3d.js");
    const ui = (name) => read(root, `src/game3d/ui/${name}`);
    const uiAll = uiFiles.map((f) => f.text).join("\n");

    // ===== fonts =====
    {
        const entry = ui("arenaFonts.js");
        const imports = parseFontImports(entry,
            /^import "\.\/fonts\/archivo\.css";/m.test(entry)
                ? ui("fonts/archivo.css") : "");
        const files = [...gameFiles,
            { rel: "src/style.css", text: read(root, "src/style.css") },
            { rel: "index.html", text: read(root, "index.html") }];
        const { bad, tuples, weightOnly } =
            fontViolations(files, imports);
        add("fonts", "font-tuples-vs-imports",
            "every determinate (family,weight,style) tuple has an imported font file",
            bad.length === 0,
            bad.map((b) => `${b.tuple} x${b.hits.length} e.g. ` +
                `${b.hits[0].rel}:${b.hits[0].line}`).join("; ") ||
            `${tuples.size} tuples, ${imports.size} imports, ` +
            `${weightOnly} weight-only rules (inherit, unproven)`);
        add("fonts", "arena-fonts-imported",
            "arenaFonts imported once by the entry",
            /arenaFonts/.test(main3d));
        add("fonts", "arena-tokens-comment",
            "arenaTokens no longer claims fonts are not loaded",
            !/no font file, no\s*\n?\s*\/\/ @font-face|FONTS: NOT LOADED/
                .test(ui("arenaTokens.js")),
            "stale comment masks load failure (audit C C6)", true);
        const harness = read(root, "scripts/step412-screenshot-harness.mjs");
        add("fonts", "harness-fonts-ready",
            "screenshot harness waits for document.fonts.ready",
            /fonts\.ready|fonts\.status/.test(harness),
            "screenshots can pass on fallback metrics", true);
    }

    // ===== dead hero / buttons (audit B C1-C3, I1-I2, S1) ====
    {
        const cue = ui("CueShop.js");
        add("dead", "cue-hero-tap",
            "cue preview hero card is a real tap target (handler+role+label)",
            /hero\.addEventListener\(\s*"click"/.test(cue) &&
            /hero\.setAttribute\(\s*"role",\s*"button"\)/.test(cue) &&
            /Preview \$\{/.test(cue) &&
            /\.b353-cue-hero\s*\{[^}]*cursor:\s*pointer/.test(cue));
        add("dead", "cue-row-preview",
            "cue rows preview into the hero (heroSkin state, Preview buttons)",
            /heroSkinId/.test(cue) && /`Preview \$\{skin\.name\}`/.test(cue));
        const shop = ui("ShopView.js");
        const rewardsView = ui("RewardsView.js");
        const rewardsClient = read(root,
            "src/network/RewardsClient.js");
        const rewardsRoute = read(root,
            "server/routes/rewards.routes.js");
        const boardService = read(root,
            "server/services/BoardDesignService.js");
        add("dead", "owned-board-skin-use",
            "owned board skin has a Use/equip tap (not a dead Owned tag)",
            // UI: USE/IN USE in BOTH panes that list boards.
            /design\.owned[\s\S]{0,900}?(IN USE|USE)/
                .test(shop) &&
            /_equipBoard/.test(shop) &&
            /inUse \? "IN USE" : "USE"/.test(rewardsView) &&
            !/design\.owned \? "OWNED"/.test(rewardsView) &&
            // Client + route + ownership-checked service: the
            // tap must land on a real equip API, not a label.
            /equipBoard\(designId\)/.test(rewardsClient) &&
            /\/rewards\/boards\/\$\{id\(designId\)\}\/equip/
                .test(rewardsClient) &&
            /"\/boards\/:designId\/equip"/.test(rewardsRoute) &&
            /static async equip\(db, userId, designId\)/
                .test(boardService) &&
            /board_design_purchases[\s\S]{0,200}design_id = \$2/
                .test(boardService) &&
            !/else if \(design\.owned\) \{\s*card\.appendChild\(protoTag\(this\.doc, "Owned", "m"\)\);\s*\} else/.test(shop),
            "shop+rewards USE, equipBoard client, equip route, " +
            "ownership-checked service");
        const settings = ui("SettingsView.js");
        add("dead", "settings-alerts-note",
            "phone-alerts iPhone note rendered (its CSS class is used)",
            settings.includes("On iPhone, add 8BallX to your Home") &&
            (settings.match(/p3d-settings__alerts-note/g) || []).length >= 3);
        add("dead", "settings-account-values",
            "settings ACCOUNT rows carry masked email + muted count data",
            /accountEmailMasked|maskedEmail/.test(settings) &&
            /mutedCount/.test(settings));
        add("dead", "profile-settings-icon",
            "profile SETTINGS tile is not the robot-practice art",
            !/settings:\s*"robot-practice-cpu"/.test(ui("ProfileView.js")));
        add("dead", "currency-hud-portrait-gear",
            "portrait subpages keep a visible settings gear (no last-child hide)",
            !/p3d-chud__icon-btn:last-child\s*\{[^}]*display:\s*none/
                .test(ui("CurrencyHud.js")));
        // Venues refresh race (audit A section 2): the main
        // fetch must carry a pending/sequence guard or delegate
        // to the guarded ProtoVenues.refreshActivity.
        const block = main3d.match(
            /refreshVenuesActivity\s*=\s*\(\)\s*=>\s*\{[\s\S]{0,1600}?\n        \};/);
        const b = block ? block[0] : "";
        add("dead", "venues-refresh-race-guard",
            "all-venues activity fetch has a pending/sequence guard",
            /seq|pending|inFlight|requestId|generation/.test(b) ||
            /venuesView\.refreshActivity\(\)/.test(b),
            b ? "direct getActivity, out-of-order answers can clear fresh counts"
              : "refreshVenuesActivity not found");
        add("dead", "no-dead-markers",
            "no href=\"#\" / TODO / FIXME in player UI + entry",
            !/href="#"|href='#'/.test(uiAll + main3d) &&
            !/\bTODO\b|\bFIXME\b/.test(uiAll));
    }

    // ===== tablist semantics (audit B K1-K3, S3) =============
    {
        const ko = ui("TournamentLobbyView.js");
        add("tablist", "knockout-tablist",
            "knockout 4/8/16 is a real tablist (tab/tabpanel/aria-selected/keys)",
            /role",\s*"tablist"|role=tablist|setAttribute\("role", "tablist"\)/.test(ko) &&
            /paintTab|aria-selected/.test(ko) &&
            /wireTabKeys|ArrowRight|ArrowLeft/.test(ko) &&
            /wireTabPanel|labelTabPanel|tabpanel/.test(ko));
        add("tablist", "knockout-tab-filters-page",
            "knockout tab filters Coming up too (grid loops the selected size)",
            /for \(const tournament of inSize\)/.test(ko) &&
            !/for \(const tournament of this\.tournaments\)/.test(ko));
        add("tablist", "knockout-default-4",
            "knockout opens on 4 players, not first server tournament",
            /this\._koSize = 4/.test(ko) &&
            !/_koSize\s*=\s*\[4, 8, 16\]\.includes\(\s*first/.test(ko));
        const settings = ui("SettingsView.js");
        add("tablist", "settings-radiogroup",
            "settings segments are radiogroup/radio with aria-checked + keys",
            /radiogroup/.test(settings) && /"radio"/.test(settings) &&
            /aria-checked/.test(settings) &&
            /ArrowRight|ArrowLeft|wireTabKeys|roving/.test(settings));
        const shop = ui("ShopView.js");
        add("tablist", "shop-tabs",
            "shop Cues/Skins/Badges/Avatars keep tablist semantics",
            /tablist|wireTabKeys|paintTab/.test(shop));
    }

    // ===== uppercase 1v1 (audit B V1-V2) =====================
    {
        const stake = read(root, "src/match/StakeConfig.js");
        const display = [...uiFiles,
            { rel: "src/match/StakeConfig.js", text: stake }]
            .flatMap(({ rel, text }) =>
                [...text.matchAll(/["'`]([^"'`\n]*\b1V(?:1|3|7|15)\b[^"'`\n]*)["'`]/g)]
                    .filter((m) => !/viewBox|<svg|^[Mm][\d.]/.test(m[1]))
                    .map((m) => `${rel}:${lineOf(text, m.index)} "${m[1].slice(0, 40)}"`));
        add("1v1", "no-capital-v-display",
            "no display string renders 1V1/1V3/1V7/1V15 (small v only)",
            display.length === 0, display.slice(0, 6).join("; "));
        const result = ui("MatchResultView.js");
        const shared = ui("missingScreensShared.js");
        const exempt = (t) => /mode[^{]*\{[^}]*text-transform:\s*none/.test(t);
        add("1v1", "uppercase-pill-exemption",
            "win/loss/void + loss pills exempt the 1v1 token from uppercase CSS",
            exempt(result) && exempt(shared),
            `MatchResultView exempt=${exempt(result)} ` +
            `missingScreensShared exempt=${exempt(shared)}`);
    }

    // ===== subheading step labels (audit A section 9) ========
    {
        const hits = uiFiles.flatMap(({ rel, text }) =>
            [...text.matchAll(/["'`]([123] · [^"'`]+)["'`]/g)]
                .map((m) => `${rel}:${lineOf(text, m.index)} "${m[1]}"`));
        add("subheadings", "no-step-labels",
            "no \"1 · Players/Who\" / \"2 · Entry\" step-label subheadings anywhere in UI",
            hits.length === 0, hits.join("; "));
    }

    // ===== breakpoint / viewport matrix (audit C section 3) =
    {
        const cssText = uiAll + read(root, "src/style.css") +
            gameFiles.filter((f) => f.rel.includes("/camera/"))
                .map((f) => f.text).join("\n");
        const bps = new Map(); // "max-width:900" -> count
        for (const m of cssText.matchAll(
            /@media[^{]*?\((min|max)-(width|height):\s*(\d+)px\)/g)) {
            const k = `${m[1]}-${m[2]}:${m[3]}`;
            bps.set(k, (bps.get(k) || 0) + 1);
        }
        const widths = new Set(VIEWPORT_MATRIX.map((v) => v.w));
        const heights = new Set(VIEWPORT_MATRIX.map((v) => v.h));
        const uncovered = [];
        for (const k of bps.keys()) {
            const [kind, dim, val] = k.split(/[-:]/);
            const n = Number(val);
            const set = dim === "width" ? widths : heights;
            // bracket: value itself + the other side of the line
            const need = kind === "max" ? [n, n + 1] : [n - 1, n];
            if (!need.every((x) => set.has(x))) uncovered.push(k);
        }
        add("breakpoints", "matrix-brackets-css",
            "viewport matrix brackets every @media breakpoint in prod CSS",
            uncovered.length === 0,
            uncovered.length ? `uncovered: ${uncovered.join(", ")}`
                : `${bps.size} breakpoints, ${VIEWPORT_MATRIX.length} viewports`);
        const kinds = new Set(VIEWPORT_MATRIX.map((v) => v.kind));
        add("breakpoints", "matrix-p-l-wide",
            "matrix covers portrait+landscape+tablet+wide+boundary+keyboard+safe-area",
            ["portrait", "landscape", "tablet", "wide", "boundary"]
                .every((k) => kinds.has(k)) &&
            VIEWPORT_MATRIX.some((v) => v.w >= 1100) &&
            VIEWPORT_MATRIX.some((v) => v.keyboardOpen) &&
            VIEWPORT_MATRIX.some((v) => v.safeArea));
    }

    // ===== route/button inventory vs CONNECTION-MAP ==========
    {
        const viewState = ui("ViewState.js");
        const viewBlock = viewState.match(
            /export const VIEW = Object\.freeze\(\{([\s\S]*?)\}\);/);
        const views = viewBlock
            ? [...viewBlock[1].matchAll(/^\s{4}([A-Z_]+):/gm)]
                .map((m) => m[1]) : [];
        const missing = EXPECTED_VIEWS.filter((v) => !views.includes(v));
        const extra = views.filter((v) => !EXPECTED_VIEWS.includes(v));
        add("inventory", "view-registry-vs-map",
            `VIEW registry matches CONNECTION-MAP (${EXPECTED_VIEWS.length} pages, no CHAT)`,
            missing.length === 0 && extra.length === 0,
            [missing.length && `missing ${missing}`,
             extra.length && `unmapped new ${extra} - update CONNECTION-MAP + EXPECTED_VIEWS`]
                .filter(Boolean).join("; ") || `${views.length} views`);
        const registered = new Set([...main3d.matchAll(
            /viewState\.register\(\s*VIEW\.([A-Z_]+)/g)].map((m) => m[1]));
        const unregistered = views.filter((v) => !registered.has(v));
        add("inventory", "every-view-registered",
            "every VIEW is registered/mounted in main3d (no CHALLENGE_SENT blank page)",
            unregistered.length === 0,
            unregistered.join(", ") || `${registered.size} registered`);
        const unshown = views.filter((v) =>
            ((main3d + uiAll).match(new RegExp(`VIEW\\.${v}\\b`, "g")) || [])
                .length < 2);
        add("inventory", "every-view-reachable",
            "every VIEW is shown/navigated to somewhere (no orphan page)",
            unshown.length === 0, unshown.join(", "));
        const popupsText = ui("ProtoPopups.js");
        const reg = popupsText.match(
            /PROTO_POPUP_SCREENS = Object\.freeze\(\[([\s\S]*?)\]\)/);
        const popups = reg
            ? [...reg[1].matchAll(/"([\w-]+)"/g)].map((m) => m[1]) : [];
        add("inventory", "popup-registry-vs-map",
            "popup registry matches CONNECTION-MAP live doors; dormant stay out",
            EXPECTED_POPUPS.every((p) => popups.includes(p)) &&
            DORMANT_POPUPS.every((p) => !popups.includes(p)),
            `registry: ${popups.join(",")}`);
        const doorless = popups.filter((p) => !uiFiles.some(
            (f) => !f.rel.endsWith("ProtoPopups.js") &&
                f.text.includes(`"${p}"`)) && !main3d.includes(`"${p}"`));
        add("inventory", "every-popup-has-door",
            "every registered popup id is referenced by a door outside its registry",
            doorless.length === 0, doorless.join(", "));
        const navIds = new Set([...main3d.matchAll(
            /id === "([\w-]+)"/g)].map((m) => m[1]));
        add("inventory", "nav-id-inventory",
            "navigate-id inventory does not shrink (CONNECTION-MAP doors)",
            navIds.size >= 40, `${navIds.size} navigate ids`);
        const listeners = (uiAll + main3d).match(
            /addEventListener\(\s*["'](?:click|pointerup|touchend)/g) || [];
        const creations = uiAll.match(
            /el\(\s*["']button["']|createElement\(\s*["']button["']/g) || [];
        const protoOn = uiAll.match(/on\s*:\s*\{\s*click/g) || [];
        add("inventory", "button-inventory-floors",
            "button/handler inventory does not silently shrink (565-control audit)",
            listeners.length >= 350 && creations.length >= 400 &&
            protoOn.length >= 50,
            `${listeners.length} listeners, ${creations.length} button creations, ${protoOn.length} proto on:click`);
        add("inventory", "honest-gated-labels",
            "money/Facebook/spin honest-gated SOON labels still present",
            /BUY · SOON|BUY·SOON/.test(uiAll) && /SOON/.test(uiAll) &&
            /Facebook/.test(uiAll));
    }

    // ===== safe-area budgeting (audit A section 7) ===========
    {
        let detail = "", ok = false, constantsOk = false;
        try {
            const url = pathToFileURL(path.join(
                root, "src/game3d/camera/hudSafeArea.js"));
            url.searchParams.set("dq", `${Date.now()}-${Math.random()}`);
            const m = await import(url.href);
            const P = m.hudSafeArea(420, 912,
                { top: 59, bottom: 34, left: 0, right: 0 });
            const L = m.hudSafeArea(912, 420,
                { top: 0, bottom: 21, left: 59, right: 59 });
            const bandP = { w: 420 - P.left - P.right,
                h: 912 - P.top - P.bottom };
            const tableP = Math.min(bandP.w, bandP.h * (5.8 / 10.6) * 1.8);
            constantsOk = Boolean(m.PORTRAIT_INSETS &&
                m.LANDSCAPE_COLUMN && m.LANDSCAPE_TOP);
            // Budget insets INSIDE the reserved HUD band (audit
            // fix direction): device insets must not be added
            // on top of 118/74 (P) or the 84px columns (L),
            // beyond a small tolerance. Step425: P top 171 /
            // bottom 108, L sides 137 -> table shrinks and the
            // portrait slack piles up on the right (alignX 0).
            ok = P.top <= 195 && P.bottom <= 70 &&
                bandP.h >= 647 && L.left <= 174 && L.right <= 152; // Step458A phone-landscape reserves (left column spaced, right power/SHOOT) + budgeted caps
            detail = `iPhone insets: P top=${P.top} bottom=${P.bottom} ` +
                `left=${P.left} right=${P.right} alignX=${P.alignX} ` +
                `band=${bandP.w}x${bandP.h}; L left=${L.left} ` +
                `right=${L.right} bottom=${L.bottom}`;
            void tableP;
        } catch (e) {
            detail = `hudSafeArea import failed: ${e.message}`;
        }
        add("safe-area", "budgeting-constants",
            "safe-area constants exported (PORTRAIT_INSETS/LANDSCAPE_*)",
            constantsOk);
        add("safe-area", "iphone-inset-budgeting",
            "iPhone safe-area insets budgeted inside the HUD band, not added on top",
            ok, detail);
    }

    // ===== timing: bot popup + pocket (audit A 3-4) =========
    {
        const practice = read(root, "src/game3d/practice/PracticeMatch.js");
        const bot = read(root, "src/game3d/bots/BotMatch.js");
        const t = parseAimHold(practice, bot);
        const cases = [
            { sweepMs: t.sweepMs, holdBaseMs: t.holdMs },
            { sweepMs: 220, holdBaseMs: 120 },
            { sweepMs: 800, holdBaseMs: 900 }
        ].map((c) => ({ ...c,
            fire: botFireMs({ ...c, previewMs: t.previewMs,
                stepMs: t.stepMs, extraMs: t.extraMs,
                marginMs: t.marginMs,
                elapsedFormula: t.elapsedFormula,
                timestampBased: t.timestampBased }),
            // 137ms of timer jitter in the sweep: the
            // timestamp hold must still not fire early.
            jitterFire: botFireMs({ ...c,
                previewMs: t.previewMs, stepMs: t.stepMs,
                extraMs: t.extraMs, marginMs: t.marginMs,
                elapsedFormula: t.elapsedFormula,
                timestampBased: t.timestampBased,
                jitterMs: 137 }) }));
        add("timing", "bot-after-popup",
            "bot/MODEL never fires before the called-pocket popup ends (real step loop)",
            t.bodyFound && t.marginMs > 0 &&
            cases.every((c) => c.fire >= t.previewMs + t.marginMs &&
                c.jitterFire >= t.previewMs + t.marginMs),
            cases.map((c) =>
                `sweep${c.sweepMs}->fire${c.fire}ms` +
                `(jitter ${c.jitterFire}ms)`).join(", ") +
            ` vs preview ${t.previewMs}ms + margin ${t.marginMs}ms` +
            (t.timestampBased
                ? " (timestamp hold, both paths)" : "") +
            (t.elapsedFormula ? " (elapsed formula)" : ""));
        const scene = read(root, "src/game3d/gameplay/GameplayScene.js");
        const pocketCtl = read(root,
            "src/game3d/gameplay/PocketController.js");
        const flash = ui("PocketFlash.js");
        const dropStartFlash =
            /onPocket[\s\S]{0,600}?(effects\.pocket|pocketFlash|flash\.pocket|PocketFlash)/
                .test(scene + main3d) ||
            /effects\.pocket|flash\.pocket/.test(pocketCtl);
        add("timing", "pocket-flash-at-drop-start",
            "pocket burst fires at drop start (onPocket), not after the 300ms drop",
            dropStartFlash,
            dropStartFlash ? "" :
            "flash only via pocketed set at drop end, ball already gone");
        const scratchReachable = dropStartFlash ||
            !/if \(!record\.isCueBall\)\s*\{\s*this\.pocketed\.add/
                .test(pocketCtl);
        add("timing", "scratch-flash-reachable",
            "cue-ball scratch flash can actually fire (cue not excluded)",
            scratchReachable);
        const celebrationGated =
            /celebrat/i.test(flash) ||
            /new PocketFlash\(\{[^}]*celebrat/.test(main3d) ||
            /pocketFlash\.setCelebrationMode|effects\.setCelebrationMode/.test(main3d + scene);
        add("timing", "pocket-celebration-gate",
            "shot-celebrations Off/Small gates the pocket burst",
            celebrationGated);
        const drop = pocketCtl.match(/DURATION:\s*([\d.]+)/);
        const flashMs = flash.match(/FLASH_MS\s*=\s*(\d+)/);
        const burstMs = flash.match(/BURST_MS\s*=\s*(\d+)/);
        add("timing", "pocket-constants",
            "pocket timing constants sane (drop/flash/burst)",
            Boolean(drop && flashMs && burstMs) &&
            Number(flashMs[1]) <= Number(burstMs[1]),
            `drop=${drop && drop[1]}s flash=${flashMs && flashMs[1]}ms burst=${burstMs && burstMs[1]}ms`);
    }

    const summary = {
        pass: checks.filter((c) => c.status === "pass").length,
        fail: checks.filter((c) => c.status === "fail").length,
        warn: checks.filter((c) => c.status === "warn").length
    };
    return { root, checks, summary };
}

// ---- CLI ------------------------------------------------------
const isMain = process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    const args = process.argv.slice(2);
    const rootArg = args.indexOf("--root");
    const onlyArg = args.indexOf("--only");
    const root = rootArg >= 0
        ? path.resolve(args[rootArg + 1])
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const only = onlyArg >= 0
        ? new Set(args[onlyArg + 1].split(",")) : null;
    const { checks, summary } = await runDeepQa(root);
    const shown = only ? checks.filter((c) => only.has(c.group)) : checks;
    if (args.includes("--json")) {
        console.log(JSON.stringify(
            { root, summary, checks: shown,
              viewports: VIEWPORT_MATRIX }, null, 2));
    } else {
        console.log(`\nDEEP QA  root=${root}\n`);
        let group = "";
        for (const c of shown) {
            if (c.group !== group) { group = c.group; console.log(`[${group}]`); }
            console.log(`  ${c.status.toUpperCase().padEnd(4)} ${c.id} - ${c.name}` +
                (c.detail ? `\n       ${c.detail}` : ""));
        }
        console.log(`\n${summary.pass} pass, ${summary.fail} fail, ${summary.warn} warn`);
    }
    process.exit(summary.fail ? 1 : 0);
}
