// ============================================================
// PROTO VENUES + MATCHMAKING (Wave 26 B2 + B3)
// ============================================================
//
// The prototype's Venues page and Finding-opponent screen as
// standalone components, because LobbyView home wiring is
// Group 1's and main3d's searching screen is the coordinator's
// to swap. Both are presentation + callbacks only:
//
//   ProtoVenues      onPlay(entryFeeUnits, tier, modeSize)
//                    onShortfall({shortfallUnits, tier, modeSize})
//                    setBalance(units|null), setActivity(rows),
//                    setMode(size), setBalances({usdt, coins})
//   ProtoMatchmaking mirrors main3d's searchingView shape:
//                    element, onCancel, setStatus(text),
//                    setStake(tier, modeSize),
//                    setOpponent(name, rating, myRating),
//                    setFound(bool), setMe({username, avatar,
//                    level, rating}), setActivity(count)
//
// Figures are real: STAKE_TIERS fees, modePrizeUnits prizes at
// the displayed fee, server activity counts when handed in
// (dash otherwise - never an invented crowd).

import { formatUsdt } from "../../shared/money.js";
import {
    STAKE_TIERS, LOBBY_MODES, modePrizeUnits,
    platformFeePercentText
} from "../../match/StakeConfig.js";
import { venueArt } from "./venueArt.js";
import {
    pel, setVar, protoPage, protoRoot, protoIcon, svgIcon,
    demoTag, protoAvatar, clearNode, fmtNum
} from "./protoPage.js";

const titleCase = (text) => String(text || "")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** Prototype fk(): 32,768 USDT reads 32.8K on a card. */
export function fkUnits(units) {
    const usdt = units / 1_000_000;
    if (usdt >= 10000) {
        return `${(usdt / 1000).toFixed(1).replace(/\.0$/, "")}K`;
    }
    return formatUsdt(units, { group: true })
        .replace(/\s*USDT$/, "");
}

function amountEl(doc, units, sizeEm = 1.7) {
    const am = pel(doc, "span", "am u");
    setVar(am, "--z", `${sizeEm}em`);
    am.append(protoIcon(doc, "coin"),
        pel(doc, "span", null, fkUnits(units)));
    return am;
}

function venueArtEl(doc, tier, sizeEm = null) {
    const vn = pel(doc, "i", "vn");
    if (sizeEm) setVar(vn, "--s", `${sizeEm}em`);
    vn.setAttribute("aria-hidden", "true");
    const art = venueArt(tier.environment || tier.id);
    if (art) vn.innerHTML = art.svg;
    return vn;
}

export class ProtoVenues {

