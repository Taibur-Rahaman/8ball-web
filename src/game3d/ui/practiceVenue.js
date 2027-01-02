// ============================================================
// THE TABLE PRACTICE IS PLAYED AT (2 Jan 2027, owner)
// ============================================================
//
// The player picks one of the sixteen venues on the Practice page.
// It's remembered on this device, and both kinds of practice are
// played there: the game against the computer and the free table.
// All sixteen are open and cost nothing. It's a look and nothing
// else: the rules, the clock and the computer are the same.

import { DEFAULT_STAKE_ID } from "../../match/StakeConfig.js";
import { isVenueId } from "../../challenges/ChallengeVenue.js";

const KEY = "arena.practiceVenue";

// Kept here too: a browser may refuse to store anything.
let picked = null;

/** The venue id practice is played at. London until one is picked. */
export function practiceVenue() {

    if (!picked) {
        try {
            picked = localStorage.getItem(KEY);
        } catch {
            picked = null;
        }
    }

    return isVenueId(picked) ? picked : DEFAULT_STAKE_ID;

}

/** Remembers a pick. Anything that isn't a venue is ignored. */
export function pickPracticeVenue(id) {

    if (!isVenueId(id)) {
        return;
    }

    picked = id;

    try {
        localStorage.setItem(KEY, id);
    } catch {
        // stays for this visit
    }

}
