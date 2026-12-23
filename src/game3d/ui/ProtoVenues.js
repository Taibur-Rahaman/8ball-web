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

//
// Step 265 (backlog A11 phase 7): the ProtoVenues page moved
// verbatim to ProtoVenuesLazy.js and loads through
// ui/lazyView.js on first entry (idle-prefetched from the
// lobby). ProtoMatchmaking stays EAGER here: it is the
// searching screen, shown the moment a queue joins with the
// entry already held, and its Cancel button is the way out -
// it must never wait on a chunk. The shared helpers it uses
// (titleCase, fkUnits, amountEl, venueArtEl) stay here too;
// the lazy page imports titleCase/fkUnits from this module.

import { formatUsdt } from "../../shared/money.js";
import {
    LOBBY_MODES, modePrizeUnits,
    platformFeePercentText
} from "../../match/StakeConfig.js";
import { venueArt } from "./venueArt.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import {
    pel, setVar, protoRoot, protoIcon, svgIcon,
    protoAvatar, clearNode, fmtNum
} from "./protoPage.js";

export const titleCase = (text) => String(text || "")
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
    // Step 239 (backlog A10): same Number() hardening as the
    // icon/glyph helpers; literal callers are unchanged.
    const n = Number(sizeEm);
    const size = Number.isFinite(n) && n > 0
        ? Math.min(n, 16) : 1.7;
    setVar(am, "--z", `${size}em`);
    am.append(pel(doc, "span", null, fkUnits(units)));
    return am;
}

const VENUE_SLOT = {
    london: "venue-london-downtown",
    sydney: "venue-sydney-harbour-lounge",
    lisbon: "venue-lisbon-summer-club",
    tokyo: "venue-tokyo-lantern-hall",
    "las-vegas": "venue-las-vegas-neon-room",
    jakarta: "venue-jakarta-ring-of-fire",
    toronto: "venue-toronto-lakeshore-suite",
    cairo: "venue-cairo-nile-lounge",
    dubai: "venue-dubai-sky-lounge",
    shanghai: "venue-shanghai-bund-club",
    paris: "venue-paris-rooftop-club",
    rio: "venue-rio-carnival-club",
    istanbul: "venue-istanbul-bosphorus-hall",
    venice: "venue-venice-masquerade-hall",
    monaco: "venue-monaco-riviera-club",
    manhattan: "venue-manhattan-penthouse"
};

function venueArtEl(doc, tier, sizeEm = null) {
    const vn = pel(doc, "i", "vn");
    const n = Number(sizeEm);
    if (Number.isFinite(n) && n > 0) {
        setVar(vn, "--s", `${Math.min(n, 16)}em`);
    }
    vn.setAttribute("aria-hidden", "true");
    // Final All-venues card: full-bleed design venue art
    // across the card top (matchmaking keeps its thumb).
    const slot = !sizeEm && VENUE_SLOT[tier.id];
    if (slot && slotUrl(slot)) {
        vn.style.left = "0";
        vn.style.top = "0";
        vn.style.width = "100%";
        vn.style.height = "11em";
        vn.style.transform = "none";
        vn.style.overflow = "hidden";
        const img = pel(doc, "img", null);
        img.setAttribute("src", slotUrl(slot));
        img.setAttribute("alt", "");
        img.setAttribute("loading", "lazy");
        img.setAttribute("decoding", "async");
        img.setAttribute("data-brand-slot", slot);
        guardBrandImage(img, slot, doc);
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        img.style.display = "block";
        // Guard reverts an override to the shipped art first;
        // only a default that also fails hides the frame.
        img.addEventListener?.("error", () => {
            if (img.getAttribute("src") ===
                    slotUrl(slot) || !slotUrl(slot)) {
                vn.style.display = "none";
            }
        });
        vn.appendChild(img);
        return vn;
    }
    const art = venueArt(tier.environment || tier.id);
    if (art) vn.innerHTML = art.svg;
    return vn;
}

