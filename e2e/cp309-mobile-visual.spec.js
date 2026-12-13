import fs from "node:fs";
import path from "node:path";

import { test, expect } from "@playwright/test";

import { CP309_PAIRS, CP309_STAKE }
    from "./support/testEnvironment.js";

import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// CP309-C - REAL MOBILE GAMEPLAY VISUAL QA
// ============================================================
//
// TEMPORARY DIAGNOSTIC SPEC. Visual / layout QA only.
//
// Everything here runs against the REAL stack: the real scratch
// database, real authenticated users signing in through the real
// login form, real matchmaking, real paidGame:start, the real
// GameplayScene and the real Pool3D. Nothing is mocked, faked or
// bypassed.
//
// ---- WHAT THIS SPEC DOES NOT DO ----
//
// No rAF probes, no renderer wrappers, no physics patches, no
// render suppression, no timers, no CPU loops. CP302 already
// established the graphics-path difference and this checkpoint is
// not a performance experiment.
//
// It also does not fix anything. If a measurement exposes a
// defect it is recorded and reported; the isolated visual fix is
// the next checkpoint's job.
//
// ---- THE ONE MUTATION, DECLARED ----
//
// Section 12 (venue sweep) calls window.pool3d.applyEnvironment().
// Every other page.evaluate in this file is read-only, which is
// the convention gameplay-shot.spec.js sets and states.
// applyEnvironment is a public method whose own contract (
// Pool3D.js:491-512) is that it writes colour, roughness,
// metalness and light intensity onto objects that already exist,
// builds nothing, disposes nothing, and touches no physics, ball
// radius, pocket geometry, cue, aiming or money value. It is the
// existing mechanism, and no venue CONFIGURATION is modified.
//
// ---- HELPERS ARE COPIED, NOT IMPORTED ----
//
// gameplay-shot.spec.js:1700-1708 refuses cross-spec helper
// imports, because importing across specs loads the other suite's
// test registrations. watch/report/signIn/gameplaySnapshot/
// enteredGameplay below are copies of that file's helpers.
//
// ---- USER ACCOUNTS: ONE PAIR PER TEST (CP309-D) ----
//
// CP309-C reused a single pair across all four tests. A visual
// audit never finishes its match, so the first test left one
// PLAYING; signing the same users in again made the server
// rehydrate them straight back into it
// ([rehydrate] user=... recovered into live match=...), the
// client returned to VIEW.MATCH, and `.p3d-lobby` was never
// visible. 390x844, 430x932 and the venue sweep all died in
// signIn() on that one assertion.
//
// The assertion was right; the state was wrong. Each test now
// takes its OWN pair of accounts (CP309_PAIRS), so no test can
// inherit another's live match. All four share the HIGH ROLLER
// queue key, which is safe because they run serially and a
// finished test's match is PLAYING - never WAITING - so it cannot
// be matched into.
//
// Run this file on its own:
//
//   npx playwright test e2e/cp309-mobile-visual.spec.js \
//     --config=cp309c-d3d11-playwright.config.js --workers=1

const BASE_URL = "http://127.0.0.1:5173";

const STAKE = CP309_STAKE;

const ROOM = ".p3d-room--jakarta .p3d-room__play";
const SEARCH = ".p3d-overlay";

const OUT_DIR = path.join("test-results", "cp309-c");

const VIEWPORTS = Object.freeze([
    { label: "375x667", width: 375, height: 667 },
    { label: "390x844", width: 390, height: 844 },
    { label: "430x932", width: 430, height: 932 }
]);

const VENUE_IDS = Object.freeze([
    "london", "sydney", "lisbon", "tokyo", "las-vegas", "jakarta",
    "toronto", "cairo", "dubai", "shanghai", "paris", "rio",
    "istanbul", "venice", "monaco", "manhattan"
]);

/**
 * Every selector CP309-C measures. `all` marks the ones that can
 * legitimately appear more than once (the two player cards).
 * Absence is recorded, never failed - several are state-gated.
 */
const SELECTORS = Object.freeze([
    { sel: ".p3d-hud" },
    { sel: ".p3d-hud__players" },
    { sel: ".p3d-player", all: true },
    { sel: ".p3d-player--active" },
    { sel: ".p3d-turnclock" },
    { sel: ".p3d-power" },
    { sel: ".p3d-power__label" },
    { sel: ".p3d-english" },
    { sel: ".p3d-english__tip" },
    { sel: ".p3d-mobile-balls" },
    { sel: ".p3d-strip" },
    { sel: ".p3d-call" },
    { sel: ".p3d-hud__tournament" },
    { sel: ".p3d-btn", all: true },
    { sel: "canvas" }
]);

function ensureOutDir() {
    fs.mkdirSync(OUT_DIR, { recursive: true });
}

// ------------------------------------------------------------
// Copied helpers
// ------------------------------------------------------------

/** Collects everything that would make a page result a lie. */
function watch(page, label) {

    const state = {
        label,
        consoleErrors: [],
        pageErrors: [],
        crashed: false
    };

    page.on("console", (m) => {
        if (m.type() === "error") {
            state.consoleErrors.push(m.text());
        }
    });

    page.on("pageerror", (e) => state.pageErrors.push(e.message));
    page.on("crash", () => { state.crashed = true; });

    return state;

}

function report(state) {
    return `[${state.label}] crashed=${state.crashed} ` +
        `pageerrors=${state.pageErrors.length} ` +
        `consoleErrors=${state.consoleErrors.length}` +
        (state.pageErrors.length
            ? "\n  " + state.pageErrors.join("\n  ") : "") +
        (state.consoleErrors.length
            ? "\n  " + state.consoleErrors.join("\n  ") : "");
}

