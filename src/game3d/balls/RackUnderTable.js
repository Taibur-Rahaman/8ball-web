// The rack for potted balls: a wire rack at the end of the table.
//
// Four wires come out from under the table, bend, and run along its end to a round stop. A potted ball rolls out from
// under the wood, takes the bend and stops against the balls that are already there, with its number on top.
//
// It hangs on the end of the table a player breaks from, and stays there. So it's under the table when the phone is held
// upright, and on the right of it when the phone is turned sideways or on a computer.
//
// The wires are dark bronze (Step496, Claude FinalMatch trough): a dark strip behind the rail, so the potted balls stand out in it.
//
// It builds on BallReturn.js, which keeps doing what it did: following the potted balls, the timing and the sounds.
// Drawing only. No rule, no physics and no server message is touched.
import * as THREE from 'three';
import BallReturn from './BallReturn.js';
import { BALL_RADIUS } from '../physics/PhysicsConstants.js';
import { TABLE, TABLE_VISUAL } from '../table/PoolTable.js';

export const RACK = Object.freeze({
  SIZE: 0.9,          // balls in the rack, against balls on the table
  OUT: 0.36,          // the line of balls, measured out from the table's edge
  BEND: 0.32,         // the bend, on the line of balls
  EXIT: 1.95,         // where it comes out from under the table: this far right of the middle, seen upright
  LOW: 0.06,          // the bottom of the balls. Their top stays under the rail's (0.34), so they pass below the wood
  WIRE: 0.021,        // half the thickness of a wire
  SIDE_AT: 8,         // the upper wires hold a ball at the sides, this many degrees above its middle
  FOOT_AT: -65,       // the lower wires carry it
  LEAN: 10,           // the rack leans this far toward the table, so from above its two sides look the same
  LATER: 0.22,        // seconds more under the table: a ball is in sight in the pocket for about half a second (PocketDrop.js)
  LINKS: 0.56         // from one link between them to the next
});

const R = BALL_RADIUS;                                // the way is measured in full-size balls, then drawn at SIZE
const K = RACK.SIZE;
const BALL = R * K;
const HUG = BALL + RACK.WIRE + 0.004;                 // from the middle of a ball to the middle of a wire
const MIDDLE = RACK.LOW + BALL;
const EDGE = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + TABLE_VISUAL.FRAME_WIDTH;
const LEAD = RACK.OUT + BALL + 0.02 - RACK.BEND;      // straight, under the wood, before the bend: a ball starts out of sight
const RUN = RACK.EXIT - RACK.BEND;                    // where the straight run along the table begins
const STOP = RUN - 30 * BALL - 0.2;                   // the first ball, against the round end; the fifteenth is still on the straight
const NUMBER_UP = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2); // the turn PoolBall gives a ball that's set down
const UP = new THREE.Vector3(0, 1, 0);
const ALONG = new THREE.Vector3(1, 0, 0);
const LIT = new THREE.Vector3(0, 0.974, -0.225);      // the direction in which the metal is about as bright as the top of a wire

/** Where a wire runs next to a ball: how far from the line of balls, and how high. */
const at = (degrees) => ({ side: HUG * Math.cos(degrees * Math.PI / 180), y: MIDDLE + HUG * Math.sin(degrees * Math.PI / 180) });
const FAR = (degrees) => at(degrees + RACK.LEAN);     // on the outer side
const NEAR = (degrees) => at(degrees - RACK.LEAN);    // on the side of the table

const axis = new THREE.Vector3();
const turn = new THREE.Quaternion();

/** Turns a ball as if it had rolled (dx, dz) on a floor. */
function roll(mesh, dx, dz, radius) {
  const far = Math.hypot(dx, dz);
  if (far < 1e-7) return;
  axis.set(dz / far, 0, -dx / far);
  mesh.quaternion.premultiply(turn.setFromAxisAngle(axis, far / radius));
}