// ---- Wave 27 B: matchmaking animation states ----
// searching -> opponent found -> entries into the pot -> into
// the table (merged prototype §1), driven by the REAL events
// AppShell already delivers: setStake (queue joined, entry
// escrowed by the server at join - MatchmakingService locks
// the wallet in the join transaction, so the prototype's
// "nothing is charged until found" line is NOT used) and
// setFound(true) (matchmaking:update JOINED / BOT_FILLED /
// resume-full). The pot stage counts the real pot
// (tier entry x mode size); the table itself still opens on
// the server's paidGame:started, never on this animation.
// FOUND_STALL (main3d) re-enables cancelButton and sets the
// status after 15s: the button stays in the header at every
// stage and an external status set after found is never
// overwritten by stage copy.
const MM_STYLE_ID = "p3d-matchmaking-style";
const MM_CSS = `
.p3d-mm-steps { display:flex; gap:.5em; justify-content:center; }
.p3d-mm-steps span { width:3.2em; height:.55em;
    background:rgba(237,239,232,.16);
    clip-path:polygon(.3em 0,100% 0,calc(100% - .3em) 100%,0 100%); }
.p3d-mm-steps span.on { background:var(--li,#C6FF5A); }
.p3d-mm-mid { position:relative; display:flex;
    flex-direction:column; align-items:center; gap:.8em; }
.p3d-mm-pot { display:flex; flex-direction:column;
    align-items:center; gap:.3em; }
.p3d-mm-fly { position:absolute; top:38%; width:2em; height:2em;
    border-radius:50%; pointer-events:none;
    background:radial-gradient(circle at 35% 30%,#fff3b0,
        #F7D250 55%,#b8860b);
    box-shadow:0 .2em .5em rgba(0,0,0,.6);
    animation:p3d-mm-fly .9s ease-in both; }
.p3d-mm-fly.l { left:-3.4em; }
.p3d-mm-fly.r { right:-3.4em; animation-name:p3d-mm-flyr; }
.p3d-mm .pt { flex-wrap:wrap; }
.p3d-mm .pt .h { white-space:nowrap; }
/* Step 328 batch D: Search/Vs centred max-width column at
   landscape/wide instead of full-bleed stretch, rounded
   green cards, floored cancel type. */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px.p3d-mm .pbd{width:min(980px,100%);margin:0 auto;
  padding:14px 18px 84px}
 .px.p3d-mm .pt{width:min(980px,100%);margin:0 auto}
 .px.p3d-mm .cut{clip-path:none;border-radius:18px;
  background:linear-gradient(180deg,#20291a,#0d120d)}
 .px.p3d-mm .b{border-radius:14px;clip-path:none;
  font-size:max(14px,1.6em);min-height:48px}
 .px.p3d-mm .t{font-size:max(13px,1.3em)}
}
@keyframes p3d-mm-fly {
    from { transform:translate(0,1.6em) scale(.7); opacity:0; }
    35% { opacity:1; }
    to { transform:translate(3.4em,-.6em) scale(.45); opacity:0; } }
@keyframes p3d-mm-flyr {
    from { transform:translate(0,1.6em) scale(.7); opacity:0; }
    35% { opacity:1; }
    to { transform:translate(-3.4em,-.6em) scale(.45); opacity:0; } }
@media (prefers-reduced-motion:reduce) {
    .p3d-mm-fly { display:none; } }

/* Step 339 Social (FinalSearchP/L, FinalVsP/L): round
   player discs + rounded money strip; rating-range copy
   deliberately NOT adopted (server seats FIFO, HANDOFF
   delta) - honest seated-in-order line kept. */
.px.p3d-mm .avw{border-radius:50%!important;clip-path:none!important;overflow:visible}
.px.p3d-mm .avw::before{display:none}
.px.p3d-mm .cut{border-radius:16px;clip-path:none}
.px.p3d-mm .b{border-radius:14px;clip-path:none}
@media (prefers-reduced-motion:reduce){.px.p3d-mm *{animation:none!important;transition:none!important}}

`;
function ensureMmStyle(doc) {
    if (!doc || !doc.head ||
            (typeof doc.getElementById === "function" &&
                doc.getElementById(MM_STYLE_ID))) {
        return;
    }
    const style = doc.createElement("style");
    style.id = MM_STYLE_ID;
    style.textContent = MM_CSS;
    doc.head.appendChild(style);
}

export const MATCHMAKING_STAGES = Object.freeze([
    "Finding a player", "Opponent found", "Into the pot",
    "Into the table"
]);

export class ProtoMatchmaking {

