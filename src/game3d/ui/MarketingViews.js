// ============================================================
// MARKETING VIEWS - Step454G cycle22 batch G
// Own Your Table (founding table interest) + Player Passport
// ============================================================
//
// Money is OFF. These pages are honest marketing only:
//
// - Own Your Table registers INTEREST in one of 100 planned
//   founding tables per country. It takes no payment, sells
//   nothing, and promises no income, earnings, ownership or
//   guaranteed spot. There is no founding-table server yet,
//   so the interest record is saved on THIS DEVICE only and
//   the page says so in plain words; no live count or
//   "spots left" figure is shown, because none exists.
// - Player Passport stamps are derived only from the real
//   profile record (matches / wins / best streak / level)
//   plus a founding-interest record saved on this device.
//   A new player sees every stamp locked and an honest
//   empty state - no stamp is ever pre-awarded or invented.
//
// Wiring (main3d): lazy section components wrapped in the
// standard overlay + card, like Affiliate. Reachable from
// the drawer (You group), the Profile action grid, and
// cross-links between the two pages. Back + Escape return
// to the lobby; the dock stays ("none" tab) like Invite.

import { ensureProtoTheme } from "./protoTheme.js";
import { displayUid } from "../../../shared/identity/publicUid.js";

const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

export const FOUNDING_CAP_PER_COUNTRY = 100;
export const FOUNDING_STORAGE_KEY =
    "8ballx.foundingTableInterest.v1";

export const FOUNDING_COUNTRY_SUGGESTIONS = Object.freeze([
    "Bangladesh", "India", "Pakistan", "Nepal", "Sri Lanka",
    "United Arab Emirates", "Saudi Arabia", "Qatar",
    "Malaysia", "Indonesia", "Philippines", "Thailand",
    "United Kingdom", "United States", "Canada", "Australia"
]);

const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

/**
 * Passport stamps from real data only. `profile` is the
 * server profile record (or null); `foundingInterest` is
 * the record saved on this device (or null). Every stamp
 * carries the real figure behind it, earned or not.
 */
export function passportStamps(profile, foundingInterest) {
    // Step458D: the stamp itself validates the founding
    // record (same checks as the form / stored record), so
    // no caller can light it with a garbage country - the
    // exported honesty boundary holds on its own.
    const foundingCheck = foundingInterest &&
        typeof foundingInterest.country === "string"
        ? validateFoundingInterest({
            country: foundingInterest.country,
            displayName: typeof foundingInterest.displayName ===
                    "string"
                ? foundingInterest.displayName : "",
            agree: true
        })
        : null;
    const founding = foundingCheck && foundingCheck.ok
        ? { country: foundingCheck.country } : null;
    const p = profile || {};
    const matches = num(p.matchesPlayed);
    const wins = num(p.wins);
    const streak = num(p.bestStreak);
    const level = num(p.level);
    const stamp = (id, label, detail, earned) =>
        Object.freeze({ id, label, detail, earned: !!earned });
    return Object.freeze([
        stamp("first-match", "First match",
            matches >= 1 ? `${matches} played`
                : "Play your first match",
            matches >= 1),
        stamp("first-win", "First win",
            wins >= 1 ? `${wins} won` : "Win a match",
            wins >= 1),
        stamp("ten-matches", "10 matches",
            `${Math.min(matches, 10)} / 10 played`,
            matches >= 10),
        stamp("fifty-matches", "50 matches",
            `${Math.min(matches, 50)} / 50 played`,
            matches >= 50),
        stamp("streak-3", "3-win streak",
            streak >= 3 ? `Best streak ${streak}`
                : `Best streak ${streak} / 3`,
            streak >= 3),
        stamp("streak-5", "5-win streak",
            streak >= 5 ? `Best streak ${streak}`
                : `Best streak ${streak} / 5`,
            streak >= 5),
        stamp("level-5", "Level 5",
            level >= 5 ? `Level ${level}`
                : `Level ${level || "—"} / 5`,
            level >= 5),
        stamp("founding-interest", "Founding interest",
            founding
                ? `Interest saved: ${founding.country}`
                : "Register founding-table interest",
            !!founding)
    ]);
}

