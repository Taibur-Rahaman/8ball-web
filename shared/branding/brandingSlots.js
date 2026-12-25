// ============================================================
// BRANDING SLOT REGISTRY - EVERY REPLACEABLE IMAGE, DECLARED ONCE
// ============================================================
//
// Step 214B (Sir's order): the platform admin can upload/replace
// ALL images himself - the 8BallX logo and every design/art slot
// used by the Final screens, including future ChatGPT images -
// and change the icon/accent colours from the admin panel.
//
// This module is the single registry both sides read:
//
//   server  server/routes/branding.routes.js validates uploads
//           against these keys and serves overrides;
//   client  src/game3d/ui/branding.js resolves slotUrl(key) to
//           the admin override when one exists, else defaultPath;
//   admin   public/admin/index.html renders its slot list from
//           GET /api/branding, which serialises this registry,
//           so the panel can never drift from the server.
//
// The 46 design slots are the 46 assets referenced by the Final
// artboards and imported to public/assets/design/ (see
// hidden_files/step214-asset-map.md for provenance, byte counts
// and the crop/offset warnings on the sprite sheets). `logo` is
// the 47th slot: the Final design draws the wordmark as text, so
// its defaultPath is null - no upload, text logo, exactly as
// designed; an upload replaces it wherever slotUrl('logo') is
// consulted, and a reset returns to text.
//
// Adding a future slot is one entry here plus the file under
// public/assets/design/ (or defaultPath null for upload-only).
//
// Step404 (2026-12-25): 30 upload-only slots for the Step395
// SVG-code art (8 glossy icons, 4 season frames, 18 badge
// templates), all defaultPath null like logo. No upload = the
// built-in SVG renders exactly as before; an upload replaces
// it at the painters (glossyIcons/frames/badges consult
// branding.js artOverrideUrl); reset returns to the SVG. The
// key derivations below are the single mapping painters and
// tests share, so registry and renderers cannot drift.
// Slot keys are file-name stems and are also the on-disk override
// file names, so they must stay [a-z0-9-] - the server rejects
// anything not in this registry, which is what makes path
// traversal through a slot key impossible.

