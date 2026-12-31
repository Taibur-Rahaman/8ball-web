// House bot accounts (real DB users) used for real-money fallback fills.
// They look like normal human players to clients, but are identified server-side
// by email domain so we can exclude them from rating and manage bankroll.

export const HOUSE_BOT_EMAIL_DOMAIN = '@8ball.bot';
export const HOUSE_BOT_FILL_WAIT_MS = 10_000;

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

export async function listHouseBots(pool) {
  const r = await pool.query(
    `SELECT u.id, u.username, u.email,
            COALESCE(w.available_balance,0)::bigint AS available_balance,
            COALESCE(w.bonus_balance,0)::bigint AS bonus_balance
     FROM users u
     LEFT JOIN wallets w ON w.user_id = u.id
     WHERE lower(u.email) LIKE $1
     ORDER BY u.created_at ASC, u.id ASC`,
    ['%' + HOUSE_BOT_EMAIL_DOMAIN]
  );
  return r.rows;
}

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
       AND NOT EXISTS (
         SELECT 1 FROM match_players mp
         JOIN matches m ON m.id = mp.match_id
         WHERE mp.user_id = u.id AND m.status IN ('WAITING','PLAYING')
       )
     ORDER BY (COALESCE(w.available_balance,0) >= $3) DESC,
              COALESCE(w.available_balance,0) DESC,
              random()
     LIMIT 1`,
    ['%' + HOUSE_BOT_EMAIL_DOMAIN, exclude, fee]
  );
  if (r.rows.length === 0) return null;
  const row = r.rows[0];
  if (Number(row.available_balance || 0) < fee) return { ok:false, reason:'LOW_BANKROLL', bot: row };
  return { ok:true, bot: row };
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
       AND NOT EXISTS (
         SELECT 1 FROM match_players mp
         JOIN matches m ON m.id = mp.match_id
         WHERE mp.user_id = u.id AND m.status IN ('WAITING','PLAYING')
       )
     ORDER BY COALESCE(w.available_balance,0) DESC, random()`,
    ['%' + HOUSE_BOT_EMAIL_DOMAIN, exclude]
  );
  const out = [];
  for (const row of r.rows) {
    if (out.length >= count) break;
    if (Number(row.available_balance || 0) < fee) continue;
    out.push(row);
  }
  if (out.length < count) return { ok:false, reason:'LOW_BANKROLL', bots: out, needed: count };
  return { ok:true, bots: out };
}
