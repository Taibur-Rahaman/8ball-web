export default class RoomManager {

    constructor() {

        this.roomCode = null;

        this.players = [];

    }

    createRoom(code) {

        this.roomCode = code;

    }

    addPlayer(player) {

        this.players.push(player);

    }

    removePlayer(id) {

        this.players =
            this.players.filter(
                player => player.id !== id
            );

    }

}