// SeatNamesTest - the table names its seats after the players.
//
// The player cards used to read "Player 1" and "Player 2" in every
// online match. The server's paidGame:started roster now carries
// each seat's username (MatchService.getPlayers joins users,
// createPaidGameSession copies it), and applySeatNames puts it on
// the seat, where buildHudModel already reads the card name from.
// H: the card leaves the name room to be read at every width.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import GameRules from "../../game/GameRules.js";
import { applySeatNames, buildHudModel } from "../HudModel.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
function section(title) { console.log(`\n${title}`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

console.log("\nSEAT NAMES\n");

section("A. a normal roster names both seats");
{
    const rules = new GameRules();
    const named = applySeatNames(rules, [
        { userId: "u-a", seatNumber: 1, username: "javed_arif", socketId: "x" },
        { userId: "u-b", seatNumber: 2, username: "playerB", socketId: null }
    ]);
    const model = buildHudModel(rules, { localSeat: 1 });
    check("A1 two seats named", named === 2);
    check("A2 seat 1 card shows its username", model.player1Name === "javed_arif", model.player1Name);
    // Decision 12 re-baseline: the opponent card is masked
    // (first three + "###"); my own card above stays whole.
    check("A3 seat 2 card shows its username masked", model.player2Name === "pla###", model.player2Name);
}

section("B. roster order does not matter - the seat number does");
{
    const rules = new GameRules();
    applySeatNames(rules, [
        { userId: "u-b", seatNumber: 2, username: "second" },
        { userId: "u-a", seatNumber: 1, username: "first" }
    ]);
    check("B1 seat 1 = first", rules.players[0].name === "first");
    check("B2 seat 2 = second", rules.players[1].name === "second");
}

section("C. anything doubtful leaves the seat as Player N");
{
    const rules = new GameRules();
    const named = applySeatNames(rules, [
        { userId: "u-a", seatNumber: "1", username: "stringseat" },
        { userId: "u-b", seatNumber: 0, username: "zero" },
        { userId: "u-c", seatNumber: 2.5, username: "half" },
        { userId: "u-d", seatNumber: 3, username: "nobody_sits_here" },
        { userId: "u-e", seatNumber: 2, username: "   " },
        { userId: "u-f", seatNumber: 2, username: 42 },
        null,
        "seat"
    ]);
    check("C1 nothing named", named === 0);
    check("C2 seat 1 still Player 1", rules.players[0].name === "Player 1");
    check("C3 seat 2 still Player 2", rules.players[1].name === "Player 2");
}

section("D. no roster, no change - and nothing throws");
{
    const rules = new GameRules();
    let threw = false;
    let counts = [];
    try {
        counts = [
            applySeatNames(rules, null),
            applySeatNames(rules, undefined),
            applySeatNames(rules, {}),
            applySeatNames(null, [{ seatNumber: 1, username: "x" }]),
            applySeatNames({}, [{ seatNumber: 1, username: "x" }])
        ];
    } catch (error) {
        threw = true;
    }
    check("D1 never throws", !threw);
    check("D2 names nothing", counts.every((n) => n === 0), JSON.stringify(counts));
    check("D3 offline seats keep Player 1 / Player 2",
        rules.players[0].name === "Player 1" && rules.players[1].name === "Player 2");
}

section("E. a name is trimmed and capped at the server's 30 characters");
{
    const rules = new GameRules();
    applySeatNames(rules, [
        { seatNumber: 1, username: "  padded_name  " },
        { seatNumber: 2, username: "x".repeat(45) }
    ]);
    check("E1 trimmed", rules.players[0].name === "padded_name");
    check("E2 capped at 30", rules.players[1].name.length === 30);
}

section("F. names survive a re-rack (GameRules.reset)");
{
    const rules = new GameRules();
    applySeatNames(rules, [
        { seatNumber: 1, username: "alpha" },
        { seatNumber: 2, username: "bravo" }
    ]);
    rules.reset();
    check("F1 still named after reset()",
        rules.players[0].name === "alpha" && rules.players[1].name === "bravo");
}

section("G. the wiring: server roster -> client seats");
{
    const service = read("server/services/MatchService.js");
    const getPlayers = service.slice(service.indexOf("static async getPlayers(matchId)"));
    const body = getPlayers.slice(0, getPlayers.indexOf("return result.rows;"));
    check("G1 getPlayers joins users for the username",
        /JOIN users u ON u\.id = mp\.user_id/.test(body) &&
        /AS username/.test(body) &&
        /ELSE u\.username END/.test(body));
    // The house-bot email domain is checked server-side ONLY as a
    // CASE/boolean predicate; no email/hash/status/country column is
    // ever selected or returned (the same rule as before).
    const emailUses = (body.match(/u\.email/g) || []).length;
    const botDomainChecks = (body.match(
        /lower\(u\.email\)\s+LIKE\s+'%@8ball\.bot'/g) || []).length;
    check("G2 ...and returns no email/hash/status/country column",
        emailUses === botDomainChecks && botDomainChecks > 0 &&
        !/u\.(password_hash|status|country)/.test(body) &&
        !/AS\s+(email|password_hash|status|country)\b/i.test(body));

    const server = read("server/server.js");
    const session = server.slice(server.indexOf("function createPaidGameSession("));
    const players = session.slice(0, session.indexOf("status: \"PLAYING\""));
    check("G3 createPaidGameSession copies the username onto each seat",
        /username: player\.house_bot === true/.test(players) &&
        /houseBotDisplayName\(/.test(players) &&
        /publicUid:\s*player\.public_uid/.test(players) &&
        /typeof player\.username === "string"/.test(players));

    const scene = read("src/game3d/gameplay/GameplayScene.js");
    check("G4 GameplayScene names the seats from the same roster",
        /applySeatNames\(this\.rules, manager && manager\.matchPlayers\)/.test(scene));
}

section("H. the card has room for the name at every width (2026-12-07)");
{
    // On a desktop card the name shared its line with YOUR TURN and
    // was cut to about seven letters. Now, as on phones, the name has
    // the first line after the avatar and the label a line of its own.
    const hud = read("src/game3d/ui/GameplayHUD.js");
    const css = hud.slice(0, hud.indexOf("@media"));
    const block = (selector) => {
        const at = css.indexOf(`\n${selector} {`);
        return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
    };

    check("H1 the top row wraps, at every width",
        /flex-wrap:\s*wrap/.test(block(".p3d-player__top")));
    check("H2 the name takes the rest of the first line and can shrink to the ellipsis",
        /flex:\s*1 1 auto/.test(block(".p3d-player__name")) &&
        /min-width:\s*0/.test(block(".p3d-player__name")) &&
        /text-overflow:\s*ellipsis/.test(block(".p3d-player__name")));
    check("H3 the turn label has a line of its own, not the end of the name's",
        /flex:\s*0 0 100%/.test(block(".p3d-player__turn")) &&
        !/margin-left:\s*auto/.test(block(".p3d-player__turn")));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
