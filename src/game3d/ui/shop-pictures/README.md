# Pictures for the Shop

Save a picture here under the name of its place, for example `effect-shot-trail.webp`, and build.
The Shop shows it by itself. No code has to change.

- Name: the place's name plus `.webp`, `.png` or `.jpg`.
- Size: 512 x 512 px with a see-through background. `featured-hero`: 1024 x 1024 px, any background.
- Weight: WebP under about 100 KB each, so phones load them fast.

A place without a file here shows the picture the game already has. If there is none, it shows a
quiet line drawing. To go back, delete the file.

| Place | Names |
| --- | --- |
| Effects (empty today) | `effect-shot-trail` `effect-pocket-glow` `effect-break-burst` `effect-win-shower` |
| The big card on Featured | `featured-hero` |
| Balls on Featured | `ball-onyx` `ball-high-tide` `ball-stardust` `ball-imperial` |
| Cues on Featured | `cue-maple` `cue-polar-lance` `cue-nightfall` `cue-jade-viper` |
| Empty Inventory | `empty-all` `empty-cue` `empty-effect` `empty-badge` `empty-avatar` |

Every other item has a place too: `cue-`, `badge-` or `avatar-` plus its id, for example
`cue-midnight`, `badge-level-10`, `avatar-crown`. A picture here changes the Shop only. Those items
also show at the table, on the profile or in the ranks, which keep their own pictures.