export const BRANDING_SLOTS = Object.freeze(
[
    {
        "key": "logo",
        "label": "8BallX Logo",
        "defaultPath": null,
        "screens": [
            "FinalSplashL",
            "FinalSplashP",
            "FinalHomeL",
            "FinalHomeP",
            "FinalSignInL",
            "FinalSignInP"
        ],
        "role": "8BallX logo. The Final design renders the wordmark as text, so there is no default image: upload one here and screens that ask slotUrl('logo') show it; reset returns to the text wordmark.",
        "designDims": null
    },
    {
        "key": "avatar-doomsday-8ball",
        "label": "Avatar Doomsday 8ball",
        "defaultPath": "/assets/design/avatar-doomsday-8ball.webp",
        "screens": [
            "FinalAvatarsL",
            "FinalAvatarsP",
            "FinalCuesL",
            "FinalCuesP",
            "FinalHomeL",
            "FinalHomeP"
        ],
        "role": "Doomsday Edition avatar: cracked burning 8-ball (Avatars/Cues matching avatar, Home promo)",
        "designDims": "304x304"
    },
    {
        "key": "avatar-nadia-k",
        "label": "Avatar Nadia K",
        "defaultPath": "/assets/design/avatar-nadia-k.webp",
        "screens": [
            "FinalClubsL",
            "FinalClubsP",
            "FinalFriendsL",
            "FinalFriendsP",
            "FinalHomeL",
            "FinalHomeP",
            "FinalWatchingL"
        ],
        "role": "Player avatar used for Nadia_K",
        "designDims": "98x98"
    },
    {
        "key": "avatar-player-you",
        "label": "Avatar Player You",
        "defaultPath": "/assets/design/avatar-player-you.webp",
        "screens": [
            "FinalBallInHandL",
            "FinalBallInHandP",
            "FinalChallengesL",
            "FinalChallengesP",
            "FinalChatL",
            "FinalChatP",
            "FinalClubsL",
            "FinalClubsP",
            "FinalFirstShotL",
            "FinalFirstShotP",
            "FinalFriendsL",
            "FinalFriendsP",
            "FinalGoalsL",
            "FinalGoalsP",
            "FinalHomeL",
            "FinalHomeP",
            "FinalLoungeL",
            "FinalLoungeP",
            "FinalMatchL",
            "FinalMatchP",
            "FinalOppAwayL",
            "FinalOppAwayP",
            "FinalPracticeL",
            "FinalProfileL",
            "FinalProfileP",
            "FinalRanksL",
            "FinalRanksP",
            "FinalReconnectL",
            "FinalReconnectP",
            "FinalSearchL",
            "FinalSearchP",
            "FinalSettingsL",
            "FinalSettingsP",
            "FinalSpinL",
            "FinalSpinP",
            "FinalVsL",
            "FinalVsP"
        ],
        "role": "Signed-in player ('You') avatar, nav/profile/match headers",
        "designDims": "230x230"
    },
    {
        "key": "avatar-rafi-88",
        "label": "Avatar Rafi 88",
        "defaultPath": "/assets/design/avatar-rafi-88.webp",
        "screens": [
            "FinalBallInHandL",
            "FinalBallInHandP",
            "FinalClubsL",
            "FinalClubsP",
            "FinalFriendsL",
            "FinalFriendsP",
            "FinalHomeL",
            "FinalHomeP",
            "FinalLoungeL",
            "FinalLoungeP",
            "FinalMatchL",
            "FinalMatchP",
            "FinalOppAwayL",
            "FinalOppAwayP",
            "FinalReconnectL",
            "FinalReconnectP",
            "FinalVsL",
            "FinalVsP"
        ],
        "role": "Player avatar used for Rafi_88",
        "designDims": "98x98"
    },
    {
        "key": "avatar-tanvir-pool",
        "label": "Avatar Tanvir Pool",
        "defaultPath": "/assets/design/avatar-tanvir-pool.webp",
        "screens": [
            "FinalClubsL",
            "FinalClubsP",
            "FinalFriendsL",
            "FinalFriendsP",
            "FinalHomeL"
        ],
        "role": "Player avatar used for TanvirPool",
        "designDims": "98x98"
    },
    {
        "key": "background-lounge-hall",
        "label": "Background Lounge Hall",
        "defaultPath": "/assets/design/background-lounge-hall.webp",
        "screens": [
            "FinalCreateAccountL",
            "FinalCreateAccountP",
            "FinalLoungeL",
            "FinalLoungeP",
            "FinalSearchL",
            "FinalSearchP",
            "FinalSignInL",
            "FinalSignInP"
        ],
        "role": "Empty pool-lounge hall background (SignIn/CreateAccount/Lounge/Search)",
        "designDims": "1672x941"
    },
    {
        "key": "cue-sprite-sheet-large",
        "label": "Cue Sprite Sheet Large",
        "defaultPath": "/assets/design/cue-sprite-sheet-large.webp",
        "screens": [
            "FinalCuesL",
            "FinalCuesP",
            "FinalHomeP"
        ],
        "role": "Cue preview sprite sheet, 10 cues stacked vertically, cropped by translateY in Cues/Home Doomsday promo (do not resize without redoing offsets)",
        "designDims": "1020x1320"
    },
    {
        "key": "cue-sprite-sheet-small",
        "label": "Cue Sprite Sheet Small",
        "defaultPath": "/assets/design/cue-sprite-sheet-small.webp",
        "screens": [
            "FinalCuesL",
            "FinalCuesP"
        ],
        "role": "Cue list sprite sheet, 10 cues stacked vertically, cropped by top offset in Cues (do not resize without redoing offsets)",
        "designDims": "348x660"
    },
    {
        "key": "hero-london-table",
        "label": "Hero London Table",
        "defaultPath": "/assets/design/hero-london-table.webp",
        "screens": [
            "FinalHomeL",
            "FinalHomeP",
            "FinalVsP"
        ],
        "role": "Home 1-on-1 PLAY hero / VS portrait background: London table by the river/Eye",
        "designDims": "1536x1024"
    },
    {
        "key": "icon-challenge-crossed-cues",
        "label": "Icon Challenge Crossed Cues",
        "defaultPath": "/assets/design/icon-challenge-crossed-cues.webp",
        "screens": [
            "FinalFriendsL",
            "FinalFriendsP",
            "FinalHomeL",
            "FinalHomeP",
            "FinalLoungeL",
            "FinalLoungeP"
        ],
        "role": "Crossed cues + 8-ball icon (Home Challenge tile, Friends invite, Lounge)",
        "designDims": "1254x1254"
    },
    {
        "key": "icon-daily-spin-wheel",
        "label": "Icon Daily Spin Wheel",
        "defaultPath": "/assets/design/icon-daily-spin-wheel.webp",
        "screens": [
            "FinalHomeL",
            "FinalHomeP"
        ],
        "role": "Daily Spin tile wheel icon (Home)",
        "designDims": "295x282"
    },
    {
        "key": "icon-hourly-bonus-lightning",
        "label": "Icon Hourly Bonus Lightning",
        "defaultPath": "/assets/design/icon-hourly-bonus-lightning.webp",
        "screens": [
            "FinalSpinL",
            "FinalSpinP"
        ],
        "role": "Lightning bolt Hourly Bonus icon (Spin)",
        "designDims": "165x130"
    },
    {
        "key": "icon-knockouts-trophy",
        "label": "Icon Knockouts Trophy",
        "defaultPath": "/assets/design/icon-knockouts-trophy.webp",
        "screens": [
            "FinalHomeL",
            "FinalHomeP"
        ],
        "role": "Gold trophy cup, Home Knockouts tile (.m-trophy mask + img)",
        "designDims": "1254x1254"
    },
    {
        "key": "icon-season-pass-shield",
        "label": "Icon Season Pass Shield",
        "defaultPath": "/assets/design/icon-season-pass-shield.webp",
        "screens": [
            "FinalHomeL",
            "FinalProfileP"
        ],
        "role": "Gold shield/star Season Pass icon",
        "designDims": "305x240"
    },
    {
        "key": "icon-win-box-chest",
        "label": "Icon Win Box Chest",
        "defaultPath": "/assets/design/icon-win-box-chest.webp",
        "screens": [
            "FinalSpinL",
            "FinalSpinP"
        ],
        "role": "Win Box treasure-chest icon (Spin)",
        "designDims": "215x140"
    },
    {
        "key": "icon-world-chat",
        "label": "Icon World Chat",
        "defaultPath": "/assets/design/icon-world-chat.webp",
        "screens": [
            "FinalHomeL",
            "FinalHomeP"
        ],
        "role": "World Chat globe + speech-bubble icon (Home)",
        "designDims": "240x240"
    },
    {
        "key": "robot-practice-cpu",
        "label": "Robot Practice Cpu",
        "defaultPath": "/assets/design/robot-practice-cpu.webp",
        "screens": [
            "FinalFirstShotL",
            "FinalFirstShotP",
            "FinalHomeL",
            "FinalHomeP",
            "FinalPracticeL",
            "FinalPracticeP"
        ],
        "role": "Robot CPU opponent (Practice hero, Home Practice tile, FirstShot Computer)",
        "designDims": "1254x1254"
    },
    {
        "key": "spin-wheel-face",
        "label": "Spin Wheel Face",
        "defaultPath": "/assets/design/spin-wheel-face.webp",
        "screens": [
            "FinalSpinL",
            "FinalSpinP"
        ],
        "role": "Daily Spin rotating wheel face (star/gift/mystery/cue slices)",
        "designDims": "452x452"
    },
    {
        "key": "spin-wheel-frame",
        "label": "Spin Wheel Frame",
        "defaultPath": "/assets/design/spin-wheel-frame.webp",
        "screens": [
            "FinalSpinL",
            "FinalSpinP"
        ],
        "role": "Daily Spin wheel frame/ring with pointer and centre 8-ball (overlay over wheel face)",
        "designDims": "545x535"
    },
    {
        "key": "splash-landscape",
        "label": "Splash Landscape",
        "defaultPath": "/assets/design/splash-landscape.webp",
        "screens": [
            "FinalSplashL"
        ],
        "role": "Splash screen background, landscape",
        "designDims": "1774x887"
    },
    {
        "key": "splash-portrait",
        "label": "Splash Portrait",
        "defaultPath": "/assets/design/splash-portrait.webp",
        "screens": [
            "FinalSplashP"
        ],
        "role": "Splash screen background, portrait",
        "designDims": "898x1751"
    },
    {
        "key": "table-ball-in-hand-landscape",
        "label": "Table Ball In Hand Landscape",
        "defaultPath": "/assets/design/table-ball-in-hand-landscape.jpg",
        "screens": [
            "FinalBallInHandL"
        ],
        "role": "Ball-in-hand table render, landscape (+ magnifier crop)",
        "designDims": "1767x960"
    },
    {
        "key": "table-ball-in-hand-portrait",
        "label": "Table Ball In Hand Portrait",
        "defaultPath": "/assets/design/table-ball-in-hand-portrait.jpg",
        "screens": [
            "FinalBallInHandP"
        ],
        "role": "Ball-in-hand table render, portrait (+ magnifier crop)",
        "designDims": "960x1767"
    },
    {
        "key": "table-first-shot-landscape",
        "label": "Table First Shot Landscape",
        "defaultPath": "/assets/design/table-first-shot-landscape.jpg",
        "screens": [
            "FinalFirstShotL"
        ],
        "role": "First-shot/break table render, landscape (alt: racked for the break)",
        "designDims": "1767x960"
    },
    {
        "key": "table-first-shot-portrait",
        "label": "Table First Shot Portrait",
        "defaultPath": "/assets/design/table-first-shot-portrait.jpg",
        "screens": [
            "FinalFirstShotP"
        ],
        "role": "First-shot/break table render, portrait (alt: racked for the break)",
        "designDims": "960x1767"
    },
    {
        "key": "table-match-landscape",
        "label": "Table Match Landscape",
        "defaultPath": "/assets/design/table-match-landscape.jpg",
        "screens": [
            "FinalInstallL",
            "FinalMatchL",
            "FinalOppAwayL",
            "FinalReconnectL",
            "FinalWinL"
        ],
        "role": "Match table render, landscape (4 into top middle pocket; also Best Shot crop)",
        "designDims": "1767x960"
    },
    {
        "key": "table-match-portrait",
        "label": "Table Match Portrait",
        "defaultPath": "/assets/design/table-match-portrait.jpg",
        "screens": [
            "FinalInstallP",
            "FinalMatchP",
            "FinalOppAwayP",
            "FinalReconnectP",
            "FinalWinP"
        ],
        "role": "Match table render, portrait (4 into right middle pocket; also Best Shot crop)",
        "designDims": "960x1767"
    },
    {
        "key": "table-watching-landscape",
        "label": "Table Watching Landscape",
        "defaultPath": "/assets/design/table-watching-landscape.jpg",
        "screens": [
            "FinalWatchingL"
        ],
        "role": "Watching/spectate table render, landscape (called top-right pocket)",
        "designDims": "1767x960"
    },
    {
        "key": "table-watching-portrait",
        "label": "Table Watching Portrait",
        "defaultPath": "/assets/design/table-watching-portrait.jpg",
        "screens": [
            "FinalWatchingP"
        ],
        "role": "Watching/spectate table render, portrait (called pocket marked)",
        "designDims": "960x1767"
    },
    {
        "key": "venue-cairo-nile-lounge",
        "label": "Venue Cairo Nile Lounge",
        "defaultPath": "/assets/design/venue-cairo-nile-lounge.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: CAIRO Nile Lounge (entry 128 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-dubai-sky-lounge",
        "label": "Venue Dubai Sky Lounge",
        "defaultPath": "/assets/design/venue-dubai-sky-lounge.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: DUBAI Sky Lounge (entry 256 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-istanbul-bosphorus-hall",
        "label": "Venue Istanbul Bosphorus Hall",
        "defaultPath": "/assets/design/venue-istanbul-bosphorus-hall.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: ISTANBUL Bosphorus Hall (entry 4,096 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-jakarta-ring-of-fire",
        "label": "Venue Jakarta Ring Of Fire",
        "defaultPath": "/assets/design/venue-jakarta-ring-of-fire.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: JAKARTA Ring of Fire (entry 32 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-las-vegas-neon-room",
        "label": "Venue Las Vegas Neon Room",
        "defaultPath": "/assets/design/venue-las-vegas-neon-room.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: LAS VEGAS Neon Room (entry 16 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-lisbon-summer-club",
        "label": "Venue Lisbon Summer Club",
        "defaultPath": "/assets/design/venue-lisbon-summer-club.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: LISBON Summer Club (entry 4 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-london-downtown",
        "label": "Venue London Downtown",
        "defaultPath": "/assets/design/venue-london-downtown.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: LONDON Downtown (entry 1 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-manhattan-penthouse",
        "label": "Venue Manhattan Penthouse",
        "defaultPath": "/assets/design/venue-manhattan-penthouse.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: MANHATTAN Penthouse (entry 32,768 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-monaco-riviera-club",
        "label": "Venue Monaco Riviera Club",
        "defaultPath": "/assets/design/venue-monaco-riviera-club.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: MONACO Riviera Club (entry 16,384 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-paris-rooftop-club",
        "label": "Venue Paris Rooftop Club",
        "defaultPath": "/assets/design/venue-paris-rooftop-club.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: PARIS Rooftop Club (entry 1,024 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-rio-carnival-club",
        "label": "Venue Rio Carnival Club",
        "defaultPath": "/assets/design/venue-rio-carnival-club.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: RIO Carnival Club (entry 2,048 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-shanghai-bund-club",
        "label": "Venue Shanghai Bund Club",
        "defaultPath": "/assets/design/venue-shanghai-bund-club.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: SHANGHAI Bund Club (entry 512 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-sydney-harbour-lounge",
        "label": "Venue Sydney Harbour Lounge",
        "defaultPath": "/assets/design/venue-sydney-harbour-lounge.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: SYDNEY Harbour Lounge (entry 2 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-tokyo-lantern-hall",
        "label": "Venue Tokyo Lantern Hall",
        "defaultPath": "/assets/design/venue-tokyo-lantern-hall.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: TOKYO Lantern Hall (entry 8 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-toronto-lakeshore-suite",
        "label": "Venue Toronto Lakeshore Suite",
        "defaultPath": "/assets/design/venue-toronto-lakeshore-suite.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: TORONTO Lakeshore Suite (entry 64 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "venue-venice-masquerade-hall",
        "label": "Venue Venice Masquerade Hall",
        "defaultPath": "/assets/design/venue-venice-masquerade-hall.webp",
        "screens": [
            "FinalKnockoutsL",
            "FinalKnockoutsP",
            "FinalTableL",
            "FinalTableP",
            "FinalVenuesL",
            "FinalVenuesP"
        ],
        "role": "Venue card/table render: VENICE Masquerade Hall (entry 8,192 USDT)",
        "designDims": "1902x827"
    },
    {
        "key": "vs-london-table-landscape",
        "label": "VS London Table Landscape",
        "defaultPath": "/assets/design/vs-london-table-landscape.webp",
        "screens": [
            "FinalVsL"
        ],
        "role": "VS screen background, landscape: London table by the river/Eye",
        "designDims": "1902x827"
    },
    {
        "key": "icon-glossy-wallet",
        "label": "Glossy Icon Wallet",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy wallet icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('wallet') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-bell",
        "label": "Glossy Icon Notifications",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy bell icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('bell') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-gear",
        "label": "Glossy Icon Settings",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy gear icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('gear') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-friends",
        "label": "Glossy Icon Friends",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy friends icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('friends') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-clubs",
        "label": "Glossy Icon Clubs",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy clubs icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('clubs') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-ranks",
        "label": "Glossy Icon Ranks",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy ranks icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('ranks') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-shop",
        "label": "Glossy Icon Shop",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy shop icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('shop') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "icon-glossy-chat",
        "label": "Glossy Icon Chat",
        "defaultPath": null,
        "screens": [
            "Home",
            "CurrencyHud"
        ],
        "role": "Step395 glossy chat icon (built-in SVG in glossyIcons.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintIcon('chat') renders; reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "frame-bronze",
        "label": "Season Frame Bronze",
        "defaultPath": null,
        "screens": [
            "Seasons"
        ],
        "role": "Step395 Bronze season profile frame (built-in SVG ring in frames.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/WebP with transparent centre, square) replaces it wherever paintFrame('frame-bronze') renders; reset returns to the SVG.",
        "designDims": "512x512"
    },
    {
        "key": "frame-silver",
        "label": "Season Frame Silver",
        "defaultPath": null,
        "screens": [
            "Seasons"
        ],
        "role": "Step395 Silver season profile frame (built-in SVG ring in frames.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/WebP with transparent centre, square) replaces it wherever paintFrame('frame-silver') renders; reset returns to the SVG.",
        "designDims": "512x512"
    },
    {
        "key": "frame-gold",
        "label": "Season Frame Gold",
        "defaultPath": null,
        "screens": [
            "Seasons"
        ],
        "role": "Step395 Gold season profile frame (built-in SVG ring in frames.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/WebP with transparent centre, square) replaces it wherever paintFrame('frame-gold') renders; reset returns to the SVG.",
        "designDims": "512x512"
    },
    {
        "key": "frame-diamond",
        "label": "Season Frame Diamond",
        "defaultPath": null,
        "screens": [
            "Seasons"
        ],
        "role": "Step395 Diamond season profile frame (built-in SVG ring in frames.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/WebP with transparent centre, square) replaces it wherever paintFrame('frame-diamond') renders; reset returns to the SVG.",
        "designDims": "512x512"
    },
    {
        "key": "badge-level-10",
        "label": "Badge Level 10",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 10' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-10' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-20",
        "label": "Badge Level 20",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 20' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-20' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-30",
        "label": "Badge Level 30",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 30' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-30' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-40",
        "label": "Badge Level 40",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 40' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-40' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-50",
        "label": "Badge Level 50",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 50' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-50' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-60",
        "label": "Badge Level 60",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 60' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-60' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-70",
        "label": "Badge Level 70",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 70' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-70' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-80",
        "label": "Badge Level 80",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 80' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-80' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-90",
        "label": "Badge Level 90",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 90' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-90' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-level-100",
        "label": "Badge Level 100",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Level 100' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'level-100' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-season-bronze",
        "label": "Badge Season Bronze",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Season Bronze' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'season-bronze' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-season-silver",
        "label": "Badge Season Silver",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Season Silver' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'season-silver' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-season-gold",
        "label": "Badge Season Gold",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Season Gold' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'season-gold' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-season-diamond",
        "label": "Badge Season Diamond",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Season Diamond' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'season-diamond' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-box-rack",
        "label": "Badge Lucky Rack",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Lucky Rack' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'box-rack' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-box-cue",
        "label": "Badge Silver Cue",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Silver Cue' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'box-cue' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-box-crown",
        "label": "Badge Box Crown",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Box Crown' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'box-crown' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    },
    {
        "key": "badge-box-eight",
        "label": "Badge Golden Eight",
        "defaultPath": null,
        "screens": [
            "Profile",
            "Shop",
            "Seasons"
        ],
        "role": "Badge emblem 'Golden Eight' (built-in SVG shield in badges.js). Upload-only slot: no upload keeps the built-in SVG; an upload (PNG/JPG/WebP, square) replaces it wherever paintBadge/paintBadgeTemplate renders template 'box-eight' (seasonal stamped ids share their template slot); reset returns to the SVG.",
        "designDims": "256x256"
    }
].map((slot) => Object.freeze({
    ...slot,
    screens: Object.freeze(slot.screens)
})));

export const BRANDING_SLOT_BY_KEY = Object.freeze(
    Object.fromEntries(BRANDING_SLOTS.map((s) => [s.key, s])));

export function isBrandingSlotKey(key) {
    return typeof key === "string" &&
        Object.prototype.hasOwnProperty.call(BRANDING_SLOT_BY_KEY, key);
}

/** Step404 slot key for a glossy icon name (resolved, no alias). */
export function glossyIconSlotKey(name) {
    return typeof name === "string" && name
        ? `icon-glossy-${name}` : null;
}

/** Step404 slot key for a season frame id (the id is the key). */
export function frameSlotKey(frameId) {
    return typeof frameId === "string" && frameId ? frameId : null;
}

/** Step404 slot key for a badge TEMPLATE id. */
export function badgeSlotKey(templateId) {
    return typeof templateId === "string" && templateId
        ? `badge-${templateId}` : null;
}

/**
 * Theme colour tokens the admin may change. This is an ALLOWLIST:
 * the server rejects any token not listed here and any value that
 * is not a #RGB / #RRGGBB hex colour, and the client re-checks
 * both before touching a CSS variable. Defaults are the Arena
 * palette values (src/game3d/ui/arenaTokens.js), so with zero
 * admin changes the applied variables are byte-identical to the
 * shipped design.
 *
 * cssVars: the --arena-* variable screens already use, plus a
 * --brand-* alias new screens should prefer. `icon` has no
 * shipped variable yet (icons are inline SVG inheriting
 * currentColor), so it only declares the alias.
 */
export const THEME_TOKENS = Object.freeze([
    Object.freeze({
        key: "accent",
        label: "Accent / lime (primary action)",
        defaultValue: "#C6FF5A",
        cssVars: Object.freeze(["--arena-lime", "--brand-accent"])
    }),
    Object.freeze({
        key: "gold",
        label: "Gold (USDT / prizes / premium)",
        defaultValue: "#F7D250",
        cssVars: Object.freeze(["--arena-gold", "--brand-gold"])
    }),
    Object.freeze({
        key: "bg",
        label: "Background",
        defaultValue: "#050605",
        cssVars: Object.freeze(["--arena-bg", "--brand-bg"])
    }),
    Object.freeze({
        key: "card",
        label: "Card surface",
        defaultValue: "#0B0E0A",
        cssVars: Object.freeze(["--arena-card-1", "--brand-card"])
    }),
    Object.freeze({
        key: "text",
        label: "Text",
        defaultValue: "#EDEFE8",
        cssVars: Object.freeze(["--arena-text", "--brand-text"])
    }),
    Object.freeze({
        key: "icon",
        label: "Icon colour",
        defaultValue: "#9BE22D",
        cssVars: Object.freeze(["--brand-icon"])
    })
]);

export const THEME_TOKEN_BY_KEY = Object.freeze(
    Object.fromEntries(THEME_TOKENS.map((t) => [t.key, t])));

const HEX_SHAPE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Normalise a hex colour to uppercase #RRGGBB, or null when the
 * value is not exactly a hex colour. Shared by server (reject)
 * and client (ignore) so both apply the same rule.
 */
export function normaliseHexColour(value) {
    if (typeof value !== "string" || !HEX_SHAPE.test(value.trim())) {
        return null;
    }
    let hex = value.trim().slice(1).toUpperCase();
    if (hex.length === 3) {
        hex = hex.split("").map((c) => c + c).join("");
    }
    return "#" + hex;
}

export default BRANDING_SLOTS;
