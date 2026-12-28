// ============================================================
// HOME SHELL MAP (Wave 24-B, 2026-12-17)
// ============================================================
//
// Sir's decision: the 15-item nav rail is REMOVED. Home is
// Miniclip-style - about six icons around big mode buttons -
// and everything else lives in a drawer, a tab, or a section
// of a page it belongs to. NOTHING is lost: REACHABILITY below
// is the old -> new map for every option that existed, and the
// Wave24B test walks it so a future edit cannot quietly drop
// a destination.
//
// This file is data only. It navigates nowhere and holds no
// money logic: ids go to the same onNavigate handler the old
// rail used, which cannot carry a stake.

/** The ~6 icons on the home screen (Miniclip's top row). */
export const HOME_ICON_ITEMS = Object.freeze([
    Object.freeze({ id: "clubs", label: "CLUBS" }),
    Object.freeze({ id: "cues", label: "CUES" }),
    Object.freeze({ id: "rewards", label: "FREE REWARDS" }),
    Object.freeze({ id: "leaderboard", label: "LEAGUE" }),
    Object.freeze({ id: "shop", label: "SHOP" }),
    Object.freeze({ id: "friends", label: "FRIENDS" })
]);

/**
 * Every destination, in the drawer. The first fifteen are the
 * old rail verbatim (play..settings); cues/rewards/shop were
 * hidden inside Profile/Wallet and are first-class now.
 */
export const DRAWER_ITEMS = Object.freeze([
    Object.freeze({ id: "play", label: "PLAY 1v1", group: "Play" }),
    Object.freeze({ id: "special", label: "PLAY SPECIAL", group: "Play" }),
    Object.freeze({ id: "tournament", label: "TOURNAMENT", group: "Play" }),
    Object.freeze({ id: "challenges", label: "CHALLENGES", group: "Play" }),
    Object.freeze({ id: "friends", label: "PLAY WITH FRIENDS", group: "Play" }),
    Object.freeze({ id: "coach", label: "COACH & DRILLS", group: "Play" }),
    Object.freeze({ id: "clubs", label: "CLUBS", group: "Social" }),
    Object.freeze({ id: "chat", label: "GLOBAL CHAT", group: "Social" }),
    Object.freeze({ id: "leaderboard", label: "WEEKLY LEAGUE", group: "Social" }),
    Object.freeze({ id: "seasons", label: "SEASON PASS", group: "Social" }),
    Object.freeze({ id: "profile", label: "PROFILE", group: "You" }),
    Object.freeze({ id: "replays", label: "MY MATCHES / REPLAYS", group: "You" }),
    Object.freeze({ id: "notifications", label: "MAIL / NOTIFICATIONS", group: "You" }),
    Object.freeze({ id: "affiliate", label: "INVITE FRIENDS", group: "You" }),
    Object.freeze({ id: "player-passport", label: "PLAYER PASSPORT", group: "You" }),
    Object.freeze({ id: "founding-table", label: "OWN YOUR TABLE", group: "You" }),
    Object.freeze({ id: "wallet", label: "WALLET", group: "Money" }),
    Object.freeze({ id: "shop", label: "SHOP", group: "Money" }),
    Object.freeze({ id: "cues", label: "CUES", group: "Money" }),
    Object.freeze({ id: "rewards", label: "FREE REWARDS", group: "Money" }),
    Object.freeze({ id: "settings", label: "SETTINGS", group: "You" })
]);

/** PLAY SPECIAL: tournament + challenges merge direction. */
export const PLAY_SPECIAL_ITEMS = Object.freeze([
    Object.freeze({ id: "tournament", label: "TOURNAMENTS",
        sub: "Brackets and knockout events" }),
    Object.freeze({ id: "challenges", label: "CHALLENGES",
        sub: "Duels, brackets and king-of-the-table" }),
    Object.freeze({ id: "friends", label: "PLAY WITH FRIENDS",
        sub: "Direct challenge or gift a friend" }),
    Object.freeze({ id: "coach", label: "PRACTICE, COACH & DRILLS",
        sub: "Learn the table, free" })
]);

/**
 * Old -> new reachability. Every pre-Wave-24 option, where it
 * lived, and where it lives now. `via` names the home surface
 * a player taps; the drawer carries all of them as backstop.
 */
