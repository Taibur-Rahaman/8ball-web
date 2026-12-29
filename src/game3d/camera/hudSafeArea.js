// ============================================================
// WHERE THE TABLE MAY GO ON SCREEN (2026-12-07)
// ============================================================
//
// The HUD's reserved edges, in CSS pixels, for
// GameplayCamera.setSafeArea(). Moved out of main3d.js so it can be
// tested, and changed for a phone held upright after the owner saw
// a strip of empty screen to the table's left and another under it.
//
// ---- PORTRAIT (the GameplayPortrait board) ----
//
// The cards, then EXIT, the match line and the sound button stay
// above, and the prize, the power bar and the spin control stand in
// a column down the right edge. The table now takes everything else: from 8px
// off the left edge to that column, and from under the EXIT row to
// 8px off the bottom - the strip that used to be kept under it for
// the spin control is gone, since the control sits in the column
// beside the table, not below it.
//
// The table keeps its shape, so it fills one of those directions
// and has a little room over in the other. The room goes beside the
// controls (alignX 0, the table against the left edge) and above
// the table (alignY 1, standing on the bottom edge), never in a
// strip at its left or under it. The cue runs off the bottom of the
// screen when the player shoots up the table, as on the board.
//
// ---- LANDSCAPE ----
//
// Unchanged: the whole canvas, minus the cards' strip on tall
// screens.
//
// ---- NOTCHES AND THE HOME BAR (Step427A budgeting) ----
//
// Device insets used to ADD on top of the HUD reserves, so on an
// iPhone (top 59 / bottom 34) the 420x912 band shrank to
// 388x633 and the table fell to ~352x633 with a 60px right gap -
// the full-bleed fill only existed at env()=0 in the harness.
// Now insets are BUDGETED INSIDE the reserves: only the caps in
// DEVICE_INSET_BUDGET move the table (the HUD CSS caps its env()
// offsets by the same amounts, arenaTheme Step420C block), the
// rest of the notch/home-bar zone is full-bleed table under the
// island / home bar, as in other full-screen games. Caps are
// sized from the 420x912 / 912x420 slack: portrait band height
// slack over the 388-wide table is 22px (14 top + 8 bottom);
// landscape side slack over the 380-tall table is 60px (30 a
// side) and vertical slack is 0, so the home bar budgets to 0.
// Result on iPhone insets: P table still 388x698 filling the
// width, L table still 684x380 filling the height.

/**
 * Portrait, before any notch (ui/arenaTheme.js): the top bar - the
 * cards, then EXIT, the match line and its hint, and the sound
 * button - ends at about 108px, and the rack peeks some 15px above
 * the table, so the table starts at 126 (it was 150 before the bar
 * was made compact, 2026-12-07). The spin control is 62px wide and
 * 10px in from the right edge, plus 8px of air: the column is 80px.
 */
// 2026-12-08, a little bigger again at the owner's request: the top
// bar sits 6px higher, the column is 66px (spin 56px, 6px in, 4px of
// air) and the table runs to 4px off the left and bottom edges.
// Step 334 (FinalMatch same-to-same): cards (10+93) + EXIT/chat
// row (40) above; right rail 58+10; preset/SHOOT row + called
// strip below. Board sits between them, never under the HUD.
// Step420C (Sir issues 9+17): compact cards (68px) + EXIT row end
// at ~124; the right controls ride over the rail instead of owning
// a 76px column, and the called strip owns only the bottom 74.
// 420x912: table 388x698 at x8 (was 334x601) - full-bleed, no
// space gaps. 390x844 fits its band almost exactly (358x644).
// Step446D: heading y4 + cards to ~100, bottom EXIT/strip bar 42,
// right rail clamp(54px,15dvw,64px) never overlaps board (Sir 13-15).
// right here is the 420px nominal; hudSafeArea computes it per width.
// Step448 (Sir 27 Dec 23:12, Claude FinalMatch exact): design
// cards 94 + row2 40 above, hint/SHOOT strip 48 below, slim
// 52px rail right. Short portrait compresses cards/row.
// Step449B (cycle17, Sir: divided/empty sides, table shrunk):
// compact aligned cards + heading in row2, 50px rail, board max.
// Step450B cycle18: heading at very top (20) + slim cards (64) +
// row2 (36), 52px rail, board maximum. Short P top116/bottom48.
// Step455A cycle23 (Claude deviations, bigger-table variant):
// heading (20) + design cards 182x97 + EXIT row 42 above, called
// bar 51 below, slim 54px sidebar right. 390x844: table 334x601
// at 2,181 on its dark plate, sidebar 336..390. Short portrait
// keeps compact cards (top136/bottom48) so the board stays large.
export const PORTRAIT_INSETS = Object.freeze({ top: 181, right: 54, bottom: 62, left: 2 });
export const portraitRailReserve = (width) => 54;

