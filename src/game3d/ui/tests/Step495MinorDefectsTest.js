// Step495: minor-defect audit fixes.
// 1 Chat BACK leaves chat (was: shrink full page to drawer)
// 2 Ranks Friends with entries=[me] shows empty state
//    (was: column header + pager over zero rows)
// 3 Settings orientation: selected segment text not
//    lime-on-lime; Portrait not hidden on landscape phones
// 4 Shop badge-group count stays inside its group box
// 5 Shop portrait tabs: no wrapped/truncated tab label
import { readFileSync } from "node:fs";
import ChatDrawer from "../ChatDrawer.js";
import LeaderboardView from "../LeaderboardView.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let p = 0, f = 0;
const ok = (n, c) => {
    c ? p++ : f++;
    console.log((c ? " PASS " : " FAIL ") + n);
};
const read = (rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");

// 1. Chat BACK closes; footer reads Close chat in full mode.
{
    const drawer = new ChatDrawer({ document: makeDocument() });
    drawer.open("world");
    ok("chat opens full page", drawer.isOpen && drawer.fullMode);
    ok("footer reads Close chat, not Back to drawer",
        allText(drawer.element).includes("Close chat") &&
        !allText(drawer.element).includes("Back to drawer"));
    drawer.backButton.click();
    ok("BACK closes chat instead of shrinking to drawer",
        drawer.isOpen === false);
}

// 2. Ranks Friends, viewer only -> empty state, no list/pager.
{
    const me = {
        position: 1, id: "me-1", username: "MyPlayer",
        rating: 1500, level: 10, wins: 40, losses: 10,
        totalWinningsUnits: 0
    };
    const view = new LeaderboardView({
        profileClient: {
            async getLeaderboard(page, pageSize, sort) {
                return {
                    ok: true, page, pageSize, hasMore: false,
                    sort, entries: [me], me
                };
            }
        },
        document: makeDocument()
    });
    await view.setMode("friends");
    const text = allText(view.element);
    ok("friends viewer-only shows empty state",
        text.includes("NO FRIENDS ON THE LADDER YET"));
    ok("friends viewer-only renders no empty list/pager",
        findByClass(view.element, "p3d-board__list").length === 0 &&
        !text.includes("PAGE 1"));
    ok("friends viewer-only keeps pinned You row",
        findByClass(view.element, "p3d-board__you").length > 0);

    // A real friend still renders as a row.
    const friend = { ...me, position: 2, id: "u2",
        username: "FriendTwo", rating: 1400 };
    const view2 = new LeaderboardView({
        profileClient: {
            async getLeaderboard(page, pageSize, sort) {
                return {
                    ok: true, page, pageSize, hasMore: false,
                    sort, entries: [me, friend], me
                };
            }
        },
        document: makeDocument()
    });
    await view2.setMode("friends");
    ok("friends with a friend renders the friend row",
        allText(view2.element).includes("FriendTwo") &&
        findByClass(view2.element, "p3d-board__list").length > 0);
}

// 3. Settings orientation CSS pins.
{
    const css = read("../SettingsView.js");
    ok("selected segment text dark on lime (not lime-on-lime)",
        /#app \.px\.p3d-settings \.p3d-settings__segment button\[aria-checked="true"\][\s\S]{0,120}color:#070a07/.test(css));
    ok("Portrait segment hidden only on tall wide screens",
        css.includes("@media (min-width:900px) and (min-height:561px)") &&
        !/@media \(min-width:900px\)\{[^}]*orientation-portrait/.test(css));
    ok("landscape-phone orientation row stacks, hint keeps width",
        /max-height:560px\)\{\n \.px\.p3d-settings \.p3d-settings__row--stack\{\n  flex-direction:column/.test(css));
    ok("back label hidden inside icon button",
        css.includes(".p3d-settings__backbtn .bk-label{display:none}"));
}

// 4. Shop group count inside box.
{
    const css = read("../shopPagesStyle.js");
    ok("shop group children can shrink (count stays inside)",
        css.includes(".shopx .shopx-group > * { min-width: 0; }") &&
        css.includes(".shopx .shopx-head h3 { flex: none;") &&
        css.includes(".shopx .shopx-count { flex: none;"));
}

// 5. Shop portrait tabs one line.
{
    const css = read("../shopPagesStyle.js");
    // the words never wrap: pageKit.js says so for the tabs of all four pages
    ok("portrait shop tabs content-sized, label nowrap",
        css.includes(".px.np.P.shopx .tb button { flex: 1 0 auto;") &&
        /\.tb__label \{[^}]*white-space: nowrap/.test(read("../pageKit.js")));
}

console.log(`\n${p} passed, ${f} failed`);
process.exit(f ? 1 : 0);
