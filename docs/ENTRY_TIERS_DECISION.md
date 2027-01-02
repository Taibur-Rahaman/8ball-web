# What a challenge costs: the table sets the entry

Decided by the owner on 2 January 2027 ("i want challenge and
practice mode venue selection"). It replaces the decision of
27 December 2026 (Step445B), which is kept below as history.
Nothing here enables deposits, payouts or paid play.

## Decision

A challenge is thrown at one of the sixteen venues of the 1v1 page
(`src/match/StakeConfig.js`), and for USDT **the table sets the
entry**: London 1 USDT, Sydney 2, Lisbon 4, Tokyo 8, Las Vegas 16 and
so on, doubling up to Manhattan 32,768. A free challenge may be
played at any of them. Nothing is held then.

- New Challenge page (`src/game3d/ui/NewChallengePage.js`): Free or
  For USDT, then the table cards. The buttons FREE / 1 / 5 / 25 / 100
  are gone.
- Challenges board, quick form (`ChallengesBoard.js`): a list of the
  sixteen tables in place of the amount field.
- Server (`ChallengeService.create`): `venueId` has to be one of the
  sixteen, and for USDT the one that costs exactly the entry fee. A
  challenge can't name one table and cost another (`BAD_VENUE`).
- Both players, every match of a bracket, a rematch, a reconnect and a
  watcher get the same table (`challenges.venue_id`,
  `matches.venue_id`, migration 089).

The table is a look. What is held, paid and charged still comes from
the challenge's `entry_fee`, checked by `ChallengeRules.js`.

## What stayed

- The server still accepts any whole-USDT entry inside a tier band
  (`isAllowedChallengeFee`), so a challenge thrown by an older app, or
  one already on the board, keeps working. It has no venue of its own
  and is shown at the dearest table its entry covers: 5 USDT at
  Lisbon's, 25 at Las Vegas', 100 at Toronto's.
- The tier bands are Bronze 1–5, Silver 6–20, Gold 21–100, Diamond 101+
  USDT (`ChallengeRules.js` TIERS). A player may go one band above their
  own, so a rating of 1,200 opens Jakarta (32) and Toronto (64), and
  1,500 opens the tables from Cairo (128) up. The New Challenge page
  says so on those cards.
- Deposit presets (10/25/50/100) are deposit shortcuts, not entries.

## History: 27 December 2026 (Step445B)

The presets were Free, Bronze 1, Silver 5, Gold 25 and Diamond 100
USDT: FREE / 1 / 5 / 25 / 100 on the New Challenge page, the same as
suggestions on the board's amount field. The Claude design's
1 / 2 / 4 / 8 / 16 was named and not adopted then, because challenge
presets and venue stakes were two separate systems. They are one now.
