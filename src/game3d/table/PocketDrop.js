// How a ball goes into a pocket.
//
// It rolls over the edge at full size, drops, knocks against the back wall, rolls round the bottom of the pocket, and runs
// away under the table on the table's own side, where the edge of the cloth hides it. From edge to gone takes about half a
// second. The pocket gets a back wall that catches the light, so there is something for the ball to drop into.
//
// Drawing only. gameplay/PocketController.js still decides which ball is potted, in which pocket, and when the shot is over
// (its DURATION, on the server too). This file lets it do all of that and then puts the ball where it would really be.
// The last part of the movement plays after the shot has already been counted, so nothing waits for it.
import * as THREE from 'three';
import { TABLE, TABLE_VISUAL, visualPocketCircles } from './PoolTable.js';

export const DROP = Object.freeze({
  GRAVITY: 49,        // table units a second, each second: 9.81 m at this table's size
  BOTTOM: -0.2,       // how deep the middle of a ball lies in the pocket. Its top is then just below the cloth
  SMALLER: 0.95,      // and how big it looks down there
  KNOCK: 0.42,        // how much speed is left after it hits the wall, straight on
  SCRAPE: 0.86,       // and along it
  DRAG: 1.6,          // it slows down at the bottom, share a second
  STAY: 0.3,          // seconds it stays in the pocket, from the edge on
  LONGEST: 0.8,       // it is gone after this many seconds, whatever happens
  CREEP: 1.5,         // a ball that hardly moves any more tips in at this speed
  PULL: 23,           // how hard it runs off under the table: a tenth of a second from the first bit hidden to the last
  MOUTH: 0.9,         // the open side of a corner pocket, radians to both sides of the way to the table
  WIDE: 1.5           // and of a middle pocket
});

const STEP = 1 / 480, KEEP = 4;                       // worked out in small steps; every fourth one is kept
const SOFT = 0.03;                                    // a wall moves a ball no further than this in one step, so it never jumps
const axis = new THREE.Vector3(), turn = new THREE.Quaternion();

/** Turns a ball as if it had rolled (dx, dz) on a floor. */
function roll(quaternion, dx, dz, radius) {
  const far = Math.hypot(dx, dz);
  if (far < 1e-7) return;
  axis.set(dz / far, 0, -dx / far);
  quaternion.premultiply(turn.setFromAxisAngle(axis, far / radius));
}

/** Straight out of a pocket, onto the table. */
function toTable(hole) {
  const corner = Math.abs(hole.z) > 1e-6, k = corner ? Math.SQRT1_2 : 1;
  return { x: -Math.sign(hole.x) * k, z: corner ? -Math.sign(hole.z) * k : 0, corner };
}

/**
 * On the cloth it still has to get in between the cushions. The game stops looking at them once a ball is potted, so one
 * that would run past the hole or clip the cushion's end is turned into it, as if it had touched that end.
 */
function intoMouth(x, z, vx, vz, hole, r) {
  const far = Math.hypot(x, z), pace = Math.hypot(vx, vz);
  if (!(far > 1 / Math.hypot(x / far / hole.rx, z / far / hole.rz)) || pace < 1e-6) return { vx, vz };
  const room = Math.max(0.02, (Math.min(hole.rx, hole.rz) - r) * 0.8);
  const miss = (x * vz - z * vx) / pace;              // how far from its middle the ball would pass the hole
  if (-(x * vx + z * vz) > 0 && Math.abs(miss) <= room) return { vx, vz };
  const way = Math.atan2(-z, -x) - Math.sign(miss || 1) * Math.asin(Math.min(1, room / far));
  return { vx: Math.cos(way) * pace * 0.85, vz: Math.sin(way) * pace * 0.85 };
}

