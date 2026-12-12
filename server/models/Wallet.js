export default class Wallet {

    constructor(data = {}) {

        this.id = data.id;

        this.userId = data.userId;

        this.currency = "USDT";

        this.availableBalance =
            data.availableBalance ?? 0;

        this.lockedBalance =
            data.lockedBalance ?? 0;

    }

    getTotalBalance() {

        return this.availableBalance +
               this.lockedBalance;

    }

}