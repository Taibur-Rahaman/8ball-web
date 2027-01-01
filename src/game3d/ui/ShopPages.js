// The Shop's three redesigned pages: Featured, Inventory, Badges & Avatars.
//
// This file is a layer on top of ShopView.js. ShopView.js is not changed: it still owns the data,
// the calls to the server, the rules for what is owned or in use, and the Cues and Balls pages.
// ShopPages only decides how the three pages, the Shop's header and its tab bar look.
//
// To switch it on, load this file in the one place where the app loads ShopView.js today. To
// switch it off, load ShopView.js there again. Nothing else in the app has to change.

import ShopView from "./ShopView.js";
import { SHOP_PAGES_CSS } from "./shopPagesStyle.js";
import { ROYAL_CREST_CSS } from "./royalCrestStyle.js";
import { ROYAL_CREST_SLOTS } from "./royalCrestAssets.js";
import { EFFECTS, pictureUrl, placeholder } from "./shopPictures.js";
import { formatShopPrice } from "./shopAssets.js";

const STYLE_ID = "pool3d-shop-pages-style";

const PAGE = Object.freeze({
    FEATURED: ["Featured", 0],
    CUES: ["Cues", 1],
    BALLS: ["Balls", 2],
    COLLECTION: ["Badges & Avatars", 3],
    INVENTORY: ["Inventory", 4]
});

const RARITIES = Object.freeze(["common", "rare", "epic", "legendary"]);
const KIND_NAME = Object.freeze({ ball: "Ball", cue: "Cue", effect: "Effect", badge: "Badge", avatar: "Avatar" });

const LOOKS_ONLY = "Looks only. It changes nothing about how a shot plays.";
const NOT_OPEN = "Buying isn't open yet, so nothing can be charged.";
const TOAST_MS = 3600;
const PROFILE_BADGES = 3;

const CATEGORIES = Object.freeze([
    ["all", "All"],
    ["cue", "Cues"],
    ["effect", "Effects"],
    ["badge", "Badges"],
    ["avatar", "Avatars"]
]);

// The exact rule of each badge comes from ShopView and shows when you tap the badge.
const BADGE_GROUPS = Object.freeze([
    ["Levels", /^level-/, "Reached by playing"],
    ["Seasons", /^season-/, "For how you finish a season"],
    ["Boxes", /^box-/, "Found in mystery and weekly boxes"],
    ["More", /./, ""]
]);

const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);

const ABOUT = Object.freeze({
    cue: "Every cue hits with the same power, aim and spin.",
    avatar: "Others see it at the table and in the ranks.",
    badge: "Your profile shows up to three."
});

const ICONS = Object.freeze({
    lock: `<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>`,
    check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
    next: `<path d="M9 5l7 7-7 7"/>`,
    shield: `<path d="M12 3l7 2.6v5.6c0 5-3 8-7 9.8-4-1.8-7-4.8-7-9.8V5.6z"/>`
});

export default class ShopPages extends ShopView {

    // ShopView's constructor builds the page, so the methods below run before this class could set
    // up fields of its own. That is why there are no class fields here: state is made on first use.

    // ---------------------------------------------------------------- frame

    _build() {

        const doc = this.doc;

        if (doc.head && !doc.getElementById(STYLE_ID)) {
            const style = doc.createElement("style");
            style.id = STYLE_ID;
            style.textContent = SHOP_PAGES_CSS + ROYAL_CREST_CSS;
            doc.head.appendChild(style);
        }

        super._build();

        this.element.classList.add("shopx");
        this.element.classList.add("royal-crest");
        // Royal Crest asset slots: a dropped-in shop-pictures file fills
        // its CSS variable; otherwise the CSS fallback look stands.
        for (const { slot, cssVar } of ROYAL_CREST_SLOTS) {
            const url = pictureUrl(slot);
            if (url && this.element.style) {
                this.element.style.setProperty(cssVar, `url("${url}")`);
            }
        }

        // "DEPOSIT SOON" is ShopView's own label: it changes by itself when deposits open.
        const title = this._page.head && this._page.head.querySelector(".ptitle > .h");

        if (title && this.soonTitleEl) {
            this.soonTitleEl.className = "shopx-soon";
            title.after(this.soonTitleEl);
        }

        if (this.messageEl) {
            this.messageEl.className = "shopx-toast";
            this.element.appendChild(this.messageEl);
        }

        // "See it" next to the Doomsday cue: phones show badges first, so turn to the avatars.
        if (this.cueShop) {
            this.cueShop.onSeeAvatar = () => {
                this._renderCollection();
                this.setTab(this._at(PAGE.COLLECTION));
            };
        }

    }

    /** The Shop uses the same header as every other page, so it needs no second one of its own. */
    _buildMockupChrome() {}

    /** The place of a page in the tab bar, by its name, so a new tab before it does no harm. */
    _at([name, usual]) {

        const place = this._page.tabEls.findIndex((tab) => tab.textContent.trim() === name);

        return place < 0 ? usual : place;

    }

