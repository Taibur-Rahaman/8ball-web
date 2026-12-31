import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../../"+p,import.meta.url),"utf8");
let n=0; const ok=(c,m)=>{if(!c)throw new Error(m);n++;};
ok(!read("src/game3d/main3d.js").includes("HostChatSheet"),"UI import gone");
ok(!read("src/network/ChatClient.js").includes("askHost"),"client gone");
ok(!read("server/routes/chat.routes.js").includes("/host/ask"),"route gone");
ok(!fs.existsSync(new URL("../../src/game3d/ui/HostChatSheet.js",import.meta.url)),"sheet deleted");
console.log(`Step493NoAiHostChatbotTest ${n}/${n} PASS`);
