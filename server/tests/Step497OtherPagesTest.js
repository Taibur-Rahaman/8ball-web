import fs from 'fs';let p=0,f=0;const c=(n,v)=>{v?p++:f++;console.log(v?'PASS':'FAIL',n)};
c('chat challenge server only',fs.readFileSync('server/services/ChatService.js','utf8').includes('kind !== "message"'));
c('club result server only',fs.readFileSync('server/routes/clubs.routes.js','utf8').includes('RESULT_SERVER_ONLY'));
c('friend block check',fs.readFileSync('server/services/FriendshipService.js','utf8').includes('chat_blocks'));
c('notif dedupe',fs.readFileSync('src/game3d/ui/NotificationsView.js','utf8').includes('x.id===notification.id'));
c('chat dedupe',fs.readFileSync('src/game3d/ui/GlobalChatView.js','utf8').includes('m.id===message.id'));
console.log(p+'/'+(p+f));process.exit(f?1:0);