/** Signs in through the REAL login form and waits for the lobby. */
async function signIn(page, user, state) {

    await page.goto("/", { waitUntil: "domcontentloaded" });

    const identifier = page.getByPlaceholder("Username or email");
    const password = page.getByPlaceholder("Password");

    await expect(identifier, report(state)).toBeVisible();

    await identifier.fill(user.username);
    await password.fill(user.password);

    const [response] = await Promise.all([
        page.waitForResponse((r) =>
            r.url().includes("/api/auth/login") &&
            r.request().method() === "POST"),
        page.getByRole("button", { name: "SIGN IN" }).click()
    ]);

    expect(
        response.status(),
        `[${state.label}] POST /api/auth/login returned ` +
        `${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby"), report(state))
        .toBeVisible();

    // The lobby opens on its modes (2X/4X/8X/16X); choosing 2X
    // shows the venue carousel and its PLAY buttons.
    await page.locator(".p3d-lobby__mode--2x").click();

}

/** READ-ONLY view of the gameplay handoff. */
function gameplaySnapshot(page) {

    return page.evaluate((scope) => {

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");

        const scene = window.poolGame || null;
        const pool = window.pool3d || null;
        const adapter = scene ? scene.net : null;
        const r = adapter ? adapter.lastServerResult : null;

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,
            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,

            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,

            // CP309-C additions, both plain reads.
            poolRunning: pool ? pool.running : null,
            poolGamePresent: Boolean(scene),
            environmentId: pool && pool.environment
                ? pool.environment.id : null,

            gameOver: r ? r.gameOver : null,
            resultBallInHand: r ? r.ballInHand : null,
            ballInHandActive: scene && scene.ballInHand
                ? scene.ballInHand.active : null
        };

    }, SEARCH);

}

/** Waits for the handoff into gameplay to be COMPLETE. */
function enteredGameplay(page, state) {

    return expect
        .poll(async () => {

            const s = await gameplaySnapshot(page);

            // adapterMatchId is set only by
            // GameplayScene.initializeNetwork(), reached only from
            // paidGame:started; currentPlayerId only from
            // pool:syncState. Neither can be true without the
            // server. pool3d.running is CP309-C's own addition and
            // is what section 3 of the brief asks for.
            return Boolean(
                s.overlayDisplay === "none" &&
                s.lobbyDisplay === "none" &&
                s.adapterMatchId &&
                s.currentPlayerId &&
                s.poolRunning === true &&
                s.gameOver !== true
            );

        }, {
            message:
                `${state.label} never completed the gameplay ` +
                `handoff.\n${report(state)}`,
            timeout: 30_000
        })
        .toBe(true);

}

// ------------------------------------------------------------
// CP309-C probes - all read-only
// ------------------------------------------------------------

/** Section 5: viewport, canvas and LIVE WebGL evidence. */
function environmentProbe(page) {

    return page.evaluate(() => {

        const out = {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio,

            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            scrollHeight: document.documentElement.scrollHeight,
            clientHeight: document.documentElement.clientHeight,

            canvas: null,
            webgl: null
        };

        const canvas = document.querySelector("canvas");

        if (canvas) {

            const r = canvas.getBoundingClientRect();

            out.canvas = {
                x: r.x, y: r.y,
                width: r.width, height: r.height,
                right: r.right, bottom: r.bottom,
                clientWidth: canvas.clientWidth,
                clientHeight: canvas.clientHeight,
                attrWidth: canvas.width,
                attrHeight: canvas.height
            };

            // ---- THE LIVE CONTEXT, NOT A THROWAWAY CANVAS ----
            //
            // The [CP68 ENV] diagnostic in gameplay-shot.spec.js
            // creates a fresh <canvas> and also prints a HARDCODED
            // flags line that still says swiftshader. Reading the
            // renderer's own live context is what makes this
            // authoritative.
            try {

                const ctx =
                    canvas.getContext("webgl2") ||
                    canvas.getContext("webgl");

                if (ctx) {

                    const dbg = ctx.getExtension(
                        "WEBGL_debug_renderer_info");

                    out.webgl = {
                        version: ctx.getParameter(ctx.VERSION),
                        vendor: ctx.getParameter(ctx.VENDOR),
                        renderer: ctx.getParameter(ctx.RENDERER),
                        unmaskedVendor: dbg
                            ? ctx.getParameter(
                                dbg.UNMASKED_VENDOR_WEBGL)
                            : null,
                        unmaskedRenderer: dbg
                            ? ctx.getParameter(
                                dbg.UNMASKED_RENDERER_WEBGL)
                            : null,
                        unmasked: Boolean(dbg),
                        contextType:
                            typeof WebGL2RenderingContext !==
                                "undefined" &&
                            ctx instanceof WebGL2RenderingContext
                                ? "WebGL2" : "WebGL1",
                        drawingBufferWidth: ctx.drawingBufferWidth,
                        drawingBufferHeight: ctx.drawingBufferHeight
                    };

                }

            } catch (e) {
                out.webgl = {
                    error: String(e && e.message ? e.message : e)
                };
            }

        }

        return out;

    });

}

/** Sections 6 + 7: rects, computed style and viewport escape. */
function rectAudit(page, selectors) {

    return page.evaluate((specs) => {

        const vw = window.innerWidth;
        const vh = window.innerHeight;

        const describe = (el, sel, index) => {

            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);

            const visible =
                cs.display !== "none" &&
                cs.visibility !== "hidden" &&
                Number(cs.opacity) > 0 &&
                r.width > 0 && r.height > 0;

            return {
                selector: sel,
                index,
                exists: true,
                x: r.x, y: r.y,
                width: r.width, height: r.height,
                right: r.right, bottom: r.bottom,
                visible,
                opacity: cs.opacity,
                pointerEvents: cs.pointerEvents,
                zIndex: cs.zIndex,
                display: cs.display,
                text: (el.textContent || "").trim().slice(0, 60),

                // Section 7. Only meaningful when visible, but
                // recorded either way so nothing is inferred.
                offLeft: r.left < 0,
                offTop: r.top < 0,
                offRight: r.right > vw,
                offBottom: r.bottom > vh
            };

        };

        const results = [];

        for (const spec of specs) {

            const nodes = spec.all
                ? [...document.querySelectorAll(spec.sel)]
                : [document.querySelector(spec.sel)].filter(Boolean);

            if (nodes.length === 0) {
                results.push({
                    selector: spec.sel,
                    index: 0,
                    exists: false
                });
                continue;
            }

            nodes.forEach((el, i) => {
                results.push(describe(el, spec.sel, i));
            });

        }

        return { viewport: { vw, vh }, results };

    }, selectors);

}

/** Do two rects intersect? Pure geometry, no DOM. */
function intersects(a, b) {

    if (!a || !b || !a.exists || !b.exists) {
        return null;
    }

    if (!a.visible || !b.visible) {
        return false;
    }

    return !(
        a.right <= b.x ||
        b.right <= a.x ||
        a.bottom <= b.y ||
        b.bottom <= a.y
    );

}

/**
 * Section 8A. Measures the english tip against its own widget at
 * the CURRENT selection, then at maximum deflection in four
 * directions.
 *
 * ---- WHY THIS TOUCHES scene.shot / englishUI ----
 *
 * There is no public "set english" API that does not go through a
 * pointer gesture, and a real gesture on a live authoritative turn
 * would be an input event, not a measurement. This writes the
 * widget's own mirrored x/y and calls its own _render(), which is
 * exactly what a drag does internally - and it RESTORES the
 * original values afterwards. It never emits, so ShotController3D
 * and the server payload are untouched. If the restore is ever
 * seen to fail, the returned `restored` flag says so.
 */
function englishDeflectionProbe(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const ui = scene ? scene.englishUI : null;
        const root = document.querySelector(".p3d-english");
        const tip = document.querySelector(".p3d-english__tip");

        if (!ui || !root || !tip) {
            return {
                ok: false,
                reason: "english widget or tip not present"
            };
        }

        const widget = root.getBoundingClientRect();
        const radius = Math.min(widget.width, widget.height) / 2;

        const measure = () => {

            const t = tip.getBoundingClientRect();

            const cx = widget.x + widget.width / 2;
            const cy = widget.y + widget.height / 2;

            const tcx = t.x + t.width / 2;
            const tcy = t.y + t.height / 2;

            return {
                tipCentre: { x: tcx, y: tcy },
                tipRect: {
                    x: t.x, y: t.y,
                    width: t.width, height: t.height,
                    right: t.right, bottom: t.bottom
                },
                distanceFromCentre: Math.hypot(tcx - cx, tcy - cy),
                // The property CP309-B fixed: the tip CENTRE must
                // not leave the drawn ball.
                centreInsideBall:
                    Math.hypot(tcx - cx, tcy - cy) <= radius + 0.5,
                // Stricter, reported but not asserted: the whole
                // dot inside the widget box.
                fullyInsideWidget:
                    t.x >= widget.x - 0.5 &&
                    t.y >= widget.y - 0.5 &&
                    t.right <= widget.right + 0.5 &&
                    t.bottom <= widget.bottom + 0.5
            };

        };

        const original = { x: ui.x, y: ui.y };

        const current = measure();

        const extremes = {};

        try {

            for (const [name, v] of Object.entries({
                right: { x: 1, y: 0 },
                left: { x: -1, y: 0 },
                up: { x: 0, y: 1 },
                down: { x: 0, y: -1 }
            })) {

                ui.x = v.x;
                ui.y = v.y;
                ui._render();

                extremes[name] = measure();

            }

        } finally {

            ui.x = original.x;
            ui.y = original.y;
            ui._render();

        }

        return {
            ok: true,
            widget: {
                x: widget.x, y: widget.y,
                width: widget.width, height: widget.height,
                right: widget.right, bottom: widget.bottom
            },
            radius,
            original,
            restored: ui.x === original.x && ui.y === original.y,
            current,
            extremes,

            // Whether the shot controller's authoritative values
            // were disturbed. Must be untouched.
            shotEnglishX: scene.shot ? scene.shot.englishX : null,
            shotEnglishY: scene.shot ? scene.shot.englishY : null
        };

    });

}

/** Section 14: real hit testing, no gesture performed. */
function hitTestProbe(page) {

    return page.evaluate(() => {

        const at = (sel) => {

            const el = document.querySelector(sel);

            if (!el) {
                return { selector: sel, exists: false };
            }

            const r = el.getBoundingClientRect();

            if (r.width === 0 || r.height === 0) {
                return {
                    selector: sel, exists: true, zeroSized: true
                };
            }

            const cx = Math.round(r.x + r.width / 2);
            const cy = Math.round(r.y + r.height / 2);

            const hit = document.elementFromPoint(cx, cy);

            const name = hit
                ? hit.tagName + (
                    hit.className
                        ? "." + String(hit.className).trim()
                            .split(/\s+/).join(".")
                        : "")
                : null;

            return {
                selector: sel,
                exists: true,
                point: { x: cx, y: cy },
                elementAtPoint: name,
                // true when the centre of the control actually
                // belongs to the control or one of its children
                reachable: Boolean(
                    hit && (hit === el || el.contains(hit))),
                pointerEvents: getComputedStyle(el).pointerEvents
            };

        };

        return {
            english: at(".p3d-english"),
            power: at(".p3d-power"),
            powerLabel: at(".p3d-power__label"),
            tournament: at(".p3d-hud__tournament"),
            canvas: at("canvas")
        };

    });

}

/** Section 8B: hidden vs interactive pointer behaviour. */
function hiddenPointerProbe(page) {

    return page.evaluate(() => {

        const read = (sel) => {

            const el = document.querySelector(sel);

            if (!el) {
                return { selector: sel, exists: false };
            }

            const cs = getComputedStyle(el);

            return {
                selector: sel,
                exists: true,
                classes: el.className,
                hiddenClass: el.classList.contains("p3d-hidden"),
                opacity: cs.opacity,
                pointerEvents: cs.pointerEvents,
                // The CP309-B contract: hidden => none.
                contractHeld: el.classList.contains("p3d-hidden")
                    ? cs.pointerEvents === "none"
                    : true
            };

        };

        return {
            english: read(".p3d-english"),
            power: read(".p3d-power"),
            powerLabel: read(".p3d-power__label")
        };

    });

}

/** Section 9: the player cards, as rendered. */
function playerCardProbe(page) {

    return page.evaluate(() => {

        const cards = [...document.querySelectorAll(".p3d-player")];

        return cards.map((card, i) => {

            const r = card.getBoundingClientRect();

            const pick = (sel) => {
                const el = card.querySelector(sel);
                if (!el) {
                    return null;
                }
                const er = el.getBoundingClientRect();
                return {
                    text: (el.textContent || "").trim(),
                    x: er.x, y: er.y,
                    width: er.width, height: er.height,
                    right: er.right, bottom: er.bottom,
                    scrollWidth: el.scrollWidth,
                    clientWidth: el.clientWidth,
                    // text-overflow: ellipsis leaves scrollWidth
                    // greater than clientWidth when truncated
                    truncated: el.scrollWidth > el.clientWidth + 1,
                    display: getComputedStyle(el).display
                };
            };

            const name = pick(".p3d-player__name");
            const turn = pick(".p3d-player__turn");

            return {
                index: i,
                active: card.classList.contains("p3d-player--active"),
                classes: card.className,
                x: r.x, y: r.y,
                width: r.width, height: r.height,
                right: r.right, bottom: r.bottom,
                name,
                turn,
                // Is the name box inside its own card?
                nameInsideCard: name
                    ? (name.x >= r.x - 0.5 &&
                        name.right <= r.right + 0.5)
                    : null
            };

        });

    });

}

function log(title, value) {
    console.log(
        `\n[CP309-C] ${title}\n` +
        JSON.stringify(value, null, 2) + "\n");
}

// ============================================================
// THE MATCH
// ============================================================

/**
 * Brings up a real match at `viewport` and returns both pages.
 * A fresh pair of contexts every time, so no viewport reuses
 * another's match.
 */
async function openMatch(browser, viewport, db, pair) {

    // ---- CP309-D PRE-FLIGHT: THIS PAIR MUST BE CLEAN ----
    //
    // The CP309-C failure showed up 30 s later as an unexplained
    // ".p3d-lobby is not visible" timeout inside signIn(). If a
    // previous test ever leaks a live match onto these accounts
    // again, this says so immediately and names the match.
    const live = await db.query(
        `SELECT m.id, m.status
         FROM matches m
         JOIN match_players mp ON mp.match_id = m.id
         JOIN users u ON u.id = mp.user_id
         WHERE u.username = ANY($1)
         AND m.status IN ('WAITING', 'PLAYING')`,
        [[pair.a.username, pair.b.username]]
    );

    expect(
        live.rows,
        `${pair.a.username}/${pair.b.username} already belong to a ` +
        `live match. The client would be rehydrated into it and ` +
        `the lobby would never appear - which is exactly the ` +
        `CP309-C failure. Rows: ${JSON.stringify(live.rows)}`
    ).toEqual([]);

    const contextA = await browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: viewport.width, height: viewport.height }
    });

    const contextB = await browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: viewport.width, height: viewport.height }
    });

    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const stateA = watch(pageA, `A@${viewport.label}`);
    const stateB = watch(pageB, `B@${viewport.label}`);

    await Promise.all([
        signIn(pageA, pair.a, stateA),
        signIn(pageB, pair.b, stateB)
    ]);

    const proA = pageA.locator(ROOM);
    const proB = pageB.locator(ROOM);

    await Promise.all([
        expect(proA, report(stateA)).toBeEnabled({ timeout: 15_000 }),
        expect(proB, report(stateB)).toBeEnabled({ timeout: 15_000 })
    ]);

    // The PRO queue key must be ours, exactly as
    // gameplay-shot.spec.js guards it.
    const conflicting = await db.query(
        `SELECT m.id FROM matches m
         WHERE m.mode = '1V1'
         AND m.status = 'WAITING'
         AND m.entry_fee = $1
         AND m.created_at > NOW() - INTERVAL '10 minutes'
         AND (
             SELECT COUNT(*) FROM match_players mp
             WHERE mp.match_id = m.id
         ) < 2`,
        [STAKE]
    );

    expect(
        conflicting.rows,
        `another test or process owns the 1V1 queue key at ` +
        `entry_fee ${STAKE}.`
    ).toEqual([]);

    await proA.click();

    await expect(
        pageA.locator(`${SEARCH} .p3d-lobby__status`),
        `A never received a committed acknowledgement\n` +
        report(stateA)
    ).toHaveText("Waiting for an opponent…", {
        timeout: 20_000
    });

    await proB.click();

    await enteredGameplay(pageA, stateA);
    await enteredGameplay(pageB, stateB);

    return { contextA, contextB, pageA, pageB, stateA, stateB };

}

async function closeMatch(m) {

    if (m.contextA) {
        await m.contextA.close().catch(() => {});
    }

    if (m.contextB) {
        await m.contextB.close().catch(() => {});
    }

}

/** Runs the whole audit for one page and returns the findings. */
async function auditPage(page, who, viewport, phase) {

    const env = await environmentProbe(page);
    const rects = await rectAudit(page, SELECTORS);
    const cards = await playerCardProbe(page);
    const hidden = await hiddenPointerProbe(page);
    const hits = await hitTestProbe(page);
    const english = await englishDeflectionProbe(page);
    const snap = await gameplaySnapshot(page);

    const byName = (sel, index = 0) =>
        rects.results.find(
            (r) => r.selector === sel && r.index === index) || null;

    // Section 7: anything visible that leaves the viewport.
    const escapes = rects.results.filter(
        (r) => r.exists && r.visible &&
            (r.offLeft || r.offTop || r.offRight || r.offBottom));

    // Section 8C: the tournament button against the HUD it used
    // to overlap. Null when the button is absent, which is the
    // normal non-tournament case.
    const tournament = byName(".p3d-hud__tournament");

    const overlaps = {
        tournamentVsPlayers:
            intersects(tournament, byName(".p3d-hud__players")),
        tournamentVsPlayer0:
            intersects(tournament, byName(".p3d-player", 0)),
        tournamentVsPlayer1:
            intersects(tournament, byName(".p3d-player", 1)),
        tournamentVsEnglish:
            intersects(tournament, byName(".p3d-english")),
        playersVsMobileBalls:
            intersects(byName(".p3d-hud__players"),
                byName(".p3d-mobile-balls")),
        playersVsTurnclock:
            intersects(byName(".p3d-hud__players"),
                byName(".p3d-turnclock")),
        powerVsEnglish:
            intersects(byName(".p3d-power"), byName(".p3d-english")),
        powerLabelVsPower:
            intersects(byName(".p3d-power__label"),
                byName(".p3d-power")),
        stripVsCall:
            intersects(byName(".p3d-strip"), byName(".p3d-call"))
    };

    const finding = {
        viewport: viewport.label,
        page: who,
        phase,
        env,
        snapshot: snap,
        rects: rects.results,
        escapes,
        overlaps,
        cards,
        hidden,
        hits,
        english
    };

    log(`${viewport.label} ${who} (${phase})`, finding);

    return finding;

}

async function shoot(page, who, viewport, phase) {

    ensureOutDir();

    const file = path.join(
        OUT_DIR,
        `${viewport.label}-${who}-${phase}.png`);

    await page.screenshot({ path: file });

    console.log(`[CP309-C] screenshot ${file}`);

    return file;
}

// ============================================================
// TESTS
// ============================================================

test.describe("CP309-C mobile visual QA", () => {

    for (const [index, viewport] of VIEWPORTS.entries()) {

        // One pair per viewport. CP309_PAIRS is ordered to match
        // VIEWPORTS, and the label is asserted below so a future
        // reorder cannot silently pair a test with the wrong
        // accounts.
        const pair = CP309_PAIRS[index];

        test(`real gameplay visual audit at ${viewport.label}`,
            async ({ browser }) => {

                // Two engine boots plus the audit. The global
                // config timeout is untouched.
                test.slow();

                const scratchName = process.env.E2E_SCRATCH_DB;

                expect(
                    scratchName,
                    "globalSetup did not publish E2E_SCRATCH_DB"
                ).toBeTruthy();

                expect(
                    pair && pair.label,
                    "CP309_PAIRS is not aligned with VIEWPORTS"
                ).toBe(viewport.label);

                const db = scratchPool(scratchName);

                let m = null;

                try {

                    m = await openMatch(browser, viewport, db, pair);

                    // ---- GRAPHICS GATE ----
                    //
                    // Section 1: if this is not D3D11, CP309-C did
                    // not run on the intended path and every
                    // measurement below would be mislabelled.
                    const env = await environmentProbe(m.pageA);

                    log(`${viewport.label} LIVE WEBGL`, env.webgl);

                    expect(
                        env.webgl,
                        "no live WebGL context on the gameplay " +
                        "canvas"
                    ).toBeTruthy();

                    expect(
                        String(env.webgl.unmaskedRenderer || ""),
                        "CP309-C DID NOT RUN ON D3D11 - the live " +
                        "renderer is:\n  " +
                        String(env.webgl.unmaskedRenderer) +
                        "\nRe-run with " +
                        "--config=cp309c-d3d11-playwright.config.js"
                    ).toContain("D3D11");

                    expect(
                        String(env.webgl.unmaskedRenderer || ""),
                        "the live renderer is SwiftShader"
                    ).not.toContain("SwiftShader");

                    // ---- PHASE 1: A ACTIVE ----
                    //
                    // At the handoff, seat 1 (player A) is to
                    // play. pageA therefore shows the local
                    // player's active wording and pageB shows the
                    // opponent's - which is what section 9 asks
                    // to be verified on both sides.
                    const aSnap = await gameplaySnapshot(m.pageA);
                    const bSnap = await gameplaySnapshot(m.pageB);

                    expect(
                        aSnap.isMyTurn,
                        "A should be to play at the break"
                    ).toBe(true);

                    expect(
                        bSnap.isMyTurn,
                        "B should not be to play at the break"
                    ).toBe(false);

                    const findings = {
                        viewport: viewport.label,
                        webgl: env.webgl,
                        pages: []
                    };

                    findings.pages.push(
                        await auditPage(
                            m.pageA, "pageA", viewport, "A-active"));

                    findings.pages.push(
                        await auditPage(
                            m.pageB, "pageB", viewport, "A-active"));

                    const shots = [];

                    shots.push(await shoot(
                        m.pageA, "pageA", viewport, "A-active"));

                    shots.push(await shoot(
                        m.pageB, "pageB", viewport, "A-active"));

                    log(`${viewport.label} SCREENSHOTS`, shots);

                    // ---- PAGE HEALTH ----
                    for (const state of [m.stateA, m.stateB]) {

                        expect(
                            state.crashed,
                            `${state.label}: the renderer crashed`
                        ).toBe(false);

                        expect(
                            state.pageErrors,
                            `${state.label}: uncaught exception(s):` +
                            "\n  " + state.pageErrors.join("\n  ")
                        ).toEqual([]);

                    }

                } finally {

                    await db.end().catch(() => {});

                    if (m) {
                        await closeMatch(m);
                    }

                }

            });

    }

    // ========================================================
    // SECTION 12 - VENUE SWEEP
    // ========================================================

    test("venue sweep at 390x844", async ({ browser }) => {

        test.slow();

        const scratchName = process.env.E2E_SCRATCH_DB;

        expect(scratchName).toBeTruthy();

        const db = scratchPool(scratchName);
        const viewport = VIEWPORTS[1];   // 390x844

        // The venue sweep establishes its OWN gameplay state from
        // its OWN accounts - the fourth CP309 pair - so it does
        // not depend on, and cannot be contaminated by, any
        // viewport test that ran before it.
        const pair = CP309_PAIRS[3];

        expect(
            pair && pair.label,
            "CP309_PAIRS[3] is not the venue-sweep pair"
        ).toBe("venue-sweep");

        let m = null;

        try {

            m = await openMatch(browser, viewport, db, pair);

            const applied = [];

            for (const id of VENUE_IDS) {

                // THE ONE MUTATION. Declared at the top of this
                // file. Cosmetic by Pool3D.applyEnvironment's own
                // contract; no venue CONFIG is modified.
                const result = await m.pageA.evaluate((venueId) => {

                    const pool = window.pool3d;

                    if (!pool ||
                        typeof pool.applyEnvironment !== "function") {
                        return {
                            ok: false,
                            reason: "pool3d.applyEnvironment absent"
                        };
                    }

                    const env = pool.applyEnvironment(venueId);

                    return {
                        ok: true,
                        requested: venueId,
                        appliedId: env ? env.id : null,
                        currentId: pool.environment
                            ? pool.environment.id : null,
                        name: env ? env.name : null
                    };

                }, id);

                expect(
                    result.ok,
                    `could not apply venue ${id}: ${result.reason}`
                ).toBe(true);

                expect(
                    result.appliedId,
                    `venue ${id} did not become current`
                ).toBe(id);

                ensureOutDir();

                const file = path.join(OUT_DIR, `venue-${id}.png`);

                await m.pageA.screenshot({ path: file });

                applied.push({ ...result, screenshot: file });

                console.log(`[CP309-C] venue ${id} -> ${file}`);

            }

            log("VENUE SWEEP", applied);

            // Physics must be untouched by a cosmetic sweep. This
            // is a read, not a re-derivation.
            const after = await gameplaySnapshot(m.pageA);

            expect(
                after.poolRunning,
                "the render loop stopped during the venue sweep"
            ).toBe(true);

            expect(
                after.gameOver,
                "the match ended during the venue sweep"
            ).not.toBe(true);

            for (const state of [m.stateA, m.stateB]) {
                expect(state.crashed,
                    `${state.label} crashed`).toBe(false);
                expect(state.pageErrors,
                    `${state.label}: ` +
                    state.pageErrors.join("; ")).toEqual([]);
            }

        } finally {

            await db.end().catch(() => {});

            if (m) {
                await closeMatch(m);
            }

        }

    });

    // ========================================================
    // CP328 - CLEAN-GEOMETRY VENUE SWEEP
    // ========================================================
    //
    // ---- WHY THIS EXISTS ----
    //
    // CP327 measured the venue decorations from the CP326 renders
    // by projecting each mesh through the real camera and sampling
    // the pixels it is front-most at. That worked for the rail, the
    // inlay and the side-pocket ornament, and FAILED for Diamond,
    // DiamondSocket and CornerOrnament: balls and the cue sit in
    // front of them, so a quarter to a half of each sample was
    // whatever was covering the mesh. It showed up as interquartile
    // ranges of 45-133 on a median of ~10, and a CornerOrnament
    // median that swung 9.77 -> 87.21 between two viewports of the
    // same table.
    //
    // Those features cannot be measured until the things in front
    // of them are out of the frame.
    //
    // ---- WHAT THIS CHANGES, AND WHAT IT DOES NOT ----
    //
    // It sets `visible = false` on the ball, cue and aim-guide
    // meshes. That is a render-tree flag and nothing else: no
    // position, no velocity, no collider, no material, no light, no
    // venue config, no physics step. The balls remain exactly where
    // the simulation has them, and the assertions at the end prove
    // the match is still live and the render loop still running.
    //
    // It is the least invasive option available. MOVING the balls
    // would be a physics mutation; this is the same kind of
    // cosmetic, in-page toggle the venue sweep above already
    // performs with applyEnvironment, and it is reversed before the
    // test ends.
    //
    // ---- THE ONE HONEST DIFFERENCE FROM GAMEPLAY ----
    //
    // three.js excludes an invisible mesh from the shadow map too,
    // so ball and cue SHADOWS are absent from these captures. On
    // the rail top that is the point - a cue shadow lying across
    // the rail is exactly the contamination being removed - but it
    // does mean a clean capture is a DIAGNOSTIC image, not a
    // screenshot of what a player sees. Comparisons within one
    // clean image (feature vs the rail beside it) are unaffected,
    // because both sides of the comparison are lit identically.
    // Absolute luminance against CP326 is not strictly comparable
    // and the report must say so.
    //
    // ---- ITS OWN ACCOUNTS ----
    //
    // CP309_PAIRS[4]. The sweep above leaves slot 4 PLAYING, and
    // reusing it would rehydrate into that match and fail in
    // signIn() 30 s later for reasons that look unrelated.

    test("CP328 clean-geometry venue sweep at 390x844",
        async ({ browser }) => {

            test.slow();

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(scratchName).toBeTruthy();

            const db = scratchPool(scratchName);
            const viewport = VIEWPORTS[1];   // 390x844

            const pair = CP309_PAIRS[4];

            expect(
                pair && pair.label,
                "CP309_PAIRS[4] is not the CP328 clean pair"
            ).toBe("cp328-clean");

            const outDir = path.join("test-results", "cp328-clean");

            let m = null;

            try {

                m = await openMatch(browser, viewport, db, pair);

                // ---- D3D11 OR NOTHING ----
                //
                // Asserted here as well as in the viewport tests,
                // because a clean capture measured off SwiftShader
                // would be worse than no capture: it would look
                // like evidence.
                const env = await environmentProbe(m.pageA);

                log("CP328 LIVE WEBGL", env.webgl);

                expect(
                    env.webgl,
                    "no live WebGL context on the gameplay canvas"
                ).toBeTruthy();

                expect(
                    String(env.webgl.unmaskedRenderer || ""),
                    "CP328 DID NOT RUN ON D3D11 - the live " +
                    "renderer is:\n  " +
                    String(env.webgl.unmaskedRenderer)
                ).toContain("D3D11");

                expect(
                    String(env.webgl.unmaskedRenderer || ""),
                    "the live renderer is SwiftShader"
                ).not.toContain("SwiftShader");

                // ---- CP328.1: A STICKY MASK, NOT A ONE-SHOT ----
                //
                // The first CP328 run on real D3D11 failed its own
                // per-venue assertion: two hidden meshes were
                // visible again. The cause is not applyEnvironment
                // and not a rendering defect - it is that
                // GameplayScene._updateVisuals() runs EVERY FRAME
                // from step() (:3140) and unconditionally writes
                //
                //   this.aim.setVisible(aiming)      :3157
                //   this.cue.setVisible(...)         :3163
                //
                // so AimGuides and Cue are restored by the render
                // loop on the very next frame. Exactly two objects,
                // which is exactly what the run reported. The balls
                // have no per-frame writer, which is why they
                // stayed hidden.
                //
                // Re-applying visible=false after each venue
                // therefore CANNOT work: frames run between the
                // hide and screenshot(), and one of them undoes it.
                // The mask has to outlast the writer.
                //
                // So the fixture makes `visible` a locked accessor
                // on the target objects: the getter returns false,
                // the setter accepts and discards the controller's
                // write. WebGLRenderer.projectObject() returns
                // early on `object.visible === false` and does not
                // descend, so locking the group is sufficient and
                // no child is touched. The original property
                // descriptor and value are stored for exact
                // restoration.
                //
                // Nothing else changes: no transform, no velocity,
                // no collider, no material, no light, no venue
                // config. The controllers keep running and keep
                // believing they are showing the cue; only the
                // pixels differ.
                const installed = await m.pageA.evaluate(() => {

                    const pool = window.pool3d;

                    if (!pool || !pool.scene) {
                        return { ok: false, reason: "no pool3d" };
                    }

                    // The obstruction list is FIXED. It is
                    // gameplay-only and is never widened by
                    // discovery - hiding the thing being measured
                    // is the one failure mode this whole capture
                    // must not have.
                    const isTarget = (name) =>
                        name === "CueBall" ||
                        name.startsWith("Ball_") ||
                        name === "Cue" ||
                        name === "AimGuides";

                    const tableGroup = pool.table && pool.table.group
                        ? pool.table.group
                        : null;

                    const inTable = (object) => {

                        let node = object;

                        while (node) {

                            if (tableGroup && node === tableGroup) {
                                return true;
                            }

                            node = node.parent;

                        }

                        return false;

                    };

                    const state = {
                        entries: [],
                        names: [],
                        refusedTableMeshes: []
                    };

                    pool.scene.traverse((object) => {

                        const name = object.name || "";

                        if (!isTarget(name)) {
                            return;
                        }

                        // Belt and braces: a gameplay-named object
                        // that somehow lives under the table group
                        // is NOT masked, and is reported.
                        if (inTable(object)) {
                            state.refusedTableMeshes.push(name);
                            return;
                        }

                        state.entries.push({
                            object,
                            name,
                            original: object.visible,
                            descriptor:
                                Object.getOwnPropertyDescriptor(
                                    object, "visible") || null
                        });

                    });

                    for (const entry of state.entries) {

                        Object.defineProperty(
                            entry.object, "visible", {
                                configurable: true,
                                enumerable: true,
                                get() { return false; },
                                set() { /* discard */ }
                            });

                        state.names.push(entry.name);

                    }

                    window.__cp328 = state;

                    return {
                        ok: true,
                        names: state.names,
                        refusedTableMeshes: state.refusedTableMeshes,
                        tableGroupFound: Boolean(tableGroup)
                    };

                });

                expect(
                    installed.ok,
                    `could not mask obstructions: ${installed.reason}`
                ).toBe(true);

                expect(
                    installed.tableGroupFound,
                    "pool.table.group not found - the guard that " +
                    "keeps table meshes visible cannot run"
                ).toBe(true);

                expect(
                    installed.refusedTableMeshes,
                    "a gameplay-named object was found inside the " +
                    "table group and was refused: " +
                    installed.refusedTableMeshes.join(", ")
                ).toEqual([]);

                // Non-vacuity: if nothing was masked, the capture
                // is just the CP326 capture again and must not be
                // reported as clean.
                expect(
                    installed.names.length,
                    "no ball/cue/aim meshes were found to mask - " +
                    "the capture would not be clean"
                ).toBeGreaterThan(0);

                log("CP328.1 MASKED", installed.names);

                const applied = [];

                for (const id of VENUE_IDS) {

                    const result = await m.pageA.evaluate(
                        (venueId) => {

                            const pool = window.pool3d;

                            if (!pool || typeof
                                pool.applyEnvironment !==
                                "function") {

                                return {
                                    ok: false,
                                    reason:
                                        "applyEnvironment absent"
                                };

                            }

                            const env_ =
                                pool.applyEnvironment(venueId);

                            return {
                                ok: true,
                                requested: venueId,
                                appliedId: env_ ? env_.id : null
                            };

                        }, id);

                    expect(
                        result.ok,
                        `could not apply venue ${id}: ` +
                        `${result.reason}`
                    ).toBe(true);

                    expect(
                        result.appliedId,
                        `venue ${id} did not become current`
                    ).toBe(id);

                    // ---- CP328.1 PER-VENUE SAFETY REPORT ----
                    //
                    // Checked after every venue, and checked after
                    // at least one frame has been allowed to run,
                    // because a per-frame writer is exactly what
                    // broke the first attempt. Two independent
                    // questions are asked:
                    //
                    //   is every obstruction still masked?
                    //   is any table mesh masked BY US?
                    //
                    // The second matters more than it looks. A
                    // capture can always be made "clean" by hiding
                    // the thing being measured, and that mistake
                    // would be invisible in the screenshot. So the
                    // fixture reports every object it masked and
                    // proves none of them belongs to the table.
                    // Venue decor that the venue itself disables -
                    // RailAccent at pool-hall, Stud below pro - is
                    // not our doing and is deliberately not counted.
                    await m.pageA.evaluate(() =>
                        new Promise((resolve) =>
                            requestAnimationFrame(() =>
                                requestAnimationFrame(resolve))));

                    const audit = await m.pageA.evaluate(() => {

                        const state = window.__cp328;
                        const pool = window.pool3d;
                        const tableGroup = pool.table.group;

                        const unexpectedlyVisible = [];

                        pool.scene.traverse((object) => {

                            const name = object.name || "";

                            if ((name === "CueBall" ||
                                name.startsWith("Ball_") ||
                                name === "Cue" ||
                                name === "AimGuides") &&
                                object.visible) {

                                unexpectedlyVisible.push(name);

                            }

                        });

                        // Every object WE masked, that is part of
                        // the table. Must be empty.
                        const masked = new Set(
                            state.entries.map((e) => e.object));

                        const tableMeshesHidden = [];

                        tableGroup.traverse((object) => {

                            if (masked.has(object)) {
                                tableMeshesHidden.push(
                                    object.name || "(unnamed)");
                            }

                        });

                        return {
                            hidden: state.names,
                            unexpectedlyVisible,
                            tableMeshesHidden
                        };

                    });

                    console.log(`\n[CP328.1] VENUE ${id}`);
                    console.log(`  hidden: ` +
                        `${JSON.stringify(audit.hidden)}`);
                    console.log(`  unexpectedly_visible: ` +
                        `${JSON.stringify(
                            audit.unexpectedlyVisible)}`);
                    console.log(`  table_meshes_hidden: ` +
                        `${JSON.stringify(
                            audit.tableMeshesHidden)}`);

                    expect(
                        audit.unexpectedlyVisible,
                        `venue ${id}: obstruction(s) visible ` +
                        `again: ${audit.unexpectedlyVisible
                            .join(", ")}`
                    ).toEqual([]);

                    expect(
                        audit.tableMeshesHidden,
                        `venue ${id}: the fixture masked table ` +
                        `geometry: ${audit.tableMeshesHidden
                            .join(", ")} - the capture would be ` +
                        "clean because the measured thing is gone"
                    ).toEqual([]);

                    fs.mkdirSync(outDir, { recursive: true });

                    const file = path.join(
                        outDir, `venue-${id}.png`);

                    await m.pageA.screenshot({ path: file });

                    applied.push({ ...result, screenshot: file });

                    console.log(`[CP328] venue ${id} -> ${file}`);

                }

                log("CP328 CLEAN SWEEP", applied);

                // ---- RESTORE TO THE EXACT ORIGINAL STATE ----
                //
                // Not "set everything visible" - that would be a
                // guess that happens to be right today. Each object
                // gets back its own recorded property descriptor
                // and its own recorded value, and the fixture
                // asserts per object that it did.
                const restored = await m.pageA.evaluate(() => {

                    const state = window.__cp328;

                    if (!state) {
                        return { ok: false, reason: "no state" };
                    }

                    const mismatched = [];

                    for (const entry of state.entries) {

                        delete entry.object.visible;

                        if (entry.descriptor) {

                            Object.defineProperty(
                                entry.object, "visible",
                                entry.descriptor);

                        } else {

                            entry.object.visible = entry.original;

                        }

                        if (entry.object.visible !== entry.original) {

                            mismatched.push({
                                name: entry.name,
                                expected: entry.original,
                                actual: entry.object.visible
                            });

                        }

                    }

                    const count = state.entries.length;

                    delete window.__cp328;

                    return { ok: true, count, mismatched };

                });

                expect(
                    restored.ok,
                    `restore could not run: ${restored.reason}`
                ).toBe(true);

                expect(
                    restored.count,
                    "nothing was restored"
                ).toBeGreaterThan(0);

                expect(
                    restored.mismatched,
                    "these objects did not return to their " +
                    "original visible state: " +
                    JSON.stringify(restored.mismatched)
                ).toEqual([]);

                // The controllers write `visible` every frame, so
                // after restoration a frame must be able to change
                // it again - proof the lock is really gone and not
                // merely reporting the right value once.
                const writable = await m.pageA.evaluate(() => {

                    const cue = window.pool3d.scene
                        .getObjectByName("Cue");

                    if (!cue) {
                        return { ok: false, reason: "no Cue" };
                    }

                    const before = cue.visible;

                    cue.visible = !before;
                    const took = cue.visible === !before;

                    cue.visible = before;

                    return { ok: true, took, before };

                });

                expect(
                    writable.ok,
                    `writability check failed: ${writable.reason}`
                ).toBe(true);

                expect(
                    writable.took,
                    "Cue.visible is still locked after restore - " +
                    "the fixture has left the scene modified"
                ).toBe(true);

                log("CP328.1 RESTORED", restored);

                // Physics must be untouched by a cosmetic sweep.
                const after = await gameplaySnapshot(m.pageA);

                expect(
                    after.poolRunning,
                    "the render loop stopped during CP328"
                ).toBe(true);

                expect(
                    after.gameOver,
                    "the match ended during CP328"
                ).not.toBe(true);

                for (const state of [m.stateA, m.stateB]) {

                    expect(state.crashed,
                        `${state.label} crashed`).toBe(false);

                    expect(state.pageErrors,
                        `${state.label}: ` +
                        state.pageErrors.join("; ")).toEqual([]);

                }

            } finally {

                await db.end().catch(() => {});

                if (m) {
                    await closeMatch(m);
                }

            }

        });

});
