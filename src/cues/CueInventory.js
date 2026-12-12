export default class CueInventory {

    constructor() {

        this.cues = [];

    }

    addCue(cue) {

        this.cues.push(cue);

    }

    removeCue(id) {

        this.cues = this.cues.filter(
            cue => cue.id !== id
        );

    }

}