/** Validate a founding-interest form. No payment fields. */
export function validateFoundingInterest(input = {}) {
    // Step460D: NFC first - a country pasted in decomposed
    // form ("São Tomé" from macOS/iOS, e + combining accent)
    // was rejected though the precomposed form passed.
    const country = String(input.country || "").normalize("NFC")
        .trim().replace(/\s+/g, " ");
    const displayName = String(input.displayName || "")
        .normalize("NFC").trim().replace(/\s+/g, " ");
    // Step459D: allow the curly apostrophe autocorrect
    // produces (Côte d’Ivoire was rejected); the table
    // name is rendered on the saved card / passport, so
    // control and bidi-override characters that can spoof
    // the surrounding honest copy are refused outright.
    // Step460D: garbage punctuation countries ("A.",
    // "Bangladesh-") earned the passport stamp; require
    // 2+ letters, no trailing hyphen/apostrophe and no
    // doubled punctuation ("U.S.A." still passes).
    if (country.length < 2 || country.length > 56 ||
            !/^[\p{L}][\p{L} .'’-]*$/u.test(country) ||
            (country.match(/\p{L}/gu) || []).length < 2 ||
            /[-'’]$/.test(country) ||
            /([.'’-])\1/.test(country)) {
        return { ok: false, field: "country",
            message: "Enter your country (letters only)." };
    }
    // Step460D: invisible format chars (zero-width, word
    // joiner, soft hyphen, BOM) are the same spoof class
    // as the bidi overrides refused in Step459D.
    if (/[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/
            .test(displayName)) {
        return { ok: false, field: "displayName",
            message: "Table name has characters we cannot " +
                "show. Use plain letters." };
    }
    if (displayName.length > 30) {
        return { ok: false, field: "displayName",
            message: "Display name is 30 characters at most." };
    }
    if (input.agree !== true) {
        return { ok: false, field: "agree",
            message: "Tick the box to confirm this is " +
                "interest only - no payment, no guaranteed spot." };
    }
    return { ok: true, country, displayName };
}

function defaultStorage() {
    try {
        return typeof localStorage !== "undefined"
            ? localStorage : null;
    } catch { return null; }
}

export function loadFoundingInterest(storage) {
    const store = storage || defaultStorage();
    if (!store) return null;
    try {
        const raw = store.getItem(FOUNDING_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.country !== "string") {
            return null;
        }
        // Step457D: a stored record earns the passport
        // founding stamp, so it must pass the same checks
        // as the form - a hand-edited/short/garbage country
        // in storage must not light the stamp.
        const check = validateFoundingInterest({
            country: parsed.country,
            displayName: typeof parsed.displayName === "string"
                ? parsed.displayName : "",
            agree: true
        });
        if (!check.ok) return null;
        return {
            country: check.country,
            displayName: check.displayName,
            savedAt: typeof parsed.savedAt === "string"
                ? parsed.savedAt : ""
        };
    } catch { return null; }
}

export function saveFoundingInterest(record, storage) {
    const store = storage || defaultStorage();
    if (!store) return false;
    // Step459D: same exported-boundary rule as the stamp
    // (Step458D) - saving used to accept any record, so a
    // garbage country "saved" true yet loaded back null.
    // Only the validated, normalised record is stored
    // (the agree tick itself is enforced by the form
    // before it ever calls save).
    const check = validateFoundingInterest({
        country: record && typeof record.country === "string"
            ? record.country : "",
        displayName: record &&
                typeof record.displayName === "string"
            ? record.displayName : "",
        agree: true
    });
    if (!check.ok) return false;
    try {
        store.setItem(FOUNDING_STORAGE_KEY, JSON.stringify({
            country: check.country,
            displayName: check.displayName,
            savedAt: record &&
                    typeof record.savedAt === "string"
                ? record.savedAt : ""
        }));
        return true;
    } catch { return false; }
}

export function clearFoundingInterest(storage) {
    const store = storage || defaultStorage();
    if (!store) return false;
    try {
        store.removeItem(FOUNDING_STORAGE_KEY);
        return true;
    } catch { return false; }
}

const STYLE_ID = "pool3d-marketing-style";

const CSS = `
/* Step454G: the card is its own scroller so the form /
   stamps scroll clear of the dock in both orientations
   (the shared overlay card sets max-height only). */
.p3d-mkt-page .p3d-over__card { max-height:100%;
    overflow-y:auto; -webkit-overflow-scrolling:touch;
    overscroll-behavior:contain; }
.px.p3d-mkt { color:#EDEFE8;
    font-family:"Barlow",system-ui,sans-serif; }
.p3d-mkt__head { display:flex; align-items:center; gap:12px; }
.px.p3d-mkt .p3d-mkt__back { flex:0 0 auto;
    width:44px; height:44px; min-width:44px; min-height:44px;
    border-radius:12px; border:1px solid rgba(237,239,232,0.28);
    background:rgba(237,239,232,0.08); color:#EDEFE8;
    font:700 26px/1 "Barlow",sans-serif; cursor:pointer;
    display:grid; place-items:center; padding:0 0 3px; }
.px.p3d-mkt .p3d-mkt__title {
    font:italic 800 28px/1 "Barlow Condensed",sans-serif;
    text-transform:uppercase; letter-spacing:0.01em;
    margin:0; }
@media (orientation:landscape) and (max-height:500px){
 .px.p3d-mkt .p3d-mkt__title{font-size:24px}
 .p3d-mkt-page .p3d-over__card{width:min(880px,100vw)}
}
.px.p3d-mkt .p3d-mkt__note { color:#A3AC9C;
    font:500 14px/1.4 "Barlow",sans-serif; margin:6px 0 12px; }
.p3d-mkt__cols { display:grid; gap:18px;
    grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);
    align-items:start; }
.p3d-mkt__cols>*{min-width:0}
@media (max-width:760px){
 .p3d-mkt__cols{grid-template-columns:1fr}
}
.px.p3d-mkt .p3d-mkt__subtitle {
    font:700 15px/1.2 "Barlow",sans-serif; font-style:normal;
    text-transform:uppercase; letter-spacing:0.04em;
    margin:14px 0 8px; }
.px.p3d-mkt .p3d-mkt__card {
    padding:14px; margin-bottom:12px;
    clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),
        calc(100% - 8px) 100%,0 100%,0 8px);
    background:rgba(237,239,232,0.05);
    box-shadow:inset 0 0 0 1px rgba(237,239,232,0.16); }
.px.p3d-mkt .p3d-mkt__card.on {
    background:linear-gradient(180deg,#1b2812,#0B0E0A 75%);
    box-shadow:inset 0 0 0 1px rgba(198,255,90,0.55); }
.px.p3d-mkt .p3d-mkt__big {
    font:italic 800 36px/0.95 "Barlow Condensed",sans-serif;
    text-transform:uppercase; }
.px.p3d-mkt .p3d-mkt__big b { color:#C6FF5A; font-weight:800; }
.px.p3d-mkt .p3d-mkt__row {
    display:flex; justify-content:space-between; gap:10px;
    padding:8px 2px; font:500 14px/1.35 "Barlow",sans-serif;
    border-bottom:1px solid rgba(237,239,232,0.12); }
.px.p3d-mkt .p3d-mkt__row:last-child{border-bottom:0}
.px.p3d-mkt .p3d-mkt__field { display:block; margin:0 0 10px;
    font:700 11px/1.3 "Barlow",sans-serif;
    letter-spacing:0.12em; text-transform:uppercase;
    color:#A3AC9C; }
.px.p3d-mkt .p3d-mkt__input {
    display:block; width:100%; box-sizing:border-box;
    margin-top:6px; min-height:44px; padding:0 12px;
    border-radius:2px; background:#070907;
    border:1px solid rgba(237,239,232,0.22); color:#EDEFE8;
    font:500 15px/1.2 "Barlow",sans-serif;
    letter-spacing:normal; text-transform:none; }
.px.p3d-mkt .p3d-mkt__input[aria-invalid="true"]{
    border-color:#FF7A7A; outline:1px solid #FF7A7A; }
.px.p3d-mkt .p3d-mkt__agree {
    display:flex; gap:10px; align-items:flex-start;
    font:500 13.5px/1.4 "Barlow",sans-serif; margin:4px 0 12px;
    cursor:pointer; min-height:44px; }
.px.p3d-mkt .p3d-mkt__agree input {
    width:22px; height:22px; flex:0 0 auto; margin:1px 0 0;
    accent-color:#9BE22D; }
.px.p3d-mkt .p3d-btn {
    border:0; border-radius:0; min-height:44px; padding:0 18px;
    clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),
        calc(100% - 8px) 100%,0 100%,0 8px);
    background:linear-gradient(180deg,#E2FF93,#C6FF5A 34%,
        #9BE22D 84%,#78B81C 84%,#3B5F0C);
    color:#0B0F05; padding-bottom:5px;
    font:italic 800 17px/1 "Barlow Condensed",sans-serif;
    letter-spacing:0.02em; text-transform:uppercase;
    cursor:pointer; }
.px.p3d-mkt .p3d-btn--ghost {
    background:rgba(237,239,232,0.08); color:#EDEFE8;
    font-style:normal; padding-bottom:0;
    box-shadow:inset 0 0 0 1px rgba(237,239,232,0.28); }
.px.p3d-mkt .p3d-mkt__actions { display:flex; gap:10px;
    flex-wrap:wrap; margin-top:12px; }
.px.p3d-mkt .p3d-mkt__status {
    font:500 14px/1.4 "Barlow",sans-serif; margin:8px 0; }
.px.p3d-mkt .p3d-mkt__status--error { color:#FF9B9B; }
.px.p3d-mkt .p3d-mkt__stamps { display:grid; gap:10px;
    grid-template-columns:repeat(2,minmax(0,1fr)); }
@media (max-width:420px){
 .px.p3d-mkt .p3d-mkt__stamps{grid-template-columns:1fr 1fr}
}
.px.p3d-mkt .p3d-mkt__stamp {
    padding:12px; min-height:44px;
    clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),
        calc(100% - 8px) 100%,0 100%,0 8px);
    background:rgba(237,239,232,0.04);
    box-shadow:inset 0 0 0 1px rgba(237,239,232,0.14);
    opacity:0.62; }
.px.p3d-mkt .p3d-mkt__stamp.earned {
    opacity:1;
    background:linear-gradient(180deg,#1b2812,#0B0E0A 80%);
    box-shadow:inset 0 0 0 1px rgba(198,255,90,0.6); }
.px.p3d-mkt .p3d-mkt__stamp-label {
    display:block; font:800 17px/1.1 "Barlow Condensed",sans-serif;
    font-style:normal; text-transform:uppercase;
    letter-spacing:0.03em; }
.px.p3d-mkt .p3d-mkt__stamp.earned .p3d-mkt__stamp-label{
    color:#C6FF5A; }
.px.p3d-mkt .p3d-mkt__stamp-detail {
    display:block; margin-top:4px; color:#A3AC9C;
    font:500 12.5px/1.35 "Barlow",sans-serif; }
.px.p3d-mkt .p3d-mkt__stamp-state {
    display:block; margin-top:6px;
    font:700 11px/1 "Barlow",sans-serif;
    letter-spacing:0.14em; text-transform:uppercase;
    color:#A3AC9C; }
.px.p3d-mkt .p3d-mkt__stamp.earned .p3d-mkt__stamp-state{
    color:#C6FF5A; }
/* Step455D: clip-path clips the global focus outline and
   shadow, so keyboard focus was invisible on cut buttons.
   Drop the clip while focused; the ring shows whole. */
.px.p3d-mkt .p3d-btn:focus-visible,
.px.p3d-mkt .p3d-mkt__back:focus-visible {
    clip-path:none; outline:2px solid #C6FF5A;
    outline-offset:2px; }
.px.p3d-mkt .p3d-mkt__input:focus-visible {
    outline:2px solid #C6FF5A; outline-offset:1px; }
.px.p3d-mkt .p3d-mkt__agree input:focus-visible {
    outline:2px solid #C6FF5A; outline-offset:2px; }
.px.p3d-mkt .p3d-mkt__uid {
    display:flex; align-items:center; gap:8px; width:100%;
    min-height:44px; padding:6px 2px; margin:0; border:0;
    border-bottom:1px solid rgba(237,239,232,0.12);
    background:none; color:#EDEFE8; cursor:pointer;
    font:500 14px/1.35 "Barlow",sans-serif; text-align:left; }
.px.p3d-mkt .p3d-mkt__uid b { color:#C6FF5A; font-weight:700;
    letter-spacing:0.06em; }
.px.p3d-mkt .p3d-mkt__uid span:last-child { margin-left:auto;
    color:#A3AC9C; }
/* Step455D landscape: compact pitch so the reserve form /
   share actions clear the dock at rest (was scroll-only). */
@media (orientation:landscape) and (max-height:500px){
 .px.p3d-mkt .p3d-mkt__note{margin:2px 0 6px}
 .px.p3d-mkt .p3d-mkt__subtitle{margin:6px 0 4px}
 .px.p3d-mkt .p3d-mkt__card{padding:10px;margin-bottom:8px}
 .px.p3d-mkt .p3d-mkt__big{font-size:30px}
 .px.p3d-mkt .p3d-mkt__row{padding:5px 2px}
 .px.p3d-mkt .p3d-mkt__field{margin:0 0 6px}
 .px.p3d-mkt .p3d-mkt__agree{min-height:36px;margin:0 0 6px}
 .px.p3d-mkt .p3d-mkt__actions{margin-top:6px}
 .px.p3d-mkt .p3d-mkt__note{font-size:13px;line-height:1.3}
 .px.p3d-mkt .p3d-mkt__input{margin-top:4px}
 .px.p3d-mkt .p3d-mkt__uid{min-height:36px;padding:2px}
 .px.p3d-mkt .p3d-mkt__row{padding:4px 2px}
 .p3d-mkt__cols{gap:12px}
}
/* Step457F cycle25 batch F (Sir wide screenshots 28 Dec
   19:56): on a wide tall desktop the card shrink-wrapped
   to ~460px (the 880px width only applied in short
   landscape), leaving huge empty sides, a cramped form,
   clipped username/stamp words, and the head sat under
   the fixed HUD gradient so the title read dim. The
   page now insets below the HUD, the card takes a
   sensible wide measure with a real two-column grid,
   and every long word wraps inside its own box at
   every width. Honest copy / money OFF unchanged. */
.p3d-mkt-page{padding:86px 14px 14px;box-sizing:border-box}
.p3d-mkt-page .p3d-over__card{width:min(1180px,100%);
    min-width:0;max-width:100%;text-align:left;
    padding:22px 24px 24px}
.px.p3d-mkt .p3d-mkt__title{color:#F4F6EE;opacity:1;
    flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.px.p3d-mkt .p3d-mkt__note{color:#B9C2B0;text-align:left}
.px.p3d-mkt .p3d-mkt__subtitle{color:#F4F6EE}
.px.p3d-mkt .p3d-mkt__card .p3d-mkt__subtitle:first-child{
    margin-top:0}
.px.p3d-mkt .p3d-mkt__big{overflow-wrap:anywhere;min-width:0}
.px.p3d-mkt--passport .p3d-mkt__big{
    font-size:clamp(28px,4.5vw,42px)}
.px.p3d-mkt .p3d-mkt__row>span{min-width:0;
    overflow-wrap:anywhere}
.px.p3d-mkt .p3d-mkt__row>span:last-child{text-align:right}
.px.p3d-mkt .p3d-mkt__field{margin:0 0 14px}
.px.p3d-mkt .p3d-mkt__input{margin-top:8px;min-height:48px}
.px.p3d-mkt .p3d-mkt__agree{gap:12px;margin:6px 0 16px}
.px.p3d-mkt .p3d-mkt__actions{margin-top:16px}
.px.p3d-mkt .p3d-mkt__actions .p3d-btn{flex:1 1 150px;
    white-space:normal;overflow-wrap:anywhere}
.px.p3d-mkt .p3d-mkt__stamp{min-width:0}
.px.p3d-mkt .p3d-mkt__stamp-label,
.px.p3d-mkt .p3d-mkt__stamp-detail,
.px.p3d-mkt .p3d-mkt__stamp-state{overflow-wrap:anywhere}
@media (min-width:1000px){
 .p3d-mkt-page{padding:92px 24px 18px}
 .p3d-mkt-page .p3d-over__card{padding:30px 36px 34px;
    border-radius:18px}
 /* title size stays the --type-title-size token */
 .px.p3d-mkt .p3d-mkt__note{font-size:16px;line-height:1.5;
    margin:10px 0 20px;max-width:78ch}
 .p3d-mkt__cols{gap:28px;
    grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)}
 .px.p3d-mkt--passport .p3d-mkt__cols{
    grid-template-columns:minmax(0,0.9fr) minmax(0,1.6fr)}
 .px.p3d-mkt .p3d-mkt__card{padding:22px;margin-bottom:18px}
 .px.p3d-mkt .p3d-mkt__big{font-size:54px}
 .px.p3d-mkt--passport .p3d-mkt__big{font-size:42px}
 .px.p3d-mkt .p3d-mkt__subtitle{font-size:17px;margin:18px 0 10px}
 .px.p3d-mkt .p3d-mkt__card .p3d-mkt__subtitle:first-child{
    margin-top:0}
 .px.p3d-mkt .p3d-mkt__row{font-size:15.5px;padding:11px 2px}
 .px.p3d-mkt .p3d-mkt__field{margin:0 0 16px;font-size:12px}
 .px.p3d-mkt .p3d-mkt__input{min-height:52px;font-size:16px;
    padding:0 14px}
 .px.p3d-mkt .p3d-mkt__agree{font-size:15px;margin:8px 0 18px}
 .px.p3d-mkt .p3d-btn{min-height:52px;font-size:20px;
    padding-left:18px;padding-right:18px;white-space:nowrap}
 .px.p3d-mkt .p3d-mkt__actions{gap:12px;margin-top:18px}
 .px.p3d-mkt .p3d-mkt__actions .p3d-btn{flex:1 1 190px}
 .px.p3d-mkt .p3d-mkt__stamps{gap:12px;
    grid-template-columns:repeat(4,minmax(0,1fr))}
 .px.p3d-mkt .p3d-mkt__stamp{padding:16px;min-height:124px}
 .px.p3d-mkt .p3d-mkt__stamp-label{font-size:19px}
 .px.p3d-mkt .p3d-mkt__stamp-detail{font-size:13.5px}
 .px.p3d-mkt .p3d-mkt__uid{font-size:15.5px}
}
@media (orientation:landscape) and (max-height:560px){
 .p3d-mkt-page{padding:64px 14px 10px}
 .p3d-mkt-page .p3d-over__card{width:min(1180px,100%);
    padding:16px 20px 18px}
 .px.p3d-mkt--passport .p3d-mkt__cols{
    grid-template-columns:minmax(0,0.9fr) minmax(0,1.6fr)}
 .px.p3d-mkt .p3d-mkt__stamps{
    grid-template-columns:repeat(4,minmax(0,1fr))}
 .px.p3d-mkt .p3d-mkt__stamp{padding:10px}
}
@media (max-width:760px){
 .px.p3d-mkt .p3d-mkt__stamps{
    grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:480px){
 .p3d-mkt-page{padding:82px 10px 10px}
 .p3d-mkt-page .p3d-over__card{padding:18px 16px 20px}
 .px.p3d-mkt .p3d-mkt__card{padding:16px}
 .px.p3d-mkt .p3d-mkt__stamp{padding:12px 10px}
 .px.p3d-mkt .p3d-mkt__stamp-label{font-size:16px}
}
`;

function ensureStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
            doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);
}

class MarketingBase {
    constructor(options, kind) {
        const {
            document: doc = (typeof document !== "undefined"
                ? document : null),
            onBack = null,
            onNavigate = null,
            storage = null
        } = options || {};
        this.doc = doc;
        this.onBack = onBack;
        this.onNavigate = onNavigate;
        this.storage = storage;
        this.kind = kind;
        this.element = null;
        if (this.doc) {
            ensureProto(this.doc);
            ensureStyle(this.doc);
            this.element = this._el("div",
                `px p3d-section p3d-mkt p3d-mkt--${kind}`);
            // Escape is Back, like Invite/Settings; never
            // while typing, only while on screen.
            this.doc.addEventListener?.("keydown", (event) => {
                if (!event || event.key !== "Escape" ||
                        typeof this.onBack !== "function") return;
                const tag = event.target?.tagName;
                if (tag === "INPUT" || tag === "TEXTAREA" ||
                        tag === "SELECT" ||
                        event.target?.isContentEditable) return;
                const elx = this.element;
                if (!elx ||
                        (typeof elx.getClientRects === "function" &&
                        elx.getClientRects().length === 0)) return;
                this.onBack();
            });
        }
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    _head(title) {
        const head = this._el("div", "p3d-mkt__head");
        if (typeof this.onBack === "function") {
            const back = this._el("button",
                "p3d-mkt__back", "‹");
            back.type = "button";
            back.setAttribute?.("aria-label", "Back");
            back.addEventListener("click", () => this.onBack());
            head.appendChild(back);
        }
        head.appendChild(this._el("h3", "p3d-mkt__title", title));
        return head;
    }

    _crossLink(id, label) {
        const button = this._el("button",
            "p3d-btn p3d-btn--ghost p3d-mkt__cross", label);
        button.type = "button";
        button.setAttribute?.("data-nav", id);
        button.addEventListener("click", () => {
            if (typeof this.onNavigate === "function") {
                this.onNavigate(id);
            }
        });
        return button;
    }

    _status(text, isError) {
        const node = this._el("p",
            "p3d-mkt__status" +
            (isError ? " p3d-mkt__status--error" : ""), text);
        node.setAttribute?.("role", isError ? "alert" : "status");
        node.setAttribute?.("aria-live", "polite");
        return node;
    }
}

export class FoundingTableView extends MarketingBase {
    constructor(options = {}) {
        super(options, "founding");
        this.profileClient = options.profileClient || null;
        this.username = "";
        this.message = "";
        this.messageIsError = false;
        this._draft = null;
        this._editing = false;
        if (this.element) this._render();
    }

    /** Entry refresh: prefill the display name from the
     *  real profile when signed in; never blocks the page. */
    async load() {
        if (this.profileClient &&
                typeof this.profileClient.getMyProfile ===
                    "function") {
            try {
                const result =
                    await this.profileClient.getMyProfile();
                const name = result && result.ok &&
                    result.profile && result.profile.username;
                if (typeof name === "string" && name.trim()) {
                    this.username = name.trim();
                    // Step455D: re-entry load() used to rebuild
                    // the form and wipe a typed country. Only
                    // prefill an untouched empty name field;
                    // never re-render over the player's typing.
                    if (this._nameInput &&
                            !this._nameInput.value &&
                            this.doc?.activeElement !==
                                this._nameInput) {
                        this._nameInput.value = this.username;
                    } else if (!this._countryInput &&
                            !loadFoundingInterest(this.storage)) {
                        this._render();
                    }
                }
            } catch { /* interest form works signed-out */ }
        }
        return null;
    }

    _submit() {
        const country = this._countryInput?.value || "";
        const displayName = this._nameInput?.value || "";
        const agree = !!this._agreeInput?.checked;
        this._draft = { country, displayName, agree };
        const check = validateFoundingInterest(this._draft);
        if (!check.ok) {
            this.message = check.message;
            this.messageIsError = true;
            this._render();
            const target = check.field === "country"
                ? this._countryInput
                : check.field === "displayName"
                    ? this._nameInput : this._agreeInput;
            if (target) {
                target.setAttribute?.("aria-invalid", "true");
                target.focus?.();
            }
            return false;
        }
        const record = {
            country: check.country,
            displayName: check.displayName,
            savedAt: new Date().toISOString()
        };
        if (!saveFoundingInterest(record, this.storage)) {
            this.message = "This device could not save your " +
                "interest. Nothing was sent anywhere.";
            this.messageIsError = true;
            this._render();
            return false;
        }
        this._draft = null;
        this._editing = false;
        this.message = "Interest saved on this device for " +
            `${check.country}. No payment was taken and no ` +
            "spot is guaranteed.";
        this.messageIsError = false;
        this._render();
        this.element?.querySelector?.(
            ".p3d-mkt__saved-title")?.focus?.();
        return true;
    }

    _remove() {
        clearFoundingInterest(this.storage);
        this._draft = null;
        this._editing = false;
        this.message = "Your saved interest was removed " +
            "from this device.";
        this.messageIsError = false;
        this._render();
        this.element?.querySelector?.(
            ".p3d-mkt__country")?.focus?.();
    }

    _render() {
        if (!this.element) return;
        this.element.replaceChildren();
        this.element.appendChild(this._head("Own your table"));
        this.element.appendChild(this._el("p", "p3d-mkt__note",
            `${FOUNDING_CAP_PER_COUNTRY} founding tables ` +
            "are planned in each country when tables open " +
            "there. Registering interest now costs nothing " +
            "and does not hold a place in line."));

        if (this.message) {
            this.element.appendChild(
                this._status(this.message, this.messageIsError));
        }

        const cols = this._el("div", "p3d-mkt__cols");
        const left = this._el("div", "c");
        const right = this._el("div", "c");
        cols.append(left, right);
        this.element.appendChild(cols);

        const hero = this._el("div", "p3d-mkt__card on");
        const big = this._el("div", "p3d-mkt__big");
        big.append(
            this.doc.createTextNode(
                `${FOUNDING_CAP_PER_COUNTRY} founding `),
            this._el("b", null, "tables"),
            this.doc.createTextNode(" per country"));
        hero.appendChild(big);
        hero.appendChild(this._el("p", "p3d-mkt__note",
            "A founding table carries your name on the table " +
            "and a founding mark on your Player Passport, if " +
            "your interest is confirmed when your country " +
            "opens. That is the whole offer."));
        left.appendChild(hero);

        left.appendChild(this._el("h4", "p3d-mkt__subtitle",
            "What this is - and is not"));
        const facts = this._el("div", "p3d-mkt__card");
        for (const [label, value] of [
            ["Payment today", "None - no card, no deposit"],
            ["What you register", "Interest only"],
            ["Spot guaranteed", "No - confirmation comes later"],
            ["Ownership or income", "None - not an investment"],
            ["Live spots left", "Not shown - no count exists yet"]
        ]) {
            const row = this._el("div", "p3d-mkt__row");
            row.append(this._el("span", null, label),
                this._el("span", null, value));
            facts.appendChild(row);
        }
        left.appendChild(facts);
        left.appendChild(this._el("p", "p3d-mkt__note",
            "Money play is off in this beta and demo balances " +
            "have no cash value. Anyone asking you to pay to " +
            "\"reserve\" a founding table is not us."));

        const saved = loadFoundingInterest(this.storage);
        if (saved && !this._editing) {
            const card = this._el("div",
                "p3d-mkt__card on p3d-mkt__saved");
            const title = this._el("h4",
                "p3d-mkt__subtitle p3d-mkt__saved-title",
                "Interest saved on this device");
            title.setAttribute?.("tabindex", "-1");
            card.appendChild(title);
            const row = this._el("div", "p3d-mkt__row");
            row.append(this._el("span", null, "Country"),
                this._el("span", null, saved.country));
            card.appendChild(row);
            if (saved.displayName) {
                const nameRow = this._el("div", "p3d-mkt__row");
                nameRow.append(
                    this._el("span", null, "Table name"),
                    this._el("span", null, saved.displayName));
                card.appendChild(nameRow);
            }
            card.appendChild(this._el("p", "p3d-mkt__note",
                "Saved on this device only - it has not been " +
                "sent to us and does not guarantee a spot. " +
                "We will announce in the app how founding " +
                "tables are confirmed when your country opens."));
            const actions = this._el("div", "p3d-mkt__actions");
            // Step455D owned state: change country/name
            // without first deleting the saved interest.
            // The old record stays until the new one saves.
            const change = this._el("button",
                "p3d-btn p3d-mkt__change", "Change");
            change.type = "button";
            change.addEventListener("click", () => {
                this._editing = true;
                this._draft = {
                    country: saved.country,
                    displayName: saved.displayName || "",
                    agree: false
                };
                this.message = "";
                this._render();
                this._countryInput?.focus?.();
                this._countryInput?.select?.();
            });
            actions.appendChild(change);
            const remove = this._el("button",
                "p3d-btn p3d-btn--ghost p3d-mkt__remove",
                "Remove interest");
            remove.type = "button";
            remove.addEventListener("click", () => this._remove());
            actions.append(remove,
                this._crossLink("player-passport",
                    "Player Passport"));
            card.appendChild(actions);
            right.appendChild(card);
            return;
        }

        const form = this._el("div", "p3d-mkt__card");
        form.appendChild(this._el("h4", "p3d-mkt__subtitle",
            this._editing ? "Change your interest"
                : "Register interest - free"));
        const draft = this._draft || {};

        const countryLabel = this._el("label",
            "p3d-mkt__field", "Your country");
        this._countryInput = this._el("input",
            "p3d-mkt__input p3d-mkt__country");
        this._countryInput.type = "text";
        this._countryInput.setAttribute?.("list",
            "p3d-mkt-countries");
        this._countryInput.setAttribute?.("autocomplete",
            "country-name");
        this._countryInput.value = draft.country || "";
        countryLabel.appendChild(this._countryInput);
        form.appendChild(countryLabel);
        const list = this._el("datalist");
        list.id = "p3d-mkt-countries";
        for (const name of FOUNDING_COUNTRY_SUGGESTIONS) {
            const option = this._el("option");
            option.value = name;
            list.appendChild(option);
        }
        form.appendChild(list);

        const nameLabel = this._el("label",
            "p3d-mkt__field", "Table name (optional)");
        this._nameInput = this._el("input",
            "p3d-mkt__input p3d-mkt__name");
        this._nameInput.type = "text";
        this._nameInput.setAttribute?.("maxlength", "30");
        this._nameInput.value =
            draft.displayName ?? this.username ?? "";
        nameLabel.appendChild(this._nameInput);
        form.appendChild(nameLabel);

        const agreeLabel = this._el("label", "p3d-mkt__agree");
        this._agreeInput = this._el("input",
            "p3d-mkt__agree-box");
        this._agreeInput.type = "checkbox";
        this._agreeInput.checked = !!draft.agree;
        agreeLabel.append(this._agreeInput,
            this._el("span", null,
                "I understand this is interest only: no " +
                "payment, no ownership, no income, and no " +
                "guaranteed spot."));
        form.appendChild(agreeLabel);

        const actions = this._el("div", "p3d-mkt__actions");
        const submit = this._el("button",
            "p3d-btn p3d-mkt__submit", "Save my interest");
        submit.type = "button";
        submit.addEventListener("click", () => this._submit());
        actions.append(submit,
            this._crossLink("player-passport",
                "Player Passport"));
        if (this._editing) {
            const cancel = this._el("button",
                "p3d-btn p3d-btn--ghost p3d-mkt__cancel",
                "Cancel");
            cancel.type = "button";
            cancel.addEventListener("click", () => {
                this._editing = false;
                this._draft = null;
                this.message = "";
                this._render();
                this.element?.querySelector?.(
                    ".p3d-mkt__change")?.focus?.();
            });
            actions.appendChild(cancel);
        }
        form.appendChild(actions);
        // Step455D: Enter in either field saves, like a
        // real form (the card is a div, so wire it by hand).
        for (const input of [this._countryInput,
                this._nameInput]) {
            input?.addEventListener?.("keydown", (event) => {
                if (event?.key === "Enter") {
                    event.preventDefault?.();
                    this._submit();
                }
            });
        }
        form.appendChild(this._el("p", "p3d-mkt__note",
            "Saved on this device only. Nothing is sent and " +
            "nothing is charged."));
        right.appendChild(form);
    }
}

export class PlayerPassportView extends MarketingBase {
    constructor(options = {}) {
        super(options, "passport");
        this.profileClient = options.profileClient || null;
        this.navigatorRef = options.navigatorRef ||
            (typeof navigator !== "undefined" ? navigator : null);
        this.profile = options.profile || null;
        this.state = this.profile ? "ready" : "idle";
        this.message = "";
        if (this.element) this._render();
    }

    async load() {
        if (!this.profileClient ||
                typeof this.profileClient.getMyProfile !==
                    "function") {
            this.state = this.profile ? "ready" : "error";
            this._render();
            return null;
        }
        if (!this.profile) {
            this.state = "loading";
            this._render();
        }
        try {
            const result =
                await this.profileClient.getMyProfile();
            if (result && result.ok && result.profile) {
                this.profile = result.profile;
                this.state = "ready";
            } else if (!this.profile) {
                this.state = "error";
            }
        } catch {
            if (!this.profile) this.state = "error";
        }
        this._render();
        return this.profile;
    }

    _shareText(stamps) {
        const earned = stamps.filter((s) => s.earned);
        const name = (this.profile && this.profile.username) ||
            "Player";
        const uid = displayUid(this.profile?.publicUid,
            this.profile?.id);
        return `${name} on 8BallX - Player Passport: ` +
            `${earned.length}/${stamps.length} stamps` +
            (uid ? `, UID ${uid}` : "") +
            (earned.length
                ? ` (${earned.map((s) => s.label).join(", ")})`
                : "") + ".";
    }

    async _share(stamps) {
        const text = this._shareText(stamps);
        const nav = this.navigatorRef;
        try {
            if (nav && typeof nav.share === "function") {
                await nav.share({ title: "8BallX", text });
                this.message = "";
            } else if (nav && nav.clipboard &&
                    typeof nav.clipboard.writeText === "function") {
                await nav.clipboard.writeText(text);
                this.message = "Passport summary copied.";
            } else {
                this.message = text;
            }
        } catch {
            this.message = "Sharing was cancelled - " +
                "your passport is unchanged.";
        }
        this._render();
        this.element?.querySelector?.(
            ".p3d-mkt__share")?.focus?.();
    }

    _render() {
        if (!this.element) return;
        this.element.replaceChildren();
        this.element.appendChild(this._head("Player Passport"));
        this.element.appendChild(this._el("p", "p3d-mkt__note",
            "Stamps from your real record. Nothing here is " +
            "bought or pre-awarded - a stamp lights up only " +
            "when your profile shows you earned it."));

        if (this.message) {
            this.element.appendChild(this._status(this.message));
        }
        if (this.state === "loading" || this.state === "idle") {
            this.element.appendChild(this._status(
                "Loading your passport…"));
            return;
        }
        if (this.state === "error" || !this.profile) {
            this.element.appendChild(this._status(
                "Could not load your profile, so no stamps " +
                "are shown. Try again from Profile.", true));
            const actions = this._el("div", "p3d-mkt__actions");
            actions.append(
                this._crossLink("profile", "Open Profile"),
                this._crossLink("founding-table",
                    "Own Your Table"));
            this.element.appendChild(actions);
            return;
        }

        const p = this.profile;
        const stamps = passportStamps(p,
            loadFoundingInterest(this.storage));
        const earnedCount = stamps.filter((s) => s.earned).length;

        const cols = this._el("div", "p3d-mkt__cols");
        const left = this._el("div", "c");
        const right = this._el("div", "c");
        cols.append(left, right);
        this.element.appendChild(cols);

        const identity = this._el("div", "p3d-mkt__card on");
        const nameEl = this._el("div", "p3d-mkt__big",
            p.username || "Player");
        // Step457F: long names wrap in full (CSS) and keep
        // the exact name reachable as a tooltip.
        nameEl.setAttribute?.("title", p.username || "Player");
        identity.appendChild(nameEl);
        // Step455D: own UID in place on the passport (the
        // identity page), tap to copy - add-by-UID starts
        // from sharing this exact 8-digit capital hex.
        const ownUid = displayUid(p.publicUid, p.id);
        if (ownUid) {
            const uidBtn = this._el("button", "p3d-mkt__uid");
            uidBtn.type = "button";
            uidBtn.setAttribute?.("aria-label",
                `Copy UID ${ownUid}`);
            const uidLabel = this._el("span", null, "UID ");
            uidLabel.appendChild(
                this._el("b", null, ownUid));
            const uidCopy = this._el("span", null, "Copy");
            uidBtn.append(uidLabel, uidCopy);
            uidBtn.addEventListener("click", async () => {
                // Step457D: optional-chaining a missing
                // clipboard resolved and still said Copied.
                const clip = this.navigatorRef?.clipboard;
                if (!clip || typeof clip.writeText !==
                        "function") {
                    uidCopy.textContent = ownUid;
                    return;
                }
                try {
                    await clip.writeText(ownUid);
                    uidCopy.textContent = "Copied";
                } catch {
                    uidCopy.textContent = ownUid;
                }
            });
            identity.appendChild(uidBtn);
        }
        for (const [label, value] of [
            ["Level", num(p.level) ? String(num(p.level)) : "—"],
            ["Matches", String(num(p.matchesPlayed))],
            ["Wins", String(num(p.wins))],
            ["Best streak", String(num(p.bestStreak))],
            ["Stamps", `${earnedCount} / ${stamps.length}`]
        ]) {
            const row = this._el("div", "p3d-mkt__row");
            row.append(this._el("span", null, label),
                this._el("span", null, value));
            identity.appendChild(row);
        }
        const actions = this._el("div", "p3d-mkt__actions");
        const share = this._el("button",
            "p3d-btn p3d-mkt__share", "Share passport");
        share.type = "button";
        share.addEventListener("click", () => this._share(stamps));
        actions.append(share,
            this._crossLink("founding-table", "Own Your Table"));
        identity.appendChild(actions);
        left.appendChild(identity);

        if (earnedCount === 0) {
            left.appendChild(this._el("p", "p3d-mkt__note",
                "No stamps yet. Play your first match and " +
                "your passport starts filling in."));
        }

        right.appendChild(this._el("h4", "p3d-mkt__subtitle",
            "Your stamps"));
        const grid = this._el("div", "p3d-mkt__stamps");
        for (const stamp of stamps) {
            const card = this._el("div",
                "p3d-mkt__stamp" + (stamp.earned ? " earned" : ""));
            card.setAttribute?.("data-stamp", stamp.id);
            card.append(
                this._el("span", "p3d-mkt__stamp-label",
                    stamp.label),
                this._el("span", "p3d-mkt__stamp-detail",
                    stamp.detail),
                this._el("span", "p3d-mkt__stamp-state",
                    stamp.earned ? "Earned" : "Not yet"));
            grid.appendChild(card);
        }
        right.appendChild(grid);
    }
}
