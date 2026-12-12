export default class User {

    constructor() {

        this.id = "";

        this.username = "";

        this.email = "";

        this.avatar = "";

        this.level = 1;

        this.exp = 0;

        this.rating = 1000;

        // No coins/gems by design - GDD section 24: USDT is the
        // only currency. Balances live in the wallets table, not
        // on the user. Dropped from the schema in
        // database/migrations/001_auth.sql.

        this.cues = [];

        this.selectedCue = null;

    }

}