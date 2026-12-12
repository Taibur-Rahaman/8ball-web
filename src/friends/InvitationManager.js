export default class InvitationManager {

    constructor() {

        this.invitations = [];

    }

    sendInvitation(playerId) {

        console.log(
            "Invitation sent:",
            playerId
        );

    }

    acceptInvitation(playerId) {

        console.log(
            "Invitation accepted:",
            playerId
        );

    }

}