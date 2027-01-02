# Pictures for the Shop

Save a picture here under the name of its place, for example `effect-shot-trail.webp`, and build.
The Shop shows it by itself. No code has to change.

- Name: the place's name plus `.webp`, `.png` or `.jpg`.
- Size: 512 x 512 px with a see-through background.
- Weight: WebP under about 100 KB each, so phones load them fast.

A place without a file here shows the picture the game already has. If there is none, it shows a
quiet line drawing. To go back, delete the file.

| Place | Names |
| --- | --- |
| Effects | `effect-shot-trail` `effect-pocket-glow` `effect-break-burst` `effect-win-shower` |
| Balls on Featured and Balls | `ball-` plus the name, for example `ball-high-tide` |
| Cues on Featured and Cues | `cue-` plus the name, for example `cue-polar-lance` |
| Empty Inventory | `empty-all` `empty-cue` `empty-effect` `empty-badge` `empty-avatar` |

Cues you can own and badges have a place too: `cue-` or `badge-` plus the id, for example
`cue-midnight` or `badge-level-10`. Such a picture changes the Shop only. Those items also show at
the table, on the profile or in the ranks, which keep their own pictures.

Avatars are the exception: an avatar has to look the same everywhere, so the Shop shows the game's
own picture and not the `avatar-` files here. (The Shop showed a knight for the shark.)

Not used since 2 January 2027: `featured-hero` (the banner shows the Doomsday cue itself) and the
`royal-` frames, stage and tab icons. Only the two curtain backgrounds are.