    constructor(options = {}) {
        const {
            onBack = null,
            onPlay = null,
            onShortfall = null,
            onNavigate = null,
            balanceUnits = null,
            selectedId = null,
            modeSize = 2,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        this.onPlay = onPlay;
        this.onShortfall = onShortfall;
        this.doc = doc;
        this.balanceUnits = Number.isSafeInteger(balanceUnits)
            ? balanceUnits : null;
        this.selectedId = selectedId;
        this.modeSize = [2, 4, 8, 16].includes(modeSize)
            ? modeSize : 2;
        this.filter = "all";
        this.activity = null;
        this.element = null;
        this.cards = {};
        if (doc) {
            this._page = protoPage(doc, {
                title: "Venues",
                onBack: () => { if (onBack) onBack(); },
                onWallet: onNavigate
                    ? () => onNavigate("wallet") : null
            });
            this.element = this._page.root;
            this.backButton = this._page.backButton;
            this._render();
        }
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    setBalance(units) {
        this.balanceUnits = Number.isSafeInteger(units)
            ? units : null;
        this._render();
    }

    /** rows: [{size, entryFeeUnits, playing, waiting}] */
    setActivity(rows) {
        this.activity = Array.isArray(rows) ? rows : null;
        this._render();
    }

    setMode(size) {
        if ([2, 4, 8, 16].includes(size)) {
            this.modeSize = size;
            this._render();
        }
    }

    _playing(tier) {
        if (!this.activity) return null;
        const row = this.activity.find((r) =>
            r && r.size === this.modeSize &&
            r.entryFeeUnits === tier.entryFeeUnits);
        return row && Number.isInteger(row.playing)
            ? row.playing : null;
    }

    _need(tier) {
        if (this.balanceUnits === null) return 0;
        return Math.max(0, tier.entryFeeUnits - this.balanceUnits);
    }

    _render() {
        const doc = this.doc;
        const body = this._page.body;
        clearNode(body);
        const el = (t, c, x) => pel(doc, t, c, x);
        this.cards = {};

        const mode = LOBBY_MODES.find((m) => m.size === this.modeSize)
            || LOBBY_MODES[0];

        const controls = el("div", "r sb wr");
        const left = el("div", "r wr");
        setVar(left, "--g", ".8em");
        const sgMode = el("div", "sg");
        for (const m of LOBBY_MODES) {
            const b = el("button",
                m.size === this.modeSize ? "on" : "", m.label);
            b.type = "button";
            b.addEventListener("click", () => this.setMode(m.size));
            sgMode.appendChild(b);
        }
        left.append(sgMode, el("span", "t sm m",
            `${titleCase(mode.kind)}: ${titleCase(mode.title)}`));
        const sgFilter = el("div", "sg");
        for (const [id, label] of
            [["all", `All ${STAKE_TIERS.length}`],
             ["ok", "I can afford"]]) {
            const b = el("button",
                this.filter === id ? "on" : "", label);
            b.type = "button";
            b.addEventListener("click", () => {
                this.filter = id;
                this._render();
            });
            sgFilter.appendChild(b);
        }
        controls.append(left, sgFilter);
        body.appendChild(controls);

        const grid = el("div", "gd2");
        setVar(grid, "--m", "18em");
        setVar(grid, "--g", "1em .9em");

        STAKE_TIERS.forEach((tier, i) => {
            const need = this._need(tier);
            if (this.filter === "ok" && need > 0) return;
            const wrap = el("div", "vcardw");
            const card = el("button",
                `vcard cut${tier.id === this.selectedId ? " on" : ""}`);
            card.type = "button";
            card.setAttribute("aria-label",
                `${titleCase(tier.name)}: entry ` +
                `${formatUsdt(tier.entryFeeUnits, { group: true })}, ` +
                `winner gets ${formatUsdt(
                    modePrizeUnits(tier.entryFeeUnits, this.modeSize),
                    { group: true })}`);
            card.appendChild(el("span", "tn",
                `${i + 1}/${STAKE_TIERS.length}`));
            const name = el("span", "h", titleCase(tier.name));
            setVar(name, "--z", "1.6em");
            card.append(name, el("span", "t sm m", tier.subtitle));

            const moneyRow = el("span", "r sb");
            const entryCol = el("span", "c");
            setVar(entryCol, "--g", ".3em");
            entryCol.append(el("span", "lb", "Entry"),
                amountEl(doc, tier.entryFeeUnits));
            const prizeCol = el("span", "c");
            setVar(prizeCol, "--g", ".3em");
            prizeCol.style.alignItems = "flex-end";
            prizeCol.append(el("span", "lb", "Winner gets"),
                amountEl(doc,
                    modePrizeUnits(tier.entryFeeUnits, this.modeSize)));
            moneyRow.append(entryCol, prizeCol);
            card.appendChild(moneyRow);

            const foot = el("span", "r sb");
            const playing = this._playing(tier);
            const crowd = el("span", "r t sm");
            setVar(crowd, "--g", ".4em");
            crowd.append(el("span",
                `dot${playing ? " on" : ""}`),
                el("span", null, playing === null
                    ? "— playing" : `${fmtNum(playing)} playing`));
            foot.append(crowd, need > 0
                ? el("span", "b s y",
                    `Add ${fkUnits(need)} USDT`)
                : el("span", "b s l", "Play"));
            card.appendChild(foot);

            card.addEventListener("click", () => {
                this.selectedId = tier.id;
                if (need > 0 &&
                    typeof this.onShortfall === "function") {
                    this.onShortfall({
                        shortfallUnits: need,
                        tier, modeSize: this.modeSize
                    });
                    return;
                }
                if (typeof this.onPlay === "function") {
                    this.onPlay(tier.entryFeeUnits, tier,
                        this.modeSize);
                }
            });
            this.cards[tier.id] = card;
            wrap.append(card, venueArtEl(doc, tier));
            grid.appendChild(wrap);
        });
        body.appendChild(grid);

        body.appendChild(el("p", "t sm m",
            "Every venue is open to every level. Entry doubles " +
            "each tier. The winner gets the pot minus the " +
            `${platformFeePercentText()} fee.`));
    }

}

export class ProtoMatchmaking {

    constructor(options = {}) {
        const {
            document: doc =
                (typeof document !== "undefined" ? document : null),
            setInterval: setTimer = null,
            clearInterval: clearTimer = null
        } = options;
        this.doc = doc;
        this.onCancel = options.onCancel || null;
        this._setTimer = setTimer ||
            (typeof setInterval === "function"
                ? (fn, ms) => setInterval(fn, ms) : null);
        this._clearTimer = clearTimer ||
            (typeof clearInterval === "function"
                ? (id) => clearInterval(id) : null);
        this._timer = null;
        this._seconds = 0;
        this.found = false;
        this.tier = null;
        this.modeSize = 2;
        this.me = null;
        this.opponent = null;
        this.status = "";
        this.playing = null;
        this.element = null;
        if (doc) this._build();
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    _build() {
        const doc = this.doc;
        const el = (t, c, x) => pel(doc, t, c, x);
        this.element = el("div", "ly pg bgx");
        protoRoot(doc, this.element);

        const head = el("header", "pt");
        this.cancelButton = el("button", "bk cut");
        this.cancelButton.type = "button";
        this.cancelButton.append(svgIcon(doc, "x"),
            el("span", null, "Cancel"));
        this.cancelButton.addEventListener("click", () => {
            this.cancelButton.disabled = true;
            this._stopClock();
            if (typeof this.onCancel === "function") {
                this.onCancel();
            }
        });
        this.titleEl = el("h1", "h", "Searching");
        this.crowdEl = el("span", "r t sm");
        setVar(this.crowdEl, "--g", ".4em");
        head.append(this.cancelButton, this.titleEl, demoTag(doc),
            el("span", "f1"), this.crowdEl);
        this.element.appendChild(head);

        this.bodyEl = el("div", "pbd ce");
        this.bodyEl.style.justifyContent = "center";
        setVar(this.bodyEl, "--g", "1.5em");
        this.element.appendChild(this.bodyEl);
        this._render();
    }

    setMe(me) {
        this.me = me && typeof me === "object" ? me : null;
        this._render();
    }

    setActivity(count) {
        this.playing = Number.isInteger(count) ? count : null;
        this._renderCrowd();
    }

    _renderCrowd() {
        if (!this.crowdEl) return;
        clearNode(this.crowdEl);
        this.crowdEl.append(
            pel(this.doc, "span",
                `dot${this.playing ? " on" : ""}`),
            pel(this.doc, "span", null, this.playing === null
                ? "— playing here"
                : `${fmtNum(this.playing)} playing here`));
    }

    setStatus(text) {
        this.status = text || "";
        if (this.statusEl) this.statusEl.textContent = this.status;
    }

    setStake(tier, modeSize = 2) {
        this.tier = tier || null;
        this.modeSize = [2, 4, 8, 16].includes(modeSize)
            ? modeSize : 2;
        this.found = false;
        this.opponent = null;
        this._seconds = 0;
        if (this.cancelButton) this.cancelButton.disabled = false;
        this._render();
        if (tier) this._startClock();
        else this._stopClock();
    }

    setOpponent(name, rating = null, myRating = null) {
        this.opponent = {
            name: name || null,
            rating: Number.isInteger(rating) ? rating : null
        };
        if (Number.isInteger(myRating)) {
            this.me = { ...(this.me || {}), rating: myRating };
        }
        this._render();
    }

    setFound(found) {
        this.found = found === true;
        if (this.found) this._stopClock();
        if (this.cancelButton) {
            this.cancelButton.disabled = this.found;
        }
        this._render();
    }

    _startClock() {
        this._stopClock();
        if (!this._setTimer) return;
        this._timer = this._setTimer(() => {
            this._seconds += 1;
            if (this.clockEl) {
                this.clockEl.textContent = this._clockText();
            }
        }, 1000);
    }

    _stopClock() {
        if (this._timer !== null && this._clearTimer) {
            this._clearTimer(this._timer);
        }
        this._timer = null;
    }

    _clockText() {
        const s = Math.max(0, this._seconds);
        return `${Math.floor(s / 60)}:` +
            String(s % 60).padStart(2, "0");
    }

    destroy() {
        this._stopClock();
        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }
        this.element = null;
    }

    _render() {
        if (!this.bodyEl) return;
        const doc = this.doc;
        const el = (t, c, x) => pel(doc, t, c, x);
        clearNode(this.bodyEl);
        this._renderCrowd();
        if (this.titleEl) {
            this.titleEl.textContent = this.found
                ? "Opponent found" : "Searching";
        }

        const tier = this.tier;
        const n = this.modeSize;
        const me = this.me || {};
        const opp = this.opponent;

        const versus = el("div", "r");
        setVar(versus, "--g", "2.2em");
        versus.style.justifyContent = "center";

        const meCol = el("div", "c ce");
        setVar(meCol, "--g", ".6em");
        const meName = el("span", "h", me.username || "You");
        setVar(meName, "--z", "1.9em");
        meCol.append(
            protoAvatar(doc, me.avatar, me.username, 8.6,
                me.level ?? null),
            meName,
            el("span", "t sm m", Number.isInteger(me.rating)
                ? `Rating ${fmtNum(me.rating)}` : "Rating —"));
        versus.appendChild(meCol);

        if (this.found) {
            versus.appendChild(el("span", "vs", "VS"));
        } else {
            const radar = el("div", "radar");
            radar.append(el("i", "rg"),
                protoIcon(doc, "ball8", 6));
            versus.appendChild(radar);
        }

        const oppCol = el("div", "c ce");
        setVar(oppCol, "--g", ".6em");
        if (this.found || (opp && opp.name)) {
            oppCol.appendChild(protoAvatar(doc, opp && opp.avatar,
                opp && opp.name, 8.6,
                opp && opp.level !== undefined ? opp.level : null));
        } else {
            const ghost = el("span", "avx");
            const frame = el("span", "cut avw");
            setVar(frame, "--s", "8.6em");
            const face = el("i", "av");
            face.style.filter = "grayscale(1) brightness(.75)";
            face.textContent = "?";
            frame.appendChild(face);
            ghost.appendChild(frame);
            oppCol.appendChild(ghost);
        }
        const oppName = el("span",
            `h${this.found || (opp && opp.name) ? "" : " dots"}`,
            (opp && opp.name) || "Searching");
        setVar(oppName, "--z", "1.9em");
        oppCol.append(oppName, el("span", "t sm m",
            opp && Number.isInteger(opp.rating)
                ? `Rating ${fmtNum(opp.rating)}`
                : "Rating —"));
        versus.appendChild(oppCol);
        this.bodyEl.appendChild(versus);

        if (n > 2) {
            const seats = el("div", "r");
            setVar(seats, "--g", ".4em");
            seats.style.justifyContent = "center";
            const filled = this.found ? n : 1;
            for (let i = 0; i < n; i += 1) {
                const seat = el("span", "cut");
                setVar(seat, "--c", ".3em");
                seat.style.width = "2.4em";
                seat.style.height = "2.4em";
                if (i < filled) {
                    setVar(seat, "--k", "var(--li)");
                    setVar(seat, "--f", "var(--l4)");
                }
                seats.appendChild(seat);
            }
            const seatLabel = el("span", "t sm m",
                `${filled} of ${n} seats`);
            seatLabel.style.marginLeft = ".6em";
            seats.appendChild(seatLabel);
            this.bodyEl.appendChild(seats);
        }

        if (tier) {
            const card = el("div", "cut pad r wr");
            setVar(card, "--g", "1.6em");
            card.style.justifyContent = "center";
            card.appendChild(venueArtEl(doc, tier, 9));
            const venueText = el("div", "c");
            setVar(venueText, "--g", ".3em");
            const venueName = el("span", "h",
                titleCase(tier.name));
            setVar(venueName, "--z", "1.7em");
            const mode = LOBBY_MODES.find((m) => m.size === n);
            venueText.append(venueName, el("span", "t sm m",
                tier.entryFeeUnits === 0
                    ? "Free practice · no stake, no prize"
                    : `${mode ? mode.label : "2X"} ` +
                      `${mode ? titleCase(mode.kind) : "Match"}, ` +
                      "call pocket"));
            card.appendChild(venueText);
            if (tier.entryFeeUnits > 0) {
                const entryCol = el("div", "c");
                setVar(entryCol, "--g", ".3em");
                entryCol.append(el("span", "lb", "Entry"),
                    amountEl(doc, tier.entryFeeUnits, 1.6));
                const prizeCol = el("div", "c");
                setVar(prizeCol, "--g", ".3em");
                prizeCol.append(el("span", "lb", "Winner gets"),
                    amountEl(doc,
                        modePrizeUnits(tier.entryFeeUnits, n), 1.6),
                    el("span", "t sm m",
                        `after the ${platformFeePercentText()} fee`));
                card.append(entryCol, prizeCol);
            }
            const waitCol = el("div", "c");
            setVar(waitCol, "--g", ".3em");
            this.clockEl = el("span", "h", this._clockText());
            setVar(this.clockEl, "--z", "1.6em");
            waitCol.append(el("span", "lb",
                this.found ? "Starts soon" : "Waiting"),
                this.clockEl);
            card.appendChild(waitCol);
            this.bodyEl.appendChild(card);
        }

        const actions = el("div", "r wr");
        actions.style.justifyContent = "center";
        if (!this.found) {
            const cancel = el("button", "b d", "Cancel search");
            cancel.type = "button";
            cancel.addEventListener("click", () => {
                cancel.disabled = true;
                this._stopClock();
                if (typeof this.onCancel === "function") {
                    this.onCancel();
                }
            });
            actions.appendChild(cancel);
        }
        this.bodyEl.appendChild(actions);

        this.statusEl = el("p", "t sm m", this.status ||
            (this.found
                ? "Your entry is held now. Leaving from here " +
                  "forfeits it."
                : "Nothing is charged until an opponent is " +
                  "found. Cancel any time."));
        this.bodyEl.appendChild(this.statusEl);
        this.bodyEl.appendChild(el("p", "t sm m",
            "Seated in the order players arrive at this " +
            "venue. Rating plays no part."));
    }

}

export default ProtoVenues;
