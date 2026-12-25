// Step385B auth/home worst-mismatch fixes (layout/CSS pins).
import fs from "node:fs";
let p=0,f=0;const check=(n,c)=>{c?p++:f++;console.log(c?" PASS ":" FAIL ",n)};
const read=f=>fs.readFileSync(new URL(f,import.meta.url),"utf8");
const login=read("../LoginView.js"),forgot=read("../ForgotPasswordView.js"),
 reset=read("../ResetPasswordView.js"),swipe=read("../venueSwipe.js"),
 popups=read("../ProtoPopupScreens.js"),mp=read("../missingPages223Shared.js"),
 ms=read("../missingScreensShared.js"),home=read("../HomeView.js"),
 venues=read("../ProtoVenuesLazy.js"),profile=read("../ProfileView.js");
check("auth wide 1180 cap",login.includes("Step385B wide")&&login.includes("1180px"));
check("auth hero cover wide",/Step385B wide[\s\S]*?object-fit: cover/.test(login));
check("register portrait compress",login.includes("register portrait")&&login.includes("padding-top: 104px"));
check("login press token scale",login.includes("scale(0.96)")&&login.includes("cubic-bezier(0.3, 1.6, 0.5, 1)"));
check("forgot wide centred card",forgot.includes("Step385B wide")&&forgot.includes("align-items:center"));
check("reset wide centred card",reset.includes("Step385B wide")&&reset.includes("align-items:center"));
check("forgot/reset bg token",!forgot.includes("#050705")&&!reset.includes("#050705"));
check("choose mode note wraps",swipe.includes("white-space:normal;overflow:visible"));
check("choose wide cap 1280",swipe.includes("Step385B wide")&&swipe.includes("min(1280px,100%)"));
check("choose current art eager",popups.includes('kind === "current"')&&popups.includes('"eager"'));
check("spin wide stack",mp.includes("Step385B Spin wide")&&mp.includes("min-width:180px"));
check("practice scroll room",mp.includes("padding-bottom:110px"));
check("mp lime token gradient",mp.includes("#D9FF8C,#C6FF5A 45%,#A6E23A"));
// RE-BASELINED Step391: Goals L rows gained the 54px
// design topbar row above the Step385B 56px head row.
check("goals L compress",ms.includes("Step385B Goals")&&ms.includes("grid-template-rows:54px 56px"));
check("home chat type wide",home.includes("Step385B wide")&&home.includes("1100px"));
check("venues L locked chip",venues.includes("locked state must read in L"));
check("venues eager first five",venues.includes("i < 5 ? \"eager\""));
check("profile scroll pad + step382 kept",profile.includes("Step385B")&&profile.includes("min(560px,100%)"));
console.log(`\n${p} passed, ${f} failed`);process.exit(f?1:0);
