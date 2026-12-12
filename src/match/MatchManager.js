export default class MatchManager {

    constructor(walletManager) {

        this.wallet = walletManager;

        this.entryFee = 0;

        this.players = [];

    }

    setEntryFee(amount) {

        this.entryFee = amount;

    }

    addPlayer(player) {

        this.players.push(player);

    }

    canStart() {

        return this.players.every(player =>
            player.wallet.getBalance() >= this.entryFee
        );

    }

}