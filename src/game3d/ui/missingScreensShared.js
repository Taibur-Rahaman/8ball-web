// ============================================================
// MISSING SCREENS SHARED (Step 263, backlog A11 phase 6)
// ============================================================
//
// The ms-* style sheet and BaseView chrome, moved verbatim
// out of MissingScreens.js. EAGER: BallInHandOverlay (live
// table) and LossCareView (instant on a settled result)
// extend/use them, so they stay in the entry chunk; the
// lazy StreakGoals/PrivateLounge/BuyAvatar pages in
// MissingScreensLazy.js import the same sheet/base, so the
// single style element and cascade are unchanged.

const STYLE_ID = "pool3d-missing-screens-style";

/* ------------------------------------------------------------
   Shared chrome + CSS (portrait / landscape / PC)
   ------------------------------------------------------------ */


const CSS = `
/* Step 293 (2026-12-22): dead ms value-lime removed (value-red kept: literal); provably selector-only in production, no dynamic construction. */
.ms-page{position:absolute;inset:0;overflow-y:auto;background:
 radial-gradient(90% 70% at 50% 0%,#101A0C 0%,#070A07 60%);
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 -webkit-overflow-scrolling:touch}
.ms-wrap{max-width:560px;margin:0 auto;padding:18px 16px 96px;
 display:flex;flex-direction:column;gap:14px;box-sizing:border-box}
.ms-head{display:flex;align-items:center;gap:12px}
.ms-back{min-height:44px;padding:0 16px;border-radius:10px;
 border:1px solid #283528;background:#0E140E;color:#EEF1E8;
 font:800 14px "Barlow Condensed",sans-serif;letter-spacing:.06em;
 cursor:pointer}
.ms-kicker{font:800 12px "Barlow Condensed",sans-serif;
 letter-spacing:.14em;color:#A6E23A;text-transform:uppercase}
.ms-title{font:900 30px/1.05 "Barlow Condensed",sans-serif;
 letter-spacing:.02em;text-transform:uppercase;margin:2px 0 0}
.ms-sub{color:#A9B2A2;font-size:15px;line-height:1.45;margin:0}
.ms-card{background:linear-gradient(180deg,#121A12,#0C110C);
 border:1px solid #283528;border-radius:16px;padding:16px;
 display:flex;flex-direction:column;gap:10px}
.ms-card--lime{border-color:#5E8A1C;
 background:linear-gradient(180deg,#16220F,#0C110C)}
.ms-row{display:flex;justify-content:space-between;gap:14px;
 align-items:baseline}
.ms-row+.ms-row{border-top:1px solid #1C261C;padding-top:10px}
.ms-label{color:#A9B2A2;font-size:14px}
.ms-value{font:800 17px "Barlow Condensed",sans-serif;
 letter-spacing:.03em;text-align:right}
.ms-value--red{color:#FF9B8C}
.ms-big{font:900 54px/1 "Barlow Condensed",sans-serif;color:#C6FF5A}
.ms-btn{min-height:52px;border-radius:12px;border:1px solid #283528;
 background:#101810;color:#EEF1E8;cursor:pointer;padding:10px 16px;
 font:900 17px "Barlow Condensed",sans-serif;letter-spacing:.07em;
 text-transform:uppercase;text-align:center}
.ms-btn--lime{background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 color:#0B0F05;border-color:#5E8A1C}
.ms-btn--danger{color:#FF9B8C;border-color:#5A2F2A}
.ms-btn[disabled]{opacity:.45;cursor:not-allowed}
.ms-btn small{display:block;font:600 12px "Barlow",sans-serif;
 letter-spacing:0;text-transform:none;opacity:.85;margin-top:2px}
.ms-actions{display:flex;flex-direction:column;gap:10px}
.ms-tag{display:inline-block;align-self:flex-start;padding:3px 9px;border-radius:999px;
 border:1px solid #5E8A1C;color:#C6FF5A;
 font:800 11px "Barlow Condensed",sans-serif;letter-spacing:.12em}
.ms-tag--gold{border-color:#8A7428;color:#F7D250}
.ms-days{display:flex;gap:8px}
.ms-day{flex:1;aspect-ratio:1;max-height:56px;border-radius:12px;
 border:1px solid #283528;background:#0E140E;display:flex;
 flex-direction:column;align-items:center;justify-content:center;
 font:800 14px "Barlow Condensed",sans-serif;color:#A9B2A2}
.ms-day--played{background:#1E2E12;color:#C6FF5A;border-color:#5E8A1C}
.ms-day--today{outline:2px solid #C6FF5A;color:#EEF1E8}
.ms-goal{display:flex;flex-direction:column;gap:6px}
.ms-bar{height:8px;border-radius:99px;background:#1A241A;overflow:hidden}
.ms-bar i{display:block;height:100%;background:#C6FF5A;border-radius:99px}
.ms-seats{display:flex;align-items:center;justify-content:center;
 gap:18px;padding:8px 0}
.ms-seat{display:flex;flex-direction:column;align-items:center;gap:6px;
 font:800 14px "Barlow Condensed",sans-serif;letter-spacing:.05em}
.ms-seat .ms-state{font-size:11px;letter-spacing:.12em;color:#A9B2A2}
.ms-seat .ms-state--ready{color:#C6FF5A}
.ms-vs{font:900 22px "Barlow Condensed",sans-serif;color:#A9B2A2}
.ms-count{font:900 34px/1 "Barlow Condensed",sans-serif;color:#F7D250}
.ms-avatar-hero{display:flex;justify-content:center;padding:10px 0 2px;
 font-size:22px}
.ms-note{color:#A9B2A2;font-size:13px;line-height:1.5;margin:0}
.ms-status{min-height:1.2em;color:#F7D250;font-size:14px}
@media (orientation:landscape) and (max-height:560px){
 .ms-wrap{max-width:980px;padding:12px 18px 28px}
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .ms-title{font-size:26px}.ms-big{font-size:42px}
 .ms-actions{flex-direction:row;flex-wrap:wrap}
 .ms-actions .ms-btn{flex:1 1 180px}
}
@media (min-width:1000px){
 .ms-wrap{max-width:880px;padding-top:34px}
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .ms-actions{flex-direction:row;flex-wrap:wrap}
 .ms-actions .ms-btn{flex:1 1 200px}
}
/* Ball-in-hand overlay + first-foul tip (21/22) */
.ms-bih{position:absolute;inset:0;pointer-events:none;z-index:7;
 display:none}
.ms-bih--show{display:block}
.ms-bih__place{position:absolute;left:50%;bottom:calc(150px +
 env(safe-area-inset-bottom));transform:translateX(-50%);
 pointer-events:auto;min-width:210px;min-height:54px;
 border-radius:14px;border:1px solid #5E8A1C;cursor:pointer;
 background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 color:#0B0F05;font:900 19px "Barlow Condensed",sans-serif;
 letter-spacing:.08em;box-shadow:0 8px 24px rgba(0,0,0,.55)}
.ms-bih__tip{position:absolute;left:50%;bottom:calc(220px +
 env(safe-area-inset-bottom));transform:translateX(-50%);
 width:min(420px,calc(100vw - 32px));pointer-events:auto;
 background:linear-gradient(180deg,#121A12,#0C110C);
 border:1px solid #5E8A1C;border-radius:16px;padding:16px;
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 box-shadow:0 12px 32px rgba(0,0,0,.6);box-sizing:border-box}
.ms-bih__tip p{margin:6px 0 12px;line-height:1.45;font-size:15px}
.ms-bih__got{min-height:46px;width:100%;border-radius:11px;
 border:1px solid #5E8A1C;cursor:pointer;color:#0B0F05;
 background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 font:900 16px "Barlow Condensed",sans-serif;letter-spacing:.08em}
@media (orientation:landscape) and (max-height:560px){
 .ms-bih__place{bottom:calc(96px + env(safe-area-inset-bottom))}
 .ms-bih__tip{bottom:auto;top:64px;width:min(380px,60vw)}
}
/* Left-handed flip: mirror the thumb controls. Power and spin
   swap sides, fine-aim swaps, SHOOT mirrors off centre the
   other way, and the PLACE button stays centred. */
.p3d-left-handed .p3d-power{left:28px;right:auto}
.p3d-left-handed .p3d-power__label{left:auto;right:64px;
 text-align:right}
.p3d-left-handed .p3d-english{left:max(10px,env(safe-area-inset-left));
 right:auto}
.p3d-left-handed .p3d-english__presets{left:0;right:auto;
 justify-content:flex-start}
.p3d-left-handed .p3d-shoot{transform:translateX(calc(-50% - 96px))}
@media (max-width:900px){
 .p3d-left-handed .p3d-shoot{transform:translateX(calc(-50% - 58px))}
 .p3d-left-handed .p3d-english{left:max(10px,env(safe-area-inset-left));
  right:auto}
}
@media (orientation:portrait) and (max-width:700px){
 .p3d-left-handed .p3d-fineaim{left:max(4px,env(safe-area-inset-left));
  right:auto}
 .p3d-left-handed .p3d-power{left:calc(44px +
  env(safe-area-inset-left));right:auto}
 .p3d-left-handed .p3d-power__label{right:calc(78px +
  env(safe-area-inset-right));left:auto}
}
@media (orientation:landscape) and (max-height:520px){
 .p3d-left-handed .p3d-fineaim{right:calc(max(6px,
  env(safe-area-inset-right)) + 10px);left:auto}
 .p3d-left-handed .p3d-english{right:max(10px,env(safe-area-inset-right));
  left:auto}
 .p3d-left-handed .p3d-english__presets{right:0;left:auto;
  justify-content:flex-end}
}
`;

