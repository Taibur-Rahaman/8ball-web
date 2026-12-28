// ============================================================
// AI HOST (Step456B, cycle24 batch B) - one labelled host
// for Global/World chat: welcome, rotating game tips, and
// canned answers to basic help intents.
// ============================================================
//
// ---- WHAT IT IS / IS NOT ----
// Exactly ONE identity ("8Ball Host", shared/chat/aiHost.js),
// always badged AI HOST in the client, always disclosing in
// its welcome that it is an AI, not a player. It is not a
// player account, has no UID/rating/wallet, is never added
// to any online count, and never speaks under a human name.
// There is no second host persona anywhere in this file.
//
// ---- MODERATION SAFETY ----
// Every line it can ever post is a fixed string below: no
// user text is echoed, quoted or interpolated, so a hostile
// message cannot make the host repeat profanity, a link, a
// wallet address or an offer. Each line is still run through
// ChatService.validateBody before posting (postAiHostMessage
// refuses a body the content rules refuse), and the test
// suite pins every canned line as valid and <= 200 chars.
// It only ever sees messages the server already accepted
// (callers invoke maybeReply after a successful post), and
// it answers money questions with the honest money-OFF line
// plus a never-send-money-in-chat warning.
//
// ---- NO SPAM ----
//   * Welcome: at most once per 6 hours (in-process clock,
//     plus a history check so a restart inside the window
//     does not re-welcome when the last welcome is still in
//     the visible history).
//   * Tip: at most once per 2 hours, and only when a real
//     player message landed in the last 2 hours - the host
//     never performs activity in an empty room.
//   * Help reply: only when addressed ("@host", "host", ...)
//     or asked a recognisable help question; per-player
//     60s cooldown, same player+intent 10min dedupe.
//   * Global ceiling across ALL host posts: 20s minimum
//     gap, max 6 per rolling hour.
// A refused/rate-limited attempt posts nothing and is not
// queued: silence is always the failure mode.
//
// The host posts through chatService.postAiHostMessage and
// returns the public message; the CALLER announces it to the
// room (socket handler, REST route, tip timer), exactly like
// challenge/winning cards, so this service needs no socket.

import { AI_HOST_NAME } from "../../shared/chat/aiHost.js";

export const AI_HOST_WELCOME_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const AI_HOST_TIP_COOLDOWN_MS = 2 * 60 * 60 * 1000;
export const AI_HOST_TIP_ACTIVITY_MS = 2 * 60 * 60 * 1000;
export const AI_HOST_MIN_GAP_MS = 20 * 1000;
export const AI_HOST_MAX_PER_HOUR = 6;
export const AI_HOST_USER_COOLDOWN_MS = 60 * 1000;
export const AI_HOST_INTENT_DEDUPE_MS = 10 * 60 * 1000;

export const AI_HOST_WELCOME =
    "Welcome to World chat! I'm the AI Host, not a player. " +
    "Ask me for help or a tip - try \"@host help\". " +
    "Be kind: no links, no selling, no asking for money.";

export const AI_HOST_TIPS = Object.freeze([
    "Tip: aim at the centre of the ghost ball for a " +
        "clean cut, and keep power low on thin cuts.",
    "Tip: position beats power. After the pot, leave the " +
        "cue ball where your next shot is easy.",
    "Tip: use a touch of follow to roll forward after " +
        "contact, or draw to pull the cue ball back.",
    "Tip: on the break, strike the head ball full and " +
        "firm - a scattered rack beats a hard scratch.",
    "Tip: bank shots mirror off the cushion. Pick the " +
        "mirror point first, then trust the angle.",
    "Tip: when no pot is on, play safe - leave distance " +
        "and a cushion between the cue ball and target.",
    "Tip: the 8 ball is called-pocket. Say the pocket " +
        "before you shoot, or the pot does not count.",
    "Tip: fine aim moves in small steps. Set the line, " +
        "then adjust power - not both at once."
]);

