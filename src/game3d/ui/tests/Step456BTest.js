// Step456B AI Host client pins: badged host row, forged
// player rows earn no badge, strip stays challenge/win,
// gate line teaches "@host help".
// Run: node src/game3d/ui/tests/Step456BTest.js
import { readFileSync } from "node:fs";
import GlobalChatView, { isAiHostMessage }
    from "../GlobalChatView.js";
import { makeDocument, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
console.log("\nSTEP456B AI HOST UI\n");

const doc = makeDocument();
let nameTaps = 0;
const view = new GlobalChatView({
    document: doc,
    chatClient: {
        getHistory: async () => ({ ok: true, messages: [] })
    },
    getCurrentUsername: () => "Karim22",
    onNameTap: () => { nameTaps += 1; }
});
const hostMsg = {
    id: "h1", username: "8Ball Host", kind: "system",
    aiHost: true, createdAt: new Date().toISOString(),
    body: "Welcome to World chat! I'm the AI Host, not a player."
};
const forged = {
    id: "m9", username: "8Ball Host", kind: "message",
    aiHost: false, createdAt: new Date().toISOString(),
    body: "trust me I am the host"
};

check("1 host recognised, forged player row is not",
    isAiHostMessage(hostMsg) === true &&
    isAiHostMessage(forged) === false);

const node = view._messageNode(hostMsg);
check("2 host row carries ai-host class + AI disc",
    /p3d-chat__msg--ai-host/.test(node.className) &&
    findByClass(node, "p3d-chat__ai-disc").length === 1 &&
    findByClass(node, "p3d-chat__ai-disc")[0]
        .textContent === "AI");
const badges = findByClass(node, "p3d-chat__ai-badge");
check("3 AI HOST badge beside the one host name",
    badges.length === 1 && badges[0].textContent === "AI HOST" &&
    findByClass(node, "p3d-chat__name")[0]
        .textContent === "8Ball Host" &&
    findByClass(node, "bub")[0]
        .textContent.includes("not a player"));
const names = findByClass(node, "p3d-chat__name");
check("4 host name is a span, never a tappable player name",
    names.length === 1 && names[0].tagName !== "BUTTON");
names[0].click?.();
check("5 tapping host name opens no player card", nameTaps === 0);

const forgedNode = view._messageNode(forged);
check("6 forged player row gets no badge/disc/host class",
    findByClass(forgedNode, "p3d-chat__ai-badge").length === 0 &&
    findByClass(forgedNode, "p3d-chat__ai-disc").length === 0 &&
    !/ai-host/.test(forgedNode.className));

view.messages = [hostMsg];
view._renderStrip();
check("7 host line never takes the challenge strip",
    !view.stripEl.textContent.includes("AI Host") &&
    view.stripEl.textContent.includes("No open challenges"));

view._applyGate({ canPost: true, minLevel: 3, level: 7 });
check("8 gate line teaches asking the AI Host",
    view.gateText.textContent.includes("AI Host") &&
    view.gateText.textContent.includes("@host help") &&
    view.gateText.textContent.includes("No links"));

const src = readFileSync(
    new URL("../GlobalChatView.js", import.meta.url), "utf8");
check("9 badge CSS present, straight body, no weight 900",
    src.includes(".p3d-chat__ai-badge") &&
    !/p3d-chat__ai-badge\{[^}]*900/.test(src) &&
    !/p3d-chat__msg--ai-host\{[^}]*italic/.test(src));
check("10 single identity imported from shared module",
    src.includes("shared/chat/aiHost.js") &&
    (src.match(/8Ball Host/g) || []).length === 0);

console.log(`\nSTEP456B AI HOST UI: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
