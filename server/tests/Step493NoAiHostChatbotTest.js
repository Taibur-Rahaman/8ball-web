// No AI host anywhere: no chatbot sheet, no global-chat
// host service/UI/badge/intents/tips. Reserved-username
// protection stays (shared/chat/reservedUsernames.js).
import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../../"+p,import.meta.url),"utf8");
const exists=p=>fs.existsSync(new URL("../../"+p,import.meta.url));
let n=0; const ok=(c,m)=>{if(!c)throw new Error(m);n++;};
ok(!read("src/game3d/main3d.js").includes("HostChatSheet"),"UI import gone");
ok(!read("src/network/ChatClient.js").includes("askHost"),"client gone");
ok(!read("server/routes/chat.routes.js").includes("/host/ask"),"route gone");
ok(!exists("src/game3d/ui/HostChatSheet.js"),"sheet deleted");
ok(!exists("server/services/AiHostService.js"),"host service deleted");
ok(!exists("shared/chat/aiHost.js"),"host identity deleted");
for (const p of ["server/server.js","server/routes/chat.routes.js",
    "server/socket/chatSocket.js","server/services/ChatService.js",
    "src/game3d/ui/GlobalChatView.js","src/game3d/ui/ClubsView.js",
    "src/game3d/ui/phone-fixes.css"]) {
    ok(!/aiHost|AiHost|AI HOST|8Ball Host|@host/.test(read(p)),
        "no host wiring in "+p);
}
ok(exists("shared/chat/reservedUsernames.js"),"reserved usernames kept");
console.log(`Step493NoAiHostChatbotTest ${n}/${n} PASS`);
