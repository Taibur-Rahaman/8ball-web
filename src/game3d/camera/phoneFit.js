// The biggest table a page can hold, at its true shape, with the wire rack for potted balls at its end, and the room the
// buttons get around it. The rack is below the table when the phone is upright and on its right when it's sideways.
//
// Sums are in table units. The playing field is 4.8 x 9.6; with rails and frame the table is 6 x 10.8.
// Those two numbers never change, so the table can't be stretched. Only the size of one unit, in px, does.
const WIDE = 6;        // table with rails, short side
const LONG = 10.8;     // table with rails, long side
export const RACK_ROOM = 0.57; // what the rack for potted balls needs past the end of the table (RackUnderTable.js)
const COLUMN = 54;     // the button column beside an upright table, px
const PANEL = 56;      // the narrowest button panel beside a sideways table, px
const CARD = 78;       // the narrowest player card beside a sideways table, px
const LOW_CARD = 104;  // the same on the shortest pages, where the card has to be low and wide

const CLASSES = ['roomy', 'short', 'tight', 'sideways', 'beside', 'wide', 'titled', 'flat', 'thin', 'slim', 'low'];
const VALUES = ['head', 'clock', 'home', 'bar', 'left', 'right', 'edge-left', 'edge-right', 'card-left', 'card-right', 'rail', 'x', 'unit', 'shift'];

const clamp = (low, value, high) => Math.max(low, Math.min(value, high));
const edge = (inset, name) => Math.max(0, Number(inset && inset[name]) || 0);

const touch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Phone pages, opened folding phones held upright, and tablets held upright. A tall window on a computer isn't one. */
export function isPhonePage(width, height) {
  return Math.min(width, height) <= 520 || (height > width && (height <= 900 || (height <= 1500 && touch())));
}

/**
 * What GameplayCamera.setSafeArea() gets: the room to keep free around the table and its rack, in px.
 * inset: the phone's own edges, { top, right, bottom, left } (safe-area insets).
 */
export function tableRoom(width, height, inset = {}) {
  if (isPhonePage(width, height)) return { ...phoneFit(width, height, inset), alignX: 0.5, alignY: 0.5, tight: true };
  // computers, and tablets held sideways: the player cards above, a strip of buttons on both sides, called pocket and messages below
  const some = (name, less, most) => Math.min(Math.max(0, edge(inset, name) - less), most);
  return { top: 104 + some('top', 6, 14), right: 120 + some('right', 6, 8), bottom: 66 + some('bottom', 0, 8), left: 120 + some('left', 0, 8),
    alignX: 0.5, alignY: 0.5, tight: false };
}

/** The same for a phone page, with everything phone-fixes.css needs to set the buttons around the table. */
export function phoneFit(width, height, inset = {}) {
  return height > width ? upright(width, height, inset) : sideways(width, height, inset);
}

function upright(width, height, inset) {
  const clock = edge(inset, 'top');
  const home = Math.min(edge(inset, 'bottom'), 14);
  const left = 2 + Math.min(edge(inset, 'left'), 8);
  const column = COLUMN + Math.min(Math.max(0, edge(inset, 'right') - 6), 8);
  const deep = LONG + RACK_ROOM;                             // table and rack
  const full = (width - left - column) / WIDE;               // one unit, when the table fills the width
  const room = height - clock - home - deep * full;          // the height left for everything else

  let mode, head, foot;
  if (room >= 198) [mode, head, foot] = ['roomy', 150, 48];                     // tall pages, as they are now
  else if (room >= 122) [mode, head, foot] = ['short', 84, 48];                 // EXIT and chat go into the column
  else [mode, head, foot] = ['tight', clamp(48, Math.floor(room - 2), 100), 2]; // so does the called-pocket box

  const top = clock + head, bottom = home + foot;
  const unit = Math.min(full, (height - top - bottom) / deep);
  const spare = width - left - column - unit * WIDE;         // on the shortest pages a few px, for the rack
  const wider = spare <= 24 ? spare : 0;                     // the button column takes them, so no gap is left
  const right = column + wider;
  const rail = top + (height - top - bottom - unit * deep) / 2;
  const x = left + (width - left - right - unit * WIDE) / 2;
  return { mode, top, right, bottom, left, head, clock, home, unit, rail, x, shift: wider / 2,
    titled: mode !== 'tight' || head >= 84, flat: mode === 'tight' && head < 66, thin: mode === 'tight' && head < 56 };
}

