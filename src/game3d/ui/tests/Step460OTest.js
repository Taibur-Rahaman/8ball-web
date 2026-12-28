// Step460O cycle28 batch O: invite attribution visible
// both sides, auto-friend label, admin reward window UI,
// skin/avatar/frame reward copy, latest-link capture.
// Run: node src/game3d/ui/tests/Step460OTest.js
import fs from "node:fs";
import AffiliateView, { inviteRewardText }
    from "../AffiliateView.js";
import ProtoAdminView from "../ProtoAdminView.js";
import {
    captureRefFromSearch, storedRef, clearStoredRef
} from "../../../network/affiliateRef.js";
import { makeDocument, allText } from
    "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => {
    c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}` +
        (c || !d ? "" : `  -> ${d}`));
};
const read = (r) => fs.readFileSync(
    new URL(r, import.meta.url), "utf8");

console.log("\nSTEP460O INVITE UI\n");

// A. reward text honest per type
check("A1 BONUS text demo non-withdrawable",
    inviteRewardText({ type: "BONUS", amount: 2000000 })
        .includes("demo bonus (non-withdrawable)"));
check("A2 COINS/SKIN/AVATAR/FRAME text",
    inviteRewardText({ type: "COINS", amount: 500 })
        .includes("500 Coins") &&
    inviteRewardText({ type: "SKIN", itemName: "Midnight" })
        === "Midnight cue skin" &&
    inviteRewardText({ type: "AVATAR",
        itemName: "Phoenix" }) === "Phoenix avatar" &&
    inviteRewardText({ type: "FRAME",
        itemName: "Gold frame" }) === "Gold frame");

// B. AffiliateView active offer + invitedBy + myReward
{
    const stats = {
        ok: true, code: "ABCD2345",
        invitePath: "/?ref=ABCD2345",
        invitesJoined: 1, activeReferred: 0,
        totalsByKind: {},
        referred: [{ name: "Inv***Two",
            joinedAt: "2026-12-29T00:00:00Z",
            hasPlayed: false, rewardGranted: true }],
        invitedBy: { name: "InviterOne",
            code: "WXYZ6789" },
        myReward: { type: "SKIN", itemId: "midnight",
            itemName: "Midnight" },
        rewardOffer: {
            enabled: true, active: true, type: "FRAME",
            itemId: "frame-gold", itemName: "Gold frame",
            recipient: "BOTH", seasonId: "2026-12",
            startsAt: "2026-12-01T00:00:00.000Z",
            endsAt: "2027-01-01T00:00:00.000Z"
        }
    };
    const view = new AffiliateView({
        affiliateClient: { getStats: async () => stats },
        document: makeDocument(),
        origin: "https://example.test",
        onBack: () => {}
    });
    await view.load();
    const text = allText(view.element);
    check("B1 invited-by + auto-friend visible",
        text.includes("You joined with InviterOne's " +
            "invite code") &&
        text.includes("friends list"));
    check("B2 my reward received visible",
        text.includes("Invite reward received: " +
            "Midnight cue skin"));
    check("B3 live offer with season/window/demo honesty",
        text.includes("Invite reward live") &&
        text.includes("season 2026-12") &&
        text.includes("Gold frame") &&
        text.includes("never withdrawable"));
    check("B4 referred row reward sent tag",
        text.includes("Reward sent"));
    check("B5 invite link carries code",
        text.includes("https://example.test/?ref=ABCD2345"));
}

// C. AffiliateView no offer = honest not-live copy
{
    const view = new AffiliateView({
        affiliateClient: { getStats: async () => ({
            ok: true, code: "ABCD2345",
            invitePath: "/?ref=ABCD2345",
            invitesJoined: 0, activeReferred: 0,
            totalsByKind: {}, referred: [],
            invitedBy: null, myReward: null,
            rewardOffer: { enabled: false, active: false }
        }) },
        document: makeDocument(),
        origin: "https://example.test"
    });
    await view.load();
    const text = allText(view.element);
    check("C1 disabled offer says not live, nothing earned",
        text.includes("Invite rewards are not live yet") &&
        text.includes("nothing is earned from invites"));
}

// D. latest invite link wins before signup
{
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, v),
        removeItem: (k) => store.delete(k)
    };
    check("D1 first link stored",
        captureRefFromSearch("?ref=aaaa2222") === "AAAA2222");
    check("D2 newer link overwrites stale stored code",
        captureRefFromSearch("?ref=bbbb3333") === "BBBB3333" &&
        storedRef() === "BBBB3333");
    check("D3 no ref in link keeps stored code",
        captureRefFromSearch("?other=1") === "BBBB3333");
    clearStoredRef();
    delete globalThis.localStorage;
}

// E. admin card renders config + save payload shape
{
    const saved = [];
    const view = new ProtoAdminView({
        document: makeDocument(),
        onBack: () => {},
        adminClient: {
            getConfig: async () => ({ ok: true, config: {
                platformFeeBps: 1000,
                aiWinTargetBands: null } }),
            getOverview: async () => ({ ok: false }),
            getAudit: async () => ({ ok: true, audit: [] }),
            getInviteReward: async () => ({
                ok: true,
                config: {
                    enabled: true, type: "SKIN",
                    amount: null, itemId: "midnight",
                    recipient: "BOTH", seasonId: "2026-12",
                    startsAt: "2026-12-01T00:00:00.000Z",
                    endsAt: "2027-01-01T00:00:00.000Z"
                },
                offer: { active: true },
                audit: [{ key: "invite_reward_config" }],
                grants: [{ recipientName: "InviteeTwo",
                    type: "SKIN", itemName: "Midnight",
                    status: "GRANTED",
                    createdAt: "2026-12-29" }]
            }),
            putInviteReward: async (config) => {
                saved.push(config);
                return { ok: true, config,
                    offer: { active: true } };
            },
            putConfig: async () => ({ ok: true })
        }
    });
    await view.load();
    const text = allText(view.element);
    check("E1 admin invite card live + grants/audit counts",
        text.includes("Invite reward") &&
        text.includes("LIVE in its window") &&
        text.includes("1 recent grant(s)") &&
        text.includes("InviteeTwo"));
    check("E2 save button present",
        Boolean(view.inviteSaveButton));
    await view._saveInviteReward({
        enabled: true, type: "FRAME", amount: null,
        itemId: "frame-gold", recipient: "INVITEE",
        seasonId: "2026-12",
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z"
    });
    check("E3 admin save sends type+item+window",
        saved.length === 1 &&
        saved[0].type === "FRAME" &&
        saved[0].itemId === "frame-gold" &&
        saved[0].endsAt.startsWith("2027-01-01"));
}

// F. source pins: login hint/offer, friends INVITE tag,
//    public offer endpoint client, migration 085 shape
{
    const login = read("../LoginView.js");
    const friends = read("../FriendsView.js");
    const client = read("../../../network/AffiliateClient.js");
    const migration = read(
        "../../../../database/migrations/" +
        "085_invite_reward.sql");
    check("F1 login invite hint + live offer load",
        login.includes("adds your inviter") &&
        login.includes("_loadInviteOffer") &&
        login.includes("Invite reward: "));
    check("F2 friends list INVITE label",
        friends.includes("fromInvite") &&
        friends.includes("INVITE"));
    check("F3 public offer client endpoint",
        client.includes("/affiliate/invite-reward"));
    check("F4 migration 085 sources + grants + no INSERT seed",
        migration.includes("'INVITE'") &&
        migration.includes("invite_reward_grants") &&
        migration.includes("invite_reward_config") &&
        !/^\s*INSERT INTO/m.test(migration));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
