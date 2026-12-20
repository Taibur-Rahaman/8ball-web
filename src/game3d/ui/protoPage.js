// ============================================================
// PROTO PAGE CHROME (Wave 26, Group 2)
// ============================================================
//
// Shared building blocks for the full-page screens ported from
// the Claude prototype (hidden_files/
// 8BallX-prototype-claude-2026-12-17.html): the layer('pg')
// chrome - back button, title, Demo tag, tabs, wallet pill
// top-right, .pbd body - plus the small helpers the prototype
// builds screens from (B, T, SV, AV, ROW, SEC, EMP, SG).
//
// Markup and classes are the prototype's, scoped under .px by
// protoTheme.js. Two honest substitutions, because the
// foundation sheet carries no sprite images:
//   * I('coin') / I('chip') and friends are drawn as inline SVG
//     in the same .i slot instead of the prototype's sprite.
//   * AV() paints the player's real emblem (avatars.js) inside
//     the prototype's .avx/.cut.avw frame instead of a sprite
//     face. Unknown avatar = initials, as everywhere else.
//
// Everything here is presentation. Balances are text handed in
// by the caller (the server's figures); nothing is computed.

import {
    ensureProtoTheme, watchProtoFit
} from "./protoTheme.js";
import { paintAvatar } from "./avatars.js";
import { initialsFor } from "./initials.js";