export const REACHABILITY = Object.freeze([
    ["PLAY (rail)", "Big PLAY 1v1 button (home centre) + drawer"],
    ["LEADERBOARD (rail)", "LEAGUE home icon (weekly league first) + drawer"],
    ["PROFILE (rail)", "Avatar/level chip (HUD, top-left, every screen) + drawer"],
    ["WALLET (rail)", "USDT chip (HUD) + SHOP + drawer"],
    ["TOURNAMENT (rail)", "PLAY SPECIAL + drawer"],
    ["FRIENDS (rail)", "FRIENDS home icon, friends strip, PLAY SPECIAL (direct challenge/gift) + drawer"],
    ["GLOBAL CHAT (rail)", "Chat-bar mount point on home (Agent A drawer) + drawer until it lands"],
    ["CHALLENGES (rail)", "PLAY SPECIAL (merged with tournament) + drawer"],
    ["SEASONS (rail)", "Season-pass progress bar on home + drawer"],
    ["CLUBS (rail)", "CLUBS home icon -> chat-first club hub + drawer"],
    ["REPLAYS (rail)", "Drawer (MY MATCHES / REPLAYS); profile keeps match history"],
    ["COACH (rail)", "PLAY SPECIAL (Practice, Coach & Drills) + drawer"],
    ["NOTIFICATIONS (rail)", "Mail icon + unread badge (HUD, every screen) + drawer"],
    ["INVITE (rail)", "Drawer (INVITE FRIENDS) + friends strip ADD"],
    ["SETTINGS (rail)", "Gear icon (HUD, every screen) + drawer"],
    ["CueShop (hidden in Profile)", "CUES home icon -> profile Cues section + SHOP + drawer"],
    ["RewardsView (hidden in Profile)", "FREE REWARDS home icon -> profile Rewards section + SHOP + drawer"],
    ["Deposit (lobby header)", "SHOP icon (DEPOSIT SOON while rail is OFF) + USDT chip + wallet"],
    ["Practice vs the computer (lobby card)", "Home practice card + PLAY SPECIAL"],
    ["Practice online queue (lobby)", "Home practice card (unchanged)"],
    ["PLAY AGAIN (lobby)", "Home (unchanged)"],
    ["WATCH LIVE strip (lobby)", "Home live strip (unchanged)"],
    ["Fair Play link (lobby)", "Home rules row (unchanged)"],
    ["Friends strip (lobby)", "Home (unchanged) + FRIENDS icon"],
    ["Streak chip (lobby hero)", "Home hero (unchanged)"],
    ["Logout (Profile)", "Avatar chip -> Profile -> LOG OUT (unchanged)"],
    ["Admin (/admin/)", "Unchanged - never in player UI"],
    ["Wave 25 dock/right/league", "Chat bar, Friends, COLLECT, Mail/League/Cues/Clubs, Invite in dock; season/event/promo/timed right; weekly league left - all via poolhome:action map (HomeView.js)"]
].map(([from, to]) => Object.freeze({ from, to })));

/** Drawer groups in display order. */
export const DRAWER_GROUPS = Object.freeze(
    ["Play", "Social", "You", "Money"]);

/**
 * Wave 26 prototype menu drawer (A9) items, in prototype
 * order, mapped to real navigation ids. The prototype's
 * Admin panel + screen Index entries are NOT player UI and
 * are deliberately absent; Practice opens the practice
 * popup and Venues opens play-setup (handled by LobbyView
 * via the proto: ids).
 */
export const PROTO_MENU_ITEMS = Object.freeze([
    Object.freeze({ icon: "ball8", label: "Venues",
        id: "proto:play-setup" }),
    Object.freeze({ icon: "cueball", label: "Practice",
        id: "proto:practice" }),
    Object.freeze({ icon: "trophy", label: "Knockouts",
        id: "tournament" }),
    Object.freeze({ icon: "target", label: "Challenges",
        id: "challenges" }),
    Object.freeze({ icon: "podium", label: "Leaderboard",
        id: "leaderboard" }),
    Object.freeze({ icon: "crest", label: "Seasons",
        id: "seasons" }),
    Object.freeze({ icon: "shield", label: "Clubs",
        id: "clubs" }),
    Object.freeze({ icon: "friends", label: "Friends",
        id: "friends" }),
    Object.freeze({ icon: "chat", label: "Chat", id: "chat" }),
    Object.freeze({ icon: "cue", label: "Shop", id: "shop" }),
    Object.freeze({ icon: "coin", label: "Wallet",
        id: "wallet" }),
    Object.freeze({ icon: "mail", label: "Mail",
        id: "notifications" }),
    Object.freeze({ icon: "target", label: "Coach",
        id: "coach" }),
    Object.freeze({ icon: "star", label: "Replays",
        id: "replays" }),
    Object.freeze({ icon: "gift", label: "Invite",
        id: "affiliate" }),
    Object.freeze({ icon: "gear", label: "Settings",
        id: "settings" })
]);
