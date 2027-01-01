// Step503 batch A: OAuth consent, season catch-up, shared
// login-throttle key, bespoke-client refresh-retry.
import { readFileSync } from "node:fs";
import { createLoginThrottle } from "../middleware/loginThrottle.js";
import { finishedSeasonIds } from "../jobs/SeasonRolloverJob.js";

let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

// 1 OAuth consent fail-closed + record, both providers
for (const svc of ["GoogleAuthService", "FacebookAuthService"]) {
    const s = read(`../services/${svc}.js`);
    check(`${svc} consent gate`, s.includes("CONSENT_REQUIRED") &&
        s.includes("consent !== true"));
    check(`${svc} records age+terms`, s.includes("age_confirmed_at") &&
        s.includes("terms_accepted_at") && s.includes("TERMS_VERSION"));
}
for (const route of ["googleAuth", "facebookAuth"]) {
    const s = read(`../routes/${route}.routes.js`);
    check(`${route} consent in signed state`,
        s.includes('req.query.consent === "1"') &&
        s.includes("consent: state.c === 1"));
}
const login = read("../../src/game3d/ui/LoginView.js");
check("checkbox UI before OAuth", login.includes("socialConsentInput") &&
    login.includes("18 or older"));
check("main3d sends consent=1",
    (read("../../src/game3d/main3d.js").match(/consent=1/g) || []).length >= 2);

// 2 season catch-up oldest first, 12 finished seasons
const ids = finishedSeasonIds(Date.UTC(2027, 3, 15), 12);
check("catch-up ids oldest->newest", ids.length === 12 &&
    ids[0] === "2026-04" && ids[11] === "2027-03");
check("scheduler uses catch-up",
    read("../jobs/SeasonRolloverScheduler.js")
        .includes("runSeasonRolloverCatchUp"));

// 3 shared throttle bucket email+username
const throttle = createLoginThrottle({
    max: 2, env: { RATE_LIMIT_ENABLED: "true" },
    resolveKey: async (k) =>
        (k === "a@b.com" || k === "alice") ? "uid:7" : null
});
async function attempt(body, status) {
    const res = { statusCode: 200, handlers: [],
        setHeader() {}, status(c) { this.statusCode = c; return this; },
        json() { return this; },
        on(n, fn) { if (n === "finish") this.handlers.push(fn); } };
    let reached = false;
    await throttle({ body }, res, () => { reached = true; });
    if (reached) { res.statusCode = status;
        res.handlers.forEach((fn) => fn()); }
    return reached;
}
console.warn = () => {};
await attempt({ identifier: "alice" }, 401);
await attempt({ identifier: "a@b.com" }, 401);
check("email+username share bucket (3rd blocked)",
    !(await attempt({ identifier: "alice" }, 401)));

// 4 bespoke clients on shared refresh-retry
for (const c of ["ChallengeClient","ChatClient","CuesClient",
    "DirectMessageClient","NotificationClient","ProfileClient",
    "RewardsClient","SupportClient","TournamentClient"]) {
    check(`${c} authedRequest`,
        read(`../../src/network/${c}.js`).includes("authedRequest(path"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
