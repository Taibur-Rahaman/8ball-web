import MatchSimulation from "./physics/MatchSimulation.js";

const rooms = {};

export function createRoom(roomCode) {

    rooms[roomCode] = {
        host: null,
        players: [],
        readyPlayers: [],
        started: false,
        simulation: null,
        currentTurn: null
    };

    return rooms[roomCode];
}

export function getRoom(roomCode) {

    return rooms[roomCode];
}

export function removeRoom(roomCode) {

    delete rooms[roomCode];
}

export function startMatch(roomCode) {

    const room = rooms[roomCode];

    if (!room) return null;

    room.simulation = new MatchSimulation();
    room.currentTurn = room.players[0];

    return room;

}

export default rooms;