/**
 * Sideways on a phone: the screen is this tall or less (the same
 * breakpoint as the stylesheet's), and each column of controls is
 * 84px wide, 6px in, with 6px of air.
 */
export const LANDSCAPE_PHONE_HEIGHT = 520;
// Step420C landscape: 84px control columns, cards overlay only
// the top rail (table top 36, corner pockets stay visible below
// the 44-48px cards). 912x420: table 684x380 (was 641x356).
// Step446D landscape: horizontal bottom panel 60, heading/cards top 54,
// sides 6 - panel never overlaps board (Sir 13-15).
// Step448: slim 56px side columns hugging the table (design
// columns, compressed), cards row above, no bottom panel eating
// board height - table maximum, gutters only what aspect leaves.
export const LANDSCAPE_COLUMN = 52;
export const LANDSCAPE_TOP = 58;
export const LANDSCAPE_BOTTOM = 3;

/** Step427A: how much of each device inset may move the table. */
export const DEVICE_INSET_BUDGET = Object.freeze({
    portraitTop: 14,
    portraitBottom: 8,
    portraitSide: 8,
    landscapeSide: 30,
    landscapeBottom: 0
});

/** The HUD's own edges before a notch moves them (see the CSS). */
const HUD_TOP = 6;
const HUD_RIGHT = 6;

const PROBE_ID = "p3d-safe-probe";

/**
 * Step458A: four distinct board designs, by device class and
 * orientation. Phone = short edge <=520 (the landscape-phone
 * breakpoint); everything else is PC/tablet. Effective app dims
 * (swapped when the whole screen is rotated) decide, so a
 * rotated phone keeps the phone-landscape design.
 */
export const BOARD_LAYOUT_CLASSES = Object.freeze([
    "p3d-board--phone-portrait", "p3d-board--phone-landscape",
    "p3d-board--pc-portrait", "p3d-board--pc-landscape"
]);
export function boardLayoutClass(width, height, orientation = null) {
    const phone = Math.min(width, height) <= LANDSCAPE_PHONE_HEIGHT;
    // Step460A FINAL ratio (Sir, 29 Dec): PC/desktop-site
    // always the Claude landscape board; phone portrait
    // held upright, phone landscape when auto-rotated
    // sideways. No manual toggle branch.
    void orientation;
    if (!phone) return "p3d-board--pc-landscape";
    return `p3d-board--phone-${height > width ? "portrait" : "landscape"}`;
}

/**
 * @param {number} width - the canvas, CSS px
 * @param {number} height
 * @param {{top?: number, right?: number, bottom?: number, left?: number}} [device]
 *   the device's own safe-area insets (readDeviceInsets)
 * @param {"portrait"|"landscape"|null} [forcedOrientation]
 *   the Settings presentation choice (§2, 2026-12-15). When it
 *   disagrees with the viewport shape the letterbox rules
 *   below apply; when it agrees (or is null) the layout is
 *   exactly the aspect-derived one.
 * @returns {{top: number, right: number, bottom: number, left: number,
 *   alignX?: number, alignY?: number}}
 */