// Canned help answers. Order matters: specific intents
// before the generic help menu, money/safety before all.
// Patterns match the player's accepted message text only;
// the reply never contains any of it.
export const AI_HOST_INTENTS = Object.freeze([
    {
        id: "money-safety",
        pattern: /\b(send|give|lend).{0,24}\b(money|cash|coins?)\b|\bfree (money|coins?|cash)\b|\bdouble your\b/i,
        reply: "Never send money to anyone in chat - real " +
            "staff will never ask. Deposits and withdrawals " +
            "are not open yet, and links stay blocked here."
    },
    {
        id: "wallet",
        pattern: /\b(deposit|withdraw|wallet|cash ?out|add money|balance)\b/i,
        reply: "Deposits and withdrawals are not open yet, " +
            "so there is nothing to add or take out right " +
            "now. Practice and free play need no balance."
    },
    {
        id: "who",
        pattern: /\b(who|what) are you\b|\bare you (a )?(real|human|bot|ai|player)\b/i,
        reply: "I'm the AI Host - an automated helper for " +
            "World chat, not a player and not a person. " +
            "I post tips and answer basic help questions."
    },
    {
        id: "practice",
        pattern: /\bpractice\b|\bcomputer\b|\bbot match\b|\bplay alone\b/i,
        reply: "Practice is free: tap Practice, pick Easy, " +
            "Medium or Hard, and play the computer. No " +
            "entry fee, and it never touches your wallet."
    },
    {
        id: "knockout",
        pattern: /\bknockout|\btournament\b|\bcup\b/i,
        reply: "Knockouts are 4, 8 or 16 players: tap " +
            "KNOCKOUTS on Home and choose your table size. " +
            "Win your match to advance to the next round."
    },
    {
        id: "challenge",
        pattern: /\bchallenge\b/i,
        reply: "Challenges live on the CHALLENGES board: " +
            "throw one for a friend or anyone, or accept " +
            "an open one there. Cards posted here are real."
    },
    {
        id: "level-gate",
        pattern: /\blevel\b|\bcan'?t (chat|write|post|type)\b|\bread.?only\b|\blocked\b/i,
        reply: "World chat opens for writing at Level 3 - " +
            "until then you can read along. Playing matches " +
            "is the fastest way to level up."
    },
    {
        id: "report-block",
        pattern: /\breport\b|\bblock\b|\bmute\b|\bspam\b|\babuse\b/i,
        reply: "Tap a player's name to mute or report them. " +
            "Blocking hides their messages from you, and " +
            "reported messages are reviewed by staff."
    },
    {
        id: "friends-uid",
        pattern: /\bfriend\b|\buid\b|\badd (a |someone|player)/i,
        reply: "Add friends by their 8-digit UID from the " +
            "Friends page, or tap a name here to open their " +
            "card. Your own UID is on your profile."
    },
    {
        id: "clubs",
        pattern: /\bclub\b/i,
        reply: "Clubs are player groups with their own chat. " +
            "Open Clubs from Home to browse, join one, or " +
            "start your own with friends."
    },
    {
        id: "rules",
        pattern: /\brules?\b|\bfoul\b|\bscratch\b|\b8 ?ball\b|\bcalled pocket\b/i,
        reply: "Basics: pot your group first, then the 8 " +
            "ball in the pocket you call. A scratch gives " +
            "ball in hand, and no rail after contact fouls."
    },
    {
        id: "aim-spin",
        pattern: /\baim\b|\bspin\b|\bpower\b|\bcue\b|\bshot\b/i,
        reply: "Aim at the ghost-ball centre, set spin " +
            "before power, and use fine aim for the last " +
            "small adjustment. Soft power keeps position."
    },
    {
        id: "hello",
        addressedOnly: true,
        pattern: /\b(hi|hello|hey|salam|assalamu)\b/i,
        reply: "Hello! I'm the AI Host. Ask me for a tip, " +
            "or try \"@host help\" for what I can answer."
    },
    {
        id: "help",
        pattern: /\bhelp\b|\bhow (do|to|can)\b|\bwhat can you\b|\bmenu\b/i,
        reply: "I can help with: practice, knockouts, " +
            "challenges, levels, report/block, friends, " +
            "clubs, rules and aim tips. Ask like " +
            "\"@host how do I practice?\""
    }
]);

