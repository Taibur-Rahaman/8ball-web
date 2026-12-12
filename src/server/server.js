import express from "express";
import http from "http";
import walletRoutes from "./routes/wallet.routes.js";
import { Server } from "socket.io";

import MatchmakingService from "./services/MatchmakingService.js";

import {
    createRoom,
    getRoom,
    startMatch
} from "./rooms.js";


const onlinePlayers = {};
const invitations = {};

const app = express();

app.use(express.json());

app.use(
    "/api/wallet",
    walletRoutes
);


const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: "*"
    }
});


io.on("connection", (socket) => {

    console.log(
        "Player connected:",
        socket.id
    );


    // =========================================================
    // DISCONNECT
    // =========================================================

    socket.on("disconnect", () => {

        console.log(
            "Player disconnected:",
            socket.id
        );

    });


    // =========================================================
    // CREATE PRIVATE ROOM
    // =========================================================

    socket.on("createRoom", () => {

        const roomCode = Math.random()
            .toString(36)
            .substring(2, 8)
            .toUpperCase();

        const room = createRoom(
            roomCode
        );

        room.host = socket.id;

        room.players.push(
            socket.id
        );

        socket.join(roomCode);

        socket.emit(
            "hostAssigned",
            room.host
        );

        io.to(socket.id).emit(
            "roomCreated",
            roomCode
        );

        console.log(
            "Room created:",
            roomCode
        );

    });


    // =========================================================
    // REAL DATABASE-BACKED MATCHMAKING
    // =========================================================

    socket.on(
        "matchmaking:join",
        async (data) => {

            try {

                const {
                    userId,
                    mode,
                    entryFee
                } = data || {};


                if (!userId) {

                    socket.emit(
                        "matchmaking:error",
                        {
                            message:
                                "userId is required."
                        }
                    );

                    return;
                }


                if (mode !== "1V1") {

                    socket.emit(
                        "matchmaking:error",
                        {
                            message:
                                "Only 1V1 matchmaking is currently enabled."
                        }
                    );

                    return;
                }


                if (
                    !Number.isInteger(entryFee) ||
                    entryFee <= 0
                ) {

                    socket.emit(
                        "matchmaking:error",
                        {
                            message:
                                "Invalid entry fee."
                        }
                    );

                    return;
                }


                const result =
                    await MatchmakingService.join1v1(
                        userId,
                        entryFee
                    );


                const roomCode =
                    `match:${result.match.id}`;


                // Join Socket.IO room
                socket.join(roomCode);


                // Send result to requesting player
                socket.emit(
                    "matchmaking:joined",
                    {
                        success: true,
                        action: result.action,
                        match: result.match,
                        player: result.player,
                        escrow: result.escrow
                    }
                );


                // Notify players in this match
                io.to(roomCode).emit(
                    "matchmaking:update",
                    {
                        matchId: result.match.id,
                        action: result.action
                    }
                );


                console.log(
                    "Matchmaking:",
                    userId,
                    "→",
                    result.match.id
                );


            } catch (error) {

                console.error(
                    "Matchmaking error:",
                    error
                );


                socket.emit(
                    "matchmaking:error",
                    {
                        message:
                            error.message
                    }
                );

            }

        }
    );


    // =========================================================
    // JOIN PRIVATE ROOM
    // =========================================================

    socket.on("joinRoom", (roomCode) => {

        const room = getRoom(
            roomCode
        );

        if (!room) {

            socket.emit(
                "errorMessage",
                "Room not found"
            );

            return;
        }

        socket.join(roomCode);

        room.players.push(
            socket.id
        );

        io.to(roomCode).emit(
            "playerJoined",
            room.players
        );

        console.log(
            "Player joined:",
            roomCode
        );

    });


    // =========================================================
    // PLAYER READY
    // =========================================================

    socket.on(
        "playerReady",
        (roomCode) => {

            const room =
                getRoom(roomCode);

            if (!room) {
                return;
            }


            if (
                !room.readyPlayers.includes(
                    socket.id
                )
            ) {

                room.readyPlayers.push(
                    socket.id
                );

            }


            io.to(roomCode).emit(
                "readyUpdate",
                room.readyPlayers
            );


            if (
                room.readyPlayers.length >= 2
            ) {

                room.started = true;

                startMatch(
                    roomCode
                );

                io.to(roomCode).emit(
                    "gameStarted"
                );

            }

        }
    );


    // =========================================================
    // SHOOT
    // =========================================================

    socket.on(
        "shoot",
        (data) => {

            const room =
                getRoom(data.roomCode);


            if (
                !room ||
                !room.simulation
            ) {

                socket.emit(
                    "shotRejected",
                    {
                        reason:
                            "No active match for this room."
                    }
                );

                return;
            }


            // Server-authoritative turn enforcement
            if (
                room.currentTurn !==
                socket.id
            ) {

                socket.emit(
                    "shotRejected",
                    {
                        reason:
                            "Not your turn."
                    }
                );

                return;
            }


            const result =
                room.simulation.applyShot({
                    angle: data.angle,
                    power: data.power,
                    spin: data.spin
                });


            if (!result.accepted) {

                socket.emit(
                    "shotRejected",
                    {
                        reason:
                            result.reason
                    }
                );

                return;
            }


            const keepTurn =
                !result.scratched &&
                result.pottedNumbers.length > 0;


            if (!keepTurn) {

                const otherPlayer =
                    room.players.find(
                        (id) =>
                            id !== socket.id
                    );

                room.currentTurn =
                    otherPlayer ||
                    socket.id;

            }


            io.to(
                data.roomCode
            ).emit(
                "shotResult",
                {
                    shooter:
                        socket.id,

                    nextTurn:
                        room.currentTurn,

                    pottedNumbers:
                        result.pottedNumbers,

                    scratched:
                        result.scratched,

                    ballStates:
                        result.ballStates
                }
            );

        }
    );


    // =========================================================
    // BALL UPDATE
    // =========================================================

    socket.on(
        "ballUpdate",
        (data) => {

            socket
                .to(data.roomCode)
                .emit(
                    "ballUpdate",
                    data
                );

        }
    );


    // =========================================================
    // REGISTER PLAYER
    // =========================================================

    socket.on(
        "registerPlayer",
        (playerId) => {

            onlinePlayers[playerId] =
                socket.id;

        }
    );


    // =========================================================
    // SEND INVITATION
    // =========================================================

    socket.on(
        "sendInvitation",
        (data) => {

            const targetSocket =
                onlinePlayers[
                    data.friendId
                ];


            if (!targetSocket) {
                return;
            }


            io.to(targetSocket).emit(
                "invitationReceived",
                data
            );

        }
    );


    // =========================================================
    // ACCEPT INVITATION
    // =========================================================

    socket.on(
        "acceptInvitation",
        (data) => {

            const roomCode =
                Math.random()
                    .toString(36)
                    .substring(2, 8)
                    .toUpperCase();


            socket.join(
                roomCode
            );


            io.to(
                data.hostSocket
            ).emit(
                "invitationAccepted",
                roomCode
            );

        }
    );

});


server.listen(
    3000,
    () => {

        console.log(
            "Server running on port 3000"
        );

    }
);