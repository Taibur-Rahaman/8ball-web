# 8BALLX Launch Ops Playbook (Lane6, 2026-12-25)

Status today: **demo, deposits OFF, payouts OFF** (Terms §1, Home
DEPOSIT SOON, login copy). Nothing in this playbook authorises
turning money on — that needs Sir's NOWPayments key/allowlist +
named go. No posting/ads from this lane.

## 1. Admin ops (existing surface, verified in tree)
Admin panel `public/admin/index.html`: Overview/Live/Players
(search, suspend/reinstate), Transactions, Deposits, Withdrawals
(Take / Mark paid / Reject), Matches, Fair play (Shots/Reviewed),
Platform fees, Partners, Config, Branding. Support reports:
`POST /api/support/report-problem`, `GET /api/support/my-reports`.

### Payout approval (only when rails are ON)
1. Withdrawals queue → Take (claims it; one operator at a time).
2. Verify: account age, email confirmed, deposit history vs
   withdrawal, match history (no one-sided farming), destination
   address/network match the allowlist, amount ≥ minimum.
3. Second pair of eyes for any payout above Sir's threshold
   (set threshold before first payout; until set, Sir approves all).
4. Mark paid ONLY after provider confirms; record tx reference.
   Never mark paid on a screenshot from the player.
5. Reject with a reason the player can act on; funds return to
   wallet per withdrawal-cancel rules, never vanish.
SLA target: review <24h, pay <72h after approval; publish honestly.

### Disputes (match result / pot)
1. Freeze: note match id, do not adjust balances by hand first.
2. Evidence: server replay/shot log (Fair play → Shots), escrow +
   platform-fee rows, chat/report thread. Server simulation is
   authoritative; client screenshots are not.
3. Decide: uphold / void+refund both entries / re-match. Refund =
   entry back to each wallet, fee row reversed, ledger note with
   dispute id. One decision, written, sent to both players.
4. Appeal once, new evidence only, different reviewer if possible.

### Cheating / abuse
Signals: fair-play flags, impossible shot patterns, multi-account
same device/IP clusters, chat reports (auto-hide at 3), collusion
(one account repeatedly losing pots to another).
Ladder: warn → mute (chat admin mute 1–1440 min) → suspend →
ban + forfeit only per Terms/fair-play rules. Practice MODEL
bots are labelled; never accuse a player of "bot" losses in paid
play — paid bot matches do not exist. Keep evidence before ban.

### Refunds
Demo balances: no cash value, no refund (Terms §1) — say so plainly.
Real-money era: unused deposits refundable to source where provider
allows; settled pots only via dispute void above; chargeback-style
reversals freeze the account pending review. Never refund to a
different address than the deposit source without Sir approval.

### Incident / rollback
See launch runbook rollback criteria. First moves always:
stop the bleeding (maintenance/rails off) → preserve logs/DB
snapshot → communicate honest status → fix forward or roll back
release → post-mortem within 48h. Money state is never "fixed"
by editing balances without a ledger entry.

## 2. Analytics plan (privacy-safe, no fake numbers)
Hook module: `src/game3d/analytics/launchAnalytics.js` — OFF by
default, allowlisted events/props, no PII/balances/usernames,
DNT + opt-out respected, no cookies/fingerprinting.
Events: page_view, sign_in_start, sign_in, register,
install_prompt, match_start, match_finish, deposit_soon_tap
(today's honesty funnel), deposit_start/withdraw_start (only
when rails real), support_tap.
Before enabling: Sir picks collector (same-origin endpoint
preferred), privacy.html names it, retention ≤90 days raw,
aggregate weekly. Report real counts only; zero is a valid number.
Wiring: 3 lines in main3d.js (see module header) at merge time.

## 3. SEO / PWA state
index.html: canonical staging.8ballx.site, OG/Twitter with
hero-london-table.webp (1536×1024), JSON-LD VideoGame, honest
demo description. robots.txt disallows /admin,/api + sitemap
(3 public URLs). Manifest: name/short_name 8BALLX, standalone,
192/512/maskable-512 + apple-touch 180 verified on disk, SW
never caches pages/API/money. Gaps: no manifest screenshots
(needs real device captures — graphics lane), no dedicated
1200×630 OG card (hero reused; graphics lane to supply),
production-domain canonical flip if/when domain changes.

## 4. Graphics/assets A–Z inventory (needs; graphics lane owns
`launch-2026-12-26/graphics/`, this lane writes nothing there)
Have: 46 design assets (16 venue cards, hero, splash P/L, VS,
table states ×8, 5 avatars, 7 feature icons, spin wheel ×2,
cue sheets ×2, lounge bg, robot), favicon.svg, PWA icons
192/512/maskable/apple-180, sounds ×3 + credits.
Need for launch: OG card 1200×630 (demo-honest, no earnings
claims), Twitter card variant, PWA screenshots (phone portrait
+ wide, real UI), store/listing icon 1024, FB/IG profile +
cover, launch post set (announce/how-to-play/practice/demo-
honesty), short gameplay clip/GIF from real build, press one-
pager PDF, email header, support/FAQ illustrations optional.
Rules: real screenshots only, no fake player counts/balances/
winnings, MODEL bot labelled in any practice shot, 18+ mark
on money-adjacent creative, demo/money-off line until rails on.
