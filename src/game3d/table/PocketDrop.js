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
import { visualPocketCircles } from './PoolTable.js';

export const DROP = Object.freeze({
  GRAVITY: 49,        // table units a second, each second: 9.81 m at this table's size
  BOTTOM: -0.2,       // how deep the middle of a ball lies in the pocket. Its top is then just below the cloth
  SMALLER: 0.95,      // and how big it looks down there
  KNOCK: 0.42,        // how much speed is left after it hits the wall, straight on
  SCRAPE: 0.86,       // and along it
  DRAG: 1.6,          // it slows down at the bottom, share a second
  STAY: 0.31,         // seconds it stays in the pocket, from the edge on
  LONGEST: 0.8,       // it is gone after this many seconds, whatever happens
  CREEP: 1.5,         // a ball that hardly moves any more tips in at this speed
  PULL: 62,           // how hard it runs off under the table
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
  let edgeAt = null, leaving = false, t = 0;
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
        if (open) { vx -= px * into; vz -= pz * into; vy -= py * into; } else {
          // straight on it loses most of its speed, along the wall a little of it
          const back = -(ux * vx + uz * vz) * (1 + DROP.KNOCK), along = (ux * vz - uz * vx) * (into < -0.25 ? 1 - DROP.SCRAPE : 0);
          vx += ux * back + uz * along; vz += uz * back - ux * along;
        }
      }
    }
    if (y > r) { y = r; vy = Math.min(0, vy); }
    if (y <= DROP.BOTTOM) { y = DROP.BOTTOM; vy = vy < -2.2 ? -vy * 0.16 : 0; const k = 1 - DROP.DRAG * STEP; vx *= k; vz *= k; }
  }
  path.push(x + hole.x, y, z + hole.z);
  return { path, step: STEP * KEEP, end: t };
}

/** The inside of a pocket: black on the table's side, and a back wall that catches the lamp. +x is the way to the table. */
function cupTexture() {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const c = canvas && canvas.getContext && canvas.getContext('2d');
  if (!c) return null;
  const S = 512, R = S / 2;
  canvas.width = canvas.height = S;
  c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
  // the wall, brightest at the back, gone where the floor starts
  let g = c.createRadialGradient(R + R * 0.42, R, R * 0.5, R + R * 0.42, R, R * 1.42);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.35, 'rgba(255,255,255,.10)'); g.addColorStop(0.75, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,.92)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  // the rim throws a thin shadow all the way round
  g = c.createRadialGradient(R, R, R * 0.86, R, R, R);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.7, 'rgba(0,0,0,.35)'); g.addColorStop(1, 'rgba(0,0,0,.85)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The shadow of the cloth's edge, over whatever is in the pocket: dark on the table's side, clear at the back. */
function lipTexture() {
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const c = canvas && canvas.getContext && canvas.getContext('2d');
  if (!c) return null;
  const S = 256, R = S / 2;
  canvas.width = canvas.height = S;
  let g = c.createRadialGradient(R - R * 0.34, R, R * 0.62, R - R * 0.34, R, R * 1.34);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.45, 'rgba(0,0,0,.28)'); g.addColorStop(1, 'rgba(0,0,0,.86)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  g = c.createRadialGradient(R, R, R * 0.8, R, R, R);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.5)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export default class PocketDrop {

  /** gameplay: the match, with its `pockets`. table: the PoolTable, for the look of the holes. */
  constructor({ gameplay, table = null } = {}) {
    this.gameplay = gameplay;
    this.pockets = gameplay && gameplay.pockets;
    this.table = table;
    this.holes = visualPocketCircles();
    this.drops = new Map();
    this.shades = [];
    this._lights = [];
    this._failed = false;
    try { this._cups(); } catch (error) { console.error('[pocket] look failed:', error && error.message); }
    if (this.pockets) this._takeOver();
  }

  /** The six holes get their back wall, and stop hiding what is below them. */
  _cups() {
    const group = this.table && this.table.group;
    if (!group) return;
    const cup = cupTexture(), lip = lipTexture();
    if (!cup || !lip) return;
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
      const over = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ map: lip, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      over.name = 'PocketShade';
      over.scale.copy(mesh.scale); over.rotation.copy(mesh.rotation);
      over.position.set(mesh.parent.position.x, -0.004, mesh.parent.position.z);
      over.visible = false;
      over.raycast = () => {};
      this.shades.push(over);
    });
    for (const over of this.shades) group.add(over);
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
      this.drops.set(ball, { index, plan: planDrop(hole, start, speed, ball.radius), t: 0, pace: 1, x: start.x, z: start.z, turned: ball.mesh.quaternion.clone() });
    }
  }

  /** Taken back: the server says it is in play, a new rack has started, or the cue ball is on the table again. */
  _back(ball) {
    if (this.pockets.animating.has(ball) || this.pockets.pocketed.has(ball)) return false;
    if (!ball.isCueBall || !ball.body) return true;
    return ball.body.translation().x < 500;           // PocketController parks a cue ball that went in far away
  }

  _draw(delta) {
    for (const over of this.shades) over.visible = false;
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
      const over = this.shades[drop.index], deep = Math.min(1, Math.max(0, -(y + ball.radius) / (-DROP.BOTTOM - ball.radius)));
      if (over && deep > 0) { over.visible = true; over.material.opacity = deep; }
    }
  }

  _end(ball, drop, hide) {
    ball.mesh.scale.setScalar(1);
    if (hide) ball.mesh.visible = false;
  }
}