/** Element helper matching the views' own _el shape. */
export function pel(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/** Sets a CSS custom property on real and fake DOM alike. */
export function setVar(node, name, value) {
    if (!node || !node.style) return;
    if (typeof node.style.setProperty === "function") {
        node.style.setProperty(name, value);
    } else {
        node.style[name] = value;
    }
}

/**
 * Marks a root as a prototype surface: .px scope, theme sheet,
 * and the prototype's fit() scaling while it is on screen.
 * Returns a stop function for the resize watcher.
 */
// Supplements for the inline-drawn substitutions above: the
// foundation sheet sizes .i/.av/.vn/.cq for sprite images, so
// the SVG/canvas drawn inside them needs to fill the box, and
// initials inside .av need type. Appended after the theme.
const SUPPLEMENT_ID = "p3d-proto-page";
const SUPPLEMENT_CSS = `
.px .i svg { width: 100%; height: 100%; display: block; }
.px .av { display: grid; place-items: center; overflow: hidden;
    font: 800 1.5em/1 var(--fc); color: var(--li);
    text-transform: uppercase; }
.px .av svg { width: 100%; height: 100%; display: block; }
.px .vn svg { width: 100%; height: 100%; display: block; }
.px .cq canvas { width: 100%; height: 100%; display: block; }
.px .hero-bg svg { width: 100%; height: 100%; display: block; }
/* Wave 26 integration: legacy page cards cap height and
   clip (wallet 80dvh/overflow hidden) - inside a proto
   page the .pbd scroll owns height instead. */
.px .p3d-wallet { max-height: none; overflow: visible; }
.px .pbd .two { flex-shrink: 0; }
/* Wave 26 integration: the theme port turned rem into em,
   so a component that sets its own font-size also scaled
   its box (a .b is 1.6em type with a 4em min-height =
   6.4 root-em tall, where the prototype's is 4rem).
   These restore the prototype's root-relative sizes. */
.px .b { min-height: 2.5em; padding: 0 .94em; gap: .38em; }
.px .b.s { min-height: 2.37em; padding: 0 .74em; }
.px .b.xl { min-height: 2.27em; }
.px .hero .cta { min-height: 2.2em; left: .7em;
    bottom: .6em; padding-left: .65em;
    padding-right: .55em; }
.px .bk { height: 2.43em; padding: 0 .71em 0 .36em;
    gap: .21em; }
.px .sg button { min-height: 2.48em; padding: 0 .83em; }
.px .tb button { height: 2.4em; padding: 0 .73em; }
.px .bdg { min-width: 1.46em; height: 1.46em; }
/* Tile titles wrap instead of clipping at the column edge,
   and the venue thumb stops covering the card name. */
.px .tile > * { min-width: 0; }
.px .tile .h { overflow-wrap: break-word; }
/* Step 214 live-fail: proto page roots carry .px
   themselves, so theme descendant rules (.px .ly,
   .px .pbd) never position the root or guarantee the
   body scroll. Profile had no root rule at all (body
   grew past the viewport, scroll dead wide PC).
   Root is a full-viewport flex column; header fixed,
   body is the one scroller. */
.px.ly.pg { position: absolute; inset: 0; display: flex;
    flex-direction: column; min-height: 0; }
.px.ly.pg > .pt { flex: none; }
.px.ly.pg > .pbd { flex: 1; min-height: 0;
    overflow-y: auto; overflow-x: hidden;
    -webkit-overflow-scrolling: touch; }

.px .vcw .vn { width: 7.5em; top: -1.1em; }
`;

function ensureSupplement(doc) {
    if (!doc || !doc.head ||
        typeof doc.getElementById !== "function" ||
        doc.getElementById(SUPPLEMENT_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = SUPPLEMENT_ID;
    style.textContent = SUPPLEMENT_CSS;
    doc.head.appendChild(style);
}

export function protoRoot(doc, node) {
    ensureProtoTheme();
    ensureSupplement(doc);
    if (node && node.classList &&
        typeof node.classList.add === "function") {
        node.classList.add("px");
    } else if (node && !/(^|\s)px(\s|$)/.test(node.className || "")) {
        node.className = `px ${node.className || ""}`.trim();
    }
    if (node && node.classList && typeof window !== "undefined") {
        return watchProtoFit(node);
    }
    return () => {};
}

// The prototype's SV() stroke paths (subset the B screens use).
const PTH = Object.freeze({
    back: '<path d="M15 5l-7 7 7 7"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="1"/>' +
        '<path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="1"/>' +
        '<path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
    play: '<path d="M8 5l11 7-11 7z"/>',
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/>' +
        '<path d="M12 7.5V12l3 2"/>'
});

/** SV(name, size, width): the prototype's inline stroke icon. */
export function svgIcon(doc, name, size = 16, width = 2) {
    const span = pel(doc, "span");
    span.setAttribute("aria-hidden", "true");
    span.innerHTML =
        `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" ` +
        `stroke="currentColor" stroke-width="${width}" ` +
        `stroke-linecap="round" stroke-linejoin="round" ` +
        `style="width:${size / 10}em;height:${size / 10}em;` +
        `flex:none;display:block">${PTH[name] || ""}</svg>`;
    return span;
}

// I('coin') / I('chip') / I('ball8') without the sprite sheet:
// a gold USDT coin, a lime coin-chip and an 8-ball, drawn in
// the same .i box the prototype CSS sizes.
const ICON_SVG = Object.freeze({
    coin: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#F7D250"/>' +
        '<circle cx="12" cy="12" r="7.6" fill="none" ' +
        'stroke="#0B0F05" stroke-width="1.4" opacity=".45"/>' +
        '<path d="M8 8.2h8M12 8.2v7.6" stroke="#0B0F05" ' +
        'stroke-width="2" stroke-linecap="round"/></svg>',
    chip: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#C6FF5A"/>' +
        '<circle cx="12" cy="12" r="10" fill="none" ' +
        'stroke="#0B0F05" stroke-width="2.6" ' +
        'stroke-dasharray="3.4 2.9" opacity=".55"/>' +
        '<circle cx="12" cy="12" r="5.4" fill="none" ' +
        'stroke="#0B0F05" stroke-width="1.4" opacity=".45"/></svg>',
    ball8: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#101410"/>' +
        '<circle cx="12" cy="10.6" r="5" fill="#EDEFE8"/>' +
        '<text x="12" y="13.4" text-anchor="middle" ' +
        'font-size="7.5" font-weight="800" fill="#0B0F05">8</text>' +
        '</svg>',
    cueball: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10" fill="#EDEFE8"/>' +
        '<circle cx="9" cy="8.6" r="2.6" fill="#fff"/></svg>',
    trophy: '<svg viewBox="0 0 24 24" aria-hidden="true" ' +
        'fill="none" stroke="#F7D250" stroke-width="1.8" ' +
        'stroke-linecap="round"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/>' +
        '<path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4"/>' +
        '<path d="M12 14v3M8.5 20h7M12 17v3"/></svg>',
    crown: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M4 18h16M4 16L3 7l6 4 3-6 3 6 6-4-1 9z" ' +
        'fill="#F7D250"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3' +
        ' 1.1-6L3.2 9.4l6.1-.8z" fill="#F7D250"/></svg>',
    crest: '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M12 3l7 2.5V12c0 4.6-3 7.4-7 9-4-1.6-7-4.4-7-9' +
        'V5.5z" fill="#F7D250"/><path d="M12 6.2l3.8 1.3v4.4c0 3' +
        '-1.8 4.9-3.8 6-2-1.1-3.8-3-3.8-6V7.5z" fill="#0B0F05" ' +
        'opacity=".28"/></svg>'
});

/** I(name, sizeEm): prototype icon slot, inline-drawn. */
export function protoIcon(doc, name, sizeEm = null) {
    const i = pel(doc, "i", "i");
    if (sizeEm) setVar(i, "--s", `${sizeEm}em`);
    i.setAttribute("aria-hidden", "true");
    i.innerHTML = ICON_SVG[name] || ICON_SVG.ball8;
    return i;
}

/** T(text, cls): the prototype tag. */
export function protoTag(doc, text, cls = "") {
    return pel(doc, "span", `tg ${cls}`.trim(), text);
}

/** DEMO in the prototype; the staging build is demo money. */
export function demoTag(doc) {
    return protoTag(doc, "Demo");
}

/** SOON: lock + word, as the prototype draws it. */
export function soonTag(doc) {
    const tag = pel(doc, "span", "tg");
    tag.append(svgIcon(doc, "lock", 10, 2.4),
        pel(doc, "span", null, "Soon"));
    return tag;
}

/** B(text, cls, onClick): the prototype cut-corner button. */
export function protoButton(doc, text, cls = "", onClick = null) {
    const b = pel(doc, "button", `b ${cls}`.trim());
    b.type = "button";
    if (typeof text === "string") b.textContent = text;
    else if (text) b.append(text);
    if (onClick) b.addEventListener("click", onClick);
    return b;
}

/** SEC(title, extra): section heading row. */
export function protoSec(doc, title, extra = null) {
    const sec = pel(doc, "div", "sec");
    sec.appendChild(pel(doc, "h3", "h", title));
    if (extra) sec.appendChild(extra);
    return sec;
}

/** ROW(lead, title, sub, right): the prototype list row. */
export function protoRow(doc, lead, title, sub, right, cls = "") {
    const row = pel(doc, "div", `li ${cls}`.trim());
    if (lead) row.appendChild(lead);
    const mid = pel(doc, "span", "f1 c");
    setVar(mid, "--g", ".3em");
    mid.appendChild(pel(doc, "span", "nm", title));
    if (sub) mid.appendChild(pel(doc, "span", "t sm m", sub));
    row.appendChild(mid);
    if (right) row.appendChild(right);
    return row;
}

/** EMP(icon, title, sub, button): the prototype empty state. */
export function protoEmpty(doc, icon, title, sub, button = null) {
    const emp = pel(doc, "div", "emp");
    emp.appendChild(protoIcon(doc, icon));
    const h = pel(doc, "div", "h", title);
    setVar(h, "--z", "2em");
    emp.appendChild(h);
    const t = pel(doc, "div", "t m", sub);
    t.style.maxWidth = "34em";
    emp.appendChild(t);
    if (button) emp.appendChild(button);
    return emp;
}

/**
 * AV(avatarId, sizeEm, level): prototype avatar frame holding
 * the player's real emblem (or initials).
 */
export function protoAvatar(doc, avatarId, username, sizeEm = 4,
    level = null) {
    const wrap = pel(doc, "span", "avx");
    const frame = pel(doc, "span", "cut avw");
    setVar(frame, "--s", `${sizeEm}em`);
    const face = pel(doc, "i", "av");
    paintAvatar(face, avatarId, initialsFor(username));
    frame.appendChild(face);
    wrap.appendChild(frame);
    if (level !== null && level !== undefined) {
        wrap.appendChild(pel(doc, "span", "lv", String(level)));
    }
    return wrap;
}

/** "1,234" grouping, the prototype's fm() for whole numbers. */
export function fmtNum(value) {
    const n = Number(value);
    return Number.isFinite(n)
        ? n.toLocaleString("en-US") : "—";
}

/**
 * The layer('pg') chrome.
 *
 * @param {Document} doc
 * @param {object} options
 * @param {string} options.title - page title (h1)
 * @param {string[]} [options.tabs] - tab labels, prototype order
 * @param {number} [options.activeTab]
 * @param {Function} [options.onTab] - (index)
 * @param {Function} [options.onBack]
 * @param {string} [options.backLabel] - visible back text
 * @param {Function} [options.onWallet] - wallet pill tap
 * @returns {{root, body, backButton, tabEls, setTab,
 *   setBalances, walletButton}}
 */
export function protoPage(doc, options = {}) {
    const {
        title = "",
        tabs = null,
        activeTab = 0,
        onTab = null,
        onBack = null,
        backLabel = "Back",
        onWallet = null
    } = options;

    const root = pel(doc, "div", "ly pg bgx");
    protoRoot(doc, root);

    const head = pel(doc, "header", "pt");

    const backButton = pel(doc, "button", "bk cut");
    backButton.type = "button";
    backButton.append(svgIcon(doc, "back"),
        pel(doc, "span", null, backLabel));
    backButton.setAttribute("aria-label", backLabel);
    if (onBack) backButton.addEventListener("click", onBack);
    head.appendChild(backButton);

    head.appendChild(pel(doc, "h1", "h", title));
    head.appendChild(demoTag(doc));

    // Tabs live in the header on wide screens and in the .pst
    // strip on portrait - the prototype renders both copies.
    const tabEls = [];
    const makeTabs = () => {
        if (!tabs || !tabs.length) return null;
        const tb = pel(doc, "div", "tb");
        tb.setAttribute("role", "tablist");
        tabs.forEach((label, i) => {
            const b = pel(doc, "button", i === activeTab ? "on" : "",
                label);
            b.type = "button";
            b.setAttribute("role", "tab");
            b.setAttribute("aria-selected",
                i === activeTab ? "true" : "false");
            if (b.dataset) b.dataset.tab = `pg:${i}`;
            if (onTab) {
                b.addEventListener("click", () => onTab(i));
            }
            tabEls.push(b);
            tb.appendChild(b);
        });
        return tb;
    };

    const headTabs = makeTabs();
    if (headTabs) head.appendChild(headTabs);

    head.appendChild(pel(doc, "span", "f1"));

    // Wallet pill, top-right: USDT + Coins, the server's text.
    const walletButton = pel(doc, "button", "r wm");
    walletButton.type = "button";
    setVar(walletButton, "--g", "1em");
    walletButton.setAttribute("aria-label", "Wallet");
    const usdtAmount = pel(doc, "span", "am u");
    const usdtText = pel(doc, "span", null, "—");
    usdtAmount.append(protoIcon(doc, "coin"), usdtText);
    const coinsAmount = pel(doc, "span", "am");
    const coinsText = pel(doc, "span", null, "—");
    coinsAmount.append(protoIcon(doc, "chip"), coinsText);
    // Step 213: no coins anywhere in UI. The ledger/data
    // path stays (setBalances still records it); the pill
    // simply never shows. Top bar is USDT + lock/deposit.
    coinsAmount.style.display = "none";
    coinsAmount.setAttribute?.("aria-hidden", "true");
    walletButton.append(usdtAmount, coinsAmount);
    if (onWallet) {
        walletButton.addEventListener("click", onWallet);
    }
    head.appendChild(walletButton);

    root.appendChild(head);

    const stripTabs = makeTabs();
    if (stripTabs) {
        const pst = pel(doc, "div", "pst");
        pst.appendChild(stripTabs);
        root.appendChild(pst);
    }

    const body = pel(doc, "div", "pbd");
    root.appendChild(body);

    return {
        root,
        body,
        head,
        backButton,
        walletButton,
        usdtText,
        coinsText,
        tabEls,
        setTab(index) {
            tabEls.forEach((b, i) => {
                const on = (i % (tabs ? tabs.length : 1)) === index;
                const tokens = String(b.className || "")
                    .split(/\s+/).filter((t) => t && t !== "on");
                if (on) tokens.push("on");
                b.className = tokens.join(" ");
                b.setAttribute("aria-selected", on ? "true" : "false");
            });
        },
        setBalances({ usdt = null, coins = null } = {}) {
            if (typeof usdt === "string" && usdt) {
                usdtText.textContent = usdt;
            }
            if (typeof coins === "string" && coins) {
                coinsText.textContent = coins;
            } else if (Number.isSafeInteger(coins)) {
                coinsText.textContent = fmtNum(coins);
            }
        }
    };
}

/** Clears a node on real and fake DOM alike. */
export function clearNode(node) {
    if (!node) return;
    if (typeof node.replaceChildren === "function") {
        node.replaceChildren();
    } else {
        node.children = [];
    }
}