export function hudSafeArea(width, height, device = {},
    forcedOrientation = null) {

    const inset = (side) => Math.max(0, Number(device && device[side]) || 0);
    // Budgeted extras (Step427A): capped, never the raw inset.
    const extraTop = Math.min(
        Math.max(0, inset("top") - HUD_TOP),
        DEVICE_INSET_BUDGET.portraitTop);
    const extraBottom = Math.min(inset("bottom"),
        DEVICE_INSET_BUDGET.portraitBottom);
    const extraRight = Math.min(
        Math.max(0, inset("right") - HUD_RIGHT),
        DEVICE_INSET_BUDGET.portraitSide);
    const extraLeft = Math.min(inset("left"),
        DEVICE_INSET_BUDGET.portraitSide);
    const sideExtra = (side) => Math.min(
        Math.max(0, inset(side) - 6),
        DEVICE_INSET_BUDGET.landscapeSide);

    // ---- FORCED COMBINATIONS (§2) ----
    //
    // Landscape table in a tall viewport (letterbox): the
    // table lies in a centred band. The portrait HUD bars own
    // the room above (cards, clock, EXIT, sound) and below
    // (spin, shoot, fine aim), so the reserved edges are top
    // and bottom bars - NOT the landscape side columns, which
    // would crush a narrow screen table to a sliver. The
    // power bar is shortened into the bottom bar by the
    // presentation CSS (camera/presentationOrientation.js).
    if (forcedOrientation === "landscape" && height > width &&
        Math.min(width, height) <= LANDSCAPE_PHONE_HEIGHT) {
        return {
            top: LANDSCAPE_TOP + extraTop,
            right: LANDSCAPE_COLUMN + extraRight,
            bottom: LANDSCAPE_BOTTOM + extraBottom,
            left: LANDSCAPE_COLUMN + extraLeft,
            alignX: 0.5,
            alignY: 0.5,
            tight: true
        };
    }

    // Portrait table in a wide viewport (pillarbox): the
    // table stands in a centred column. The portrait insets
    // still describe the HUD (cards above, controls column on
    // the right of the table), but the spare room is split
    // either side - alignX 0.5, not the phone alignX 0 - so
    // the column sits in the middle of the wide screen.
    if (forcedOrientation === "portrait" && width >= height &&
        Math.min(width, height) <= LANDSCAPE_PHONE_HEIGHT) {
        return {
            top: PORTRAIT_INSETS.top + extraTop,
            right: portraitRailReserve(width) + extraRight,
            bottom: PORTRAIT_INSETS.bottom + extraBottom,
            left: PORTRAIT_INSETS.left + extraLeft,
            alignX: 0.5,
            alignY: 0.5
        };
    }

    // Step460A ratio rule: PC never takes portrait reserves -
    // a stale stored portrait choice still frames the
    // landscape board with the landscape reserves below.

    // Step459A PC tall window: Claude landscape layout centred
    // in the stage (landscape board, cards above, side
    // columns, strip/called below), upright full width.
    if (height > width && Math.min(width, height) > LANDSCAPE_PHONE_HEIGHT) {
        return {
            top: 92 + extraTop, right: 112 + extraRight,
            bottom: 76 + extraBottom, left: 112 + extraLeft,
            alignX: 0.5, alignY: 0.5
        };
    }

    if (height > width) {
        // Step480 Safari: browser chrome leaves 664-763px page
        // heights; the full 181px header reserve shrank the
        // table and left a 66-98px empty side strip. Compact
        // header (CSS max-height:800) up to 800, full design
        // header only on tall/home-screen pages.
        const short = height <= 800;
        return {
            top: (short ? 136 : PORTRAIT_INSETS.top) + extraTop,
            right: portraitRailReserve(width) + extraRight,
            bottom: (short ? 48 : PORTRAIT_INSETS.bottom) + extraBottom,
            left: PORTRAIT_INSETS.left + extraLeft,
            // With device insets any leftover slack is split
            // both sides instead of dumped on the right
            // (Step427A); env()=0 keeps the controls-side room.
            alignX: inset("top") + inset("bottom") > 0 ? 0.5 : 0,
            alignY: 0.5
        };
    }

    // A phone held sideways (2026-12-08): a column of controls each
    // side (EXIT, a player card and the spin control; sound, the
    // other card and the power bar), the table between them.
    if (height <= LANDSCAPE_PHONE_HEIGHT) {
        // Step455A bigger table: cards row 44 + air above, table
        // height-limited (844x390: 602x335 at 131,52); the aspect
        // slack splits 54/46 into the two control columns, which
        // the HUD centres its controls in. Short landscape keeps
        // the compact 52px columns so controls still fit.
        // Step480 Safari sideways: no 340px cliff. 844x340 gave
        // a 532px table, 844x342 only 452px because reserves
        // jumped to slack columns. Top reserve now eases
        // 46->58px between 340 and 390px page height and side
        // columns stay at the Claude design 112px, so table
        // width is continuous in page height.
        const k = Math.max(0, Math.min(1, (height - 340) / 50));
        return {
            top: Math.round(46 + (LANDSCAPE_TOP - 46) * k),
            right: 112 + sideExtra("right"),
            bottom: Math.round(2 + (LANDSCAPE_BOTTOM - 2) * k) +
                Math.min(inset("bottom"),
                    DEVICE_INSET_BUDGET.landscapeBottom),
            left: 112 + sideExtra("left"),
            tight: true
        };
    }

    // Step458A PC landscape: header row above, control columns
    // both sides, strip/called row below the board.
    return height >= 600
        ? { top: 92, right: 112, bottom: 76, left: 112 }
        : { top: 84, right: 104, bottom: 68, left: 104 };

}

/**
 * The device's safe-area insets in CSS px, read from a hidden probe
 * whose padding is env(safe-area-inset-*). Zero wherever there is
 * no notch or home bar, or no DOM.
 *
 * @param {Document} [doc]
 */
export function readDeviceInsets(doc = typeof document !== "undefined" ? document : null) {

    const none = { top: 0, right: 0, bottom: 0, left: 0 };

    try {

        if (!doc || !doc.body || typeof getComputedStyle !== "function") {
            return none;
        }

        let probe = doc.getElementById(PROBE_ID);

        if (!probe) {
            probe = doc.createElement("div");
            probe.id = PROBE_ID;
            probe.setAttribute("aria-hidden", "true");
            probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;" +
                "visibility:hidden;pointer-events:none;" +
                "padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) " +
                "env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);";
            doc.body.appendChild(probe);
        }

        const style = getComputedStyle(probe);
        const px = (value) => Math.max(0, parseFloat(value) || 0);

        return {
            top: px(style.paddingTop),
            right: px(style.paddingRight),
            bottom: px(style.paddingBottom),
            left: px(style.paddingLeft)
        };

    } catch {
        return none;
    }

}
