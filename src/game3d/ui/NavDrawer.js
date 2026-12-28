// ============================================================
// NAV DRAWER (Wave 24-B, 2026-12-17)
// ============================================================
//
// The drawer that replaced the 15-item nav rail. Home shows
// ~6 icons and big mode buttons; this carries EVERY
// destination (HomeShell.DRAWER_ITEMS) grouped Play / Social /
// You / Money, so nothing the rail reached is lost.
//
// It only asks to go somewhere: an id goes to onNavigate, the
// same handler the rail used. No stake or match can pass
// through it.
//
// Wave 27 Group C: the merged prototype's menu also carries
// Fair play / Limits and time check / Muted and blocked. They
// are appended here (not in HomeShell.DRAWER_ITEMS, which other
// groups own) under a Safety group, same onNavigate ids
// main3d routes: "fair-play", "limits", "muted".

import { DRAWER_ITEMS, DRAWER_GROUPS } from "./HomeShell.js";
import { displayUid }
    from "../../../shared/identity/publicUid.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import {
    ensureProtoExtraCss, protoEl, protoAvatar, protoGlyph
} from "./HomeView.js";
import { canAnimate, drawerOut, fadeOut }
    from "./motion.js";

const STYLE_ID = "pool3d-drawer-style";

const CSS = `
/* Round 4: distinct class from ChatDrawer's p3d-drawer — sharing
   it meant ChatDrawer's .px.p3d-drawer:not(--open){display:none}
   hid this menu forever (hamburger did nothing live). Compound
   state rules beat .px .ly{display:flex} (0,2,0). */
.px.p3d-navdrawer { position: fixed; inset: 0; z-index: 90; }
.px.p3d-navdrawer:not(.p3d-navdrawer--show) { display: none; }
.px.p3d-navdrawer.p3d-navdrawer--show { display: flex; }
.p3d-navdrawer__scrim { position: absolute; inset: 0; }
.p3d-navdrawer__panel { position: relative; z-index: 1; }
.p3d-navdrawer__group { margin: 1em .2em .5em; }
.p3d-navdrawer__item { width: 100%; text-align: left; }
.p3d-navdrawer__icon { flex: none; width: 2.2em; height: 2.2em;
    display: inline-flex; color: var(--li); }
.p3d-navdrawer__icon svg { width: 100%; height: 100%; display: block; }
.p3d-navdrawer__badge { margin-left: auto; }
.p3d-navdrawer__badge--hidden { display: none; }
.p3d-navdrawer__admin--hidden { display: none; }
/* Step 328 batch D: wider rounded panel at desktop/
   landscape, floored item type. */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .p3d-navdrawer__panel{width:min(420px,44vw)!important;
  border-radius:0 20px 20px 0;
  background:linear-gradient(180deg,#20291a,#0d120d 55%)}
 .p3d-navdrawer__item{min-height:48px;
  font-size:max(14px,1.35em);border-radius:12px}
}
`;