export function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

export class BaseView {

    constructor(options = {}) {

        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.onBack = options.onBack || null;
        this.element = null;

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "ms-page");
            this.wrap = this._el("div", "ms-wrap");
            this.element.appendChild(this.wrap);
        }

    }

    _el(tag, className, text) {

        const node = this.doc.createElement(tag);

        if (className) {
            node.className = className;
        }

        if (text !== undefined) {
            node.textContent = text;
        }

        return node;

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    _head(kicker, title, sub) {

        const head = this._el("div", "ms-head");
        const back = this._el("button", "ms-back", "‹ Back");
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.backButton = back;
        const words = this._el("div");
        words.append(
            this._el("div", "ms-kicker", kicker),
            this._el("h1", "ms-title", title));
        head.append(back, words);
        this.wrap.appendChild(head);

        if (sub) {
            this.wrap.appendChild(this._el("p", "ms-sub", sub));
        }

    }

    _card(cls) {

        const card = this._el("div",
            `ms-card${cls ? ` ${cls}` : ""}`);
        return card;

    }

    _row(label, value, valueCls) {

        const row = this._el("div", "ms-row");
        row.append(
            this._el("span", "ms-label", label),
            this._el("span",
                `ms-value${valueCls ? ` ${valueCls}` : ""}`,
                value));
        return row;

    }

    _button(label, cls, onClick, small) {

        const button = this._el("button",
            `ms-btn${cls ? ` ${cls}` : ""}`);
        button.type = "button";
        button.appendChild(this._el("span", null, label));

        if (small) {
            button.appendChild(this._el("small", null, small));
        }

        if (typeof onClick === "function") {
            button.addEventListener("click", onClick);
        }

        return button;

    }

    _clear() {

        if (this.wrap) {
            this.wrap.replaceChildren();
        }

    }

}

