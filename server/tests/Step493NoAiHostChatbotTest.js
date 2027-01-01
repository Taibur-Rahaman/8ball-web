// Step501: disclosed AI HOST support chatbot restored on Sir's
// order; global-chat host personas stay removed. Disclosure
// ("AI assistant - not a player or a human") is mandatory.
import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../../"+p,import.meta.url),"utf8");
const exists=p=>fs.existsSync(new URL("../../"+p,import.meta.url));
let n=0; const ok=(c,m)=>{if(!c)throw new Error(m);n++;};
ok(read("src/game3d/main3d.js").includes("HostChatSheet"),"UI wired");
ok(read("src/network/ChatClient.js").includes("askHost"),"client present");
ok(read("server/routes/chat.routes.js").includes("/host/ask"),"route present");
ok(exists("src/game3d/ui/HostChatSheet.js"),"sheet present");
ok(exists("server/services/HostChatbotService.js"),"service present");
ok(read("src/game3d/ui/HostChatSheet.js")
    .includes("AI assistant - not a player or a human"),"disclosure in sheet");
ok(read("shared/chat/hostChatbot.js")
    .includes("AI assistant - not a player or a human"),"disclosure in replies");
ok(!exists("server/services/AiHostService.js"),"global host service still deleted");
ok(!exists("shared/chat/aiHost.js"),"global host identity still deleted");
for (const p of ["server/server.js",
    "server/socket/chatSocket.js","server/services/ChatService.js",
    "src/game3d/ui/GlobalChatView.js","src/game3d/ui/ClubsView.js",
    "src/game3d/ui/phone-fixes.css"]) {
    ok(!/aiHost|AiHost|AI HOST|8Ball Host|@host/.test(read(p)),
        "no global host wiring in "+p);
}
ok(exists("shared/chat/reservedUsernames.js"),"reserved usernames kept");
console.log(`Step493NoAiHostChatbotTest ${n}/${n} PASS`);
