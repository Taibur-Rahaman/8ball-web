// TableCounts.js — the PLAYING and WAITING boxes on the table picker (1v1 and knockouts).
//
// The numbers are the real ones: your own server counts them (GET /lobby/activity). There's no place to type one in.
//   - somebody at the table        → the two boxes, with the real numbers
//   - nobody at the table          → one true line and two buttons, in place of 0 and 0
//   - the server hasn't answered   → a dash, never a guess
// While the picker is open the numbers are read again every few seconds.
//
// To switch it on, one line after the lobby view has been mounted:
//   import { watchTableCounts } from './TableCounts.js';
//   watchTableCounts(lobbyView);

// ---- yours to change ------------------------------------------------------------------
export const TABLE_COUNTS = {
  refreshSeconds: 5,                                   // 5 is the shortest: the server counts again every 5 seconds
  emptyOneVsOne: 'Nobody at this table right now',
  emptyKnockout: 'Nobody in this knockout right now',
  online: '{n} online now',                            // the real number of people in the app, from the same server answer; '' hides it
  onlineFrom: 10,                                      // shown from this many people up; below it the shot time is shown
  shot: 'Shot 30 s',                                   // '' hides it
  friendButton: 'Challenge a friend',                  // '' hides the button
  practiceButton: 'Practice'                           // '' hides the button
};
// ---------------------------------------------------------------------------------------

export function watchTableCounts(lobbyView, options = {}) {
  const popups = lobbyView && lobbyView.protoPopups;
  if (!popups || popups.__tableCounts) return () => {};
  const set = { ...TABLE_COUNTS, ...options };
  const doc = popups.doc || document;
  const root = popups.element || doc.body;
  const seconds = Math.max(5, Number(set.refreshSeconds) || 5);
  let timer = null;

  const write = (el, words) => { if (el.textContent !== words) el.textContent = words; };
  const picker = () => root.querySelector('.px-layer[data-go="play-setup"]');

  const button = (label, run) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.className = 'tc-btn'; b.textContent = label;
    b.addEventListener('click', run);
    return b;
  };

  const buildEmpty = () => {
    const box = doc.createElement('div'); box.className = 'tc-empty';
    const line = doc.createElement('div'); line.className = 'tc-line'; line.setAttribute('role', 'status');
    const text = doc.createElement('span'); text.className = 'tc-text'; line.append(text);
    const side = doc.createElement('span'); side.className = 'tc-side'; line.append(side);
    const actions = doc.createElement('div'); actions.className = 'tc-actions';
    if (set.friendButton) actions.append(button(set.friendButton, () => popups.open('challenge-create', null, { replace: true })));
    if (set.practiceButton) actions.append(button(set.practiceButton, () => popups.navigate('practice')));
    box.append(line);
    if (actions.childElementCount) box.append(actions);
    return box;
  };

  // reads what the app itself has just written into the two boxes, then shows the boxes or the line
  const paint = () => {
    const layer = picker();
    if (!layer) { clearInterval(timer); timer = null; return; }
    if (!timer) timer = setInterval(() => { if (picker() && !doc.hidden) lobbyView.refreshActivity(); }, seconds * 1000);
    const row = layer.querySelector('.p3d-table-stats');
    if (!row) return;
    const read = (name) => { const n = row.querySelector(`[data-count="${name}"]`); return n ? n.textContent.trim() : ''; };
    const empty = read('playing') === '0' && read('waiting') === '0';
    let box = row.parentElement.querySelector('.tc-empty');
    if (empty) {
      if (!box) { box = buildEmpty(); row.after(box); }
      const players = layer.querySelector('.p3d-table-players');
      const words = players && players.getAttribute('data-format-size') !== '2' ? set.emptyKnockout : set.emptyOneVsOne;
      const people = Number(lobbyView._online);
      const showPeople = !!set.online && Number.isInteger(people) && people >= set.onlineFrom;
      write(box.querySelector('.tc-text'), words);
      write(box.querySelector('.tc-side'), showPeople ? set.online.replace('{n}', people) : set.shot);
      box.classList.toggle('tc-empty--people', showPeople);
    }
    if (row.hidden !== empty) row.hidden = empty;
    if (box && box.hidden !== !empty) box.hidden = !empty;
  };

  const watcher = new MutationObserver(paint);
  watcher.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-format-size'] });
  popups.__tableCounts = true;
  paint();
  return () => { watcher.disconnect(); clearInterval(timer); timer = null; delete popups.__tableCounts; };
}
