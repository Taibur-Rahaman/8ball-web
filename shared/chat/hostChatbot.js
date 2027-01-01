// Support chatbot intent engine (Step491). Disclosed AI only:
// identity is the existing "8Ball Host" (AI HOST badge), never
// a human name, never counted online. Fixed replies only - no
// user text echoed, so it cannot repeat links/profanity/offers.
export const CHATBOT_DISCLOSURE =
  "I'm the 8Ball Host, an AI assistant - not a player or a human.";
const R = {
  help: "I can help with: how to play, rules, Practice modes, Shop and Inventory, chat safety, and account basics. Tap a topic or type a question.",
  rules: "Pot your group (solids or stripes), then the 8 ball in your called pocket. Fouls give ball-in-hand. Scratching on the 8 or potting it early loses the match.",
  practice: "Practice is free vs the computer: Easy, Medium, Hard, plus One, Two and Higher models. Each model keeps its own record, separate from the others.",
  shop: "In Shop you can browse cues, badges and avatars. Prices are in USDT. Owned items live in Inventory, where you equip them. Tables are not sold - table design follows the venue you play in.",
  money: "Real-money play is not open yet: deposits and withdrawals are off. Never send money or crypto to anyone in chat - staff will never ask.",
  safety: "Online match chat uses preset messages only. Report or block from a player's profile. Never share passwords, codes or wallet keys with anyone.",
  account: "You sign in with Google and stay signed in until you log out. Your UID is on your profile - friends add you by UID.",
  fallback: "I don't have an answer for that yet. Try: rules, practice, shop, inventory, safety, or account.",
};
const RULES = [
  [/rule|foul|called pocket|8 ball|eight/, "rules"],
  [/practice|computer|easy|medium|hard|higher|model/, "practice"],
  [/shop|buy|price|cue|badge|avatar|inventory|equip|table/, "shop"],
  [/money|deposit|withdraw|usdt|pay|cash|earn/, "money"],
  [/safe|report|block|scam|password|cheat/, "safety"],
  [/account|login|sign in|uid|profile|friend/, "account"],
  [/help|hi|hello|hey|start|how/, "help"],
];
export function chatbotReply(text) {
  const t = String(text || "").toLowerCase().slice(0, 300);
  for (const [re, key] of RULES) if (re.test(t)) return { intent: key, reply: R[key] };
  return { intent: "fallback", reply: R.fallback };
}
export const CHATBOT_TOPICS = Object.freeze(
  ["help", "rules", "practice", "shop", "money", "safety", "account"]);
