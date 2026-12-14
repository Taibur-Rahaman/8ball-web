// ============================================================
// WINNING-CARD PAYLOAD FIELDS (Wave 4, 2026-12-15)
// ============================================================
//
// score / opponentScore / bestShotImageUrl for the settled
// pool:gameOver payload: group balls down from the live game
// or the recorded shots, pots fallback when no group was
// assigned, an SVG best-shot still (data: URI) for the
// winner's best potting shot, nulls - never inventions -
// when the match left no evidence.
//
// Run: node server/tests/WinningCardPayloadTest.js

import {
    buildWinningCardFields,
    bestShotStillDataUri
} from "../services/WinningCardPayload.js";
import { buildWinningCardModel, winningCardLines }
    from "../../src/game3d/ui/winningCard.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }

const W = "winner-1";
const L = "loser-1";

// A recorded shot with a rateable table: cue, first-contact
// ball 3 near the called corner pocket, one more ball up.
function shot(n, userId, potted, group = "SOLIDS", extra = {}) {
    return {
        n, userId, called: 5, first: 3, potted,
        foul: false, scratch: false, kept: potted.length > 0,
        over: false,
        table: {
            cue: { x: 0, z: 0 },
            balls: [
                { number: 3, x: 1.8, z: 3.9 },
                { number: 11, x: -1, z: -2 }
            ],
            targets: [3], group, isBreak: false,
            eightOn: false, ballInHand: false, zone: "ANYWHERE"
        },
        ...extra
    };
}

section("A score from the live game");
{
    const game = {
        userIds: [W, L],
        rules: {
            players: [{ group: "SOLIDS" }, { group: "STRIPES" }],
            pottedBalls: [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 8]
        }
    };
    const fields = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L], game,
        recordedShots: [shot(1, W, [3])]
    });
    check("A1 cleared group reads 7, opponent 3, 8 not counted",
        fields.score === 7 && fields.opponentScore === 3,
        JSON.stringify(fields));
}

section("B score reconstructed from recorded shots");
{
    const fields = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L],
        recordedShots: [
            shot(1, W, [1, 2]),
            shot(2, L, [9], "STRIPES"),
            shot(3, W, [3, 4, 5, 6, 7])
        ]
    });
    check("B1 groups + potted union from the record",
        fields.score === 7 && fields.opponentScore === 1,
        JSON.stringify(fields));
}

section("C pots fallback, no group assigned");
{
    const fields = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L],
        recordedShots: [
            shot(1, W, [1], "NONE"),
            shot(2, L, [], "NONE")
        ]
    });
    check("C1 balls potted by each shooter",
        fields.score === 1 && fields.opponentScore === 0,
        JSON.stringify(fields));
}

section("D no evidence, no invention");
{
    const empty = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L]
    });
    check("D1 no shots -> nulls",
        empty.score === null && empty.opponentScore === null &&
        empty.bestShotImageUrl === null);
    const junk = buildWinningCardFields({
        winnerId: W, recordedShots: [null, {}, { userId: 7 }],
        game: { rules: { players: "nope" } }
    });
    check("D2 malformed input degrades, never throws",
        junk.score === null && junk.bestShotImageUrl === null);
    check("D3 no winner -> nulls",
        buildWinningCardFields({}).score === null);
}

section("E best-shot still");
{
    const fields = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L],
        recordedShots: [shot(1, W, [3]), shot(2, L, [11], "STRIPES")]
    });
    const uri = fields.bestShotImageUrl;
    check("E1 winner's potting shot gives an SVG data URI",
        typeof uri === "string" &&
        uri.startsWith("data:image/svg+xml;charset=utf-8,"),
        String(uri).slice(0, 80));
    const svg = decodeURIComponent(uri.split(",")[1]);
    check("E2 still draws table, balls, BEST SHOT label",
        svg.includes("<svg") && svg.includes("BEST SHOT") &&
        svg.includes(">3<") && svg.includes(">11<"));
    check("E3 no name or id reaches the still",
        !svg.includes(W) && !svg.includes(L));

    const miss = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L],
        recordedShots: [shot(1, W, [])]
    });
    check("E4 a miss is not a best shot",
        miss.bestShotImageUrl === null);

    const foul = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L],
        recordedShots: [shot(1, W, [3], "SOLIDS",
            { foul: true })]
    });
    check("E5 a foul pot rates 0, no still",
        foul.bestShotImageUrl === null);

    check("E6 still builder refuses a table-less shot",
        bestShotStillDataUri({ table: null }) === null &&
        bestShotStillDataUri(null) === null);
}

section("F the card renders what the server sends");
{
    const fields = buildWinningCardFields({
        winnerId: W, seatedUserIds: [W, L],
        game: {
            userIds: [W, L],
            rules: {
                players: [{ group: "SOLIDS" },
                    { group: "STRIPES" }],
                pottedBalls: [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 8]
            }
        },
        recordedShots: [shot(1, W, [3])]
    });
    const model = buildWinningCardModel({
        matchId: "m-1", winnerId: W, settled: true,
        winnerPayout: 1_800_000,
        ...fields,
        progression: {
            winner: { username: "RahimRocks42", level: 12 },
            loser: { username: "KarimTheGreat", level: 9 }
        }
    });
    check("F1 score line renders 7 - 3 balls",
        winningCardLines(model).includes("7 – 3 balls"),
        winningCardLines(model).join(" | "));
    check("F2 best-shot still reaches the model",
        typeof model.bestShotImageUrl === "string" &&
        model.bestShotImageUrl.startsWith("data:image/svg+xml"));
}

console.log(`\nWinningCardPayload: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
