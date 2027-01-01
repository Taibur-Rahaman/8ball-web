// House computer accounts (real DB users with an @8ball.bot email) used
// ONLY for the disclosed paid fallback: after 10 seconds without a human
// opponent the server offers the waiting player a seat against a clearly
// labelled "House Computer" opponent, which the player may accept or
// decline. The seat is always presented as the house computer, never as a
// human player. Bots are identified server-side by email domain so they can
// be excluded from rating/XP/stats and their bankroll can be managed.

export const HOUSE_BOT_EMAIL_DOMAIN = '@8ball.bot';

// How long a paid queue waits for a human before the House Computer is
// automatically seated, and how often the fallback sweeps run.
export const HOUSE_BOT_FILL_WAIT_MS = 10_000;
export const HOUSE_BOT_OFFER_SWEEP_MS = 2_000;

// Knockout fallback: how long a human-entered tournament waits for more
// humans before the empty seats are offered to/occupied by house bots.
export const HOUSE_BOT_TOURNAMENT_FILL_WAIT_MS = 10_000;
// Cadence of the authoritative house-bot turn runner.
export const HOUSE_BOT_PLAY_TICK_MS = 700;

// How long the house computer "thinks" before a shot (plus a shorter delay
// before placing a ball in hand), so play reads naturally.
export const HOUSE_BOT_THINK_MIN_MS = 1_800;
export const HOUSE_BOT_THINK_MAX_MS = 4_200;
export const HOUSE_BOT_PLACE_MIN_MS = 900;
export const HOUSE_BOT_PLACE_MAX_MS = 2_000;

// Disclosed paid house play uses the practice AI's adaptive scale (calibrated
// in practice: skill 0 Easy, 0.5 Medium, 1.0 ~Hard with AI win ~70%, 1.45
// near-strongest but never the exact PRO hand). Never PRO.
export const HOUSE_BOT_ADAPTIVE_LEVEL = 'ADAPTIVE_30';

// ---- Adaptive house strength (transparent, global) ----
//
// One shared house-bot strength across every funded house bot, learned from
// completed house-bot vs human matches (so it improves/weakens from ALL
// players, not one account). Starts at a 70% target AI win chance, +5
// percentage points after every house-bot win and -1 after every loss.
// The percentage is an operating target, not a guaranteed per-match result:
// no shot is pre-decided; it only sets the AI's skill for the next match.
export const HOUSE_BOT_BASE_WIN_PCT = 70;
export const HOUSE_BOT_WIN_STEP_PCT = 5;
export const HOUSE_BOT_LOSS_STEP_PCT = 1;
export const HOUSE_BOT_MIN_WIN_PCT = 30;
export const HOUSE_BOT_MAX_WIN_PCT = 95;
export const HOUSE_BOT_SKILL_AT_BASE = 1.0;

export function houseBotStrengthToSkill(strengthPct) {
  const n = Number(strengthPct);
  const pct = Number.isFinite(n) ? n : HOUSE_BOT_BASE_WIN_PCT;
  return Math.max(0, Math.min(1.45,
    HOUSE_BOT_SKILL_AT_BASE + (pct - HOUSE_BOT_BASE_WIN_PCT) / 100));
}

export function nextHouseBotStrength(currentPct, botWon) {
  const n = Number(currentPct);
  const base = Number.isFinite(n) ? n : HOUSE_BOT_BASE_WIN_PCT;
  const next = botWon
    ? base + HOUSE_BOT_WIN_STEP_PCT
    : base - HOUSE_BOT_LOSS_STEP_PCT;
  return Math.max(HOUSE_BOT_MIN_WIN_PCT,
    Math.min(HOUSE_BOT_MAX_WIN_PCT, Math.round(next * 100) / 100));
}

export async function loadHouseBotLearning(pool) {
  try {
    const r = await pool.query(
      'SELECT strength, matches, bot_wins FROM house_bot_state WHERE id = 1');
    if (r.rows.length > 0) {
      const row = r.rows[0];
      return {
        strength: Number(row.strength),
        matches: Number(row.matches) || 0,
        botWins: Number(row.bot_wins) || 0,
        persisted: true
      };
    }
  } catch (error) {
    console.warn('[house-bot] learning state unavailable: ' + error.message);
  }
  return {
    strength: HOUSE_BOT_BASE_WIN_PCT,
    matches: 0,
    botWins: 0,
    persisted: false
  };
}

export async function saveHouseBotLearning(pool, state) {
  try {
    await pool.query(
      `INSERT INTO house_bot_state (id, strength, matches, bot_wins, updated_at)
       VALUES (1, $1, $2, $3, NOW())
       ON CONFLICT (id) DO UPDATE
         SET strength = EXCLUDED.strength,
             matches = EXCLUDED.matches,
             bot_wins = EXCLUDED.bot_wins,
             updated_at = NOW()`,
      [state.strength, state.matches || 0, state.botWins || 0]);
    return true;
  } catch (error) {
    console.warn('[house-bot] learning state save skipped: ' + error.message);
    return false;
  }
}

// Fallback display name when a public UID is unavailable. The normal
// public seat/chat label is "H<8-char public UID> · HOUSE"; the HOUSE
// suffix is the non-removable disclosure marker.
export const HOUSE_BOT_DISPLAY_NAME = 'House Computer';
export const HOUSE_BOT_PUBLIC_PREFIX = 'HOUSE';

