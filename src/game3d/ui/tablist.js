// ============================================================
// TABLIST KEYBOARD + ARIA WIRING (Step 241, backlog A9)
// ============================================================
//
// The proto screens render tabs with role=tablist / role=tab
// but, until now, no roving tabindex, no arrow-key movement
// and no tabpanel wiring - every tab was a separate Tab stop
// and assistive tech got no panel relationship. This module
// is the one shared implementation of the WAI-ARIA tabs
// pattern the views opt into:
//
//   * roving tabindex: the selected tab is tabindex=0, the
//     rest -1, so the tablist is a single Tab stop;
//   * Left/Right arrows move focus AND selection (automatic
//     activation, matching the existing click behaviour),
//     wrapping at both ends and skipping disabled tabs;
//   * Home/End jump to the first/last enabled tab;
//   * aria-selected always mirrors the visual "on" class;
//   * panels get role=tabpanel, an id, and aria-labelledby
//     pointing at their tab; tabs get aria-controls.
//
// Presentation only: selection itself stays with each view's
// existing click handler / paint function. Nothing here
// decides what a tab shows.

import { canAnimate, slideIndicator, watchIndicator }
    from "./motion.js";

let tabUidSeq = 0;

/** Unique id prefix for one tablist instance. */
export function tabUid(prefix) {
    tabUidSeq += 1;
    return `${prefix}-${tabUidSeq}`;
}

/**
 * Paints one tab's selected state: aria-selected plus the
 * roving tabindex. Call for every copy of a tab (the proto
 * chrome renders a header copy and a portrait-strip copy).
 */
export function paintTab(button, on) {
    if (!button) return;
    button.setAttribute?.("aria-selected", on ? "true" : "false");
    button.tabIndex = on ? 0 : -1;
    button.setAttribute?.("tabindex", on ? "0" : "-1");
}

/**
 * Wires a panel to its tab: role=tabpanel, id, and
 * aria-labelledby; the tab gains aria-controls. For a
 * single re-rendered panel shared by every tab, call once
 * with the first tab and update aria-labelledby on select
 * (see labelTabPanel).
 */
export function wireTabPanel(panel, tab, panelId) {
    if (!panel) return;
    panel.id = panelId;
    panel.setAttribute?.("role", "tabpanel");
    if (tab) {
        panel.setAttribute?.("aria-labelledby", tab.id);
        tab.setAttribute?.("aria-controls", panelId);
    }
}

/** Points a shared panel's label at the newly selected tab. */
export function labelTabPanel(panel, tab) {
    if (!panel || !tab) return;
    panel.setAttribute?.("aria-labelledby", tab.id);
}

/**
 * Arrow-key navigation for ONE rendered copy of a tablist.
 * `buttons` is that copy's tab buttons in order; `onSelect`
 * receives the target index and must run the same selection
 * path a click runs (which repaints aria-selected/tabindex
 * via paintTab). Focus moves to the target tab after
 * selection, so a view that re-renders its body on select
 * cannot strand focus.
 */
export function wireTabKeys(buttons, onSelect) {
    if (!Array.isArray(buttons) || typeof onSelect !== "function") {
        return;
    }
    const enabled = () => buttons
        .map((b, i) => (b && !b.disabled ? i : -1))
        .filter((i) => i !== -1);
    buttons.forEach((button, index) => {
        if (!button || typeof button.addEventListener !== "function") {
            return;
        }
        button.addEventListener("keydown", (event) => {
            const key = event && event.key;
            if (key !== "ArrowRight" && key !== "ArrowLeft" &&
                key !== "Home" && key !== "End") {
                return;
            }
            const stops = enabled();
            if (!stops.length) return;
            let target;
            if (key === "Home") {
                target = stops[0];
            } else if (key === "End") {
                target = stops[stops.length - 1];
            } else {
                const step = key === "ArrowRight" ? 1 : -1;
                let at = stops.indexOf(index);
                if (at === -1) {
                    // Focus sits on a disabled tab (should not
                    // happen): enter at the nearest end.
                    at = step > 0 ? -1 : 0;
                }
                target = stops[(at + step + stops.length) %
                    stops.length];
            }
            if (event && typeof event.preventDefault === "function") {
                event.preventDefault();
            }
            onSelect(target);
            const next = buttons[target];
            if (next && typeof next.focus === "function") {
                next.focus();
            }
        });
    });
}

/**
 * Step455F: sliding indicator for hand-built tab bars
 * (Friends/Challenges/Clubs .tb copies), same pill the
 * protoPage tabs use. Decorative - aria-selected is truth.
 * First placement instant, later selections slide
 * (transform only). Returns { slide(id) } or null on a
 * fake DOM without createElement.
 */
export function addTabIndicator(doc, tabsEl, buttonsById) {
    if (!doc || typeof doc.createElement !== "function" ||
            !tabsEl || typeof tabsEl.appendChild !==
                "function") {
        return null;
    }
    const indicator = doc.createElement("span");
    indicator.className = "tb__indicator";
    indicator.setAttribute?.("aria-hidden", "true");
    tabsEl.appendChild(indicator);
    let placed = false;
    let currentId = null;
    // Step456C: rotate/resize re-glues the pill (see
    // motion.watchIndicator); hidden copy becoming visible
    // is a track resize, so it places then too.
    watchIndicator(indicator, () => {
        const button = currentId !== null && buttonsById
            ? buttonsById[currentId] : null;
        if (!button ||
                typeof button.offsetLeft !== "number" ||
                !button.offsetWidth) {
            return null;
        }
        return { x: button.offsetLeft,
            width: button.offsetWidth };
    });
    return {
        indicator,
        slide(id) {
            currentId = id;
            const button = buttonsById && buttonsById[id];
            if (!button ||
                    typeof button.offsetLeft !== "number" ||
                    !button.offsetWidth) {
                slideIndicator(indicator, null, false);
                return false;
            }
            const animate = placed;
            placed = true;
            const place = () => slideIndicator(indicator, {
                x: button.offsetLeft,
                width: button.offsetWidth
            }, animate);
            if (typeof requestAnimationFrame === "function" &&
                    canAnimate(indicator)) {
                requestAnimationFrame(place);
            } else {
                place();
            }
            return true;
        }
    };
}
