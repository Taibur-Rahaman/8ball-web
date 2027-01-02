// Step 328 Batch H: unowned screens + ownership gaps.
// Layout pins only: AvatarBuy/Goals/Loss/Lounge screen
// hooks + ms-* CSS, far-venue placeholder, popup sheet.
// Honesty pins: BUY SOON, no invented price, masking.
import { readFileSync } from "node:fs";
import { avatarBuyModel } from "../MissingScreensLazy.js";

const read = (p) =>
    readFileSync(new URL(p, import.meta.url), "utf8");
const shared = read("../missingScreensShared.js");
const lazy = read("../MissingScreensLazy.js");
const eager = read("../MissingScreens.js");
const popups = read("../ProtoPopups.js");
const screens = read("../ProtoPopupScreens.js");

let passed = 0, failed = 0;
function check(label, ok) {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label); }
}

check("screen hooks: goals/lounge/avatarbuy/loss",
    /ms-screen-goals/.test(lazy) &&
    /ms-screen-lounge/.test(lazy) &&
    /ms-screen-avatarbuy/.test(lazy) &&
    /ms-screen-loss/.test(eager));
check("ms wrap capped 980 centred column",
    /\.ms-wrap\{max-width:980px/.test(shared));
check("rounded green cards radius 18",
    /linear-gradient\(180deg,#20291a,#0d120d\)/.test(shared) &&
    /border-radius:18px/.test(shared));
check("lime kicker #c6ff5a",
    /\.ms-kicker\{color:#c6ff5a\}/.test(shared));
check("actions side by side (row wrap, flex basis)",
    /\.ms-actions\{flex-direction:row;flex-wrap:wrap\}/.test(shared));
check("two-column at >=700px",
    /@media \(min-width:700px\)/.test(shared));
check("short-landscape display:contents grid",
    /display:contents/.test(shared) &&
    /max-height:560px/.test(shared));
// RE-BASELINED Step357b: care is a card in its own grid
// area at short-landscape, next actions span both columns
// as a 1fr/1fr grid; wide keeps two-column actions.
check("loss two action columns at L/W",
    /\.ms-loss-care\{grid-area:care\}/.test(shared) &&
    /grid-template-areas:"head care" "facts care" "next next"/.test(shared) &&
    /\.ms-loss-next\{grid-area:next;/.test(shared) &&
    /ms-card--lime ms-loss-care/.test(eager) &&
    /ms-actions ms-actions--next ms-loss-next/.test(eager));
check("avatar hero art capped (148/96/168)",
    /width:148px;height:148px/.test(shared) &&
    /width:96px;height:96px/.test(shared) &&
    /width:168px;height:168px/.test(shared));
// Waiting page seats now carry the real avatars
// (myAvatar / opponentAvatar), initials fallback inside
// protoAvatar; circles unchanged.
check("lounge seat avatar circles",
    /ms-seat \.avw\{width:52px/.test(shared) &&
    /protoAvatar\(\s*this\.doc,\s*isMe \? \(this\.options\.myAvatar \|\| null\)\s*: \(model\.opponentAvatar \|\| null\),\s*name/.test(lazy));
check("far-venue deferred img gets transparent placeholder",
    /defer \|\| !url \? placeholder : url/.test(screens) &&
    /data:image\/gif;base64/.test(screens));
check("branding swap preserved (slot + deferred attrs)",
    /data-brand-slot/.test(screens) &&
    /data-brand-deferred/.test(screens));
check("popup sheet rounded green radius 20 capped 980",
    /border-radius:20px/.test(popups) &&
    /#20291a,#0d120d/.test(popups) &&
    /calc\(100% - 24px\),980px/.test(popups));
check("play-setup excluded from popup sheet override",
    /not\(\[data-go="play-setup"\]\)/.test(popups));
check("challenge-create/join capped widths",
    // New challenge is a page of its own since 2 Jan 2027.
    read("../NewChallengePage.js").includes("--nc-wide: 560px") &&
    /challenge-join"\] \.dlg\{\s*width:min\(640px/.test(popups));
check("selected segment lime fill restored",
    /\.sg button\.on\{\s*background:#c6ff5a/.test(popups));

const model = avatarBuyModel({ avatarId: "season-comet" });
check("BUY SOON honesty: canBuy false, no price field",
    model && model.canBuy === false &&
    model.buyLabel === "BUY · SOON" &&
    !("price" in model) && !("priceUnits" in model));
check("masking kept in lounge/loss titles",
    /maskUsername\(who\)/.test(lazy) &&
    /maskUsername\(m\.opponentName\)/.test(eager));
check("MODEL practice labelling kept",
    /Practice vs the computer/.test(lazy) &&
    /Practice vs the computer/.test(eager));
check("no deposit/payout enablement in batch H files",
    !/depositsEnabled\s*[:=]\s*true/.test(
        shared + lazy + eager + popups + screens) &&
    !/payoutsEnabled\s*[:=]\s*true/.test(
        shared + lazy + eager + popups + screens));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
