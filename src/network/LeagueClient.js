// ============================================================
// LEAGUE CLIENT - this week's table and the daily streak
// ============================================================
//
//   getLeague()   GET  /api/league          the week, me, last week
//   getStreak()   GET  /api/league/streak   my streak as it stands
//   checkIn()     POST /api/league/streak   count today (no body)
//
// Nothing is sent but the access token: the server decides what day
// it is, what week it is, and what a streak or a place has earned.
// Same request shape as FriendsClient - a timeout and a plain
// { ok, reason } answer that never throws.

import { authedRequest } from "./authedRequest.js";

// The 401 refresh-retry lives in authedRequest.js: the access
// token lives 15 minutes, and a league panel opened after it
// aged out used to fail until some other screen refreshed it.
const request = (path, options) => authedRequest(path, options);

const LeagueClient = {

    /** { weekStart, weekEnd, entries, me, reward, lastWeek } */
    getLeague() {
        return request("/league");
    },

    /** { streak, best, next } */
    getStreak() {
        return request("/league/streak");
    },

    /** { streak, best, day, next, granted } - counts today, once. */
    checkIn() {
        return request("/league/streak", { method: "POST" });
    }

};

export default LeagueClient;