    constructor(options = {}) {
        const {
            document: doc =
                (typeof document !== "undefined" ? document : null),
            setInterval: setTimer = null,
            clearInterval: clearTimer = null,
            setTimeout: setDelay = null,
            clearTimeout: clearDelay = null,
            reducedMotion = null
        } = options;
        this.doc = doc;
        this.onCancel = options.onCancel || null;
        this._setTimer = setTimer ||
            (typeof setInterval === "function"
                ? (fn, ms) => setInterval(fn, ms) : null);
        this._clearTimer = clearTimer ||
            (typeof clearInterval === "function"
                ? (id) => clearInterval(id) : null);
        this._setDelay = setDelay ||
            (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null);
        this._clearDelay = clearDelay ||
            (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null);
        this._reducedMotionOption = reducedMotion;
        this._timer = null;
        this._stageTimers = [];
        this._seconds = 0;
        this.found = false;
        this.stage = 0;
        this._statusOverride = null;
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
        ensureMmStyle(doc);
        this.element = el("div", "ly pg bgx p3d-mm");
        protoRoot(doc, this.element);

        const head = el("header", "pt");
        this.cancelButton = el("button", "bk cut");
        this.cancelButton.type = "button";
        this.cancelButton.append(svgIcon(doc, "x"),
            el("span", null, "Cancel"));
        this.cancelButton.addEventListener("click", () => {
            this.cancelButton.disabled = true;
            this._stopClock();
            this._clearStageTimers();
            if (typeof this.onCancel === "function") {
                this.onCancel();
            }
        });
        this.titleEl = el("h1", "h", "Finding a player");
        // Prototype "Entry held" tag, shown once found. The
        // Cancel button itself stays mounted (disabled) so
        // main3d's FOUND_STALL escape can re-enable it.
        this.heldTagEl = el("span", "tg k", "Entry held");
        this.heldTagEl.style.display = "none";
        this.crowdEl = el("span", "r t sm");
        setVar(this.crowdEl, "--g", ".4em");
        head.append(this.cancelButton, this.titleEl,
            this.heldTagEl,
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
                ? "— playing"
                : `${fmtNum(this.playing)} playing`));
    }

    setStatus(text) {
        this.status = text || "";
        // A status set AFTER found (FOUND_STALL's "opponent
        // has not connected", a cancelling note) outranks the
        // stage copy and is never overwritten by it. AppShell
        // sets its found status BEFORE setFound, and setFound
        // clears this, so the sequence copy still shows.
        if (this.found && this.status) {
            this._statusOverride = this.status;
        }
        if (this.statusEl) this.statusEl.textContent = this.status;
    }

    setStake(tier, modeSize = 2) {
        this.tier = tier || null;
        this.modeSize = [2, 4, 8, 16].includes(modeSize)
            ? modeSize : 2;
        this.found = false;
        this.stage = 0;
        this._statusOverride = null;
        this._clearStageTimers();
        this.opponent = null;
        this._seconds = 0;
        if (this.cancelButton) this.cancelButton.disabled = false;
        this._render();
        if (tier) this._startClock();
        else this._stopClock();
    }

    _reducedMotion() {
        if (typeof this._reducedMotionOption === "boolean") {
            return this._reducedMotionOption;
        }
        try {
            return typeof matchMedia === "function" &&
                matchMedia("(prefers-reduced-motion: reduce)")
                    .matches;
        } catch {
            return false;
        }
    }

    _clearStageTimers() {
        for (const id of this._stageTimers) {
            if (this._clearDelay) this._clearDelay(id);
        }
        this._stageTimers = [];
        this._potToken = null;
    }

    /** Real pot for the queued room, or null when unknown/free. */
    _potUnits() {
        if (!this.tier ||
                !Number.isSafeInteger(this.tier.entryFeeUnits) ||
                this.tier.entryFeeUnits <= 0) {
            return null;
        }
        return this.tier.entryFeeUnits * this.modeSize;
    }

    _advance(stage) {
        if (!this.found || stage <= this.stage) return;
        this.stage = stage;
        this._render();
        if (stage === 2) this._countPot();
    }

    /** Counts the pot figure up to the real pot (stage 2). */
    _countPot() {
        const pot = this._potUnits();
        if (!this.potEl || pot === null) return;
        const final = formatUsdt(pot, { group: true });
        const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame : null;
        if (!raf || this._reducedMotion()) {
            this.potEl.textContent = final;
            return;
        }
        const token = {};
        this._potToken = token;
        const target = this.potEl;
        let start = null;
        const frame = (now) => {
            if (this._potToken !== token || this.potEl !== target) {
                return;
            }
            if (start === null) start = now;
            const t = Math.min(1, (now - start) / 1200);
            if (t >= 1) {
                target.textContent = final;
                return;
            }
            const eased = 1 - Math.pow(1 - t, 3);
            target.textContent = formatUsdt(
                Math.floor(pot * eased / 10_000) * 10_000,
                { group: true });
            raf(frame);
        };
        target.textContent = formatUsdt(0, { group: true });
        raf(frame);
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
        const next = found === true;
        // Duplicate matchmaking:update events are expected;
        // a second found must not restart the sequence.
        if (next && this.found) return;
        this.found = next;
        this._clearStageTimers();
        this._statusOverride = null;
        if (this.found) {
            this._stopClock();
            this.stage = 1;
            if (this._setDelay) {
                // Reduced motion: stages still step (the state
                // change is information) but without the dwell
                // or the coin flight.
                const dwell = this._reducedMotion() ? 250 : 1400;
                const potDwell = this._reducedMotion() ? 250 : 1800;
                this._stageTimers.push(
                    this._setDelay(() => this._advance(2), dwell),
                    this._setDelay(
                        () => this._advance(3), dwell + potDwell));
            } else {
                this.stage = 3;
            }
        } else {
            this.stage = 0;
        }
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
        this._clearStageTimers();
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
            this.titleEl.textContent =
                MATCHMAKING_STAGES[this.stage] ||
                "Finding a player";
        }
        if (this.heldTagEl) {
            this.heldTagEl.style.display = this.found ? "" : "none";
        }
        if (this.element) {
            this.element.setAttribute?.(
                "data-stage", String(this.stage));
        }

        const tier = this.tier;
        const n = this.modeSize;
        const me = this.me || {};
        const opp = this.opponent;

        const steps = el("div", "p3d-mm-steps");
        steps.setAttribute?.("aria-hidden", "true");
        for (let i = 0; i < MATCHMAKING_STAGES.length; i += 1) {
            steps.appendChild(
                el("span", i <= this.stage ? "on" : ""));
        }
        this.bodyEl.appendChild(steps);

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
            const mid = el("div", "p3d-mm-mid");
            mid.appendChild(el("span", "vs", "VS"));
            const pot = this._potUnits();
            if (pot !== null) {
                const potBox = el("div", "p3d-mm-pot");
                potBox.appendChild(el("span", "lb", "The pot"));
                this.potEl = el("span", "h",
                    formatUsdt(this.stage >= 3 ? pot : 0,
                        { group: true }));
                setVar(this.potEl, "--z", "2.2em");
                potBox.appendChild(this.potEl);
                potBox.appendChild(el("span", "t sm m",
                    `Winner gets ${formatUsdt(
                        modePrizeUnits(tier.entryFeeUnits, n),
                        { group: true })} after the ` +
                    `${platformFeePercentText()} fee`));
                mid.appendChild(potBox);
                if (this.stage === 2 && !this._reducedMotion()) {
                    for (let i = 0; i < 3; i += 1) {
                        for (const side of ["l", "r"]) {
                            const coin = el("span",
                                `p3d-mm-fly ${side}`);
                            coin.style.animationDelay =
                                `${i * 0.18 + (side === "r" ? 0.09 : 0)}s`;
                            coin.setAttribute?.("aria-hidden", "true");
                            mid.appendChild(coin);
                        }
                    }
                }
            } else {
                this.potEl = null;
            }
            versus.appendChild(mid);
        } else {
            this.potEl = null;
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
                String(tier.name || "").toUpperCase());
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
                const potCol = el("div", "c");
                setVar(potCol, "--g", ".3em");
                potCol.append(el("span", "lb", "Pot"),
                    amountEl(doc,
                        tier.entryFeeUnits * n, 1.6),
                    el("span", "t sm m", "USDT"));
                card.appendChild(potCol);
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
            this.clockEl = el("span", "h",
                this.found ? "Now" : this._clockText());
            setVar(this.clockEl, "--z", "1.6em");
            waitCol.append(el("span", "lb",
                this.found ? "Starts" : "Waiting"),
                this.clockEl);
            card.appendChild(waitCol);
            this.bodyEl.appendChild(card);
        }

        const actions = el("div", "r wr");
        actions.style.justifyContent = "center";
        if (!this.found) {
            const cancel = el("button", "b d",
                tier && tier.entryFeeUnits > 0
                    ? `Cancel and get ${formatUsdt(tier.entryFeeUnits, { group: true })} back`
                    : "Cancel search");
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

        const paid = tier && tier.entryFeeUnits > 0;
        const stageCopy = [
            paid
                ? "Your entry is held while you search. Cancel " +
                  "any time before an opponent is found and it " +
                  "comes back in full."
                : "Free practice — no entry, no prize. " +
                  "Cancel any time.",
            paid
                ? "Opponent found. Both entries are held now — " +
                  "leaving from here forfeits yours."
                : "Opponent found. Opening your table…",
            paid
                ? "Both entries are in the pot. The winner " +
                  "gets the pot minus the " +
                  `${platformFeePercentText()} fee.`
                : "Opening your table…",
            "Into the table — opening your match…"
        ][this.stage];
        this.statusEl = el("p", "t sm m",
            this._statusOverride || stageCopy);
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.bodyEl.appendChild(this.statusEl);
        this.bodyEl.appendChild(el("p", "t sm m",
            this.found
                ? "Same table, same clock and the same cue " +
                  "physics for both. Cues only change the look."
                : "Same for both players: every cue plays the " +
                  "same, same table and the same 30 s shot " +
                  "clock. The server runs every shot."));
        this.bodyEl.appendChild(el("p", "t sm m",
            "Seated in the order players arrive at this " +
            "venue. Rating plays no part."));
    }

}
