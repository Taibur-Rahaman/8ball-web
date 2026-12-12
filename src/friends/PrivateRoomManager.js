export default class PrivateRoomManager {

    constructor() {

        this.roomCode = "";

    }

    createRoom() {

        this.roomCode =
            Math.random()
                .toString(36)
                .substring(2, 8)
                .toUpperCase();

        return this.roomCode;

    }

}