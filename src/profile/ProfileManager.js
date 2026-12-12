import PlayerProfile from "../ranking/PlayerProfile.js";

export default class ProfileManager {

    constructor() {

        this.profile = new PlayerProfile();

    }

    setPlayer(id, username) {

        this.profile.id = id;
        this.profile.username = username;

    }

    addWin() {

        this.profile.wins++;

    }

    addLoss() {

        this.profile.losses++;

    }

    getProfile() {

        return this.profile;

    }

}