const ADDRESSED = /@\s*host\b|\bai host\b|\b8ball host\b|^\s*host\b|\bhost\s*[,?:]|\b(hi|hello|hey)\s+host\b|\bhost\s*[.!]?\s*$/i;
const QUESTION = /\?|\b(help|how|where|what|why|when|can i|do i|is there)\b/i;

/** Which intent a message asks about, or null. Pure.
 *  A reply needs the host addressed OR a recognisable help
 *  question - ordinary player chatter that merely mentions
 *  a topic ("great practice game!") is never answered. */
export function matchAiHostIntent(text) {
    if (typeof text !== "string" || text.trim() === "") {
        return null;
    }
    const addressed = ADDRESSED.test(text);
    const question = QUESTION.test(text);
    if (!addressed && !question) {
        return null;
    }
    for (const intent of AI_HOST_INTENTS) {
        if (intent.addressedOnly && !addressed) {
            continue;
        }
        if (intent.pattern.test(text)) {
            return intent;
        }
    }
    // Addressed but unrecognised: one honest menu line,
    // still rate-limited like every other reply.
    return addressed
        ? AI_HOST_INTENTS.find((i) => i.id === "help")
        : null;
}

export class AiHostService {

    /**
     * @param {object} options
     * @param {object} options.chatService - postAiHostMessage
     *   + listRecent (the same instance Global Chat uses)
     */
    constructor({ chatService } = {}) {
        if (!chatService) {
            throw new Error("AiHostService needs a chatService.");
        }
        this.chatService = chatService;
        this._postTimes = [];        // every host post, ms
        this._lastWelcomeAt = null;
        this._lastTipAt = null;
        this._tipIndex = 0;
        this._userLastReply = new Map();   // userId -> ms
        this._userIntent = new Map();      // userId:intent -> ms
    }

    /** Global ceiling: min gap + rolling-hour cap. Pure
     *  over the recorded post times. */
    _rateOk(nowMs) {
        const hourAgo = nowMs - 60 * 60 * 1000;
        this._postTimes = this._postTimes.filter((t) => t > hourAgo);
        if (this._postTimes.length >= AI_HOST_MAX_PER_HOUR) {
            return false;
        }
        const last = this._postTimes[this._postTimes.length - 1];
        return last === undefined ||
            nowMs - last >= AI_HOST_MIN_GAP_MS;
    }

    async _post(body, nowMs) {
        if (!this._rateOk(nowMs)) {
            return null;
        }
        // Claim the slot before the await so two concurrent
        // triggers cannot both pass the gap check.
        this._postTimes.push(nowMs);
        try {
            const message =
                await this.chatService.postAiHostMessage(body);
            if (!message) {
                this._postTimes = this._postTimes
                    .filter((t) => t !== nowMs);
                return null;
            }
            return message;
        } catch {
            this._postTimes = this._postTimes
                .filter((t) => t !== nowMs);
            return null;
        }
    }

    /** Latest host message time in visible history, or null.
     *  Restart guard for the welcome/tip cooldowns. */
    async _lastHostInHistory() {
        try {
            const { messages } =
                await this.chatService.listRecent({});
            let latest = null;
            for (const m of messages || []) {
                if (m && m.kind === "system" &&
                        m.username === AI_HOST_NAME) {
                    const t = new Date(m.createdAt).getTime();
                    if (Number.isFinite(t) &&
                            (latest === null || t > latest)) {
                        latest = t;
                    }
                }
            }
            return latest;
        } catch {
            return null;
        }
    }