export function houseBotNumberFromEmail(email) {
  if (typeof email !== 'string') return null;
  const match = email.toLowerCase().match(/housebot(\d+)@8ball\.bot/);
  if (!match) return null;
  const number = Number.parseInt(match[1], 10);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * Public house-bot label. The compact production form is
 * "H28EC800B · HOUSE": H plus the account's public UID, followed by
 * the non-removable HOUSE disclosure marker. A sequential house
 * number is used only when a UID is unavailable.
 * Accepts a house number, an 8-char public UID, or a row-like object.
 */
export function houseBotDisplayName(identity) {
  let houseNumber = null;
  let publicUid = null;

  if (typeof identity === 'number') {
    houseNumber = identity;
  } else if (typeof identity === 'string') {
    const value = identity.trim();
    if (/^[0-9A-F]{8}$/i.test(value)) {
      publicUid = value;
    } else if (/^\d+$/.test(value)) {
      houseNumber = Number.parseInt(value, 10);
    }
  } else if (identity && typeof identity === 'object') {
    houseNumber = Number.isInteger(identity.houseNumber)
      ? identity.houseNumber
      : Number.isInteger(identity.house_number)
        ? identity.house_number
        : houseBotNumberFromEmail(identity.email);
    publicUid = identity.publicUid || identity.public_uid || null;
  }

  const uid = typeof publicUid === 'string'
    ? publicUid.trim().toUpperCase()
    : '';
  if (/^[0-9A-F]{8}$/.test(uid)) {
    return `H${uid} · HOUSE`;
  }

  if (Number.isInteger(houseNumber) && houseNumber > 0) {
    return `H${houseNumber} · HOUSE`;
  }

  return HOUSE_BOT_DISPLAY_NAME;
}

export function isHouseBotEmail(email) {
  return typeof email === 'string' && email.toLowerCase().endsWith(HOUSE_BOT_EMAIL_DOMAIN);
}

export function isHouseBotUser(user) {
  if (!user) return false;
  return isHouseBotEmail(user.email);
}

export function isHouseBotId(id, botIdSet) {
  return !!id && botIdSet instanceof Set && botIdSet.has(String(id));
}

export async function listHouseBotIds(pool) {
  const r = await pool.query(
    "SELECT id FROM users WHERE lower(email) LIKE $1 ORDER BY created_at ASC, id ASC",
    ['%' + HOUSE_BOT_EMAIL_DOMAIN]
  );
  return r.rows.map((x) => x.id);
}

// A house bot is unavailable while it is already seated in a live match or
// registered in a tournament that has not finished/been cancelled.
const HOUSE_BOT_UNAVAILABLE_SQL = `
  AND NOT EXISTS (
    SELECT 1 FROM match_players mp
    JOIN matches m ON m.id = mp.match_id
    WHERE mp.user_id = u.id AND m.status IN ('WAITING','PLAYING')
  )
  AND NOT EXISTS (
    SELECT 1 FROM tournament_players tp
    JOIN tournaments t ON t.id = tp.tournament_id
    WHERE tp.user_id = u.id
      AND tp.status <> 'WITHDRAWN'
      AND t.status IN ('UPCOMING','REGISTRATION','FULL','STARTING','IN_PROGRESS')
  )
`;

export async function pickAvailableHouseBotForStake(pool, { entryFeeUnits, excludeUserIds = [] } = {}) {
  const exclude = Array.isArray(excludeUserIds) ? excludeUserIds.filter(Boolean) : [];
  const fee = Number(entryFeeUnits || 0);
  const r = await pool.query(
    `SELECT u.id, u.username, u.email,
            COALESCE(w.available_balance,0)::bigint AS available_balance
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id
     WHERE lower(u.email) LIKE $1
       AND NOT (u.id = ANY($2::uuid[]))
       ${HOUSE_BOT_UNAVAILABLE_SQL}
     ORDER BY (COALESCE(w.available_balance,0) >= $3) DESC,
              COALESCE(w.available_balance,0) DESC,
              random()
     LIMIT 1`,
    ['%' + HOUSE_BOT_EMAIL_DOMAIN, exclude, fee]
  );
  if (r.rows.length === 0) return { ok: false, reason: 'NO_BOT', bot: null };
  const row = r.rows[0];
  if (Number(row.available_balance || 0) < fee) return { ok: false, reason: 'LOW_BANKROLL', bot: row };
  return { ok: true, bot: row };
}

export async function pickHouseBotsForStakes(pool, { entryFeeUnits, count, excludeUserIds = [] } = {}) {
  const exclude = Array.isArray(excludeUserIds) ? excludeUserIds.filter(Boolean) : [];
  const fee = Number(entryFeeUnits || 0);
  const r = await pool.query(
    `SELECT u.id, u.username, u.email,
            COALESCE(w.available_balance,0)::bigint AS available_balance
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id
     WHERE lower(u.email) LIKE $1
       AND NOT (u.id = ANY($2::uuid[]))
       ${HOUSE_BOT_UNAVAILABLE_SQL}
     ORDER BY COALESCE(w.available_balance,0) DESC, random()`,
    ['%' + HOUSE_BOT_EMAIL_DOMAIN, exclude]
  );
  const out = [];
  for (const row of r.rows) {
    if (out.length >= count) break;
    if (Number(row.available_balance || 0) < fee) continue;
    out.push(row);
  }
  if (out.length < count) return { ok: false, reason: 'LOW_BANKROLL', bots: out, needed: count };
  return { ok: true, bots: out };
}