/** The whole way of one ball, from where the player last saw it: [x, y, z] every KEEP steps. */
export function planDrop(hole, start, speed, r) {
  const out = toTable(hole), mouth = out.corner ? DROP.MOUTH : DROP.WIDE;
  const path = [];
  let x = start.x - hole.x, z = start.z - hole.z, y = Math.max(0, start.y ?? r), vx = speed.x, vz = speed.z, vy = 0;
  let edgeAt = null, leaving = false, t = 0, knock = null, floor = null;
  ({ vx, vz } = intoMouth(x, z, vx, vz, hole, r));
  // too slow to reach the edge by itself in time: it tips in
  const pace = Math.hypot(vx, vz);
  if (pace < DROP.CREEP) { const d = Math.hypot(x, z) || 1; vx -= x / d * (DROP.CREEP - pace); vz -= z / d * (DROP.CREEP - pace); }
  /** How far the middle of the ball is past the edge, and the way it lies from the middle of the hole. */
  const place = () => { const d = Math.hypot(x, z) || 1e-6, ux = x / d, uz = z / d; return { ux, uz, d, inside: 1 / Math.hypot(ux / hole.rx, uz / hole.rz) - d }; };

  for (let i = 0; t < DROP.LONGEST; i += 1, t += STEP) {
    if (i % KEEP === 0) path.push(x + hole.x, y, z + hole.z);
    if (edgeAt === null && place().inside > 0) edgeAt = t;
    if (edgeAt !== null && t - edgeAt >= DROP.STAY && y < DROP.BOTTOM + 0.05) leaving = true;

    if (leaving) {                                    // off under the table; the cloth hides it
      vx += out.x * DROP.PULL * STEP; vz += out.z * DROP.PULL * STEP;
      const across = (vz * out.x - vx * out.z) * Math.min(1, 9 * STEP);
      vx += out.z * across; vz -= out.x * across;
      x += vx * STEP; z += vz * STEP;
      const { ux, uz, d, inside } = place();
      if (inside < r && ux * out.x + uz * out.z < Math.cos(mouth)) { // but not through the wall
        const to = Math.max(d + inside - r, d - SOFT), off = Math.max(0, ux * vx + uz * vz);
        x = ux * to; z = uz * to; vx -= ux * off; vz -= uz * off;
      }
      if (x * out.x + z * out.z > Math.max(hole.rx, hole.rz) + r + 0.03) break;
      continue;
    }
    if (edgeAt === null) { x += vx * STEP; z += vz * STEP; y = r; continue; } // still on the cloth

    vy -= DROP.GRAVITY * STEP;
    x += vx * STEP; z += vz * STEP; y += vy * STEP;
    // the edge of the cloth is a line round the hole at y = 0, where the pocket is open. Below it, and all round the back, the wall
    const { ux, uz, d, inside } = place();
    const open = y > 0 && (ux * out.x + uz * out.z) > Math.cos(mouth);
    const high = open ? y : 0, gap = Math.hypot(Math.max(0, inside), high);
    if (inside < 0 || gap < r) {
      const px = inside < 0 ? -ux : -ux * inside / (gap || 1), pz = inside < 0 ? -uz : -uz * inside / (gap || 1), py = inside < 0 ? 0 : high / (gap || 1);
      const push = inside < 0 ? r - inside : r - gap, into = vx * px + vz * pz + vy * py;
      if (open) { x += px * push; z += pz * push; y += py * push; } else { const to = Math.max(d + inside - r, d - SOFT); x = ux * to; z = uz * to; }
      if (into < 0) {
        // the first real touch of the wall is what a player hears (audio/ImpactListener.js)
        if (!open && knock === null && into < -0.5) knock = { at: t, speed: -into };
        if (open) { vx -= px * into; vz -= pz * into; vy -= py * into; } else {
          // straight on it loses most of its speed, along the wall a little of it
          const back = -(ux * vx + uz * vz) * (1 + DROP.KNOCK), along = (ux * vz - uz * vx) * (into < -0.25 ? 1 - DROP.SCRAPE : 0);
          vx += ux * back + uz * along; vz += uz * back - ux * along;
        }
      }
    }
    if (y > r) { y = r; vy = Math.min(0, vy); }
    if (y <= DROP.BOTTOM) { if (floor === null) floor = { at: t, speed: -vy }; y = DROP.BOTTOM; vy = vy < -2.2 ? -vy * 0.16 : 0; const k = 1 - DROP.DRAG * STEP; vx *= k; vz *= k; }
  }
  path.push(x + hole.x, y, z + hole.z);
  return { path, step: STEP * KEEP, end: t, knock: knock || floor };
}

/** How bright the back wall is at the edge of the hole, seen from its middle. `way` is the cosine to the way to the table. */
const wallLight = (way) => { const t = (Math.sqrt(1 + 0.42 * 0.42 - 2 * 0.42 * way) - 0.5) / 0.92; return t <= 0 ? 0 : t < 0.35 ? t / 0.35 * 0.07 : t < 0.75 ? 0.07 + (t - 0.35) / 0.4 * 0.37 : 0.44 + (Math.min(1, t) - 0.75) / 0.25 * 0.3; };

