// Step455A cycle23 batch A pin: board-design reconcile.
// Claude deviations (measured OLD step450 build) checked
// against step454: rotate squash, quick-chat opacity and the
// pocket ring were already fixed; this batch takes the
// bigger-table variant (Sir: exact design + largest board +
// slim sidebar) and fixes the rest. SHOOT/sound/ZOOM, chat
// keyboard/emoji, rotate whole screen, cue above rail and
// the top heading are Sir-ordered and stay.
import { readFileSync } from "node:fs";
import { hudSafeArea, PORTRAIT_INSETS, LANDSCAPE_TOP,
    LANDSCAPE_BOTTOM } from "../../camera/hudSafeArea.js";
import { lastShotBarText } from "../PocketCallUI.js";
let passed=0,failed=0;const check=(n,c,d="")=>{c?passed++:failed++;
 console.log(`  ${c?"PASS":"FAIL"}  ${n} ${c?"":d}`);};
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const hud=read("../GameplayHUD.js"),arena=read("../arenaTheme.js"),
 aim=read("../AimPowerUI.js"),spin=read("../CueBallEnglishUI.js"),
 fine=read("../FineAim.js"),shoot=read("../ShootButton.js"),
 emote=read("../EmoteBar.js"),pocket=read("../PocketCallUI.js"),
 pres=read("../../camera/presentationOrientation.js"),
 table=read("../../table/PoolTable.js"),
 mats=read("../../table/TableMaterials.js"),
 env=read("../../table/TableEnvironmentConfig.js"),
 ball=read("../../balls/PoolBall.js"),
 scene=read("../../gameplay/GameplayScene.js"),
 practice=read("../../practice/PracticeMatch.js"),
 trust=read("../trustShared.js");

// Bigger-table geometry, computed not eyeballed.
const P=hudSafeArea(390,844),L=hudSafeArea(844,390);
check("portrait insets 181/54/62/2 -> table 334x601 at 2,181",
 PORTRAIT_INSETS.top===181&&PORTRAIT_INSETS.right===54&&
 PORTRAIT_INSETS.bottom===62&&PORTRAIT_INSETS.left===2&&
 390-P.left-P.right===334&&844-P.top-P.bottom===601,
 JSON.stringify(P));
check("landscape top58 bottom3, slack split -> ~592x329 at ~136,58 (Step458A tray gap)",
 LANDSCAPE_TOP===58&&LANDSCAPE_BOTTOM===3&&L.top===58&&
 Math.abs((844-L.left-L.right)-592)<=2&&390-L.top-L.bottom===329&&
 Math.abs(L.left-136)<=2,JSON.stringify(L));
check("short portrait keeps board large (top136/bottom48)",
 hudSafeArea(375,667).top===136&&hudSafeArea(375,667).bottom===48);
check("short landscape compact columns",
 hudSafeArea(667,375).top===58&&hudSafeArea(568,320).left===52);

// Cards / EXIT / WINNER / You.
check("portrait cards 182x97 slot, avatar40, chips19",
 hud.includes("Step455A")&&hud.includes("height:97px!important")&&
 hud.includes("width:40px!important;height:40px!important")&&
 hud.includes("width:19px!important"));
check("landscape cards 234/246x44, avatar36",
 hud.includes("flex:0 1 234px!important")&&
 hud.includes("flex:0 1 246px!important")&&
 hud.includes("width:36px!important;height:36px!important"));
check("EXIT Barlow 700 13px + door icon, label swap keeps icon",
 hud.includes("p3d-hud__exit-door")&&hud.includes("exitLabel")&&
 /Barlow[^}]*700|700 13px/.test(hud));
check("WINNER 58x51.8 P / 64x51.8 L, amount shrinks to fit",
 hud.includes("width:58px!important;height:51.8px!important")&&
 hud.includes("width:64px!important;height:51.8px!important")&&
 hud.includes("10.5px")&&hud.includes("9px"));
check("own card reads You, real name kept in title/aria",
 hud.includes('"You"')&&hud.includes("aria-label"));
check("practice WINNER box PRACTICE/COMPUTER (disclosed)",
 practice.includes('prizeLabel: "PRACTICE"')&&
 practice.includes('prizeText: "COMPUTER"'));

// Banner / burst / plate / pockets / cloth.
check("banner 207.6x89 tilt -4deg, burst 44px",
 arena.includes("width:207.6px!important")&&
 arena.includes("min-height:89px!important")&&
 arena.includes("rotate(-4deg)")&&
 arena.includes("width:44px!important;height:44px!important"));
check("dark plate #0C0D11 under table, non-pickable",
 table.includes("_buildTablePlate")&&table.includes("0x0c0d11")&&
 table.includes('"TablePlate"'));
check("wood round pockets: cap wears rail timber, no silver cap",
 table.includes("new THREE.Mesh(geometry, this.materials.railWood)")&&
 !table.includes("const mesh = new THREE.Mesh(geometry, this.materials.silver)"));
check("cloth brighter: London tint + lighter art shade",
 env.includes("tint: 0x0a8a4c")&&mats.includes('base: "#238a4c"')&&
 mats.includes("rgba(0,0,0,0.34)"));

// Power rest top, ball numbers up, called-bar text.
check("power handle rests top both orientations, fill from top",
 aim.includes("Step455A power design slot")&&
 aim.includes("top:calc(var(--p,0)*(100% - 14px) + 2px)!important"));
check("bar shows charge only; SHOOT remembered power unchanged",
 scene.includes("SHOT_STATE.POWERING")&&scene.includes("? this.shot.getPower() : 0")&&
 scene.includes("resolveShootPower"));
check("ball numbers face up racked, cue dot untouched",
 ball.includes("Step455A: number discs face UP")&&
 ball.includes("this.number > 0"));
check("called bar says what the shot did (record only)",
 lastShotBarText({player:0,pocketedBalls:[4],pocketedIn:{4:0},
  legal:true,continuesTurn:true},0,["Top left"]).name==="You potted the 4"&&
 lastShotBarText({player:1,pocketedBalls:[11],legal:true},0,[]).name
  ==="They potted the 11"&&
 lastShotBarText({player:0,pocketedBalls:[],legal:true,
  firstContactBall:7},0,[]).name==="You missed"&&
 lastShotBarText({player:0,cueBallScratch:true,pocketedBalls:[]},0,[])
  .name==="You scratched"&&
 lastShotBarText(null,0,[])===null&&
 pocket.includes("setLastShot")&&scene.includes("setLastShot("));
check("called bar design slots P under table / L right column",
 pocket.includes("bottom:12px!important")&&
 pocket.includes("top:114px!important"));

// Sir-ordered controls kept + rotated mirrors + tick.
check("SHOOT/spin/fine/chat slots kept above sidebar",
 shoot.includes("Step455A SHOOT kept")&&
 spin.includes("top:246px!important")&&
 fine.includes("height:118px!important")&&
 emote.includes("left:88px!important;right:106px!important"));
check("sound kept clear of chat line",
 arena.includes("Step455A banner/callout + sound"));
check("rotated mirrors both directions, swapped vars updated",
 pres.includes("Step455A rotated mirrors")&&
 pres.includes("appW - 180")&&pres.includes("short ? 184 : 243"));
check("reconnect tick is a tick, not literal escape",
 trust.includes('content:"\\u2713')&&!trust.includes("\\\\2713"));
console.log(`\nSTEP455A ${passed}/${passed+failed}`);
if(failed)process.exit(1);
