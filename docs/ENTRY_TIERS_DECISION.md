# Entry tiers decision — challenge presets stay 1 / 5 / 25 / 100 USDT

Recorded Step445B (2026-12-27). Money is OFF; nothing here
enables deposits, payouts or paid play.

## Decision

The preset entry tiers offered when creating a challenge are
**Free (0, Practice), Bronze 1, Silver 5, Gold 25,
Diamond 100 USDT**. They stay as they are on every surface:

- New Challenge page chips (`ProtoPopupScreens.js`
  `_scr_challenge_create`): FREE / 1 / 5 / 25 / 100.
- Challenges board inline form (`ChallengesBoard.js`): the
  fee field defaults to **1** and offers 1 / 5 / 25 / 100 as
  datalist preset suggestions. A custom whole-USDT amount
  remains typeable — that is the server rule
  (`src/challenges/ChallengeRules.js`
  `isAllowedChallengeFee`: any whole USDT inside a tier
  band, 0 only for Practice), and this note does not change
  server money rules.

## The design delta, named and not adopted

The Claude design's New Challenge chips read **1 / 2 / 4 / 8 /
16**. That ladder is **not adopted** for challenge entry.
1/2/4/8/16 is the start of the separate **venue ladder**
(16 city venues doubling 1 → 32,768 USDT,
`src/match/StakeConfig.js` + server allowlist
`server/config/stakes.js`), which governs 1v1 venue entry
and knockouts and is unchanged. Challenge presets and venue
stakes are two different systems; they only coincide at
1 USDT (Downtown London).

Consequence fixed in Step445B: the New Challenge venue line
used to index the venue ladder by chip position, so Silver 5
was labelled with Sydney (a 2 USDT venue), Gold 25 with
Lisbon (4 USDT) and Diamond 100 with Tokyo (8 USDT). A venue
is now named only when its entry equals the chip's entry
(Bronze 1 → Downtown London); other chips read
"Silver tier · 5 USDT" etc.

## Known label/band mismatch (recorded, not silently changed)

Server challenge tier **bands** (`ChallengeRules.js` TIERS)
are Bronze 1–5, Silver 6–20, Gold 21–100, Diamond 101+
USDT. The preset chip **labels** therefore sit on band
edges: the Silver chip (5) falls inside the Bronze band and
the Diamond chip (100) inside the Gold band, so tier-lock
and board tier words follow the band, not the chip label.
Renaming chips or moving amounts to band floors (1/6/21/101)
would break the kept 1/5/25/100 decision above; if Sir wants
label and band aligned, that is a separate named decision.

## Not entry tiers

Deposit amount presets (10/25/50/100) are deposit shortcuts,
not entry tiers, and are untouched by this note.