function ensureStyle(doc) {
    if (!doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

export default class NavDrawer {

    /**
     * @param {object} options
     * @param {(id: string) => void} options.onNavigate
     * @param {Record<string,string>} [options.icons]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            onNavigate = null,
            onLogout = null,
            icons = {},
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onNavigate = onNavigate;
        this.onLogout = onLogout;
        this.doc = doc;
        this.open = false;
        this.items = {};
        this.element = null;
        this._badge = null;
        this._identity = null;
        if (!doc) return;
        ensureProtoTheme();
        ensureProtoExtraCss(doc);
        ensureStyle(doc);
        const el = (t, c, kids, opts) =>
            protoEl(doc, t, c, kids, opts);
        // Wave 26 A9: prototype left drawer (.px .ly.dr.L .drw).
        this.element = el("div", "px ly dr L p3d-navdrawer");
        this.element.setAttribute?.("role", "dialog");
        this.element.setAttribute?.("aria-label", "Menu");
        if (!this.element.dataset) this.element.dataset = {};
        this.element.dataset.go = "menu";
        const scrim = el("div", "p3d-navdrawer__scrim");
        scrim.addEventListener("click", () => this.close());
        const panel = el("aside", "drw p3d-navdrawer__panel",
            null, { style: { "--w": "36em" } });
        this.closeButton = el("button", "x",
            [protoGlyph(doc, "x")], {
                type: "button", ariaLabel: "Close menu",
                on: { click: () => this.close() }
            });
        panel.appendChild(el("header", "dh", [
            el("h2", "h", "Menu"), this.closeButton
        ]));
        const body = el("div", "db", null,
            { style: { paddingTop: "0" } });
        // Profile head (prototype menu top card).
        this._avatarWrap = protoAvatar(doc, { sizeEm: 5 });
        this._profileNameEl = el("span", "h", "—",
            { style: { "--z": "2em" } });
        this._profileUidEl = el("span", "t sm m", "UID —");
        this.profileButton = el("button", "cut pad r", [
            this._avatarWrap,
            el("span", "c f1", [
                this._profileNameEl, this._profileUidEl
            ], { style: { "--g": ".4em" } }),
            protoGlyph(doc, "r")
        ], {
            type: "button",
            style: { "--g": "1em", width: "100%" },
            on: {
                click: () => {
                    this.close();
                    if (typeof this.onNavigate === "function") {
                        this.onNavigate("profile");
                    }
                }
            }
        });
        body.appendChild(this.profileButton);
        // Step446E (Sir 21:22): explicit HOME door at the top
        // of the menu - the drawer opens from inside pages,
        // and PLAY 1v1 alone did not read as "go Home".
        this.homeButton = el("button",
            "li p3d-navdrawer__item p3d-navdrawer__home", [
                el("span", "nm f1", "HOME")
            ], {
                type: "button",
                style: { minHeight: "4.4em" },
                on: {
                    click: () => {
                        this.close();
                        if (typeof this.onNavigate ===
                            "function") {
                            this.onNavigate("home");
                        }
                    }
                }
            });
        this.items.home = this.homeButton;
        body.appendChild(this.homeButton);
        for (const group of DRAWER_GROUPS) {
            body.appendChild(el("div",
                "lb p3d-navdrawer__group", group));
            const grid = el("div", "gd2", null, {
                style: { "--m": "12.5em", "--g": ".4em" }
            });
            for (const item of DRAWER_ITEMS.filter(
                (i) => i.group === group)) {
                const kids = [];
                if (icons[item.id]) {
                    const icon = el("span",
                        "p3d-navdrawer__icon");
                    icon.setAttribute?.("aria-hidden", "true");
                    icon.innerHTML = icons[item.id];
                    kids.push(icon);
                }
                kids.push(el("span", "nm f1", item.label));
                const button = el("button",
                    "li p3d-navdrawer__item", kids, {
                        type: "button",
                        style: { minHeight: "4.4em" },
                        on: {
                            click: () => {
                                this.close();
                                if (typeof this.onNavigate ===
                                    "function") {
                                    this.onNavigate(item.id);
                                }
                            }
                        }
                    });
                if (item.id === "notifications") {
                    this._badge = el("span",
                        "bdg p3d-navdrawer__badge " +
                        "p3d-navdrawer__badge--hidden", "");
                    button.appendChild(this._badge);
                }
                this.items[item.id] = button;
                grid.appendChild(button);
            }
            body.appendChild(grid);
        }
        // Safety and fair play (prototype menu).
        body.appendChild(el("div",
            "lb p3d-navdrawer__group", "Safety"));
        const trustGrid = el("div", "gd2", null, {
            style: { "--m": "12.5em", "--g": ".4em" }
        });
        for (const [id, label] of [
            ["fair-play", "FAIR PLAY"],
            ["limits", "LIMITS AND TIME CHECK"],
            ["muted", "MUTED AND BLOCKED"]
        ]) {
            const button = el("button",
                "li p3d-navdrawer__item", [
                    el("span", "nm f1", label)
                ], {
                    type: "button",
                    style: { minHeight: "4.4em" },
                    on: {
                        click: () => {
                            this.close();
                            if (typeof this.onNavigate ===
                                "function") {
                                this.onNavigate(id);
                            }
                        }
                    }
                });
            if (button.dataset) button.dataset.trust = id;
            else button.dataset = { trust: id };
            this.items[id] = button;
            trustGrid.appendChild(button);
        }
        body.appendChild(trustGrid);
        // Step 203: admin reported-messages review. NOT a
        // player destination - the section starts hidden and
        // main3d reveals it only after GET
        // /api/chat/admin/reports succeeds for this account
        // (the server is the authority; no client admin flag
        // exists). A non-admin never sees the entry.
        this._adminSection = el("div",
            "p3d-navdrawer__admin " +
            "p3d-navdrawer__admin--hidden");
        this._adminSection.appendChild(el("div",
            "lb p3d-navdrawer__group", "Admin"));
        const adminButton = el("button",
            "li p3d-navdrawer__item", [
                el("span", "nm f1", "REPORTED MESSAGES")
            ], {
                type: "button",
                style: { minHeight: "4.4em" },
                on: {
                    click: () => {
                        this.close();
                        if (typeof this.onNavigate ===
                            "function") {
                            this.onNavigate("admin-reports");
                        }
                    }
                }
            });
        this.items["admin-reports"] = adminButton;
        this._adminSection.appendChild(adminButton);
        body.appendChild(this._adminSection);
        panel.appendChild(body);
        this.logoutButton = el("button", "b d w",
            "Log out", {
                type: "button",
                on: {
                    click: () => {
                        this.close();
                        if (typeof this.onLogout === "function") {
                            this.onLogout();
                        } else if (typeof this.onNavigate ===
                            "function") {
                            this.onNavigate("profile");
                        }
                    }
                }
            });
        panel.appendChild(el("div", "df", [this.logoutButton]));
        this.element.append(scrim, panel);
        if (doc.addEventListener) {
            doc.addEventListener("keydown", (event) => {
                if (this.open && event &&
                    (event.key === "Escape" ||
                     event.key === "Esc")) {
                    this.close();
                }
            });
        }
        if (typeof window !== "undefined") {
            watchProtoFit(this.element);
        }
    }

    /** Profile head data (server-reported identity). */
    setIdentity({ username = null, level = null,
        uid = null } = {}) {
        // Step452H: drawer shows the 8-digit capital hex UID.
        uid = displayUid(uid);
        this._identity = { username, level, uid };
        if (this._profileNameEl) {
            this._profileNameEl.textContent = username || "—";
        }
        if (this._profileUidEl) {
            this._profileUidEl.textContent =
                `UID ${uid || "—"}`;
        }
        if (this._avatarWrap && this._avatarWrap._initialEl) {
            this._avatarWrap._initialEl.textContent = username
                ? username.trim().slice(0, 1).toUpperCase()
                : "8";
        }
    }

    show() {
        this.open = true;
        if (this._exitTimer) {
            clearTimeout(this._exitTimer);
            this._exitTimer = null;
        }
        if (this.element) {
            this.element.className =
                "px ly dr L p3d-navdrawer p3d-navdrawer--show";
            if (this.element.style) {
                this.element.style.pointerEvents = "";
            }
            // A re-open mid-exit must not inherit the exit
            // animation's end state.
            if (typeof this.element.getAnimations ===
                    "function") {
                for (const a of this.element.getAnimations()) {
                    try { a.cancel(); } catch { /* done */ }
                }
            }
            const panel = typeof this.element
                    .querySelector === "function"
                ? this.element.querySelector(
                    ".p3d-navdrawer__panel") : null;
            if (panel &&
                    typeof panel.getAnimations === "function") {
                for (const a of panel.getAnimations()) {
                    try { a.cancel(); } catch { /* done */ }
                }
            }
        }
    }

    close() {
        const wasOpen = this.open;
        this.open = false;
        if (!this.element) return;
        const panel = wasOpen &&
                typeof this.element.querySelector ===
                    "function"
            ? this.element.querySelector(
                ".p3d-navdrawer__panel") : null;
        const anim = panel && canAnimate(panel)
            ? drawerOut(panel, "L") : null;
        if (!anim) {
            this.element.className =
                "px ly dr L p3d-navdrawer";
            return;
        }
        // Step455F: slide out, then hide. Untappable while
        // leaving; show() cancels a pending hide.
        fadeOut(this.element);
        if (this.element.style) {
            this.element.style.pointerEvents = "none";
        }
        if (this._exitTimer) clearTimeout(this._exitTimer);
        this._exitTimer = setTimeout(() => {
            this._exitTimer = null;
            if (!this.open) {
                this.element.className =
                    "px ly dr L p3d-navdrawer";
                if (this.element.style) {
                    this.element.style.pointerEvents = "";
                }
                if (typeof this.element.getAnimations ===
                        "function") {
                    for (const a of
                            this.element.getAnimations()) {
                        try { a.cancel(); } catch {}
                    }
                }
                if (typeof panel.getAnimations ===
                        "function") {
                    for (const a of panel.getAnimations()) {
                        try { a.cancel(); } catch {}
                    }
                }
            }
        }, 220);
        if (this._exitTimer &&
                typeof this._exitTimer.unref === "function") {
            this._exitTimer.unref();
        }
    }

    /** Step 203: reveal the admin entry only on a server-
     *  confirmed platform admin; anything else hides it. */
    setAdminReportsVisible(visible) {
        if (!this._adminSection) return;
        this._adminSection.className = "p3d-navdrawer__admin" +
            (visible === true
                ? "" : " p3d-navdrawer__admin--hidden");
    }

    /** Unread mail count on the MAIL row; unknown/zero hides. */
    setNotificationUnread(count) {
        if (!this._badge) return;
        const n = Number.isInteger(count) && count > 0 ? count : 0;
        this._badge.textContent = n > 99 ? "99+" : String(n || "");
        this._badge.className = "bdg p3d-navdrawer__badge" +
            (n ? "" : " p3d-navdrawer__badge--hidden");
    }
}