/** A picture's brightness as the lamp counts it. */
const lamp = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** The inside of a pocket: black on the table's side, and a back wall that catches the lamp. +x is the way to the table. */
function cupTexture() {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const c = canvas && canvas.getContext && canvas.getContext('2d');
  if (!c) return null;
  const S = 512, R = S / 2;
  canvas.width = canvas.height = S;
  c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
  // the wall, brightest at the back, gone where the floor starts. The same numbers as wallLight
  const g = c.createRadialGradient(R + R * 0.42, R, R * 0.5, R + R * 0.42, R, R * 1.42);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.35, 'rgba(255,255,255,.07)'); g.addColorStop(0.75, 'rgba(255,255,255,.44)'); g.addColorStop(1, 'rgba(255,255,255,.74)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The upright wall of all six pockets: from the top of the wood down to the hole, one shade running into the next, so a pocket
 * is one round pipe instead of a ring lying on a hole. On the table's side it is the thin edge under the cloth. It stands a
 * hair inside the hole, over the seams of the parts behind it.
 */
function pocketWalls(holes, material) {
  const position = [], colour = [], index = [], around = 96;
  const X = TABLE.PLAY_WIDTH / 2 + TABLE_VISUAL.CUSHION_DEPTH - 0.02, Z = TABLE.PLAY_LENGTH / 2 + TABLE_VISUAL.CUSHION_DEPTH - 0.02, top = TABLE_VISUAL.RAIL_SURFACE_Y + 0.0025;
  for (const hole of holes) {
    const out = toTable(hole), at = (t) => [hole.x + hole.rx * 0.993 * Math.cos(t), hole.z + hole.rz * 0.993 * Math.sin(t)];
    const wood = (t) => { const [x, z] = at(t); return Math.abs(x) > X || Math.abs(z) > Z; };
    // even steps, and one more exactly where the wood starts and where it ends
    const ways = Array.from({ length: around }, (_, i) => i / around * Math.PI * 2);
    for (let i = 0; i < around; i += 1) {
      let a = ways[i], b = (i + 1) / around * Math.PI * 2;
      if (wood(a) === wood(b)) continue;
      const first = wood(a);
      for (let k = 0; k < 24; k += 1) { const m = (a + b) / 2; if (wood(m) === first) a = m; else b = m; }
      ways.push(a, b);
    }
    ways.sort((a, b) => a - b); ways.push(Math.PI * 2);
    const start = position.length / 3, levels = [-0.02, 0, 0.3, 0.62, 1];
    for (const t of ways) {
      const [x, z] = at(t), high = wood(t) ? top : 0.0045, light = lamp(wallLight(Math.cos(t) * out.x + Math.sin(t) * out.z));
      for (const l of levels) {
        const up = Math.max(0, l), y = l < 0 ? l : up * high, c = high > 0.1 ? light + (light * 0.9 + 0.3) * up * up : light * 0.5;
        position.push(x, y, z); colour.push(c, c, c);
      }
    }
    for (let i = 0; i < ways.length - 1; i += 1) for (let j = 0; j < levels.length - 1; j += 1) {
      const a = start + i * levels.length + j, b = a + levels.length;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colour), 3));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'PocketWall';
  mesh.raycast = () => {};
  return mesh;
}

/** How much of the light the edge of the cloth takes from a ball in the pocket: nothing at the back, half of it right under the table. */
function lipShade(x, z, hole, out) {
  const along = (x * out.x + z * out.z) / hole.rx, side = (x * out.z - z * out.x) / hole.rz;
  const t = Math.min(1, Math.max(0, (Math.hypot(along + 0.42, side) - 0.62) / 0.72));
  return t < 0.45 ? t / 0.45 * 0.16 : 0.16 + (t - 0.45) / 0.55 * 0.34;
}

export default class PocketDrop {

  /** gameplay: the match, with its `pockets`. table: the PoolTable, for the look of the holes. */
  constructor({ gameplay, table = null } = {}) {
    this.gameplay = gameplay;
    this.pockets = gameplay && gameplay.pockets;
    this.table = table;
    this.holes = visualPocketCircles();
    this.drops = new Map();
    this._lights = [];
    this._failed = false;
    try { this._cups(); } catch (error) { console.error('[pocket] look failed:', error && error.message); }
    if (this.pockets) this._takeOver();
  }

