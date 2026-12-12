export default class CueManager {

    constructor() {

        this.selectedCue = null;

    }

    equipCue(cue) {

        this.selectedCue = cue;

    }

    getCurrentCue() {

        return this.selectedCue;

    }

}