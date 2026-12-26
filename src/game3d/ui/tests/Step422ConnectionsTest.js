// Step422 connections: dead/orphan fixes pin.
import { readFileSync } from "node:fs";
import { PROTO_POPUP_SCREENS } from "../ProtoPopups.js";
import { VIEW } from "../ViewState.js";
let p=0,f=0; const check=(n,c)=>{c?p++:f++;console.log((c?"PASS ":"FAIL ")+n)};
const read=r=>readFileSync(new URL(r,import.meta.url),"utf8");
const main=read("../../main3d.js"), limits=read("../LimitsView.js"),
 withdraw=read("../WithdrawView.js"), cue=read("../CueShop.js"),
 board=read("../ChallengesBoard.js"), hud=read("../CurrencyHud.js"),
 ranks=read("../LeaderboardView.js");
check("challengeSent mounted", main.includes("challengeSentView.mount(container)"));
check("break sheet opened by REQUEST", limits.includes("this._openBreakSheet();") && limits.includes('"Request the break"'));
check("withdraw confirm real values", withdraw.includes("_openConfirmSheet(amt.value)") && withdraw.includes("formatUsdt(units)") && withdraw.includes('"withdraw-confirm"'));
check("cuebuy preview SOON", cue.includes("data-soon-preview") && cue.includes("BUY · SOON"));
check("challenge-join door", board.includes("onConfirmJoin") && main.includes('openProtoPopup("challenge-join"'));
check("player pop door", ranks.includes("onPlayer(entry)") && main.includes('openProtoPopup("player"'));
check("subpage menu opener", hud.includes('go("menu")') && main.includes('id === "menu"'));
check("say hello wired+queued", main.includes("onPresetHello") && main.includes("pendingPresetHello"));
check("registry only live doors", !PROTO_POPUP_SCREENS.includes("shop") && !PROTO_POPUP_SCREENS.includes("gift") && PROTO_POPUP_SCREENS.includes("challenge-join"));
check("VIEW.CHAT gone", !("CHAT" in VIEW));
console.log(`\n${p} passed, ${f} failed`); process.exit(f?1:0);
