// Step444A cycle15 batch A pin: knockout JOIN fail-closed
// (null rails = SOON + disabled), challenges L post row
// 40, create L terms hit box clears invite. Money OFF /
// 1v1 / masking / no-900 kept.
import { readFileSync } from "node:fs";
import TournamentLobbyView from "../TournamentLobbyView.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";
let passed=0,failed=0;
const check=(n,c)=>{if(c){passed++;console.log(`  PASS  ${n}`);}else{failed++;console.log(`  FAIL  ${n}`);}};
const read=(r)=>readFileSync(new URL(r,import.meta.url),"utf8");
const ko=read("../TournamentLobbyView.js"),
chal=read("../ChallengesBoard.js"),login=read("../LoginView.js"),
home=read("../HomeView.js");
const rows=[{id:"t1",name:"London",status:"REGISTRATION",
 entryFeeUnits:1000000,maxPlayers:4,registeredPlayers:3,
 prizePoolUnits:3000000,winnerGetsUnits:3600000,
 registrationClosesAt:null}];
async function koState(rails){
 const v=new TournamentLobbyView({document:makeDocument(),
  onBack:()=>{},onOpen:()=>{},onConfirmJoin:()=>{},
  wallet:{usdt:"USDT"},
  tournamentClient:{list:async()=>({ok:true,tournaments:rows})}});
 if(rails!==undefined)v.setMoneyRails(rails);
 await v.refresh();
 const joins=[];walk(v.element,(n)=>{
  if((n.className||"").includes("p3d-tour__join"))
   joins.push({t:allText(n),disabled:!!n.disabled});});
 return{text:allText(v.element),joins};
}
{
 const unknown=await koState(undefined);
 check("null rails JOIN reads SOON (fail closed)",
  /JOIN · 1 USDT · SOON/.test(unknown.text));
 check("null rails JOIN disabled",
  unknown.joins.length>0&&unknown.joins.every(j=>j.disabled));
 const off=await koState({depositsEnabled:false,payoutsEnabled:false});
 check("deposits off JOIN SOON + disabled",
  /JOIN · 1 USDT · SOON/.test(off.text)&&
  off.joins.every(j=>j.disabled));
 const on=await koState({depositsEnabled:true,payoutsEnabled:true});
 check("deposits on JOIN plain + enabled",
  /JOIN · 1 USDT/.test(on.text)&&
  !/JOIN · 1 USDT · SOON/.test(on.text)&&
  on.joins.some(j=>!j.disabled));
}
check("joinSoon fail-closed source",
 ko.includes("!(this.moneyRails &&")&&
 ko.includes("(joinSoon && !canOpenMine)"));
check("challenges L post row 40",
 chal.includes(".px.b328-chal .p3d-chal__form input{height:40px}")&&
 chal.includes(".px.b328-chal .p3d-chal__form .b{min-height:40px}"));
check("create L terms hit box clears invite",
 login.includes(".p3d-login--register .p3d-check {\n        margin-top: -2px; }")&&
 login.includes("padding: 13px 2px; /* Step443A tap 44 */"));
check("no weight 900 typography",
 !read("../arenaTypography.js").includes("font-weight:900"));
check("money OFF DEPOSIT SOON + join--soon",
 home.includes("DEPOSIT SOON")&&ko.includes("p3d-tour__join--soon"));
check("1v1 + masking kept",
 home.includes("PLAY 1v1")&&read("../AccountScreen.js").includes("maskEmail"));
console.log(`\nSTEP444A ${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
