// Step443A cycle14 batch A pin: challenges L King peek +
// CTA 44, venues L card text >=9.5 + back/refresh 44,
// home L WORLD CHAT size + pill/icon 44, create terms 44.
// Money OFF / 1v1 / masking / no-900 kept.
import { readFileSync } from "node:fs";
let passed=0,failed=0;
const check=(n,c)=>{if(c){passed++;console.log(`  PASS  ${n}`);}else{failed++;console.log(`  FAIL  ${n}`);}};
const read=(r)=>readFileSync(new URL(r,import.meta.url),"utf8");
const chal=read("../ChallengesBoard.js"),ven=read("../ProtoVenuesLazy.js"),
home=read("../HomeView.js"),login=read("../LoginView.js"),ko=read("../TournamentLobbyView.js");
check("challenges L King below fold, CTA 44",
 chal.includes(".p3d-chal__king{margin-top:64px}")&&
 chal.includes(".px.b328-chal .p3d-chal__new{min-height:44px}"));
check("venues L play/crowd/money raised, back 44",
 ven.includes("font-size:9.5px;\n  padding:0 5px;min-height:19px")&&
 ven.includes(".p3d-vcard__crowd,.px .p3d-vcard__crowd span{font-size:10px}")&&
 ven.includes(".p3d-vcard__money,.px .p3d-vcard__money>span{font-size:10.5px}")&&
 ven.includes(".px.p3d-venues-page .ptitle .bk{width:44px"));
check("venues refresh 44 tap",
 ven.includes("width:44px;height:44px;min-width:44px;/* Step443A tap */"));
check("home L WORLD CHAT near sibling size",
 home.includes(".fh .fh-tile-chat .fh-tile-t{font-size:calc(var(--u)*1.32)}"));
check("home pill-plus/icon 44 tap",
 home.includes(".fh .fh-pill-plus,.fh .fh-iconbtn{width:max(44px"));
check("create terms hit box 44",
 login.includes("padding: 13px 2px; /* Step443A tap 44 */"));
check("no weight 900 typography",
 !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF DEPOSIT SOON + join--soon",
 home.includes("DEPOSIT SOON")&&ko.includes("p3d-tour__join--soon"));
check("1v1 + masking kept",
 home.includes("PLAY 1v1")&&read("../AccountScreen.js").includes("maskEmail"));
console.log(`\nSTEP443A ${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