  /** The six holes get their back wall, and stop hiding what is below them. */
  _cups() {
    const group = this.table && this.table.group;
    if (!group) return;
    const cup = cupTexture();
    if (!cup) return;
    this.leather = this.table.materials && this.table.materials.pocketLeather;
    this.cup = new THREE.MeshBasicMaterial({ map: cup, toneMapped: false, depthWrite: false });
    const plates = [];
    group.traverse((mesh) => {
      if (mesh.name === 'TablePlate') plates.push(mesh);
      if (mesh.name === 'ClothArt') this.art = mesh;
      if (mesh.name === 'Cabinet') mesh.renderOrder = -4;
      if (mesh.name === 'PocketShaft' || mesh.name === 'PocketFloor') mesh.renderOrder = -3;
      if (mesh.name !== 'PocketHole') return;
      // drawn after the shaft and before the balls, without a trace in the depth: a ball below it stays in sight, and only
      // the cloth, the rim and the wood round the hole can cover it
      mesh.material = this.cup;
      mesh.renderOrder = -2;
      const out = toTable(mesh.parent.position);
      mesh.rotation.y = Math.atan2(-out.z, out.x);    // the lit wall is at the back
      mesh.scale.x *= 1.03; mesh.scale.z *= 1.03;     // it reaches a little under the cloth and the rim, so no seam shows
    });
    this.wall = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
    const walls = pocketWalls(this.holes, this.wall);
    walls.onBeforeRender = () => this._tint();        // the venue may have changed the leather's colour since
    group.add(walls);
    for (const plate of plates) this._open(plate);
    this._clear();
    this._tint();
  }