    setTab(index) {

        const before = this.tab;

        super.setTab(index);

        if (this.tab !== index || !this.panes) {
            return;
        }

        if (before !== index) {
            this._page.body.scrollTop = 0;

            // Something may have been bought, earned or changed on another page since.
            if (index === this._at(PAGE.INVENTORY)) {
                this._renderInventory();
            }
        }

        for (const tab of this._page.tabEls) {
            if (tab.classList.contains("on") && tab.offsetParent && tab.parentNode.scrollTo) {
                const strip = tab.parentNode;
                strip.scrollTo({ left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2 });
            }
        }

    }

    async refresh() {

        this._reading = true;

        try {
            await super.refresh();
        } finally {
            this._reading = false;
        }

        // The cues arrive last: the Inventory lists the ones you own, Featured knows what is on sale.
        this._renderDemoGrid(this._at(PAGE.FEATURED), this._featured || []);
        this._renderCollection();
        this._renderInventory();

    }

    /** Says so when the server did not answer, instead of showing an empty shelf as the truth. */
    _trouble(...what) {

        const missing = [];

        if (what.includes("cues") && this.cueShop && this.cueShop.state === "error") {
            missing.push("cues");
        }

        if (what.includes("profile") && !this.profile && this.profileClient) {
            missing.push("badges and avatars");
        }

        if (this._reading || !missing.length || this._reading === undefined) {
            return null;
        }

        const box = this._el("div", "shopx-trouble");
        const again = this._button("shopx-btn shopx-btn--dark", "TRY AGAIN", () => this.refresh());

        again.dataset.key = "again";
        box.setAttribute("role", "alert");
        box.append(this._el("p", null, `Your ${missing.join(", ")} couldn't be loaded.`), again);

        return box;

    }

    _say(text) {

        super._say(text);

        if (!this.messageEl) {
            return;
        }

        clearTimeout(this._toastTimer);
        this.messageEl.classList.toggle("shopx-toast--on", Boolean(text));

        if (text) {
            this._toastTimer = setTimeout(() => this.messageEl.classList.remove("shopx-toast--on"), TOAST_MS);
        }

    }

    // ---------------------------------------------------------------- small parts

    _icon(name) {

        const icon = this._el("span", "shopx-i");

        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML =
            `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
            `stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

        return icon;

    }

    _button(className, text, onTap) {

        const button = this._el("button", className, text);

        button.type = "button";
        button.addEventListener("click", onTap);

        return button;

    }

    /** A picture in its frame: the new one if it exists, else the game's own, else a placeholder. */
    _picture(slot, kind, own = null) {

        const frame = this._el("span", `shopx-pic shopx-pic--${kind}`);
        const url = pictureUrl(slot);

        frame.dataset.slot = slot;
        frame.dataset.assetSlot = slot;

        if (url) {
            const image = this._el("img");
            image.src = url;
            image.alt = "";
            image.decoding = "async";
            frame.appendChild(image);
        } else {
            frame.appendChild(own || placeholder(this.doc, slot, kind));
        }

        return frame;

    }

    /** A copy of a drawing for a second place on the page, with gradient ids of its own. */
    _copyArt(art) {

        if (!art) {
            return null;
        }

        const copy = art.cloneNode(true);

        this._copies = (this._copies || 0) + 1;

        for (const node of copy.querySelectorAll("[id]")) {
            const from = node.id;
            const to = `${from}-x${this._copies}`;

            node.id = to;

            for (const user of copy.querySelectorAll("*")) {
                for (const { name, value } of [...user.attributes]) {
                    if (value.includes(`url(#${from})`)) {
                        user.setAttribute(name, value.replace(`url(#${from})`, `url(#${to})`));
                    }
                }
            }
        }

        return copy;

    }

    _heading(text, side = null) {

        const head = this._el("div", "shopx-head");

        head.appendChild(this._el("h3", null, text));

        if (side) {
            head.appendChild(side);
        }

        return head;

    }

    _state(kind, text) {

        const state = this._el("span", `shopx-state shopx-state--${kind}`);

        if (kind === "use") {
            state.appendChild(this._icon("check"));
        }

        state.appendChild(this._el("span", null, text));

        return state;

    }

    _rarity(rarity) {

        const row = this._el("span", "shopx-rarity");
        const place = Math.max(0, RARITIES.indexOf(rarity));

        for (let i = 0; i <= place; i += 1) {
            row.appendChild(this._el("i"));
        }

        row.appendChild(this._el("span", null, rarity));

        return row;

    }

    _tile({ key, picture, name, sub = "", inUse = false, locked = false, picked = false, label, onTap }) {

        const tile = this._button(
            "shopx-tile" + (inUse ? " is-use" : "") + (locked ? " is-locked" : "") + (picked ? " is-picked" : ""),
            undefined,
            onTap
        );

        tile.dataset.key = key;
        tile.setAttribute("aria-label", label);
        tile.append(picture, this._el("span", "shopx-tile__name", name));

        if (sub) {
            tile.appendChild(this._el("span", "shopx-tile__sub", sub));
        }

        if (inUse || locked) {
            const mark = this._icon(inUse ? "check" : "lock");
            mark.classList.add("shopx-tile__mark");
            tile.appendChild(mark);
        }

        return tile;

    }