function sideways(width, height, inset) {
  const L = Math.max(2, edge(inset, 'left')), R = Math.max(2, edge(inset, 'right'));
  // where a player card can start: into the round corner of the glass, clear of the notch lower down
  const corner = (e) => (e > 40 ? Math.max(height < 360 ? 34 : 22, e - 25) : Math.max(4, e));
  const cardLeft = corner(L), cardRight = corner(R);

  // Wide pages: the cards stand beside the table, in the corners, and the table gets the whole height. The rack stands
  // between the table and the panel on the right.
  const short = height < 306, least = (short ? LOW_CARD : CARD) + 3;
  const beside = place(2, Math.max(L + PANEL, cardLeft + least), Math.max(R + PANEL + 3, cardRight + least));
  const card = Math.min(beside.left - cardLeft, beside.right - cardRight) - 3;
  // Old, stubby phones (16:9): the cards above it, or the table would be smaller.
  const above = place(44, L + PANEL, R + PANEL + 3);
  const useBeside = beside.unit > above.unit * 0.985;

  return { mode: useBeside ? 'beside' : 'sideways', ...(useBeside ? beside : above), clock: 0, home: 0, shift: 0,
    edgeLeft: L, edgeRight: R, cardLeft, cardRight, low: useBeside && (short || (height < 320 && card >= LOW_CARD)),
    slim: !useBeside && Math.min(above.left - L, above.right - R) < 76 };

  function place(top, left, right) {
    const bottom = 2, long = LONG + RACK_ROOM, free = width - left - right;
    const unit = Math.min((height - top - bottom) / WIDE, free / long);
    const spare = Math.max(0, free - unit * long) / 2;       // the two panels share what is left
    const rail = top + (height - top - bottom - unit * WIDE) / 2;
    return { top, bottom, left: left + spare, right: right + spare, head: top, unit, rail, x: left + spare };
  }
}

/** Puts the result on the app element: one class per layout and the sizes phone-fixes.css works with. */
export function applyTableFit(app, width, height, inset = {}) {
  if (!app || !app.classList || !app.style) return null;
  for (const name of CLASSES) app.classList.remove(`p3d-fit--${name}`);
  for (const name of VALUES) app.style.removeProperty(`--fit-${name}`);
  if (!(width > 0 && height > 0)) return null;
  if (!isPhonePage(width, height)) { app.classList.add('p3d-fit--wide'); return null; }
  const fit = phoneFit(width, height, inset);
  app.classList.add(`p3d-fit--${fit.mode}`);
  for (const name of ['titled', 'flat', 'thin', 'slim', 'low']) if (fit[name]) app.classList.add(`p3d-fit--${name}`);
  const put = (name, value) => app.style.setProperty(`--fit-${name}`, `${Math.round(value * 100) / 100}px`);
  put('head', fit.head); put('clock', fit.clock); put('home', fit.home); put('bar', edge(inset, 'bottom'));
  put('left', fit.left); put('right', fit.right); put('edge-left', fit.edgeLeft ?? 2); put('edge-right', fit.edgeRight ?? 2);
  put('card-left', fit.cardLeft ?? 4); put('card-right', fit.cardRight ?? 4);
  put('rail', fit.rail); put('x', fit.x); put('unit', fit.unit); put('shift', fit.shift);
  return fit;
}
