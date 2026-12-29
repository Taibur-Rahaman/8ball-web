// Step464 pins: ChatGPT design gaps.
import assert from "node:assert";
import fs from "node:fs";
import {
    TIER_ORDER, tierBadgeSrc, normalizeTier,
    seasonTierState, seasonRewardText
} from "../seasonAssets.js";
import { AVATARS, avatarArtSrc } from "../avatars.js";
import { dedupeHostMessages } from "../GlobalChatView.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = (f) => fs.readFileSync(
    new URL("../" + f, import.meta.url), "utf8");
const readRoot = (f) => fs.readFileSync(
    new URL("../../../../" + f, import.meta.url), "utf8");

// tier badges: distinct ChatGPT art per tier
ok(TIER_ORDER.length === 4, "4 tiers");
ok(new Set(TIER_ORDER.map(tierBadgeSrc)).size === 4,
    "distinct badge per tier");
ok(TIER_ORDER.every((t) =>
    tierBadgeSrc(t).startsWith("/assets/design/season-badge-")),
    "badge art paths");
ok(normalizeTier(" silver ") === "SILVER" &&
    normalizeTier("bogus") === null, "normalize tier");

// tier state consistency: rating wins over stale tier string
let s = seasonTierState("DIAMOND", 1000);
ok(s.tier === "BRONZE" && s.fraction === 0 &&
    s.nextTier === "SILVER" && s.toNext === 200,
    "1000 = Bronze start, 200 to Silver");
s = seasonTierState("BRONZE", 1300);
ok(s.tier === "SILVER" && s.fraction === 0.5 &&
    s.toNext === 100, "1300 = Silver halfway");
s = seasonTierState("gold", null);
ok(s.tier === "GOLD" && s.fraction === 0, "tier-only fallback");
s = seasonTierState(null, 1800);
ok(s.tier === "DIAMOND" && s.fraction === 1 &&
    s.nextTier === null, "top tier full");
ok(seasonRewardText({ coins: 2500, cueSkin: "royal-gold",
    frame: "frame-gold" }) ===
    "Royal Gold cue skin · Gold profile frame",
    "real reward words, no coins denomination");
ok(seasonRewardText({ coins: 500, cueSkin: null,
    frame: "frame-bronze" }) === "Bronze profile frame",
    "bronze reward words");

// page + modal wiring, no absolute YOUR TIER pill in modal
const seasons = read("SeasonsView.js");
ok(seasons.includes("tierBadgeSrc(tier)"), "page tier badge art");
ok(seasons.includes("seasonTierState("), "page unified state");
ok(seasons.split('p3d-seasons__frame-disc", "8"').length === 2,
    "flat 8 disc only in owned-frames preview");
const pop = read("ProtoPopupScreens.js");
ok(pop.includes("tierBadgeSrc(name)"), "modal tier badge art");
ok(pop.includes('"YOUR TIER"'), "modal your tier in flow");
ok(pop.includes("seasonRewardText("), "modal real reward");
ok(pop.includes("SEASON_TOKEN_SRC"), "modal token art");
ok(!pop.includes('protoTag(doc,\n                                                "Your tier"'),
    "absolute your-tier pill gone");

// shop avatars: gloss + ChatGPT art for earned
ok(AVATARS.crown.svg.includes('stroke-opacity="0.22"'),
    "avatar gloss ring");
ok(avatarArtSrc("season-comet")?.includes("season-avatar-"),
    "earned avatar ChatGPT art");
ok(avatarArtSrc("crown") === null, "default keeps drawing");
ok(read("ShopView.js").includes("Step464: avatar/badge tiles"),
    "shop tile depth");

// chat: payload carries avatar/rating, host dedupe
const chatSvc = readRoot("server/services/ChatService.js");
ok(chatSvc.includes("u.avatar, u.rating"), "history avatar join");
ok(chatSvc.includes("row.avatar = account.avatar"),
    "live avatar from account");
ok(readRoot("server/net/clubChatNotifier.js")
    .includes("message.avatar"), "club announce avatar");
const host = (body, id) => ({ id, body, kind: "system",
    username: "8Ball Host", aiHost: true });
const player = { id: "p1", body: "hi", kind: "message",
    username: "Rahim" };
const deduped = dedupeHostMessages(
    [host("Welcome", "1"), player, host("Welcome", "2"),
     host("Tip", "3")]);
ok(deduped.length === 3 && deduped[1].id === "2",
    "repeated host line collapses to latest");
ok(dedupeHostMessages([player, player]).length === 2,
    "player rows untouched");
console.log(`Step464Test ${n}/${n}`);