/** A round wire along points that lie in one plane; `across` is that plane's own direction. Adds to `into`. */
function wire(into, points, across, thick = 1, sides = 8) {
  const radius = RACK.WIRE * thick, first = into.position.length / 3, t = new THREE.Vector3(), n = new THREE.Vector3(), v = new THREE.Vector3();
  points.forEach((p, i) => {
    t.subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]).normalize();
    n.crossVectors(across, t);
    for (let k = 0; k <= sides; k += 1) {
      const a = k / sides * Math.PI * 2;
      v.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(across, Math.sin(a));
      into.normal.push(v.x, v.y, v.z);
      into.position.push(p.x + v.x * radius, p.y + v.y * radius, p.z + v.z * radius);
      into.uv.push(i / 8, k / sides);
    }
  });
  const ring = sides + 1;
  for (let i = 0; i < points.length - 1; i += 1) for (let k = 0; k < sides; k += 1) {
    const a = first + i * ring + k, b = a + ring;
    into.index.push(a, a + 1, b, b, a + 1, b + 1);
  }
}

/** One wire all the way round: out from under the table, along the outer side, round the stop and back on the table's side. */
function loop(far, near) {
  const points = [], put = (s, w, y) => points.push(new THREE.Vector3(s, y, -w));
  const arc = (s, w, from, to, steps, start, end) => {
    for (let i = 0; i <= steps; i += 1) {
      const part = i / steps, a = (from + (to - from) * part) * Math.PI / 180;
      const radius = start.side + (end.side - start.side) * part;
      put(s + radius * Math.cos(a), w + radius * Math.sin(a), start.y + (end.y - start.y) * part);
    }
  };
  const outer = { side: RACK.BEND + far.side, y: far.y }, inner = { side: RACK.BEND - near.side, y: near.y };
  put(RACK.EXIT + far.side, RACK.OUT + 0.12, far.y);
  arc(RUN, RACK.BEND, 0, -90, 14, outer, outer);
  arc(STOP, 0, -90, -270, 18, far, near);
  arc(RUN, RACK.BEND, -90, 0, 10, inner, inner);
  put(RACK.EXIT - near.side, RACK.OUT + 0.12, near.y);
  return points;
}

export default class RackUnderTable extends BallReturn {

  constructor(options) {
    super(options);
    // the way of a ball: straight out from under the wood, a quarter turn, then straight to its place
    this.lead = LEAD / K;
    this.turn = RACK.BEND / K;
    this.arc = Math.PI * this.turn / 2;
    this.straightS = RUN / K;
    this.farS = STOP / K;
    this.y = MIDDLE;
    this.shadows.mesh.visible = false;                // no floor under a wire rack for a shadow to fall on
    this._upright = null;
    this._rest = new THREE.Quaternion();
    this.group.position.set(0, 0, EDGE + RACK.OUT);
    this._orient();
  }