    /** Welcome on join / history fetch, at most once per
     *  cooldown. Returns the public message or null. */
    async maybeWelcome(nowMs = Date.now()) {
        if (this._lastWelcomeAt !== null &&
                nowMs - this._lastWelcomeAt <
                    AI_HOST_WELCOME_COOLDOWN_MS) {
            return null;
        }
        if (this._lastWelcomeAt === null) {
            const inHistory = await this._lastHostInHistory();
            if (inHistory !== null &&
                    nowMs - inHistory <
                        AI_HOST_WELCOME_COOLDOWN_MS) {
                this._lastWelcomeAt = inHistory;
                return null;
            }
        }
        const message = await this._post(AI_HOST_WELCOME, nowMs);
        if (message) {
            this._lastWelcomeAt = nowMs;
        }
        return message;
    }

    /** Rotating tip, only into a room with recent real
     *  player activity and no recent host post. Called by
     *  the server timer; returns the message or null. */
    async maybeTip(nowMs = Date.now()) {
        if (this._lastTipAt !== null &&
                nowMs - this._lastTipAt < AI_HOST_TIP_COOLDOWN_MS) {
            return null;
        }
        let messages;
        try {
            ({ messages } = await this.chatService.listRecent({}));
        } catch {
            return null;
        }
        let lastPlayerAt = null;
        let lastHostAt = null;
        for (const m of messages || []) {
            const t = new Date(m && m.createdAt).getTime();
            if (!Number.isFinite(t)) continue;
            if (m.kind === "system" &&
                    m.username === AI_HOST_NAME) {
                if (lastHostAt === null || t > lastHostAt) {
                    lastHostAt = t;
                }
            } else if (m.kind === "message") {
                if (lastPlayerAt === null || t > lastPlayerAt) {
                    lastPlayerAt = t;
                }
            }
        }
        if (lastPlayerAt === null ||
                nowMs - lastPlayerAt > AI_HOST_TIP_ACTIVITY_MS) {
            return null;
        }
        if (lastHostAt !== null &&
                nowMs - lastHostAt < AI_HOST_TIP_COOLDOWN_MS) {
            this._lastTipAt = lastHostAt;
            return null;
        }
        const tip = AI_HOST_TIPS[
            this._tipIndex % AI_HOST_TIPS.length];
        const message = await this._post(tip, nowMs);
        if (message) {
            this._lastTipAt = nowMs;
            this._tipIndex += 1;
        }
        return message;
    }

    /** Answer one accepted player message, if it addresses
     *  the host or asks a help question and every cooldown
     *  allows. Returns the public message or null. */
    async maybeReply({ userId, text, nowMs = Date.now() } = {}) {
        const intent = matchAiHostIntent(text);
        if (!intent) {
            return null;
        }
        const who = String(userId || "anon");
        const lastUser = this._userLastReply.get(who);
        if (lastUser !== undefined &&
                nowMs - lastUser < AI_HOST_USER_COOLDOWN_MS) {
            return null;
        }
        const dedupeKey = `${who}:${intent.id}`;
        const lastIntent = this._userIntent.get(dedupeKey);
        if (lastIntent !== undefined &&
                nowMs - lastIntent < AI_HOST_INTENT_DEDUPE_MS) {
            return null;
        }
        const message = await this._post(intent.reply, nowMs);
        if (message) {
            this._userLastReply.set(who, nowMs);
            this._userIntent.set(dedupeKey, nowMs);
            // Bound the maps: drop entries past their window.
            for (const [k, t] of this._userLastReply) {
                if (nowMs - t >= AI_HOST_USER_COOLDOWN_MS) {
                    this._userLastReply.delete(k);
                }
            }
            for (const [k, t] of this._userIntent) {
                if (nowMs - t >= AI_HOST_INTENT_DEDUPE_MS) {
                    this._userIntent.delete(k);
                }
            }
        }
        return message;
    }
}

export default AiHostService;
