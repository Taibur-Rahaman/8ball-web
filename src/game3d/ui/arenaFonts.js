// Self-hosted fonts for the Arena theme, bundled by Vite from the
// @fontsource packages. Importing this module registers the
// @font-face rules; arenaTokens.js names the families.
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/barlow-condensed/800.css";
// Step428: no 900 weight in Claude design (max 800); file not loaded.
// Step420B issue 4: true italics. Headings are Barlow
// Condensed Italic 600/700/800 in the design; without these
// files the browser faked the slant (synthetic oblique).
import "@fontsource/barlow-condensed/600-italic.css";
import "@fontsource/barlow-condensed/700-italic.css";
import "@fontsource/barlow-condensed/800-italic.css";
// Step429 merge: step428 normalized every 900 to 800, so the
// step427 900 files are no longer loaded (no 900 usage left).
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow/700.css";
import "@fontsource/barlow/600-italic.css";
import "@fontsource/barlow/700-italic.css";
import "@fontsource/barlow/800-italic.css";
// Step427A: Barlow 800 upright is used across the HUD; only
// the italic was loaded, so upright 800 was synthesized.
import "@fontsource/barlow/800.css";
import "@fontsource/jetbrains-mono/500.css";