  _build(materials) {
    const group = new THREE.Group();
    group.name = 'BallReturn';
    const into = { position: [], normal: [], uv: [], index: [] };
    for (const degrees of [RACK.SIDE_AT, RACK.FOOT_AT]) wire(into, loop(FAR(degrees), NEAR(degrees)), UP);
    // short links hold the upper and the lower wire together, on both sides
    for (let s = STOP; s < RUN + 0.01; s += RACK.LINKS) for (const [side, of] of [[1, FAR], [-1, NEAR]]) {
      const points = [], first = into.normal.length;
      for (let i = 0; i <= 6; i += 1) { const p = of(RACK.SIDE_AT + (RACK.FOOT_AT - RACK.SIDE_AT) * i / 6); points.push(new THREE.Vector3(s, p.y, side * p.side)); }
      wire(into, points, ALONG, 0.75, 6);
      // they face the lamp the way the top of a wire does, or they'd look like dirt between the wires
      for (let i = first; i < into.normal.length; i += 3) LIT.toArray(into.normal, i);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(into.position), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(into.normal), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(into.uv), 2));
    geometry.setIndex(into.index);
    // Step496 (Claude FinalMatch): the trough is a dark strip
    // behind the rail, not bright silver wires - silver read as a
    // white heating element beside/below the table and washed out
    // the potted balls in it. Dark bronze, same geometry and roll.
    // Step499 (Claude last board, racked.jpg/rackedL.jpg): no
    // exposed wires at all - Claude shows only a solid dark slab
    // peeking out behind the end rail. The wire channel geometry
    // above stays as the ball path definition; it is not drawn.
    geometry.dispose();
    // Step498 (Claude FinalMatch world): the trough is a solid
    // dark slab behind the rail (racked.jpg / rackedL.jpg), not
    // exposed wires. A wood body under the wire channel, a darker
    // groove the balls roll in, rounded ends. Drawing only: the
    // path, timing and sounds above are untouched.
    const slabMat = new THREE.MeshStandardMaterial({ color: 0x332115, roughness: 0.72, metalness: 0.08 });
    const grooveMat = new THREE.MeshStandardMaterial({ color: 0x170d07, roughness: 0.9, metalness: 0.0 });
    const x0 = STOP - BALL - 0.10, x1 = RACK.EXIT + 0.16;
    const len = x1 - x0, cx = (x0 + x1) / 2;
    const depth = RACK.OUT + BALL + 0.10, cz = -(RACK.OUT - depth) / 2 + 0.02;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(len, 0.16, depth), slabMat);
    slab.name = 'BallReturnSlab';
    slab.position.set(cx, -0.02, cz);
    group.add(slab);
    for (const x of [x0, x1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(depth / 2, depth / 2, 0.16, 24), slabMat);
      cap.name = 'BallReturnSlabCap';
      cap.position.set(x, -0.02, cz);
      group.add(cap);
    }
    const groove = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, BALL * 2 + 0.06), grooveMat);
    groove.name = 'BallReturnGroove';
    groove.position.set(cx, 0.065, 0);
    group.add(groove);
    return group;
  }

  /** The rack stays where it is. Only the numbers turn, to be read the right way up. */
  _orient() {
    if (!this._rest) return;
    const camera = this.gameplay && this.gameplay.gameplayCamera;
    const upright = !!(camera && camera.isPortrait);
    if (upright === this._upright) return;
    this._upright = upright;
    this._rest.copy(NUMBER_UP);
    if (!upright) this._rest.premultiply(turn.setFromAxisAngle(UP, -Math.PI / 2));
    for (const entry of this.entries) { this._place(entry); this._face(entry); }
  }

  pathAt(u) {
    if (u <= this.lead) return { s: this.straightS + this.turn, w: this.turn + this.lead - u };
    if (u >= this.lead + this.arc) return { s: this.straightS - (u - this.lead - this.arc), w: 0 };
    const a = (u - this.lead) / this.turn;
    return { s: this.straightS + this.turn * Math.cos(a), w: this.turn - this.turn * Math.sin(a) };
  }

  slotU(slot) {
    return this.lead + this.arc + (this.straightS - this.slotS(slot));
  }

  /** From the rack's own measure to the room: s along the table's end, w toward the table. */
  _spot(u) {
    const p = this.pathAt(u);
    return { x: p.s * K, z: EDGE + RACK.OUT - p.w * K };
  }

  _heardAt(u) {
    return this._spot(u);
  }

  _place(entry) {
    const p = this._spot(entry.u);
    entry.mesh.position.set(p.x, this.y, p.z);
  }

  _move(entry, u) {
    const p = this._spot(u), from = entry.mesh.position;
    roll(entry.mesh, p.x - from.x, p.z - from.z, BALL);
    entry.u = u;
    from.set(p.x, this.y, p.z);
  }

  /** Turned so that the number is on top once the ball lies in its place. */
  _face(entry) {
    const mesh = entry.mesh, end = this.slotU(entry.slot), steps = 48;
    mesh.quaternion.copy(this._rest);
    if (end - entry.u < 1e-6) return;
    let last = this._spot(end);
    for (let i = 1; i <= steps; i += 1) {
      const next = this._spot(end + (entry.u - end) * i / steps);
      roll(mesh, next.x - last.x, next.z - last.z, BALL);
      last = next;
    }
  }

  _add(ball, dropZ, now) {
    const before = this.entries.length;
    // BallReturn counts the way under the table from the other end, where its rack used to be
    super._add(ball, dropZ === null ? null : -dropZ, now + RACK.LATER);
    if (this.entries.length === before) return;
    const entry = this.entries[before];
    entry.mesh.scale.setScalar(K);
    this._face(entry);
  }

  _closeUp() {
    super._closeUp();
    for (const entry of this.entries) if (entry.state !== 'under') this._face(entry);
  }
}
