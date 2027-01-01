// Rate-limited support chatbot service (Step491). Per-user:
// 1 reply / 5s, max 20 / rolling hour; global max 120/hour.
// Refused attempts return null (silence), never queued.
import { chatbotReply, CHATBOT_DISCLOSURE } from "../../shared/chat/hostChatbot.js";
// Step501: identity inlined; global-chat aiHost.js stays deleted.
const AI_HOST_NAME = "8Ball Host";
const AI_HOST_BADGE = "AI HOST";
export class HostChatbotService {
  constructor(now = () => Date.now()) { this.now = now; this.users = new Map(); this.global = []; }
  ask(userId, text) {
    const t = this.now();
    this.global = this.global.filter((x) => t - x < 3600e3);
    const u = (this.users.get(userId) || []).filter((x) => t - x < 3600e3);
    if (this.global.length >= 120 || u.length >= 20 ||
        (u.length && t - u[u.length - 1] < 5000)) return null;
    u.push(t); this.global.push(t); this.users.set(userId, u);
    const { intent, reply } = chatbotReply(text);
    return { username: AI_HOST_NAME, badge: AI_HOST_BADGE, aiHost: true,
             disclosure: CHATBOT_DISCLOSURE, intent, reply };
  }
}
// Route wiring (add to server/routes/chat.routes.js, authenticated):
// router.post("/host/ask", guarded(async (req, res) => {
//   const out = hostChatbot.ask(req.user.id, req.body?.text);
//   if (!out) return res.status(429).json({ success: false, error: "RATE_LIMITED" });
//   res.json({ success: true, data: out });
// }));
