import assert from "node:assert";
import { chatbotReply } from "../../shared/chat/hostChatbot.js";
import { HostChatbotService } from "../services/HostChatbotService.js";
assert.equal(chatbotReply("what are the rules?").intent, "rules");
assert.equal(chatbotReply("shop price in usdt").intent, "shop");
assert.equal(chatbotReply("deposit money").intent, "money");
assert.match(chatbotReply("deposit").reply, /not open yet/);
assert.equal(chatbotReply("xyzzy").intent, "fallback");
assert.ok(!chatbotReply("<script>evil</script>").reply.includes("evil"));
let t = 0; const s = new HostChatbotService(() => t);
const first = s.ask("u1", "help");
assert.equal(first.badge, "AI HOST"); assert.match(first.disclosure, /not a player/);
assert.equal(s.ask("u1", "help"), null); // 5s cooldown
t += 6000; assert.ok(s.ask("u1", "rules"));
for (let i = 0; i < 25; i++) { t += 6000; s.ask("u2", "help"); }
assert.equal(s.ask("u2", "help"), null); // hourly cap
console.log("Step491 chatbot PASS");
