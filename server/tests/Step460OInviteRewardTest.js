// ============================================================
// STEP460O INVITE REWARD + AUTO-FRIEND (cycle28 batch O)
// ============================================================
//
// In-memory DB stub (no Postgres in this harness): the SQL
// shapes the services issue are routed to plain tables, so
// attribution, auto-friend, the admin season window, every
// reward type, anti-abuse and audit are exercised
// end-to-end at the service layer. Real-Postgres proof of
// migration 085 remains owed at merge/deploy.
//
// Run: node server/tests/Step460OInviteRewardTest.js

import "./support/severApplicationDatabase.js";
import "./support/injectRejectingDatabase.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => {
    c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}` +
        (c || !d ? "" : `  -> ${d}`));
};
const section = (t) => console.log(`\n  -- ${t} --`);

const {
    default: InviteRewardService,
    validateInviteRewardConfig,
    inviteRewardActive,
    publicInviteOffer
} = await import("../services/InviteRewardService.js");
const { default: AffiliateService } =
    await import("../services/AffiliateService.js");
const { default: CueSkinService } =
    await import("../services/CueSkinService.js");
const { default: FriendshipService } =
    await import("../services/FriendshipService.js");

const INVITER = "11111111-1111-4111-8111-111111111111";
const INVITEE = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";
const ADMIN = "44444444-4444-4444-8444-444444444444";
const NAMES = {
    [INVITER]: "InviterOne",
    [INVITEE]: "InviteeTwo",
    [THIRD]: "ThirdThree",
    [ADMIN]: "AdminFour"
};

function makeDb() {
    const t = {
        codes: [{ user_id: INVITER, code: "ABCD2345" }],
        referrals: [],
        events: [],
        flags: [],
        friendships: [],
        dismissals: [],
        settings: new Map(),
        audit: [],
        grants: [],
        cueGrants: [],
        purchases: [],
        avatars: [],
        frames: [],
        users: Object.entries(NAMES).map(([id, username]) =>
            ({ id, username, cue_skin: null, facebook_id: null }))
    };
    let seq = 0;
    const db = {
        t,
        async connect() {
            return {
                query: (q, p) => db.query(q, p),
                release() {}
            };
        },
        async query(sql, params = []) {
            const q = String(sql).replace(/\s+/g, " ");
            const rows = (r) => ({ rows: r });
            if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/.test(q)) {
                return rows([]);
            }
            if (q.includes("to_regclass")) {
                return rows([{ t: "exists" }]);
            }
            if (q.includes("FROM affiliate_codes WHERE code")) {
                return rows(t.codes.filter(
                    (c) => c.code === params[0]));
            }
            if (q.includes("FROM affiliate_codes WHERE user_id")) {
                return rows(t.codes.filter(
                    (c) => c.user_id === params[0])
                    .map((c) => ({ code: c.code })));
            }
            if (q.includes("INSERT INTO affiliate_codes")) {
                if (t.codes.some((c) =>
                        c.user_id === params[0] ||
                        c.code === params[1])) return rows([]);
                t.codes.push({ user_id: params[0],
                    code: params[1] });
                return rows([{ code: params[1] }]);
            }
            if (q.includes("INSERT INTO affiliate_cluster_flags")) {
                const flag = q.includes("self_referral_attempt")
                    ? "self_referral_attempt" : params[2];
                if (!t.flags.some((f) =>
                        f.referred === params[0] &&
                        f.flag === flag)) {
                    t.flags.push({ referred: params[0],
                        referrer: params[1], flag });
                }
                return rows([]);
            }
            if (q.includes("INSERT INTO referrals")) {
                if (t.referrals.some((r) =>
                        r.referred === params[0])) return rows([]);
                t.referrals.push({
                    referred: params[0], referrer: params[1],
                    code: params[2], source: params[3],
                    ipHash: params[4], deviceHash: params[5],
                    at: new Date().toISOString()
                });
                return rows([{ referred_user_id: params[0] }]);
            }
            if (q.includes("INSERT INTO affiliate_events")) {
                const dup = t.events.some((e) =>
                    e.referred === params[1] &&
                    e.kind === params[2] &&
                    (params[4] === null ||
                     e.ref === params[4]));
                if (dup) return rows([]);
                t.events.push({ referrer: params[0],
                    referred: params[1], kind: params[2],
                    amount: params[3], ref: params[4] });
                return rows([{ id: ++seq }]);
            }
            if (q.includes("FROM referrals") &&
                    q.includes("signup_ip_hash")) {
                const hit = t.referrals.some((r) =>
                    r.ipHash === params[0] &&
                    r.referred !== params[1]);
                return rows(hit ? [{ "?column?": 1 }] : []);
            }
            if (q.includes("FROM referrals") &&
                    q.includes("signup_device_hash")) {
                const hit = t.referrals.some((r) =>
                    r.deviceHash === params[0] &&
                    r.referred !== params[1]);
                return rows(hit ? [{ "?column?": 1 }] : []);
            }
            if (q.includes("FROM friendship_dismissals")) {
                return rows(t.dismissals.filter((d) =>
                    (d.user === params[0] &&
                     d.other === params[1]) ||
                    (d.user === params[1] &&
                     d.other === params[0])));
            }
            if (q.includes("UPDATE friendships")) {
                const f = t.friendships.find((x) =>
                    x.status === "PENDING" &&
                    ((x.requester === params[0] &&
                      x.addressee === params[1]) ||
                     (x.requester === params[1] &&
                      x.addressee === params[0])));
                if (!f) return rows([]);
                f.status = "ACCEPTED"; f.source = "INVITE";
                return rows([{ id: f.id }]);
            }
            if (q.includes("SELECT 1 FROM friendships")) {
                return rows(t.friendships.filter((x) =>
                    (x.requester === params[0] &&
                     x.addressee === params[1]) ||
                    (x.requester === params[1] &&
                     x.addressee === params[0])));
            }
            if (q.includes("COUNT(*)::int AS n FROM friendships")) {
                return rows([{ n: t.friendships.filter((x) =>
                    x.status === "ACCEPTED" &&
                    (x.requester === params[0] ||
                     x.addressee === params[0])).length }]);
            }
            if (q.includes("INSERT INTO friendships")) {
                if (t.friendships.some((x) =>
                        (x.requester === params[0] &&
                         x.addressee === params[1]) ||
                        (x.requester === params[1] &&
                         x.addressee === params[0]))) {
                    return rows([]);
                }
                const f = { id: ++seq, requester: params[0],
                    addressee: params[1], status: "ACCEPTED",
                    source: "INVITE" };
                t.friendships.push(f);
                return rows([{ id: f.id }]);
            }
            if (q.includes("FROM friendships f")) {
                const me = params[0];
                return rows(t.friendships
                    .filter((x) => x.requester === me ||
                        x.addressee === me)
                    .map((x) => {
                        const other = x.requester === me
                            ? x.addressee : x.requester;
                        const u = t.users.find(
                            (y) => y.id === other);
                        return {
                            status: x.status,
                            requester_id: x.requester,
                            since: new Date().toISOString(),
                            accepted_at: new Date().toISOString(),
                            source: x.source,
                            id: other, public_uid: "ABC12345",
                            username: u.username, avatar: null,
                            level: 1, exp: 0, rating: 1000,
                            wins: 0, losses: 0,
                            matches_played: 0, current_streak: 0,
                            best_streak: 0, total_winnings: 0,
                            highest_stake: 0,
                            created_at: new Date().toISOString(),
                            featured_badge: null
                        };
                    }));
            }
            if (q.includes("facebook_id IS NOT NULL")) {
                return rows([{ linked: false }]);
            }
            if (q.includes("FROM platform_settings WHERE")) {
                return rows(t.settings.has(params[0])
                    ? [{ value: t.settings.get(params[0]) }]
                    : []);
            }
            if (q.includes("INSERT INTO platform_settings_audit")) {
                t.audit.push({ key: params[0],
                    old: JSON.parse(params[1]),
                    next: JSON.parse(params[2]),
                    by: params[3] });
                return rows([]);
            }
            if (q.includes("INSERT INTO platform_settings")) {
                t.settings.set(params[0],
                    JSON.parse(params[1]));
                return rows([]);
            }
            if (q.includes("FROM platform_settings_audit")) {
                return rows(t.audit.slice().reverse().map(
                    (a) => ({ old_value: a.old,
                        new_value: a.next, changed_by: a.by,
                        created_at: new Date().toISOString() })));
            }
            if (q.includes("INSERT INTO invite_reward_grants")) {
                if (t.grants.some((g) =>
                        g.referred === params[0] &&
                        g.role === params[3])) return rows([]);
                const g = { id: ++seq, referred: params[0],
                    referrer: params[1], recipient: params[2],
                    role: params[3], type: params[4],
                    amount: params[5], itemId: params[6],
                    seasonId: params[7], status: "GRANTED",
                    at: new Date().toISOString() };
                t.grants.push(g);
                return rows([{ id: g.id }]);
            }
            if (q.includes("DELETE FROM invite_reward_grants")) {
                t.grants = t.grants.filter(
                    (g) => g.id !== params[0]);
                return rows([]);
            }
            if (q.includes("UPDATE invite_reward_grants")) {
                const g = t.grants.find(
                    (x) => x.id === params[0]);
                if (g) g.status = params[1];
                return rows([]);
            }
            if (q.includes("FROM invite_reward_grants g") &&
                    q.includes("recipient_name")) {
                return rows(t.grants.slice().reverse().map(
                    (g) => ({
                        recipient_role: g.role,
                        reward_type: g.type, amount: g.amount,
                        item_id: g.itemId,
                        season_id: g.seasonId,
                        status: g.status, created_at: g.at,
                        recipient_name: NAMES[g.recipient],
                        inviter_name: NAMES[g.referrer],
                        invitee_name: NAMES[g.referred]
                    })));
            }
            if (q.includes("FROM invite_reward_grants") &&
                    q.includes("recipient_user_id = $1")) {
                return rows(t.grants
                    .filter((g) => g.recipient === params[0])
                    .slice(-1).map((g) => ({
                        recipient_role: g.role,
                        reward_type: g.type, amount: g.amount,
                        item_id: g.itemId,
                        season_id: g.seasonId,
                        status: g.status, created_at: g.at
                    })));
            }
            if (q.includes("INSERT INTO cue_skin_grants")) {
                if (t.cueGrants.some((g) =>
                        g.user === params[0] &&
                        g.skin === params[1])) return rows([]);
                t.cueGrants.push({ user: params[0],
                    skin: params[1], source: "INVITE" });
                return rows([{ skin_id: params[1] }]);
            }
            if (q.includes("FROM cue_skin_grants")) {
                return rows(t.cueGrants
                    .filter((g) => g.user === params[0])
                    .map((g) => ({ skin_id: g.skin,
                        source: g.source })));
            }
            if (q.includes("INSERT INTO user_avatars")) {
                if (t.avatars.some((a) =>
                        a.user === params[0] &&
                        a.avatar === params[1])) return rows([]);
                t.avatars.push({ user: params[0],
                    avatar: params[1], source: "INVITE",
                    season: params[2] });
                return rows([{ avatar_id: params[1] }]);
            }
            if (q.includes("INSERT INTO user_season_frames")) {
                if (t.frames.some((f) =>
                        f.user === params[0] &&
                        f.season === params[1])) return rows([]);
                t.frames.push({ user: params[0],
                    season: params[1], frame: params[2] });
                return rows([{ frame_id: params[2] }]);
            }
            if (q.includes("FROM user_season_frames")) {
                return rows(t.frames
                    .filter((f) => f.user === params[0] &&
                        f.season === params[1])
                    .map((f) => ({ frame_id: f.frame })));
            }
            if (q.includes("FROM cue_skin_purchases")) {
                return rows(t.purchases
                    .filter((x) => x.user === params[0])
                    .map((x) => ({ skin_id: x.skin })));
            }
            if (q.includes("FROM temporary_skins")) {
                return rows([]);
            }
            if (q.includes("UPDATE users") &&
                    q.includes("cue_skin = $2")) {
                const u = t.users.find(
                    (x) => x.id === params[0]);
                const skin = params[1];
                const owned = params[2] === true ||
                    t.cueGrants.some((g) =>
                        g.user === params[0] &&
                        g.skin === skin &&
                        (params[3] === true ||
                         g.source === "INVITE")) ||
                    t.purchases.some((x) =>
                        x.user === params[0] &&
                        x.skin === skin);
                if (!u || !owned) return rows([]);
                u.cue_skin = skin;
                return rows([{ id: u.id }]);
            }
            if (q.includes("SELECT cue_skin FROM users")) {
                const u = t.users.find(
                    (x) => x.id === params[0]);
                return rows(u ? [{ cue_skin: u.cue_skin }] : []);
            }
            if (q.includes("COUNT(*)::int AS n FROM referrals")) {
                return rows([{ n: t.referrals.filter(
                    (r) => r.referrer === params[0]).length }]);
            }
            if (q.includes("COUNT(DISTINCT referred_user_id)")) {
                return rows([{ n: 0 }]);
            }
            if (q.includes("FROM affiliate_events") &&
                    q.includes("GROUP BY kind")) {
                return rows([]);
            }
            if (q.includes("FROM referrals r") &&
                    q.includes("r.referrer_user_id = $1")) {
                return rows(t.referrals
                    .filter((r) => r.referrer === params[0])
                    .map((r) => ({
                        username: NAMES[r.referred],
                        attributed_at: r.at, has_played: false,
                        reward_granted: t.grants.some(
                            (g) => g.referred === r.referred)
                    })));
            }
            if (q.includes("FROM referrals r") &&
                    q.includes("r.referred_user_id = $1")) {
                return rows(t.referrals
                    .filter((r) => r.referred === params[0])
                    .map((r) => ({
                        username: NAMES[r.referrer],
                        code: r.code, attributed_at: r.at
                    })));
            }
            throw new Error("fake db: unrouted SQL: " + q);
        }
    };
    return db;
}

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const windowCfg = (over = {}) => ({
    enabled: true, type: "BONUS", amount: 2_000_000,
    itemId: null, recipient: "INVITEE", seasonId: "2026-12",
    startsAt: "2026-12-01T00:00:00.000Z",
    endsAt: "2027-01-01T00:00:00.000Z", ...over
});

console.log("\nSTEP460O INVITE REWARD + AUTO-FRIEND\n");

section("A. config validation + window (pure)");
{
    check("A1 null/disabled = off, offer inactive",
        validateInviteRewardConfig(null).value.enabled === false &&
        publicInviteOffer(null, NOW).active === false);
    check("A2 valid BONUS window active inside, not at end",
        inviteRewardActive(windowCfg(), NOW) &&
        !inviteRewardActive(windowCfg(),
            Date.parse("2027-01-01T00:00:00.000Z")) &&
        !inviteRewardActive(windowCfg(),
            Date.parse("2026-11-30T23:59:59.000Z")));
    check("A3 expired window inactive",
        !inviteRewardActive(windowCfg({
            startsAt: "2026-01-01T00:00:00.000Z",
            endsAt: "2026-02-01T00:00:00.000Z" }), NOW));
    check("A4 caps + catalogue enforced",
        !validateInviteRewardConfig(windowCfg({
            amount: 5_000_001 })).ok &&
        !validateInviteRewardConfig(windowCfg({
            type: "COINS", amount: 100_001 })).ok &&
        !validateInviteRewardConfig(windowCfg({
            type: "SKIN", amount: null,
            itemId: "classic" })).ok &&
        !validateInviteRewardConfig(windowCfg({
            type: "SKIN", amount: null,
            itemId: "nope" })).ok &&
        !validateInviteRewardConfig(windowCfg({
            type: "AVATAR", amount: null,
            itemId: "eight" })).ok &&
        !validateInviteRewardConfig(windowCfg({
            type: "FRAME", amount: null,
            itemId: "frame-platinum" })).ok &&
        validateInviteRewardConfig(windowCfg({
            type: "FRAME", amount: null,
            itemId: "frame-gold" })).ok);
    check("A5 bad window/season/recipient refused",
        !validateInviteRewardConfig(windowCfg({
            endsAt: "2026-12-01T00:00:00.000Z" })).ok &&
        !validateInviteRewardConfig(windowCfg({
            seasonId: "Dec" })).ok &&
        !validateInviteRewardConfig(windowCfg({
            recipient: "EVERYONE" })).ok);
    check("A6 offer honest demo/non-withdrawable",
        publicInviteOffer(windowCfg(), NOW).demo === true &&
        publicInviteOffer(windowCfg(), NOW)
            .withdrawable === false);
}

section("B. attribution + auto-friend + stats both sides");
const db = makeDb();
{
    const r = await AffiliateService.attributeReferral(db, {
        referredUserId: INVITEE, code: "abcd-2345",
        source: "link", ipAddress: "1.2.3.4",
        deviceId: "dev-1"
    });
    check("B1 code in link attributed to inviter",
        r.attributed && r.referrerUserId === INVITER);
    check("B2 auto-friend added ACCEPTED/INVITE",
        r.friendAdded === true &&
        db.t.friendships.length === 1 &&
        db.t.friendships[0].status === "ACCEPTED" &&
        db.t.friendships[0].source === "INVITE");
    const again = await AffiliateService.attributeReferral(db, {
        referredUserId: INVITEE, code: "ABCD2345",
        source: "manual"
    });
    check("B3 duplicate attribution no-op, one friendship",
        !again.attributed &&
        again.reason === "ALREADY_ATTRIBUTED" &&
        db.t.friendships.length === 1);
    const self = await AffiliateService.attributeReferral(db, {
        referredUserId: INVITER, code: "ABCD2345"
    });
    check("B4 self-invite refused + flagged",
        !self.attributed && self.reason === "SELF_REFERRAL" &&
        db.t.flags.some((f) =>
            f.flag === "self_referral_attempt"));
    const unknown = await AffiliateService.attributeReferral(db, {
        referredUserId: THIRD, code: "ZZZZ9999"
    });
    check("B5 unknown code attributes nothing",
        !unknown.attributed &&
        unknown.reason === "UNKNOWN_CODE");
    const inviterList = await FriendshipService.list(
        db, INVITER);
    const inviteeList = await FriendshipService.list(
        db, INVITEE);
    check("B6 both friend lists show the other, INVITE tag",
        inviterList.friends[0].username === "InviteeTwo" &&
        inviterList.friends[0].fromInvite === true &&
        inviteeList.friends[0].username === "InviterOne" &&
        inviteeList.friends[0].fromInvite === true);
    const stats = await AffiliateService.getAffiliateStats(
        db, INVITEE);
    check("B7 invitee stats show invitedBy + offer field",
        stats.invitedBy.name === "InviterOne" &&
        stats.invitedBy.code === "ABCD2345" &&
        stats.rewardOffer.enabled === false &&
        stats.myReward === null);
    const inviterStats =
        await AffiliateService.getAffiliateStats(db, INVITER);
    check("B8 inviter stats show joined friend",
        inviterStats.invitesJoined === 1 &&
        inviterStats.referred.length === 1 &&
        inviterStats.referred[0].rewardGranted === false,
        JSON.stringify(inviterStats));
}

section("C. admin config set + audit, reward grant in window");
const bonusCalls = [];
const fakeBonus = {
    grantBonus: async (args) => {
        bonusCalls.push(args);
        return { duplicate: false };
    }
};
const coinCalls = [];
const fakeCoins = {
    earn: async (d, userId, amount, source, ref) => {
        coinCalls.push({ userId, amount, source, ref });
        return { ok: true };
    }
};
{
    const set = await InviteRewardService.setConfig(
        db, windowCfg(), ADMIN);
    check("C1 admin set config changed + audited",
        set.ok && set.changed &&
        db.t.audit.length === 1 &&
        db.t.audit[0].by === ADMIN &&
        db.t.audit[0].next.type === "BONUS");
    const same = await InviteRewardService.setConfig(
        db, windowCfg(), ADMIN);
    check("C2 unchanged config writes no audit row",
        same.ok && !same.changed && db.t.audit.length === 1);
    const badSet = await InviteRewardService.setConfig(
        db, windowCfg({ amount: -1 }), ADMIN);
    check("C3 invalid config refused, config stands",
        !badSet.ok &&
        (await InviteRewardService.getConfig(db))
            .amount === 2_000_000);
    const grant = await InviteRewardService.grantForSignup(db, {
        referrerUserId: INVITER, referredUserId: INVITEE,
        now: NOW, bonusService: fakeBonus,
        coinsService: fakeCoins
    });
    check("C4 BONUS reward granted to invitee in window",
        grant.granted && bonusCalls.length === 1 &&
        bonusCalls[0].userId === INVITEE &&
        bonusCalls[0].amount === 2_000_000 &&
        bonusCalls[0].idempotencyKey ===
            `invite:${INVITEE}:INVITEE`);
    const dup = await InviteRewardService.grantForSignup(db, {
        referrerUserId: INVITER, referredUserId: INVITEE,
        now: NOW, bonusService: fakeBonus,
        coinsService: fakeCoins
    });
    check("C5 duplicate grant pays nothing twice",
        !dup.granted && dup.reason === "ALREADY_GRANTED" &&
        bonusCalls.length === 1 && db.t.grants.length === 1);
    const mine = await InviteRewardService.myReward(db, INVITEE);
    check("C6 invitee myReward visible, demo labelled",
        mine.type === "BONUS" && mine.amount === 2_000_000 &&
        mine.demo === true && mine.withdrawable === false);
    const stats = await AffiliateService.getAffiliateStats(
        db, INVITER);
    check("C7 inviter sees reward sent + live offer",
        stats.referred[0].rewardGranted === true &&
        stats.rewardOffer.active === true);
    const audit = await InviteRewardService.listAudit(db);
    const grants = await InviteRewardService.listGrants(db);
    check("C8 admin audit + grants list readable",
        audit.length === 1 && grants.length === 1 &&
        grants[0].recipientName === "InviteeTwo" &&
        grants[0].inviterName === "InviterOne");
}

section("D. expired/disabled/cluster/self grant nothing");
{
    const db2 = makeDb();
    await InviteRewardService.setConfig(db2, windowCfg({
        startsAt: "2026-01-01T00:00:00.000Z",
        endsAt: "2026-02-01T00:00:00.000Z",
        seasonId: "2026-01"
    }), ADMIN);
    const expired = await InviteRewardService.grantForSignup(
        db2, { referrerUserId: INVITER,
            referredUserId: INVITEE, now: NOW,
            bonusService: fakeBonus });
    check("D1 expired window: no reward",
        !expired.granted &&
        expired.reason === "OUTSIDE_WINDOW" &&
        db2.t.grants.length === 0);
    await InviteRewardService.setConfig(
        db2, { enabled: false }, ADMIN);
    const disabled = await InviteRewardService.grantForSignup(
        db2, { referrerUserId: INVITER,
            referredUserId: INVITEE, now: NOW,
            bonusService: fakeBonus });
    check("D2 disabled: no reward",
        !disabled.granted && disabled.reason === "DISABLED");
    await InviteRewardService.setConfig(
        db2, windowCfg(), ADMIN);
    const cluster = await InviteRewardService.grantForSignup(
        db2, { referrerUserId: INVITER,
            referredUserId: INVITEE, now: NOW,
            flags: ["same_device"],
            bonusService: fakeBonus });
    check("D3 same-device cluster: reward withheld",
        !cluster.granted &&
        cluster.reason === "CLUSTER_FLAG" &&
        db2.t.grants.length === 0);
    const sameIp = await InviteRewardService.grantForSignup(
        db2, { referrerUserId: INVITER,
            referredUserId: INVITEE, now: NOW,
            flags: ["same_ip"], bonusService: fakeBonus });
    check("D4 same-IP alone still rewards (shared wifi)",
        sameIp.granted === true);
    const self = await InviteRewardService.grantForSignup(
        db2, { referrerUserId: INVITER,
            referredUserId: INVITER, now: NOW,
            bonusService: fakeBonus });
    check("D5 self grant refused",
        !self.granted && self.reason === "SELF_REFERRAL");
}

section("E. COINS / SKIN / AVATAR / FRAME + BOTH recipient");
{
    const cases = [
        ["COINS", { type: "COINS", amount: 500 },
            (d) => coinCalls.some((c) =>
                c.amount === 500 && c.source === "INVITE")],
        ["SKIN", { type: "SKIN", amount: null,
            itemId: "midnight" },
            (d) => d.t.cueGrants.some((g) =>
                g.skin === "midnight" &&
                g.source === "INVITE")],
        ["AVATAR", { type: "AVATAR", amount: null,
            itemId: "box-phoenix" },
            (d) => d.t.avatars.some((a) =>
                a.avatar === "box-phoenix")],
        ["FRAME", { type: "FRAME", amount: null,
            itemId: "frame-gold" },
            (d) => d.t.frames.some((f) =>
                f.frame === "frame-gold" &&
                f.season === "2026-12")]
    ];
    for (const [name, over, verify] of cases) {
        const d = makeDb();
        await InviteRewardService.setConfig(
            d, windowCfg(over), ADMIN);
        const g = await InviteRewardService.grantForSignup(d, {
            referrerUserId: INVITER,
            referredUserId: INVITEE, now: NOW,
            bonusService: fakeBonus,
            coinsService: fakeCoins
        });
        check(`E-${name} granted + owned row written`,
            g.granted && verify(d), JSON.stringify(g));
    }
    const d = makeDb();
    await InviteRewardService.setConfig(
        d, windowCfg({ recipient: "BOTH" }), ADMIN);
    const both = await InviteRewardService.grantForSignup(d, {
        referrerUserId: INVITER, referredUserId: INVITEE,
        now: NOW, bonusService: fakeBonus });
    check("E-BOTH inviter + invitee each granted once",
        both.granted && both.rewards.length === 2 &&
        d.t.grants.length === 2);
    // Skin owned/usable in Yours (CueSkinService list+equip)
    const d2 = makeDb();
    await InviteRewardService.setConfig(d2, windowCfg({
        type: "SKIN", amount: null, itemId: "neon" }), ADMIN);
    await InviteRewardService.grantForSignup(d2, {
        referrerUserId: INVITER, referredUserId: INVITEE,
        now: NOW });
    const list = await CueSkinService.list(d2, INVITEE);
    const neon = list.skins.find((s) => s.id === "neon");
    const equip = await CueSkinService.equip(
        d2, INVITEE, "neon");
    check("E-SKIN-YOURS owned in list + equippable",
        neon.owned === true && equip.ok === true &&
        equip.equipped === "neon");
    // D8 stands: a STREAK grant for a for-sale cue is not owned
    d2.t.cueGrants.push({ user: THIRD, skin: "neon",
        source: "STREAK" });
    const list3 = await CueSkinService.list(d2, THIRD);
    check("E-D8 STREAK grant still does not unlock for-sale",
        list3.skins.find((s) => s.id === "neon")
            .owned === false);
    // Frame already owned that season -> ALREADY_OWNED;
    // different frame that season -> no false grant row.
    const d3 = makeDb();
    d3.t.frames.push({ user: INVITEE, season: "2026-12",
        frame: "frame-silver" });
    await InviteRewardService.setConfig(d3, windowCfg({
        type: "FRAME", amount: null,
        itemId: "frame-gold" }), ADMIN);
    const taken = await InviteRewardService.grantForSignup(d3, {
        referrerUserId: INVITER, referredUserId: INVITEE,
        now: NOW });
    check("E-FRAME season slot taken: no false grant",
        !taken.granted && d3.t.grants.length === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