  /** The light and shade painted over the cloth reaches across the pockets too. There it would lie on the balls. */
  _clear() {
    const map = this.art && this.art.material && this.art.material.map, canvas = map && map.image;
    if (!canvas || !canvas.getContext || map.version === this._cleared) return;
    const c = canvas.getContext('2d'), size = this.art.geometry.parameters;
    if (!c || !size || !(size.width > 0)) return;
    c.save();
    c.globalCompositeOperation = 'destination-out';
    for (const hole of this.holes) {
      c.beginPath();
      c.ellipse((hole.x / size.width + 0.5) * canvas.width, (hole.z / size.height + 0.5) * canvas.height,
        (hole.rx + 0.015) / size.width * canvas.width, (hole.rz + 0.015) / size.height * canvas.height, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
    map.needsUpdate = true;
    this._cleared = map.version;
  }

  /** The dark plate under the table gets six holes, or it would lie between the player and a ball in a pocket. */
  _open(plate) {
    const old = plate.geometry, shape = old && old.parameters && old.parameters.shapes;
    if (!shape || !Array.isArray(shape.holes)) return;
    for (const hole of this.holes) {
      const round = new THREE.Path();
      round.absellipse(hole.x - plate.position.x, -(hole.z - plate.position.z), hole.rx + 0.05, hole.rz + 0.05, 0, Math.PI * 2, true);
      shape.holes.push(round);
    }
    const open = new THREE.ShapeGeometry(shape, 24);
    open.rotateX(-Math.PI / 2);
    plate.geometry = open;
    old.dispose();
  }

  /** The wall has the colour of the pocket's own leather, so it follows the venue. */
  _tint() {
    if (!this.cup) return;
    if (this.leather && this.leather.color) this.cup.color.copy(this.leather.color).multiplyScalar(0.62);
    else this.cup.color.setHex(0x3a261a);
    if (this.wall) this.wall.color.copy(this.cup.color);
  }

  _takeOver() {
    const pockets = this.pockets, before = pockets.updateAnimation;
    pockets.updateAnimation = (delta) => {
      this._holdFlash();
      if (!this._failed) {
        // before the game moves it, a new ball is still where the player last saw it
        try { this._begin(); } catch (error) { this._stop(error); }
      }
      before.call(pockets, delta);
      if (!this._failed) {
        try { this._draw(delta); } catch (error) { this._stop(error); }
      }
      if (this._lights.length) this._letFlash(delta);
    };
  }

  /** The ring of light round a pocket (PocketFlash.js) waits until the ball is below the cloth, or it would lie across the ball. */
  _holdFlash() {
    const flash = this.gameplay.pocketFlash;
    if (!flash || flash === this._flash || typeof flash.pocketAt !== 'function') return;
    this._flash = flash;
    const light = flash.pocketAt.bind(flash);
    flash.pocketAt = (event) => { this._lights.push({ event, light, wait: 0 }); return null; };
  }

  _letFlash(delta) {
    this._lights = this._lights.filter((held) => {
      held.wait += delta;
      if (!this._failed && held.wait < 0.4) {
        for (const [ball, drop] of this.drops) {
          if (ball.number === held.event.number && !!ball.isCueBall === !!held.event.isCueBall && !(drop.y < 0)) return true;
        }
      }
      try { held.light(held.event); } catch { /* only a light */ }
      return false;
    });
  }

  /** Never into the game: if this breaks, balls go in the way they did before. */
  _stop(error) {
    this._failed = true;
    for (const [ball, drop] of this.drops) this._end(ball, drop, !this._back(ball) && !this.pockets.animating.has(ball));
    this.drops.clear();
    console.error('[pocket] stopped:', error && error.message);
  }

  _hole(record) {
    if (Number.isInteger(record.index) && this.holes[record.index]) return record.index;
    let best = 0, near = Infinity;
    this.holes.forEach((h, i) => { const d = Math.hypot(h.x - record.fromX, h.z - record.fromZ); if (d < near) { near = d; best = i; } });
    return best;
  }

  _begin() {
    for (const [ball, record] of this.pockets.animating) {
      if (this.drops.has(ball) || !ball.mesh) continue;
      const index = this._hole(record), hole = this.holes[index], p = ball.mesh.position;
      const seen = Math.hypot(p.x - record.fromX, p.z - record.fromZ) <= 0.6;
      const start = seen ? { x: p.x, y: p.y, z: p.z } : { x: record.fromX, y: ball.radius, z: record.fromZ };
      const speed = { x: Number.isFinite(record.vx) ? record.vx : 0, z: Number.isFinite(record.vz) ? record.vz : 0 };
      // a ball that is still in this pocket makes room
      for (const other of this.drops.values()) if (other.index === index) other.pace = 2.2;
      const plan = planDrop(hole, start, speed, ball.radius);
      record.knock = plan.knock;                      // for the ear: when it meets the back of the pocket, and how fast
      this.drops.set(ball, { index, plan, t: 0, pace: 1, x: start.x, z: start.z, turned: ball.mesh.quaternion.clone() });
    }
  }

  /** Taken back: the server says it is in play, a new rack has started, or the cue ball is on the table again. */
  _back(ball) {
    if (this.pockets.animating.has(ball) || this.pockets.pocketed.has(ball)) return false;
    if (!ball.isCueBall || !ball.body) return true;
    return ball.body.translation().x < 500;           // PocketController parks a cue ball that went in far away
  }

  _draw(delta) {
    if (!this.drops.size) return;
    this._tint();
    this._clear();
    for (const [ball, drop] of this.drops) {
      if (this._back(ball)) { this._end(ball, drop, false); this.drops.delete(ball); continue; }
      drop.t += delta * drop.pace;
      if (drop.t >= drop.plan.end) { this._end(ball, drop, true); this.drops.delete(ball); continue; }
      const { path, step } = drop.plan, last = path.length / 3 - 1;
      const at = Math.min(last, drop.t / step), i = Math.min(last - 1, Math.floor(at)), k = at - i;
      const v = (n) => path[i * 3 + n] + (path[i * 3 + 3 + n] - path[i * 3 + n]) * k;
      const x = v(0), y = v(1), z = v(2), mesh = ball.mesh;
      roll(drop.turned, x - drop.x, z - drop.z, ball.radius);
      drop.x = x; drop.y = y; drop.z = z;
      mesh.quaternion.copy(drop.turned);
      mesh.position.set(x, y, z);
      mesh.scale.setScalar(1 + (DROP.SMALLER - 1) * Math.min(1, Math.max(0, (ball.radius - y) / (ball.radius - DROP.BOTTOM))));
      mesh.visible = true;
      // the shadow of the edge falls on it once all of it is below the cloth
      const deep = Math.min(1, Math.max(0, -(y + ball.radius) / (-DROP.BOTTOM - ball.radius))), hole = this.holes[drop.index];
      this._shade(ball, drop, deep * lipShade(x - hole.x, z - hole.z, hole, toTable(hole)));
    }
  }

  /** Darkens this one ball. (A dark disc over the hole did it before, and showed as a second ring inside the pocket.) */
  _shade(ball, drop, dark) {
    const m = ball.mesh.material;
    if (!m || !m.color) return;
    const own = drop.shine || (drop.shine = { color: m.color.clone(), base: {}, set: {} });
    const k = 1 - Math.min(0.9, Math.max(0, dark));
    m.color.copy(own.color).multiplyScalar(k * k);
    for (const name of ['envMapIntensity', 'specularIntensity', 'clearcoat']) {
      if (!(m[name] > 0)) continue;
      if (m[name] !== own.set[name]) own.base[name] = m[name]; // the game has changed it meanwhile: picture quality, venue
      m[name] = own.set[name] = Math.max(0.001, own.base[name] * k);
    }
  }

  _end(ball, drop, hide) {
    if (drop.shine) { this._shade(ball, drop, 0); drop.shine = null; }
    ball.mesh.scale.setScalar(1);
    if (hide) ball.mesh.visible = false;
  }
}
