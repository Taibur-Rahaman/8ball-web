// Step460J cycle28 batch J: install-as-app popup phone
// fix. Sir: the "Play as app" popup image breaks on
// phone. Root cause: the card sits in the shrink-to-fit
// .px-banner slot (absolute, left:50%, no width), so on
// a phone the slot collapsed to the row's min-content
// (254px wide, 203px tall at 390/360/320), words one
// per line, icon lost mid-card; the .px button reset
// also outranked the INSTALL/close rules (dark button,
// tiny cross). The Add-to-Home sheet clipped its
// icon/title on short phones. Money OFF, no push/deploy.
// Run: node src/game3d/ui/tests/Step460JTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import InstallPrompt, { INSTALL_COPY }
    from "../InstallPrompt.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const install = read("src/game3d/ui/InstallPrompt.js");
const trustShared = read("src/game3d/ui/trustShared.js");

// 1. Phone portrait gives the card a real viewport width
//    (sizes the shrink-to-fit banner slot with it).
check("1 phone card width is viewport-based, capped",
    /@media \(max-width:700px\),\s*\(orientation:portrait\) and \(max-width:900px\)/
        .test(install) &&
    /\.p3d-install \{ width:min\(560px,92vw\); max-width:92vw;/
        .test(install));

// 2. Native grid row + app-icon image on phone.
check("2 phone grid row, 48px icon, minmax text",
    /grid-template-columns:48px minmax\(0,1fr\) auto 44px/
        .test(install) &&
    /\.p3d-install \.p3d-install__icon \{ width:48px; height:48px;/
        .test(install) &&
    /object-fit:cover/.test(install));

// 3. Small phones compact, never squeeze the words.
check("3 <=360px compact icon/gaps/type",
    /@media \(max-width:360px\)/.test(install) &&
    /grid-template-columns:44px/.test(install));

// 4. INSTALL/close beat the .px button reset (two-class
//    selectors), lime INSTALL, 44px targets, real cross.
check("4 lime INSTALL + 44px close beat .px reset",
    /\.p3d-install \.p3d-install__go \{[^}]*min-height:44px/
        .test(install) &&
    /\.p3d-install \.p3d-install__go \{[^}]*#c6ff5a/
        .test(install) &&
    /\.p3d-install \.p3d-install__close \{[^}]*width:44px; height:44px/
        .test(install) &&
    /\.p3d-install \.p3d-install__close \{[^}]*font:400 22px/
        .test(install));

// 5. Card is self-contained (row/icon/text/steps rules
//    ride with it, not only the arena theme).
check("5 self-contained row/icon/text/steps CSS",
    /\.p3d-install__row \{ display:flex/.test(install) &&
    /\.p3d-install__text \{ flex:1 1 auto; min-width:0;/
        .test(install) &&
    /\.p3d-install__steps \{/.test(install));

// 6. Press feedback + reduced motion + focus ring.
check("6 press .96, reduced motion, focus-visible",
    /transform:scale\(\.96\)/.test(install) &&
    /prefers-reduced-motion: reduce/.test(install) &&
    /:focus-visible/.test(install));

// 7. No weight 900 anywhere in the new rules.
check("7 no font-weight 900",
    !/font-weight:\s*900|font:\s*900/.test(install) &&
    !/font-weight:\s*900/.test(trustShared));

// 8. Sheet caps to its body and scrolls inside itself;
//    short screens compact (icon/title never clip).
check("8 sheet max-height + internal scroll + compact",
    /\.p3d-trust__sheet\{max-height:100%;overflow-y:auto;/
        .test(trustShared) &&
    /@media \(max-height:700px\)\{[^}]*\.p3d-trust__sheet\{padding:16px/
        .test(trustShared) &&
    /\.p3d-trust__sheet-icon\{width:46px;height:46px;/
        .test(trustShared));

// 9. Copy unchanged, honest, no money words.
check("9 copy unchanged and money-free",
    INSTALL_COPY.title === "PLAY IT AS AN APP" &&
    INSTALL_COPY.prompt ===
        "Full screen, one tap from your home screen." &&
    !/usdt|profit|earn|bonus|cash|money|reward/i.test(
        [INSTALL_COPY.title, INSTALL_COPY.prompt,
         INSTALL_COPY.ios, ...INSTALL_COPY.iosSteps].join(" ")));

// 10. Behaviour: icon carries intrinsic size; INSTALL
//     plays the browser offer once; close snoozes.
{
    const nodes = [];
    const makeNode = (tag) => {
        const node = {
            tagName: String(tag).toUpperCase(), className: "",
            textContent: "", children: [], attrs: {},
            listeners: {}, style: {}, disabled: false,
            type: "",
            setAttribute(k, v) { this.attrs[k] = String(v); },
            removeAttribute(k) { delete this.attrs[k]; },
            appendChild(c) { this.children.push(c); return c; },
            append(...c) { this.children.push(...c); },
            addEventListener(ev, fn) {
                (this.listeners[ev] ||= []).push(fn);
            },
            click() {
                return (this.listeners.click || [])
                    .map((fn) => fn({}));
            }
        };
        nodes.push(node);
        return node;
    };
    const doc = {
        createElement: makeNode,
        getElementById: () => null,
        head: makeNode("head"),
        documentElement: makeNode("html")
    };
    const winListeners = {};
    const win = {
        addEventListener(ev, fn) {
            (winListeners[ev] ||= []).push(fn);
        },
        matchMedia: () => ({ matches: false })
    };
    const store = new Map();
    const storage = {
        getItem: (k) => store.has(k) ? store.get(k) : null,
        setItem: (k, v) => store.set(k, String(v))
    };
    const prompt = new InstallPrompt({
        window: win, document: doc,
        navigator: { userAgent: "Android Chrome",
            platform: "Linux", maxTouchPoints: 5 },
        storage
    }).start();
    const icon = nodes.find((n) =>
        n.className === "p3d-install__icon");
    check("10a icon src + intrinsic 192 size + async decode",
        Boolean(icon) && icon.src === "/icons/icon-192.png" &&
        icon.width === 192 && icon.height === 192 &&
        icon.decoding === "async");

    let played = 0;
    const offer = {
        preventDefault() {},
        prompt: async () => { played += 1; },
        userChoice: Promise.resolve({ outcome: "dismissed" })
    };
    for (const fn of winListeners.beforeinstallprompt || []) {
        fn(offer);
    }
    check("10b card shows on the browser offer",
        prompt.visible === true &&
        prompt.element.style.display === "");
    await prompt.install();
    check("10c INSTALL plays the offer once, then hides",
        played === 1 && prompt.visible === false &&
        prompt.element.style.display === "none");

    const prompt2 = new InstallPrompt({
        window: win, document: doc,
        navigator: { userAgent: "iPhone Safari",
            platform: "iPhone", maxTouchPoints: 5 },
        storage: {
            getItem: () => null, setItem() {}
        }
    }).start();
    check("10d iOS card shows HOW, close snoozes it away",
        prompt2.visible === true &&
        prompt2.goButton.textContent === "HOW");
    prompt2.closeButton.click();
    check("10e close dismisses (snooze)",
        prompt2.visible === false &&
        prompt2.element.style.display === "none");
}

console.log(`\nStep460JTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
