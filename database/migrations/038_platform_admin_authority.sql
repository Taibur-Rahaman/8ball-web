-- 038: PLATFORM_ADMIN authority.
--
-- The admin panel (server/routes/admin.routes.js) is read-mostly:
-- players, live matches, ledger, deposits, withdrawals, fees. It
-- is gated by an explicit, revocable grant in user_authorities,
-- the same table 015 introduced, so "who could see the money" is
-- answerable from the database after the fact.
--
-- PLATFORM_ADMIN is deliberately NOT added to GRANTABLE in
-- OperatorAuthorityService.js (several suites pin that list at
-- one entry). It is granted only by scripts/grant-admin.mjs,
-- which runs with database credentials, never from an HTTP route.

ALTER TABLE user_authorities
    DROP CONSTRAINT IF EXISTS user_authorities_authority_check;

ALTER TABLE user_authorities
    ADD CONSTRAINT user_authorities_authority_check
    CHECK (authority IN (
        'RECONCILIATION_OPERATOR',
        'WITHDRAWAL_REVIEW_OPERATOR',
        'PLATFORM_ADMIN'
    ));
