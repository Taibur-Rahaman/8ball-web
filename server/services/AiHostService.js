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
        pattern: /\b(deposit|withdraw|wallet|cash ?out|add money|balance)\b|\b(play for|real) money\b|\bentry fee\b/i,
        reply: "Deposits and withdrawals are not open yet, " +
            "so there is nothing to add or take out right " +
            "now. Practice and free play need no balance."
    },
    {
        id: "who",
        // Step460C: "who is host" earned the help menu and
        // "is the host human" / "is host a bot" silence -
        // the host's own identity question must always get
        // the disclosure answer.
        pattern: /\b(who|what) are you\b|\bare you (a )?(real|human|bot|ai|player)( person)?\b|\bwho is (the )?(ai )?host\b|\bis (the )?(ai )?host (a )?(real|human|bot|ai|player|person)\b/i,
        reply: "I'm the AI Host - an automated helper for " +
            "World chat, not a player and not a person. " +
            "I post tips and answer basic help questions."
    },
    {
        // Step460C: "do bots play money matches" / "is my
        // opponent a bot" earned silence. The honest line:
        // bots never play for money or entry fees (the fill
        // refuses entry_fee > 0 server-side), and the
        // strongest computer is Practice-only. It never
        // confirms or denies any one opponent.
        id: "bot-disclosure",
        pattern: /\b(bots?|computer|ai) (play|plays|playing) (in )?(money|paid|cash)\b|\bbots? in (paid|money|cash) (matches|games)\b|\b(money|paid) matches?\b[^?]*\b(bots?|computer)\b|\b(opponent|player) (a )?(bot|computer|human|real)\b|\bwas (that|my opponent) a bot\b/i,
        reply: "Bots never play for money or entry fees. " +
            "The strongest computer, Human Model, is only " +
            "in free Practice vs the computer - never a " +
            "human opponent, never paid."
    },
    {
        id: "practice",
        // Step459C: "what is human model" / "how do I play
        // human model" earned silence / the help menu - the
        // level name itself is a practice question, and the
        // answer must disclose computer, never human/paid.
        pattern: /\bpractice\b|\bcomputer\b|\bbot match\b|\bplay alone\b|\bhuman model\b/i,
        reply: "Practice is free: tap Practice, pick Easy, " +
            "Medium, Hard or Human Model, and play the " +
            "computer. Human Model is the computer at its " +
            "strongest, never a human opponent, never paid."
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
        pattern: /\bchallenges?\b/i,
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
        pattern: /\bfriends?\b|\buid\b|\badd (a |someone|player)/i,
        reply: "Add friends by their 8-digit UID from the " +
            "Friends page, or tap a name here to open their " +
            "card. Your own UID is on your profile."
    },
    {
        id: "clubs",
        pattern: /\bclubs?\b/i,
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

// Step457B daily check: the old gate answered ordinary
// chatter ("what a great practice game", "how good was
// that shot", "can i join your club", "my host, Karim...")
// because any what/how/where counted as a help question
// and "host," anywhere counted as addressing. Now:
//   * addressed = @host / ai host / 8ball host / a greeting
//     to host / host at the very start (but not the verb:
//     "host the tournament") / host at the very end.
//   * unaddressed = only a recognisable help-question
//     shape (how do/to/can, where is/are, what is/are,
//     can i <feature>, help + question). Exclamations,
//     rhetorical what/how and questions to other players
//     get silence; the gate line teaches "@host help".
//   * money-safety is the one exception: a free-money /
//     send-money pitch earns the warning even unaddressed.
const ADDRESSED = /@\s*host\b|\bai host\b|\b8ball host\b|^\s*host\b(?!\s+(the|a|an|your|my|this|that)\b)|\b(hi|hello|hey|thanks|thank you)\s+host\b|\bhost\s*[.!]?\s*$/i;
// Step460C gate widening, disclosure questions only:
// "is human model paid/a human", "how much is human
// model", "do i pay for practice", "practice cost?",
// "is the host human", "who is host", "do bots play
// money matches", "is my opponent a bot" all earned
// silence/help-menu. Chatter shapes ("great practice
// game", "human model is unbeatable lol", "my opponent
// was a bot lol" as a statement) still earn silence:
// every added shape is a question form.
const HELP_QUESTION = /\bhow (do|to|can)\b|\bwhere (is|are|do i|can i)\b|\bwhat (is|are)\b|\bcan i (deposit|withdraw|practice|play|chat|report|block|challenge)\b|\bcan i (join|add)\b[^?]*\?|\bhelp\b[^.!]*\b(how|where|what|can)\b|\b(who|what) are you\b|\bare you (a )?(real|human|bot|ai|player)( person)?\b|\bwho is (the )?(ai )?host\b|\bis (the )?(ai )?host (a )?(real|human|bot|ai|player|person)\b|\bis (practice|human model|the computer|computer opponent) (paid|free|a human|human|a computer)\b|\bhow much is (practice|human model)\b|\bdo i (have to )?pay for (practice|human model)\b|\b(practice|human model) cost\b|\b(do|are|can) bots? (play|playing|in)\b|\bis (my |the )?opponent (a )?(bot|computer|human|real)\b|\bopponent (human or bot|bot or human)\b/i;
// Step458D: the address itself must not pick the intent.
// "8ball host" alone matched the rules intent (\b8 ?ball\b)
// and earned a rules lecture instead of the help menu, and
// "@host 8 ball" style addresses skewed the same way.
// Strip address tokens before matching intents; the
// addressed/help-question gates still read the raw text.
const ADDRESS_TOKENS = /@\s*host\b|\bai host\b|\b8ball host\b/gi;

/** Which intent a message asks about, or null. Pure.
 *  A reply needs the host addressed OR a recognisable help
 *  question - ordinary player chatter that merely mentions
 *  a topic ("great practice game!") is never answered. */
export function matchAiHostIntent(text) {
    if (typeof text !== "string" || text.trim() === "") {
        return null;
    }
    const addressed = ADDRESSED.test(text);
    // "where is my cue lol" is chatter, not help.
    const question = HELP_QUESTION.test(text) &&
        !/^\s*where is my\b/i.test(text);
    if (!addressed && !question) {
        const safety = AI_HOST_INTENTS[0];
        return safety.pattern.test(text) ? safety : null;
    }
    const body = text.replace(ADDRESS_TOKENS, " ");
    for (const intent of AI_HOST_INTENTS) {
        if (intent.addressedOnly && !addressed) {
            continue;
        }
        if (intent.pattern.test(body)) {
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

    /** Latest WELCOME time in history, or null. Restart
     *  guard for the welcome cooldown. Step457B: keyed to
     *  the welcome body itself - any host tip/reply used
     *  to suppress a due welcome for 6h after a restart -
     *  and read 500 deep, so a busy room pushing the
     *  welcome out of the 50-row page cannot re-welcome
     *  inside the cooldown either. */
    async _lastWelcomeInHistory() {
        try {
            const { messages } =
                await this.chatService.listRecent(
                    { limit: 500 });
            let latest = null;
            for (const m of messages || []) {
                if (m && m.kind === "system" &&
                        m.username === AI_HOST_NAME &&
                        m.body === AI_HOST_WELCOME) {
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
            const inHistory = await this._lastWelcomeInHistory();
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
            // 500 deep (Step457B): a busy room must not push
            // the last host post out of view and earn a tip
            // inside its cooldown after a restart.
            ({ messages } = await this.chatService
                .listRecent({ limit: 500 }));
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
