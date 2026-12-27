# Legal beta fills — Step445C (internal note, not user-facing)

Step445C replaced every user-facing `[Sir/legal fill: ...]` bracket in
`public/terms.html`, `public/privacy.html` and the in-app mirror
(`TERMS_SECTIONS` / `PRIVACY_SECTIONS` in
`src/game3d/ui/RemainingScreens.js`) with honest beta wording:

- beta/staging demo only; deposits OFF, payouts OFF; no real-money
  play offered in any country/region while money is off;
- demo balances/coins/credits/prizes have no cash value and cannot be
  withdrawn, exchanged or transferred for money;
- 18+ (or higher where local law requires), self-declared 18+ tick;
- contact via in-app **Message support** only. No support/privacy
  mailbox or postal address is published for the beta, and the old
  interim personal staging email was removed from user-facing copy
  (terms, privacy, account-delete card) rather than kept as a
  published contact;
- no payment/KYC documents collected for demo play; no payment or
  identity-check provider receives data while money is off;
- first-party launch-event hooks send nothing unless an analytics
  endpoint is configured; no third-party analytics/ad tracker in beta;
- real-money play, if it ever opens, needs updated terms/privacy
  published in the app and accepted before any deposit.

Nothing was invented: no legal entity, registration number, address,
mailbox, jurisdiction, governing law, licence, provider or country
list appears in the user-facing text. `server/config/legal.js` is
unchanged and still fails closed (`launchReady: false`, blockers
named) until Sir/legal fills the env values. Money stays OFF; this
note does not authorise turning it on. The beta text is plain-language
product copy, not legal advice, and needs Sir/legal review before any
public launch beyond beta or any money-on step.

## Remaining Sir/legal fills (before real-money play can open)

Terms:
- [ ] Legal entity name, registration number, registered address
- [ ] Jurisdiction, governing law, courts/arbitration, licence ref
- [ ] Effective date; notice period for material changes
- [ ] Support email + postal address (real, monitored mailbox)
- [ ] Allowed / blocked countries-regions; minimum age per market
- [ ] Platform fee percent confirmation (app shows server-configured
      fee, 10% by default) and prize/fee disclosure wording
- [ ] Payment provider(s), asset/network, deposit/withdrawal limits,
      network/provider fees, minimums, processing times
- [ ] Refund policy: unused deposits, mistaken payments, chargebacks,
      time limits; error-credit reversal wording
- [ ] KYC/AML provider, documents accepted, thresholds, retention,
      source-of-funds and suspicious-activity reporting wording
- [ ] Suspension/closure + appeal process; sanctions ladder and
      evidence/appeal process for fair-play breaches
- [ ] Self-exclusion durations, marketing suppression, reinstatement
      rules; responsible-play help links per market
- [ ] Liability limits, non-excludable consumer rights, dispute
      process (beta "as-is" wording needs legal sign-off)

Privacy:
- [ ] Data controller legal entity + registered address; privacy
      email / data protection officer
- [ ] Legal bases per purpose, per market
- [ ] Hosting provider + region; countries where data is processed
      and transfer safeguards
- [ ] Payment/KYC data collected and provider (once money opens)
- [ ] Retention periods: ledger/tax/AML records, support reports,
      chat, match records, server logs, backups
- [ ] Data-subject rights per market + response time commitment
- [ ] Cookie/local-storage list; analytics collector naming before
      any endpoint is configured (privacy must name it first)
- [ ] Effective date

Until every box above is filled and approved, the honest user-facing
position stays exactly what Step445C published: beta demo, money OFF,
no cash value, 18+, Message support in the app.
