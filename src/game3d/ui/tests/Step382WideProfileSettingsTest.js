// Step382 wide Profile/Settings/Account centred phone column.
import fs from "node:fs";
let p=0,f=0;const check=(n,c)=>{c?p++:f++;console.log(c?" PASS ":" FAIL ",n)};
const read=f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
const profile=read("../ProfileView.js"),settings=read("../SettingsView.js"),
 remaining=read("../RemainingScreens.js"),main=read("../../main3d.js");
for(const [name,src] of [["Profile",profile],["Settings",settings],["Account",remaining]]){
 check(name+" wide 560 centred",src.includes("Step382 wide")&&src.includes("min(560px,100%)"));
 check(name+" wide root font capped",src.includes("font-size:11px!important"));
}
check("Profile wide single column",/Step382 wide[\s\S]*?\.pbd\{display:flex;flex-direction:column/.test(profile));
check("Settings wide single column",/Step382 wide[\s\S]*?\.pbd\{display:flex;flex-direction:column/.test(settings));
check("Account class hook",remaining.includes("p3d345-account"));
check("Account wide single column",/Step382 wide[\s\S]*?>\.pbd\{display:flex/.test(remaining));
check("CurrencyHud hidden on Settings",main.includes("name !== VIEW.SETTINGS"));
console.log(`\n${p} passed, ${f} failed`);process.exit(f?1:0);
