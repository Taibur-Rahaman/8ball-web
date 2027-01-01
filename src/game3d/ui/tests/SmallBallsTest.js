// The small balls in the player cards: which player has solids, which has stripes (2027-01-01).
//
// The owner: "in the player card balls show perfectly which player stripe and solid ball". All fifteen had been white: the
// white spot under the number had grown to 15px on a ball of 14 to 19. Run it with: node src/game3d/ui/tests/SmallBallsTest.js
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const theme = read("../arenaTheme.js");
const hud = read("../GameplayHUD.js");
const fixes = read("../phone-fixes.css");
const textures = read("../../balls/BallTextures.js");

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
    if (ok) { passed += 1; } else { failed += 1; }
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  -> ${detail}` : ""}`);
};

/** The last rule in the theme for a selector: of equal ones, that one counts. */
const rule = (selector) => {
    const at = theme.lastIndexOf(`\n${selector}{`);
    return at < 0 ? "" : theme.slice(at + 1, theme.indexOf("}", at) + 1);
};

const solid = rule("#app .px.p3d-hud .p3d-chip");
const stripe = rule("#app .px.p3d-hud .p3d-chip--stripe");

check("A1 a solid is its colour all over, with no white spot on it",
    /var\(--ball-look\)\}$/.test(solid) && /--ball-look:var\(--chip/.test(solid) && !/#FBF8EF|#f4f1ea/i.test(solid), solid);
check("A2 a stripe is white with its colour across the middle",
    /--ball-look:linear-gradient\(180deg,#FBF8EF 0,#FBF8EF 23%,var\(--chip\) 23%,var\(--chip\) 77%,#FBF8EF 77%,#FBF8EF 100%\)/.test(stripe), stripe);
check("A3 a stripe changes the look of the ball and nothing else, so highlight and shade stay", !/background/.test(stripe), stripe);
check("A4 --ball is the size of a ball in phone-fixes.css and is left alone here",
    /--ball:/.test(fixes) && !/p3d-chip[^{}]*\{[^{}]*--ball:/.test(theme));

// The colours: the card's are the table's.
const onTable = Object.fromEntries([...textures.matchAll(/^\s*(\d+): "(#[0-9a-f]{6})"/gim)].map(([, n, c]) => [n, c.toUpperCase()]));
const onCard = {};
for (const [, a, b, colour] of theme.matchAll(/p3d-chip--(\d+),#app \.px\.p3d-hud \.p3d-chip--(\d+)\{--chip:(#[0-9A-Fa-f]{6})\}/g)) {
    onCard[a] = colour.toUpperCase();
    onCard[b] = colour.toUpperCase();
}
const numbers = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
check("B1 each ball on the card has the colour of the ball on the table",
    numbers.every((n) => onCard[n] && onCard[n] === onTable[n]), JSON.stringify({ onCard, onTable }));
check("B2 a solid and its stripe share a colour", [1, 2, 3, 4, 5, 6, 7].every((n) => onCard[n] === onCard[n + 8]));

// The numbers have to be read on those colours.
const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const dark = theme.match(/\.p3d-chip:is\(([^)]*)\)\{color:(#[0-9A-F]{6});text-shadow:none\}/i);
const inDark = dark ? [...dark[1].matchAll(/p3d-chip--(\d+)/g)].map((m) => Number(m[1])) : [];
const worst = Math.min(...numbers.map((n) => contrast(onCard[n] || "#000000", inDark.includes(n) ? dark[2] : "#FFFFFF")));
check("B3 every number stands out from its ball, 4.5 to 1 or better", Boolean(dark) && worst >= 4.5, worst.toFixed(2));
check("B4 and a stripe's number is as its solid's", [1, 2, 3, 4, 5, 6, 7].every((n) => inDark.includes(n) === inDark.includes(n + 8)));

// Which are in and which are left.
const left = (hud.match(/\.p3d-chip--left\{([^}]*)\}/) || [])[1] || "";
const bright = Number((left.match(/brightness\(([\d.]+)\)/) || [])[1]);
check("C1 a ball still to pot keeps its colour, only a little quieter", !/saturate|grayscale|opacity/.test(left) && bright >= 0.75 && bright < 1, left);
check("C2 a potted one is bright, with a ring", /\.p3d-chip--in\{box-shadow:0 0 0 1\.5px #C6FF5A/.test(hud));
check("C3 the 8 is black, and ringed in gold when it's next",
    /\.p3d-chip--8\{--chip:#17181A\}/.test(theme) && /\.p3d-chip--eight-next\{box-shadow:0 0 0 1\.5px #F2C230/.test(hud));
check("C4 a ball sinking into the card sinks as what it is", /\.p3d-chip--just-potted::after\{[^}]*var\(--ball-look\)\}/.test(theme));
check("C5 a screen reader says which group it is", hud.includes('group === GROUP.STRIPES ? "Stripes" : "Solids"'));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
