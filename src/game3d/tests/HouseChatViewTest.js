// ============================================================
// HOUSE CHAT VIEW
// ============================================================
//
// Automated World Chat rows are rendered from the server's
// houseBot flag and already-labelled username. The client adds
// the visible AI chip and disables the normal profile tap; it
// never invents bot messages or strips the label.
//
// Run: node src/game3d/tests/HouseChatViewTest.js

import GlobalChatView from "../ui/GlobalChatView.js";
import {
    makeDocument,
    findByClass,
    allText
} from "../ui/tests/ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

console.log("\nHOUSE CHAT VIEW\n");

const view = new GlobalChatView({
    document: makeDocument(),
    onNameTap: () => {}
});

const at = new Date().toISOString();
const botMessage = {
    id: "house-1",
    username: "H28EC800B · HOUSE",
    body: "nice shot!",
    kind: "message",
    createdAt: at,
    houseBot: true,
    botLabel: "HOUSE",
    publicUid: null,
    avatar: null,
    rating: null
};

const botNode = view._messageNode(botMessage);
const botNames = findByClass(botNode, "p3d-chat__name");
const botBadges = findByClass(botNode, "p3d-chat__bot-badge");
const botAvatars = findByClass(botNode, "p3d-chat__avatar--bot");

check("H1 bot row renders H UID HOUSE label",
    allText(botNode).includes("H28EC800B · HOUSE"),
    allText(botNode));
check("H2 bot row has house modifier",
    findByClass(botNode, "p3d-chat__msg--house-bot").length === 1);
check("H3 redundant HOUSE chip is suppressed because name is labelled",
    botBadges.length === 0,
    botBadges.map((n) => n.textContent).join(","));
check("H4 bot avatar uses House fallback",
    botAvatars.length === 1 && botAvatars[0].textContent === "H");
check("H5 bot name is not a profile button",
    botNames.length === 1 && botNames[0].tagName === "SPAN",
    botNames.map((n) => n.tagName).join(","));
check("H6 bot row exposes data marker",
    botNode.getAttribute("data-house-bot") === "true");

const humanMessage = {
    id: "human-1",
    username: "RealPlayer",
    body: "hello",
    kind: "message",
    createdAt: at
};
const humanNode = view._messageNode(humanMessage);
const humanNames = findByClass(humanNode, "p3d-chat__name");
check("H7 ordinary message still gets profile tap",
    humanNames.length === 1 && humanNames[0].tagName === "BUTTON",
    humanNames.map((n) => n.tagName).join(","));
check("H8 ordinary message has no AI badge",
    findByClass(humanNode, "p3d-chat__bot-badge").length === 0);

const reported = [];
const reportView = new GlobalChatView({
    document: makeDocument(),
    chatClient: {
        async reportMessage(messageId) {
            reported.push(messageId);
            return { ok: true, reportCount: 1 };
        }
    }
});
const reportNode = reportView._messageNode({
    ...botMessage,
    id: "house-report-1"
});
const reportButtons = findByClass(reportNode, "p3d-chat__bot-report");
check("H9 automated row exposes a direct report control",
    reportButtons.length === 1 &&
    reportButtons[0].tagName === "BUTTON");
reportButtons[0].click();
await new Promise((resolve) => setTimeout(resolve, 0));
check("H10 report control calls the existing report API",
    reported.length === 1 && reported[0] === "house-report-1",
    reported.join(","));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
