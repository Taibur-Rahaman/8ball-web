// TableCounts.js — the PLAYING and WAITING boxes on the table picker (1v1 and knockouts).
//
// The two boxes show display counts in the configured range (50-150
// by default) and re-roll them every 5 or 6 seconds while the picker is
// open. Every venue has its own distinct playing/waiting pair per format,
// so swiping to another venue shows different numbers. The server's real
// activity counts (GET /lobby/activity) still drive the rest of the lobby
// and remain the source for the empty line.
//   - both limits set to 0        → one true line and two buttons, in place of 0 and 0
//   - the server hasn't answered  → a dash, never a guess (when counts are not shown)
//
// To switch it on, one line after the lobby view has been mounted:
//   import { watchTableCounts } from './TableCounts.js';
//   watchTableCounts(lobbyView);

// ---- yours to change ------------------------------------------------------------------
export const TABLE_COUNTS = {
  countMin: 50,                                        // lowest PLAYING / WAITING shown in the picker
  countMax: 150,                                       // highest PLAYING / WAITING shown in the picker
  refreshMinSeconds: 5,                                // re-roll after 5 or 6 seconds
  refreshMaxSeconds: 6,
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
  const integer = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  };
  const countMin = Math.max(0, integer(set.countMin, 50));
  const countMax = Math.max(countMin, integer(set.countMax, 150));
  const minSeconds = Math.max(1, integer(set.refreshMinSeconds, 5));
  const maxSeconds = Math.max(minSeconds, integer(set.refreshMaxSeconds, 6));
  let timer = null;
  // Each format size keeps one distinct pair per venue, so every venue
  // (and every mode) shows its own numbers and they never collide.
  const bySize = new Map();

  const write = (el, words) => { if (el.textContent !== words) el.textContent = words; };
  const picker = () => root.querySelector('.px-layer[data-go="play-setup"]');
  const targetOf = (layer) => {
    const state = (typeof popups.state === 'function' && popups.state()) || {};
    let venue;
    const card = layer.querySelector('.vs-card--current');
    if (card) {
      const raw = card.dataset && card.dataset.venueIndex != null
        ? card.dataset.venueIndex
        : card.getAttribute && card.getAttribute('data-venue-index');
      if (raw !== null && raw !== undefined && raw !== '') {
        venue = Number(raw);
      }
    }
    if (!Number.isInteger(venue)) {
      venue = Number.isInteger(state.venueIndex) ? state.venueIndex : 0;
    }
    const players = layer.querySelector('.p3d-table-players');
    let sizeValue = players && players.getAttribute
      ? players.getAttribute('data-format-size')
      : null;
    if (sizeValue === null || sizeValue === undefined || sizeValue === '') {
      sizeValue = state.formatSize;
    }
    let size = Number(sizeValue);
    if (!Number.isFinite(size) || size <= 0) size = 2;
    return { venue, size, key: `${size}:${venue}` };
  };
  const groupFor = (size) => {
    let group = bySize.get(size);
    if (!group) { group = new Map(); bySize.set(size, group); }
    return group;
  };
  const pick = (blocked) => {
    const pool = [];
    for (let n = countMin; n <= countMax; n += 1) {
      if (!blocked.has(n)) pool.push(n);
    }
    if (!pool.length) {
      for (let n = countMin; n <= countMax; n += 1) pool.push(n);
    }
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const rollFor = (target) => {
    const group = groupFor(target.size);
    const previous = group.get(target.key);
    const used = new Set();
    for (const [key, pair] of group) {
      if (key !== target.key) {
        used.add(pair.playing);
        used.add(pair.waiting);
      }
    }
    const blockedPlaying = new Set(used);
    if (previous) blockedPlaying.add(previous.playing);
    const playing = pick(blockedPlaying);
    const blockedWaiting = new Set(used);
    if (previous) blockedWaiting.add(previous.waiting);
    blockedWaiting.add(playing);
    const waiting = pick(blockedWaiting);
    const pair = { playing, waiting };
    group.set(target.key, pair);
    return pair;
  };
  const pairFor = (target) => groupFor(target.size).get(target.key) ||
    rollFor(target);
  const showCounts = (row, target) => {
    const pair = pairFor(target);
    for (const name of ['playing', 'waiting']) {
      const el = row.querySelector(`[data-count="${name}"]`);
      if (el) write(el, String(pair[name]));
    }
  };
  const stopTimer = () => {
    if (timer) { clearTimeout(timer); timer = null; }
  };
  const schedule = () => {
    stopTimer();
    const seconds = minSeconds +
      Math.floor(Math.random() * (maxSeconds - minSeconds + 1));
    timer = setTimeout(() => {
      timer = null;
      const layer = picker();
      if (!layer) return;
      if (!doc.hidden) {
        const target = targetOf(layer);
        rollFor(target);
        const row = layer.querySelector('.p3d-table-stats');
        if (row) showCounts(row, target);
        if (typeof lobbyView.refreshActivity === 'function') {
          lobbyView.refreshActivity();
        }
      }
      if (picker()) schedule();
    }, seconds * 1000);
  };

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

  // Shows the current venue's display counts, then the boxes or the empty line.
  const paint = () => {
    const layer = picker();
    if (!layer) { stopTimer(); return; }
    if (!timer) schedule();
    const row = layer.querySelector('.p3d-table-stats');
    if (!row) return;
    const target = targetOf(layer);
    showCounts(row, target);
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
  return () => { watcher.disconnect(); stopTimer(); delete popups.__tableCounts; };
}
