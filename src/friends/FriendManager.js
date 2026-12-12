export default class FriendManager {

    constructor() {

        this.friends = [];

    }

    addFriend(player) {

        this.friends.push(player);

    }

    removeFriend(id) {

        this.friends =
            this.friends.filter(
                friend => friend.id !== id
            );

    }

    getFriends() {

        return this.friends;

    }

}