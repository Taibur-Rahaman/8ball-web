// Reserved usernames: official-looking names no player may
// register, rename to, or be minted by OAuth sign-in. Pure
// and shared so every minting path applies the identical
// rule. Normal names stay untouched ("HostKarim",
// "GhostBall", "BallHost99", "Aisha_7", "GhostAisha").
export function isReservedUsername(username) {
    if (typeof username !== "string") {
        return false;
    }
    // Leet spellings read as official too ("8Ball_H0st",
    // "AIH057", "8B4llHo5t"). Fold the common digit swaps
    // (0=o, 4=a, 5=s, 7=t; 1 reads as both l and i, so
    // both folds are checked) before the same test.
    const base = username.toLowerCase().replace(/_/g, "");
    const fold = (one) => base
        .replace(/0/g, "o").replace(/4/g, "a")
        .replace(/5/g, "s").replace(/7/g, "t")
        .replace(/1/g, one);
    // Padded and reversed spellings are covered too;
    // "hostai" is anchored so a name merely containing
    // the letters stays registrable.
    return [base, fold("l"), fold("i")].some((norm) =>
        norm.includes("8ballhost") ||
        norm.includes("aihost") ||
        norm.includes("host8ball") ||
        /^hostai($|\d|official|real|x$)/.test(norm) ||
        norm.endsWith("hostai"));
}