    /** Replaces what a page shows and keeps the keyboard where it was. */
    _show(pane, content) {

        const active = this.doc.activeElement;
        const key = active && pane.contains(active) ? active.dataset.key : null;

        pane.replaceChildren(content);

        if (key) {
            // The button may be gone, for example USE after it was pressed: then stay on the item.
            const again = [...pane.querySelectorAll("[data-key]")].find((button) => button.dataset.key === key)
                || pane.querySelector(".is-picked");

            if (again) {
                again.focus({ preventScroll: true });
            }
        }

    }

    // ---------------------------------------------------------------- the sheet

    /** A sheet from below on an upright phone, a dialog in the middle everywhere else. */
    _openSheet({ picture, name, line, rows = [], bar = null, note = "", main = null }) {

        this._closeSheet();

        const opener = this.doc.activeElement;
        const scrim = this._el("div", "shopx-scrim");
        const sheet = this._el("section", "shopx-sheet");
        const head = this._el("div", "shopx-sheet__head");
        const words = this._el("div", "shopx-sheet__words");
        const info = this._el("div", "shopx-sheet__info");
        const actions = this._el("div", "shopx-sheet__actions");

        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-modal", "true");
        sheet.setAttribute("aria-label", name);

        words.append(this._el("h2", null, name), this._el("p", null, line));
        head.append(picture, words);

        if (rows.length) {
            const well = this._el("dl", "shopx-well");

            for (const [term, value, gold] of rows) {
                const row = this._el("div");
                row.append(this._el("dt", null, term), this._el("dd", gold ? "is-gold" : null, value));
                well.appendChild(row);
            }

            info.appendChild(well);
        }

        if (bar) {
            info.appendChild(this._bar(bar));
        }

        if (note) {
            info.appendChild(this._el("p", "shopx-sheet__note", note));
        }

        const close = this._button("shopx-btn shopx-btn--dark", "CLOSE", () => this._closeSheet());

        actions.appendChild(close);

        if (main) {
            const button = this._button(`shopx-btn shopx-btn--${main.look}`, main.text, () => {
                this._closeSheet();
                main.onTap();
            });

            button.disabled = !main.onTap;
            if (!main.onTap) {
                button.setAttribute("aria-disabled", "true");
                button.setAttribute("title",
                    "Buying is not open yet");
            }
            actions.appendChild(button);
        }

        sheet.append(this._el("span", "shopx-sheet__grip"), head, info, actions);
        scrim.appendChild(sheet);

        scrim.addEventListener("click", (event) => {
            if (event.target === scrim) {
                this._closeSheet();
            }
        });

        scrim.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                this._closeSheet();
            } else if (event.key === "Tab") {
                const stops = [...sheet.querySelectorAll("button:not([disabled])")];
                const place = stops.indexOf(this.doc.activeElement);
                const step = event.shiftKey ? -1 : 1;

                event.preventDefault();
                stops[(place + step + stops.length) % stops.length].focus();
            }
        });

        this._sheet = { scrim, opener };
        this.element.appendChild(scrim);
        close.focus({ preventScroll: true });

    }

    _closeSheet() {

        const open = this._sheet;

        if (!open) {
            return;
        }

        this._sheet = null;
        open.scrim.remove();

        if (open.opener && open.opener.isConnected && open.opener.focus) {
            open.opener.focus({ preventScroll: true });
        }

    }

    _bar({ share, left, right }) {

        const box = this._el("div", "shopx-bar");
        const words = this._el("div", "shopx-bar__words");
        const line = this._el("span", "shopx-bar__line");
        const fill = this._el("i");

        fill.style.width = `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
        line.appendChild(fill);
        words.append(this._el("span", null, left), this._el("span", null, right));
        box.append(words, line);

        return box;

    }

    // ---------------------------------------------------------------- Featured

    /** ShopView hands over its own list of featured items; only the way it is shown is new. */
    _renderDemoGrid(index, items, note) {

        if (index !== this._at(PAGE.FEATURED)) {
            super._renderDemoGrid(index, items, note);
            return;
        }

        this._featured = items;

        const page = this._el("div", "shopx-page shopx-featured");
        const shelves = this._el("div", "shopx-shelves");

        shelves.append(
            this._shelf("Balls", items.filter((item) => item.kind === "ball"), PAGE.BALLS),
            this._shelf("Cues", items.filter((item) => item.kind === "cue"), PAGE.CUES),
            this._shelf("Effects", EFFECTS.map((effect) => ({ ...effect, kind: "effect" })), null)
        );

        page.append(this._hero(), shelves);
        shelves.appendChild(this._smallPrint());
        this._show(this.panes[index], page);

    }

    _hero() {

        const hero = this._el("section", "shopx-hero");
        const words = this._el("div", "shopx-hero__words");
        const actions = this._el("div", "shopx-hero__actions");

        actions.append(
            this._button("shopx-btn shopx-btn--lime", "VIEW CUE", () => this._seeDoomsdayCue()),
            this._button("shopx-btn shopx-btn--dark", "VIEW AVATAR", () => this._openDoomsdayAvatar())
        );

        words.append(
            this._el("span", "shopx-kicker", this._cues().some((cue) => cue.id === "doomsday") ? "The Royal Crest · New in the shop" : "The Royal Crest · Coming to the shop"),
            this._el("h2", null, "Doomsday"),
            this._el("p", null, "A lava-cracked cue, and an avatar to match."),
            actions
        );

        const own = this._el("span", "shopx-hero__own");
        const cue = this._el("span", "shopx-hero__cue");
        const avatar = this._doomsdayPicture();

        const pedestal = this._el("span", "rc-pedestal");
        pedestal.setAttribute("aria-hidden", "true");
        pedestal.dataset.slot = "royal-hero-stage";
        own.append(pedestal, cue);

        if (avatar) {
            avatar.className = "shopx-hero__avatar";
            own.append(avatar);
        }

        hero.append(this._picture("featured-hero", "hero", own), words);

        return hero;

    }

    _shelf(title, items, more) {

        const shelf = this._el("section", `shopx-shelf shopx-shelf--${title.toLowerCase()}`);
        const row = this._el("div", "shopx-row");
        let side;

        if (more) {
            side = this._button("shopx-link", `All ${title.toLowerCase()}`, () => this.setTab(this._at(more)));
            side.appendChild(this._icon("next"));
        } else {
            side = this._state("soon", "SOON");
        }

        for (const item of items) {
            row.appendChild(this._card(item));
        }

        shelf.append(this._heading(title, side), row);

        return shelf;

    }

    _card(item) {

        const rarity = RARITIES.includes(item.rarity) ? item.rarity : null;
        const inUse = item.action === "equipped";
        const locked = item.action === "locked";
        const price = !inUse && !locked && item.usdt
            ? formatShopPrice(item.usdt) : "";
        const card = this._button(`shopx-card${rarity ? ` r-${rarity}` : ""}`, undefined, () => this._openItem(item));

        card.dataset.key = `${item.kind}:${item.name}`;
        card.setAttribute(
            "aria-label",
            [item.name, `${rarity || ""} ${KIND_NAME[item.kind].toLowerCase()}`.trim(), inUse ? "in use" : locked ? "locked" : price, inUse || locked ? "" : "not open yet"]
                .filter(Boolean).join(", ")
        );

        card.append(
            this._itemPicture(item),
            this._el("span", "shopx-card__name", item.name),
            rarity ? this._rarity(rarity) : this._el("span", "shopx-card__line", item.line || ""),
            inUse ? this._state("use", "IN USE")
                : locked ? this._state("soon", "LOCKED")
                : this._state("soon", price ? `${price} · SOON` : "SOON")
        );

        return card;

    }

    _itemPicture(item) {

        const slot = item.slot || `${item.kind}-${String(item.slug || item.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

        return this._picture(slot, item.kind, item.art ? this._img(item.art, "", "") : null);

    }

    _openItem(item) {

        const picture = this._itemPicture(item);
        const kind = KIND_NAME[item.kind].toLowerCase();

        if (item.kind === "effect") {
            this._openSheet({
                picture,
                name: item.name,
                line: `Effect · ${item.line}`,
                rows: [["In the game", "Not yet"]],
                note: `${LOOKS_ONLY} It gets a price when effects arrive.`
            });
            return;
        }

        const inUse = item.action === "equipped";
        const locked = item.action === "locked";

        this._openSheet({
            picture,
            name: item.name,
            line: item.rarity ? `${item.rarity} ${kind}` : kind,
            rows: inUse
                ? [["On your table", "In use"]]
                : locked
                    ? [["State", "Locked"]]
                    : [["Price", item.usdt ? formatShopPrice(item.usdt) : "Not set yet", Boolean(item.usdt)], ["Buying", "Not open yet"]],
            note: inUse ? LOOKS_ONLY : locked
                ? `${LOOKS_ONLY} This ${kind} is locked.`
                : `${LOOKS_ONLY} ${NOT_OPEN}`,
            main: inUse || locked ? null
                : { look: "gold", text: item.action === "claim"
                    ? "CLAIM · SOON" : "BUY · SOON", onTap: null }
        });

    }

    _smallPrint() {

        const line = this._el("p", "shopx-print");

        line.append(this._icon("shield"), this._el("span", null, `Looks only: nothing in the Shop changes how a shot plays. ${NOT_OPEN}`));

        return line;

    }

    _seeDoomsdayCue() {

        this.setTab(this._at(PAGE.CUES));

        const cues = this.cueShop && this.cueShop.element;

        if (cues && cues.scrollIntoView) {
            cues.scrollIntoView({ block: "start" });
        }

    }

    /** The Doomsday picture as ShopView shows it, so one uploaded on the admin page counts too. */
    _doomsdayPicture() {

        if (!this._doomsday) {
            const { scrap } = this._collect(() => super._renderAvatars());
            const image = scrap.querySelector(".b353-doom-art");

            this._doomsday = image ? image.getAttribute("src") : null;
        }

        if (!this._doomsday) {
            return null;
        }

        const image = this._el("img");

        image.src = this._doomsday;
        image.alt = "";

        return image;

    }

    _openDoomsdayAvatar() {

        this._openSheet({
            picture: this._picture("avatar-doomsday", "avatar", this._doomsdayPicture()),
            name: "Doomsday",
            line: "Avatar · a cracked 8-ball, still burning",
            rows: [["Price", "Not set yet"], ["Buying", "Not open yet"]],
            note: `Looks only. An avatar changes how you appear to others, nothing about play. ${NOT_OPEN}`,
            main: { look: "gold", text: "BUY · SOON", onTap: null }
        });

    }

    // ---------------------------------------------------------------- what ShopView knows

    /**
     * ShopView already builds one button per badge and per avatar, with the right picture, words
     * and state. These pages read those buttons instead of keeping a second list of their own, so
     * a badge or an avatar added there shows up here by itself.
     */
    _collect(render) {

        const pane = this._at(PAGE.COLLECTION);
        const shown = this.panes[pane];
        const scrap = this._el("div");

        this.panes[pane] = scrap;

        try {
            render();
        } finally {
            this.panes[pane] = shown;
        }

        return { scrap, buttons: [...scrap.querySelectorAll("button")] };

    }

    /**
     * A season badge you won carries its month, for example "season-gold-2026-12", while ShopView
     * lists the four kinds. So a kind you have won is shown as the badge itself: the latest one
     * on the badges page, every one of them in the Inventory.
     */
    _badges(everyMonth = false) {

        const shown = this.cosmetics && Array.isArray(this.cosmetics.featuredBadges) ? this.cosmetics.featuredBadges : [];
        const dated = [...this._ownedBadgeIds()]
            .map((id) => ({ id, parts: /^(season-[a-z]+)-(\d{4})-(\d{2})$/.exec(id) }))
            .filter(({ parts }) => parts)
            .sort((a, b) => b.id.slice(-7).localeCompare(a.id.slice(-7)));

        return this._badgeKinds().flatMap((kind) => {
            const won = dated.filter(({ parts }) => parts[1] === kind.id).map(({ id, parts }) => ({
                ...kind,
                id,
                slotId: kind.id,
                month: `${MONTHS[Number(parts[3]) - 1] || ""} ${parts[2]}`.trim(),
                owned: true,
                inUse: shown.includes(id),
                how: ""
            }));

            return won.length ? (everyMonth ? won : won.slice(0, 1)) : [kind];
        });

    }

    _badgeKinds() {

        return this._collect(() => super._renderBadges()).buttons
            .map((button) => ({ button, art: button.querySelector("[data-badge]") }))
            .filter(({ art }) => art)
            .map(({ button, art }) => {
                const label = button.getAttribute("aria-label") || "";
                const id = art.dataset.badge;

                return {
                    kind: "badge",
                    id,
                    art,
                    name: (button.querySelector(".p3d-shop__name") || button).textContent.trim(),
                    rarity: art.dataset.rarity || "common",
                    owned: !button.classList.contains("p3d-shop__tile--locked"),
                    inUse: button.classList.contains("p3d-shop__tile--featured"),
                    how: (label.split(/locked\.\s*/)[1] || "").trim()
                };
            });

    }

    _avatars() {

        return this._collect(() => super._renderAvatars()).buttons
            .map((button) => ({ button, art: button.querySelector("[data-avatar]") }))
            .filter(({ art }) => art)
            .map(({ button, art }) => {
                const label = button.getAttribute("aria-label") || "";

                return {
                    kind: "avatar",
                    id: art.dataset.avatar,
                    art,
                    name: label.split(/ [-—] /)[0].trim(),
                    owned: !button.classList.contains("p3d-shop__tile--locked"),
                    inUse: button.classList.contains("p3d-shop__tile--inuse"),
                    how: (label.split(/locked\.\s*/)[1] || "").trim()
                };
            });

    }

    _cues() {

        const skins = this.cueShop && Array.isArray(this.cueShop.skins) ? this.cueShop.skins : [];

        return skins.map((skin) => ({
            kind: "cue",
            id: skin.id,
            skin,
            name: skin.name,
            owned: skin.owned,
            inUse: skin.equipped,
            how: skin.earned
                ? skin.earned.by === "STREAK" ? `${skin.earned.needs}-day streak` : `League top ${skin.earned.needs}`
                : ""
        }));

    }

    /** Cues lent for a few days by a daily reward or a box. */
    _lentCues(cues) {

        const lent = this.rewards && Array.isArray(this.rewards.temporarySkins) ? this.rewards.temporarySkins : [];

        return lent
            .filter((skin) => skin && !cues.some((cue) => cue.id === skin.skinId && cue.owned))
            .map((skin) => {
                const cue = cues.find((one) => one.id === skin.skinId);
                const hours = Number.isFinite(skin.secondsLeft) ? Math.max(0, Math.floor(skin.secondsLeft / 3600)) : null;
                const name = String(skin.skinId || "cue").split(/[-_]+/).map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");

                return {
                    kind: "cue",
                    id: `lent-${skin.skinId}`,
                    skin: cue ? cue.skin : null,
                    slotId: skin.skinId,
                    name: cue ? cue.name : name,
                    owned: true,
                    lent: true,
                    inUse: false,
                    left: hours === null ? "For a few days" : hours >= 48 ? `${Math.floor(hours / 24)} days left` : `${hours} h left`
                };
            });

    }

    /** The painted cue from the Cues page, whole, laid corner to corner in a square. */
    _cueArt(skin) {

        const shop = this.cueShop;

        if (!skin || !shop || !shop._pictures) {
            return null;
        }

        const drawn = shop._pictures.get(skin.id);
        const source = drawn && drawn.whole;

        if (!source || !source.width) {
            return null;
        }

        const canvas = this._el("canvas");
        const size = 320;
        const long = size * 1.24;
        const thick = size * 0.092;

        canvas.width = size;
        canvas.height = size;

        const paint = canvas.getContext("2d");

        if (!paint) {
            return null;
        }

        paint.translate(size / 2, size / 2);
        paint.rotate(-Math.PI / 4.4);
        paint.drawImage(source, -long / 2, -thick / 2, long, thick);

        return canvas;

    }

    _artOf(item) {

        const own = item.kind === "cue" ? this._cueArt(item.skin) : this._copyArt(item.art);

        return this._picture(`${item.kind}-${item.slotId || item.id}`, item.kind, own);

    }

    // ---------------------------------------------------------------- Inventory

    _renderInventory() {

        const index = this._at(PAGE.INVENTORY);
        const pane = this.panes && this.panes[index];

        if (!pane) {
            return;
        }

        const cues = this._cues();
        const badges = this._badges(true);
        const avatars = this._avatars();
        const own = [...cues, ...this._lentCues(cues), ...badges, ...avatars].filter((item) => item.owned);
        const toEarn = this._earnNext(cues, badges, avatars);

        if (!CATEGORIES.some(([id]) => id === this._category)) {
            this._category = "all";
        }

        const shown = this._category === "all" ? own : own.filter((item) => item.kind === this._category);
        const picked = shown.find((item) => this._keyOf(item) === this._picked)
            || shown.find((item) => item.inUse)
            || shown[0]
            || null;

        const page = this._el("div", "shopx-page shopx-inventory");
        const list = this._el("section", "shopx-own");

        if (shown.length) {
            const tiles = this._el("div", "shopx-tiles");

            for (const item of shown) {
                tiles.appendChild(this._tile({
                    key: this._keyOf(item),
                    picture: this._artOf(item),
                    name: item.name,
                    sub: item.left || item.month || KIND_NAME[item.kind],
                    inUse: item.inUse,
                    picked: item === picked,
                    label: `${item.name}, ${KIND_NAME[item.kind].toLowerCase()}${item.inUse ? ", in use" : ""}`,
                    onTap: () => {
                        this._picked = this._keyOf(item);
                        this._renderInventory();
                        this._page.body.scrollTo({ top: 0, behavior: "smooth" });
                    }
                }));
            }

            list.appendChild(tiles);
        }

        const next = this._category === "all" ? toEarn : toEarn.filter((item) => item.kind === this._category);

        if (next.length) {
            const tiles = this._el("div", "shopx-tiles");

            for (const item of next.slice(0, 6)) {
                tiles.appendChild(this._lockedTile(item));
            }

            list.append(this._heading("Earn next"), tiles);
        }

        const trouble = this._trouble("cues", "profile");

        if (trouble) {
            list.prepend(trouble);
        }

        page.append(this._categories(own), this._now(picked, own.length), list);
        this._show(pane, page);

    }

    _keyOf(item) {

        return `${item.kind}:${item.id}`;

    }

    _categories(own) {

        const bar = this._el("nav", "shopx-cats");

        bar.setAttribute("aria-label", "What to show");

        for (const [id, name] of CATEGORIES) {
            const count = id === "all" ? own.length : own.filter((item) => item.kind === id).length;
            const button = this._button(`shopx-cat${id === this._category ? " is-on" : ""}`, undefined, () => {
                this._category = id;
                this._picked = null;
                this._renderInventory();
            });

            button.append(this._el("span", null, name), this._el("b", null, id === "effect" ? "SOON" : String(count)));
            button.setAttribute("aria-label", id === "effect" ? `${name}, soon` : `${name}, ${count}`);
            button.setAttribute("aria-pressed", String(id === this._category));
            button.dataset.key = `show:${id}`;
            bar.appendChild(button);
        }

        return bar;

    }

    /** The picked item, large, with the one thing you can do with it. */
    _now(item, total) {

        const card = this._el("section", "shopx-now");
        const words = this._el("div", "shopx-now__words");

        if (!item) {
            const empty = this._emptyWords(total);

            card.classList.add("is-empty");
            words.append(this._el("h2", null, empty[0]), this._el("p", null, empty[1]));
            card.append(this._picture(`empty-${this._category}`, this._category === "all" ? "ball" : this._category), words);

            return card;
        }

        words.append(
            this._el("h2", null, item.name),
            this._el("p", null, [KIND_NAME[item.kind], item.left || item.month || item.rarity].filter(Boolean).join(" · "))
        );

        const action = this._actionFor(item);

        if (item.inUse) {
            words.appendChild(this._state("use", item.kind === "badge" ? "ON YOUR PROFILE" : "IN USE"));
        }

        if (action) {
            const button = this._button(`shopx-btn shopx-btn--${action.look}`, action.text, action.onTap);

            button.dataset.key = "do";
            words.appendChild(button);
        }

        words.appendChild(this._el("p", "shopx-now__about", ABOUT[item.kind]));
        card.append(this._artOf(item), words);

        return card;

    }

    _emptyWords(total) {

        if (this._category === "effect") {
            return ["No effects yet", "Effects aren't in the game yet. When they are, yours will be here."];
        }

        if (this._category === "badge") {
            return ["No badges yet", "Badges are earned, never bought. The nearest ones are below."];
        }

        return total ? ["Nothing here yet", "Look below for what you can earn."] : ["Loading your items…", "One moment."];

    }

    _actionFor(item) {

        if (item.kind === "cue") {
            if (item.lent) {
                return { look: "dark", text: "SEE YOUR CUES", onTap: () => this.setTab(this._at(PAGE.CUES)) };
            }

            return item.inUse ? null : { look: "lime", text: "USE THIS CUE", onTap: () => this._useCue(item.id) };
        }

        if (item.kind === "badge") {
            return {
                look: item.inUse ? "dark" : "lime",
                text: item.inUse ? "TAKE OFF PROFILE" : "SHOW ON PROFILE",
                onTap: () => this._toggleBadge(item.id).then(() => this._renderInventory())
            };
        }

        return item.inUse
            ? null
            : { look: "lime", text: "USE THIS AVATAR", onTap: () => this._chooseAvatar(item.id).then(() => this._renderInventory()) };

    }

    async _toggleBadge(id) {

        const shown = this.cosmetics && Array.isArray(this.cosmetics.featuredBadges) ? this.cosmetics.featuredBadges : [];
        const wasOn = shown.includes(id);

        if (!wasOn && shown.length >= PROFILE_BADGES) {
            this._say("Your profile holds three badges. Take one off first.");
            return;
        }

        await super._toggleBadge(id);

        if (this.message === "Saved.") {
            this._say(wasOn ? "Taken off your profile." : "On your profile now.");
        }

    }

    async _useCue(id) {

        if (this.busy || !this.cueShop) {
            return;
        }

        // The same call the Cues page makes: the server decides, then the list is read again.
        await this.cueShop.press(id);
        this._say(this.cueShop.message);
        this._renderInventory();

    }

    /** What is worth aiming at: the earned cues, the next level badge, then the rest. */
    _earnNext(cues, badges, avatars) {

        const open = (list) => list.filter((item) => !item.owned && item.how);
        const [nextLevel, ...otherBadges] = open(badges);

        return [...open(cues), nextLevel, ...open(avatars), ...otherBadges].filter(Boolean);

    }

    _lockedTile(item, withRule = true) {

        return this._tile({
            key: this._keyOf(item),
            picture: this._artOf(item),
            name: item.name,
            sub: withRule ? item.how : "",
            locked: true,
            label: `${item.name}, ${KIND_NAME[item.kind].toLowerCase()}, not earned yet. ${item.how}`,
            onTap: () => this._openLocked(item)
        });

    }

    _openLocked(item) {

        const target = item.kind === "badge" ? /^level-(\d+)$/.exec(item.id) : null;
        const level = this.profile && Number.isFinite(this.profile.level) ? this.profile.level : null;

        this._openSheet({
            picture: this._artOf(item),
            name: item.name,
            line: item.rarity ? `${KIND_NAME[item.kind]} · ${item.rarity}` : KIND_NAME[item.kind],
            rows: [["How to earn it", item.how]],
            bar: target && level !== null
                ? { share: level / Number(target[1]), left: `You're level ${level}`, right: `Level ${target[1]}` }
                : null,
            note: "Earned, never sold."
        });

    }

    // ---------------------------------------------------------------- Badges & Avatars

    _renderBadges() {

        this._renderCollection();

    }

    _renderAvatars() {

        this._renderCollection();

    }

    _renderCollection() {

        const pane = this.panes && this.panes[this._at(PAGE.COLLECTION)];

        if (!pane) {
            return;
        }

        const badges = this._badges();
        const avatars = this._avatars();

        if (!badges.length && !avatars.length) {
            // No profile service: ShopView's own words about where to find them.
            pane.replaceChildren();
            super._renderBadges();
            return;
        }

        const page = this._el("div", "shopx-page shopx-collection");
        // One tab system only (the Shop tab bar). Inside Badges & Avatars
        // both sections always show: Featured Avatars, then Rare Badges.
        const panels = [this._avatarPanel(avatars), this._badgePanel(badges)];
        const trouble = this._trouble("profile");

        if (trouble) {
            for (const panel of panels) {
                panel.querySelector(".shopx-groups").prepend(panel === panels[0] ? trouble : trouble.cloneNode(true));
            }

            panels[1].querySelector(".shopx-trouble button").addEventListener("click", () => this.refresh());
        }

        page.append(...panels);

        this._show(pane, page);

    }

    _countOf(list) {

        return `${list.filter((item) => item.owned).length}/${list.length}`;

    }

    _panel(name, title, list) {

        const panel = this._el("section", `shopx-panel shopx-panel--${name}`);
        const head = this._el("header", "shopx-panel__head");

        head.append(this._el("h2", null, title), this._el("span", null, `${list.filter((item) => item.owned).length} of ${list.length}`));
        panel.appendChild(head);

        return panel;

    }

    _badgePanel(badges) {

        const panel = this._panel("badges", "Rare Badges", badges);
        const shown = badges.filter((badge) => badge.inUse).slice(0, PROFILE_BADGES);
        const top = this._el("div", "shopx-top");
        const slots = this._el("div", "shopx-slots");
        const words = this._el("div", "shopx-top__words");

        for (let i = 0; i < PROFILE_BADGES; i += 1) {
            const badge = shown[i];

            if (badge) {
                const button = this._button("shopx-slot is-full", undefined, () => this._toggleBadge(badge.id));

                button.dataset.key = this._keyOf(badge);
                button.setAttribute("aria-label", `Take ${badge.name} off your profile`);
                button.appendChild(this._artOf(badge));
                slots.appendChild(button);
            } else {
                slots.appendChild(this._el("span", "shopx-slot"));
            }
        }

        words.append(
            this._el("h3", null, "On your profile"),
            this._el("p", null, badges.some((badge) => badge.owned)
                ? "Tap a badge you own to show it here. Three fit."
                : "Your first badge goes here. Badges are earned, never bought.")
        );

        top.append(slots, words);

        const goal = this._nextLevel(badges);

        if (goal) {
            top.appendChild(goal);
        }

        panel.appendChild(top);

        const groups = this._el("div", "shopx-groups");
        let left = badges;

        for (const [title, rule, hint] of BADGE_GROUPS) {
            const group = left.filter((badge) => rule.test(badge.id));

            left = left.filter((badge) => !rule.test(badge.id));

            if (group.length) {
                const box = this._el("div", `shopx-group shopx-group--${title.toLowerCase()}`);
                const tiles = this._el("div", "shopx-tiles");

                for (const badge of group) {
                    tiles.appendChild(badge.owned
                        ? this._tile({
                            key: this._keyOf(badge),
                            picture: this._artOf(badge),
                            name: badge.name,
                            sub: badge.month || "",
                            inUse: badge.inUse,
                            label: `${badge.name}, ${badge.rarity} badge, ${badge.inUse ? "on your profile. Tap to take it off" : "yours. Tap to show it on your profile"}`,
                            onTap: () => this._toggleBadge(badge.id)
                        })
                        : this._lockedTile(badge, false));
                }

                const head = this._heading(title, this._el("span", "shopx-count", this._countOf(group)));

                if (hint) {
                    head.firstChild.after(this._el("span", "shopx-head__hint", hint));
                }

                box.append(head, tiles);
                groups.appendChild(box);
            }
        }

        panel.appendChild(groups);

        return panel;

    }

    _nextLevel(badges) {

        const level = this.profile && Number.isFinite(this.profile.level) ? this.profile.level : null;
        const next = badges.find((badge) => !badge.owned && /^level-\d+$/.test(badge.id));

        if (level === null || !next) {
            return null;
        }

        const target = Number(next.id.slice(6));
        const box = this._el("div", "shopx-goal");

        box.appendChild(this._bar({ share: level / target, left: `Next: ${next.name}`, right: `You're level ${level}` }));

        return box;

    }

    _avatarPanel(avatars) {

        const panel = this._panel("avatars", "Featured Avatars", avatars);
        const now = avatars.find((avatar) => avatar.inUse) || null;
        const top = this._el("div", "shopx-top");
        const words = this._el("div", "shopx-top__words");

        words.append(
            this._el("h3", null, "Your avatar"),
            this._el("p", "shopx-top__name", now ? now.name : this._reading ? "Loading…" : "Not chosen yet"),
            this._el("p", null, "Tap one you own to use it. Others see it at the table and in the ranks.")
        );
        top.append(now ? this._artOf(now) : this._picture("empty-avatar", "avatar"), words);
        panel.appendChild(top);

        const groups = this._el("div", "shopx-groups");
        const yours = avatars.filter((avatar) => avatar.owned);
        const others = avatars.filter((avatar) => !avatar.owned);

        const group = (name, title, tiles) => {
            const box = this._el("div", `shopx-group shopx-group--${name}`);
            const grid = this._el("div", "shopx-tiles");

            grid.append(...tiles);
            box.append(this._heading(title), grid);
            groups.appendChild(box);
        };

        if (yours.length) {
            group("yours", "Yours", yours.map((avatar) => this._tile({
                key: this._keyOf(avatar),
                picture: this._artOf(avatar),
                name: avatar.name,
                inUse: avatar.inUse,
                label: `${avatar.name}, avatar, ${avatar.inUse ? "in use" : "yours. Tap to use it"}`,
                onTap: () => {
                    if (!avatar.inUse) {
                        this._chooseAvatar(avatar.id);
                    }
                }
            })));
        }

        if (others.length) {
            group("earn", "Earned, never sold", others.map((avatar) => this._lockedTile(avatar)));
        }

        group("soon", "Soon", [this._tile({
            key: "avatar:doomsday",
            picture: this._picture("avatar-doomsday", "avatar", this._doomsdayPicture()),
            name: "Doomsday",
            sub: "Not open yet",
            label: "Doomsday, avatar, not open yet",
            onTap: () => this._openDoomsdayAvatar()
        })]);

        panel.appendChild(groups);

        return panel;

    }

}
