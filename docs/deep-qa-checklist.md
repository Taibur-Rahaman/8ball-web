# Deep QA checklist — all-pages click-through (Step427)

Companion to `scripts/deep-qa.mjs` (automated static detector,
pinned by `src/game3d/ui/tests/Step427DeepQaTest.js`) and the
Step427 audits A (venues/gameplay), B (settings/cue/knockout/1v1),
C (detector design). The detector catches the mechanical classes;
this checklist owns what only a rendered, clicked, timed run can
prove. Neither replaces Sir's phone verdict.

## How to run

```sh
node scripts/deep-qa.mjs                 # this tree, exit 1 on FAIL
node scripts/deep-qa.mjs --json          # machine report + viewport matrix
node scripts/deep-qa.mjs --only fonts,timing
node src/game3d/ui/tests/Step427DeepQaTest.js
npm test -- --filter=Step427DeepQa       # via the suite runner
```

Detector groups: `fonts` (tuples vs @fontsource imports),
`dead` (hero/buttons/race guard), `tablist`, `1v1`,
`subheadings`, `breakpoints` (matrix brackets every CSS
breakpoint), `inventory` (40 VIEW pages + popup registry vs
CONNECTION-MAP, button floors), `safe-area` (iPhone insets
budgeted inside the HUD band), `timing` (bot-after-popup through
the real step loop, pocket flash at drop start + scratch +
celebration gate). WARN = known gap owned below, never a pass.

## Personas (seed each, money OFF unless stated)

| Persona | State | Must prove |
|---|---|---|
| Signed-out | deep entry to every page id, share/notification link, `#reset` malformed/expired | login redirect, never blank page |
| New user | 0 matches, 0 balance, verify-email pending | empty states, hero diverts to deposit-soon honestly |
| Regular | populated lists, demo 42 USDT | the Step425 fixture, now also clicked through |
| Rich / poor | balance above top venue / below lowest / 0.00000001 / ≥1,000,000 | venue gating, number formatting, no overflow |
| Admin | admin + non-admin probe, session expiry | admin doors hidden from players, 15 tabs render |
| Suspended / self-excluded / break-active | login + money surfaces | safety copy, no deposit door |
| MODEL practice | EASY/MEDIUM/HARD + PRO | labelled MODEL, never paid/human, bot timing below |

## States per page (empty / 1 / full / hostile)

For every list page (Friends, Clubs, Challenges, Ranks,
Notifications, Replays/History, Wallet txns, Shop owned/locked,
Seasons, Coach, Knockout 4/8/16, Chat tabs, Affiliate, Admin
tables, Blocked/Muted, Support): empty, single, 100+ overflow,
long/Bangla/emoji/RTL/unbroken-60-char strings, loading
(delayed API — skeleton visible), error (500/timeout/offline —
retry works), stale-then-refresh (venues counts: age shown or
poll shortened; race guard pinned by detector). Double-tap every
mutating control (join/create challenge, claim, save, report,
send, admin adjust): exactly one network mutation.

## Viewports: P + L + wide + boundaries

Full list is `VIEWPORT_MATRIX` in `scripts/deep-qa.mjs`
(97 viewports; detector fails if a CSS breakpoint is not
bracketed). Minimum per run: P 320×568, 360×640, 390×844
(design), 420×912 (Sir), 430×932; L 667×375, 844×390 (design),
912×420 (Sir), 932×430; tablet 768×1024, 1024×768, 1180×820;
wide/admin 1280×800, 1440×900, 1920×1080; boundary sweeps at
every breakpoint ±1 (700/900/901/1000/1100/1400/1600 widths,
520/521/560 heights); keyboard-open P+L; safe-area insets
non-zero (P top59/bottom34, L sides59/bottom21); text 200%;
reduced-motion render; rotate mid-match/sheet/search/chat.

Screenshot discipline: wait `document.fonts.ready` + images +
animations settled (or clock frozen) before every shot; record
font tuple audit (`document.fonts.check` per computed tuple) —
the static detector proves tuples exist, the browser proves
they loaded. Block font files once: page stays usable, no
clipped text on fallback metrics.

## Click-through (the crawler contract)

BFS from LOGIN and LOBBY per persona × P+L (+wide on smoke
pages). Enumerate visible `button, a, [role=button/tab/radio],
input, select, [tabindex]` + canvas hotspots. Classify each
tap: navigation / sheet / mutation / network / toast / toggle /
gated-SOON / **no-op**. Fail rules:

- Enabled control + no-op = dead button (SAY HELLO / cue hero class).
- Disabled without SOON/reason, or enabled while rails OFF = P0/P1.
- Lands on blank view = P0 (CHALLENGE_SENT class).
- Console/page error or failed request during any step = P1.
- Back / Escape / scrim / swipe-down from every sheet returns
  sane; no trap states; focus trap + return; scroll-lock.
- Unknown navigate/popup id fails loud, never silent.
- Dormant popup bodies (CONNECTION-MAP list) stay unreachable.
- Pointer probes: aim, fine-aim, english, pocket call, shoot
  pull-back, venue swipe, sheet dismiss; cue butt inside rail
  at cushion aims (no squashed stub), target ring off by default.

## Timing / animation probes

- Bot/MODEL: fire time ≥ called-pocket popup end for sweep
  220/520/800ms (detector arithmetic + one live timed run);
  no-call shots have a decided minimum think time.
- Pocket: burst at drop **start**, scratch (cue) burst fires,
  celebrations Off = no burst, Small = ring only; screenshot
  t=0/mid/end + reduced-motion.
- Timers under background tab / device sleep: shot clock,
  reconnect 120s, challenge expiry, verify TTL, CueBuy 5s lapse,
  venues 20s poll stops on every exit path (incl. bottom nav).
- Player cards L: ball chips visible or honestly absent, no
  18px overlap over corner pockets; P exact-fit rows do not
  clip at 200% text.

## Seeded defects (detector acceptance)

Before this gate is trusted, seed each and watch it fail:
unmount a view, no-op a button, hardcode a confirm sheet,
remove a font weight import, shift a breakpoint 1px, break
contrast via branding override, empty a list, 500 an API,
re-add a `1 ·` step label, render `1V1`, drop the tablist
roles, add insets on top of the HUD band, shorten the bot
hold. `Step427DeepQaTest` already seeds the font/bot/inventory
classes in-process and, when the sibling step425 tree exists,
proves ≥15 fails there. A detector that cannot catch
yesterday's bugs does not ship.

## Reporting

One report per run: coverage (pages/40+subpages, controls
clicked vs inventory floors, states, viewports), failures
P0/P1/P2 with persona + viewport + click path + screenshot.
Smoke (P+L, regular persona, crawler) every merge; full matrix
nightly/pre-deploy; boundary+wide+admin pre-release. Baselines
approved by Sir/parent once — never auto-accept a diff.
Invariants asserted every run: money OFF labels, `1v1` small v,
first-3+### masking, preset-only chat, MODEL labelling.
