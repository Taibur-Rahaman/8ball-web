// Up to two letters for an initials avatar (2026-12-07).
//
// The first letters of the first two words ("pool_shark" -> PS),
// else the first two capitals of a camel-case name ("CryptoAce" ->
// CA), else the first two characters. Shared by the leaderboard,
// the friends screen and the lobby's friends strip so one player
// looks the same everywhere.
export function initialsFor(username) {

    const name = String(username || "").trim();

    if (!name) {
        return "?";
    }

    const words = name.split(/[\s_.-]+/).filter(Boolean);

    if (words.length >= 2) {
        return (words[0][0] + words[1][0]).toUpperCase();
    }

    const capitals = name.match(/[A-Z]/g);

    if (capitals && capitals.length >= 2) {
        return capitals[0] + capitals[1];
    }

    return name.slice(0, 2).toUpperCase();

}

export default initialsFor;
