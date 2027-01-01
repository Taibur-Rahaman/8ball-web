// Light and shade on the rails and the cushions.
//
// Seen from straight above, the table's wood and rubber are flat colours: the lamp hangs over the middle, so every flat top
// is as bright as the next. This file paints what the lamp would do if they had their real shape:
//
//   the wood      rounded on top, with a long soft shine, a bevel along the table's edge and one along the cushion
//   the cushions  a dark gap at the wood, cloth pulled over a rounded edge that catches the light, and folded round the ends
//   the cloth     a soft shadow under every cushion, round its ends and into the pockets' mouths
//   the metal     smooth instead of speckled, with a lip round each pocket and an edge you can see
//   the small metal on the wood: the strip beside the pattern is a round bead, the ornaments have a raised edge
//
// It is all light and shade over the table that is already there, so every venue keeps its own wood, cloth and metal.
// The light comes from the top left of the screen, like the balls' shadows, whichever way the phone is held.
//
// Drawing only. It reads the table's measurements and adds a few flat meshes. No collider, rule or message is touched.
import * as THREE from 'three';
import { TABLE, TABLE_VISUAL, cushionSegments, cushionFacings, visualPocketCircles } from './PoolTable.js';
import { createFlourishShape } from './TableOrnaments.js';

const UNIT = TABLE.PLAY_WIDTH / 264;                  // the design's unit, as in PoolTable.js
const X = TABLE.PLAY_WIDTH / 2, Z = TABLE.PLAY_LENGTH / 2;
const DEEP = TABLE_VISUAL.CUSHION_DEPTH;              // from a cushion's nose to the wood
const EDGE_X = X + TABLE.RAIL_WIDTH + TABLE_VISUAL.FRAME_WIDTH, EDGE_Z = Z + TABLE.RAIL_WIDTH + TABLE_VISUAL.FRAME_WIDTH;
const ACROSS = EDGE_X - X - DEEP;                     // the wood, from the table's edge to the cushion
const CORNER = TABLE_VISUAL.OUTER_CORNER_RADIUS;
const RIM = 2 * UNIT, ARM = 40 * UNIT, PLATE = 7 * UNIT; // the metal: how far in it starts, its arms, its width at a middle pocket
const ON_CLOTH = 0.0032, ON_RUBBER = TABLE_VISUAL.CUSHION_NOSE_HEIGHT * 1.08 + 0.016, ON_WOOD = TABLE_VISUAL.RAIL_SURFACE_Y + 0.0165, ON_METAL = TABLE_VISUAL.RAIL_SURFACE_Y + 0.0235;
const STRIP = [13.75 * UNIT, 16 * UNIT], BAND_ENDS = 0.03 + TABLE_VISUAL.INSERT_WIDTH; // the strip beside the pattern, and where the band along the edge ends
const LAMP = [[-Math.SQRT1_2, -Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]]; // to the top left of the screen: upright, sideways

const SMALL = 0.56;                                   // how bright the small metal is, of its own colour

/** How strong it all is. Distances are in table units, strengths from 0 to 1. */
export const RELIEF = Object.freeze({
  // the wood, from the table's edge inward
  WOOD_SHADE: [[0, 0.46], [0.014, 0.3], [0.036, 0.2], [0.075, 0.11], [0.12, 0.02], [0.15, 0], [0.27, 0], [0.32, 0.06], [0.365, 0.17], [0.395, 0.3], [0.408, 0.5], [ACROSS, 0.72]],
  WOOD_LIGHT: [[0.07, 0], [0.11, 0.035], [0.15, 0.095], [0.185, 0.12], [0.22, 0.085], [0.27, 0.03], [0.32, 0]],
  // a cushion, from its nose to the wood
  RUBBER_SHADE: [[0, 0.5], [0.006, 0.3], [0.012, 0.06], [0.018, 0], [0.105, 0], [0.135, 0.08], [0.156, 0.22], [0.168, 0.48], [DEEP, 0.78]],
  RUBBER_LIGHT: [[0.003, 0], [0.012, 0.13], [0.021, 0.235], [0.034, 0.165], [0.06, 0.1], [0.1, 0.05], [0.145, 0]],
  // the cloth, from under the nose outward
  CLOTH_SHADE: [[-0.02, 0.66], [0, 0.62], [0.012, 0.48], [0.03, 0.33], [0.06, 0.2], [0.1, 0.1], [0.15, 0.035], [0.2, 0]]
});

/** The strength at a distance, straight lines between the stops. */
function level(stops, d) {
  if (d <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i += 1) {
    if (d <= stops[i][0]) { const [a, p] = stops[i - 1], [b, q] = stops[i]; return p + (q - p) * (d - a) / (b - a); }
  }
  return stops[stops.length - 1][1];
}

/** Where a circle at c meets the line at `at` (across), as half its width there. Null: they do not meet. */
const half = (at, c, r) => (Math.abs(at - c) < r ? Math.sqrt(r * r - (at - c) * (at - c)) : null);

/** Flat patches of one height, painted corner by corner, once for each way of holding the phone. */
class Paint {

  constructor(name, y, light = false) {
    this.name = name; this.y = y; this.light = light;
    this.position = []; this.index = []; this.tones = [[], []];
  }

  /** lines: rows of [x, z], all as long. tone(row, column, lamp) gives a strength, or [strength, r, g, b]. */
  sheet(lines, tone) {
    const first = this.position.length / 3, wide = lines[0].length;
    lines.forEach((line, i) => line.forEach(([x, z], j) => {
      this.position.push(x, this.y, z);
      LAMP.forEach((lamp, k) => {
        const t = tone(i, j, lamp), a = Array.isArray(t) ? t : [t];
        const c = a.length > 1 ? a.slice(1) : this.light ? [1, 1, 1] : [0, 0, 0];
        this.tones[k].push(c[0], c[1], c[2], Math.min(1, Math.max(0, a[0])));
      });
    }));
    const clear = (v) => this.tones.every((tones) => tones[v * 4 + 3] < 0.003);
    for (let i = 0; i < lines.length - 1; i += 1) for (let j = 0; j < wide - 1; j += 1) {
      const a = first + i * wide + j, b = a + wide;
      if (clear(a) && clear(b) && clear(a + 1) && clear(b + 1)) continue; // nothing to see there: a phone needn't draw it
      this.index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  /** One mesh for each way of holding the phone. They share everything but the colours. */
  meshes() {
    const position = new THREE.BufferAttribute(new Float32Array(this.position), 3);
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, forceSinglePass: true });
    if (this.light) material.blending = THREE.AdditiveBlending;
    return this.tones.map((tones) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', position);
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(tones), 4));
      geometry.setIndex(this.index);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = this.name;
      mesh.renderOrder = -1;                          // before the aiming line and the cue, which lie over it
      mesh.raycast = () => {};
      return mesh;
    });
  }
}

/** Points from a to b, both included. */
function between(a, b, steps) {
  const out = [];
  for (let i = 0; i <= steps; i += 1) out.push([a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps]);
  return out;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const range = (from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => from + (to - from) * i / steps);
const both = (...stops) => [...new Set(stops.flat().map((s) => (Array.isArray(s) ? s[0] : s)))].sort((a, b) => a - b);

const NEAR_END = [0, 0.03, 0.07, 0.13, 0.21, 0.31];   // points on a cushion, counted from each end

/** Adds a flat triangle to a mesh, turned so that it looks up. */
function upward(index, position, a, b, c) {
  const at = (k) => [position[k * 3], position[k * 3 + 2]], [ax, az] = at(a), [bx, bz] = at(b), [cx, cz] = at(c);
  if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) >= 0) index.push(a, b, c); else index.push(a, c, b);
}

/** The nose of a cushion, round both its ends: out of one pocket, along the table, into the next. */
function noses() {
  const facings = cushionFacings();
  return cushionSegments().map((s) => {
    const long = s.axis === 'x', out = long ? [s.sign, 0] : [0, s.sign];
    const size = (long ? s.sizeZ : s.sizeX) / 2, middle = long ? s.z : s.x;
    const end = (side) => {
      const at = long ? [s.sign * X, middle + side * size] : [middle + side * size, s.sign * Z];
      const f = facings.find((q) => Math.hypot(q.anchor.x - at[0], q.anchor.z - at[1]) < 1e-3 && Math.abs(q.outward.x - out[0]) < 1e-3);
      if (!f) throw new Error('no end for a cushion');
      const way = [f.noseDir.x, f.noseDir.z], c = Math.cos(f.mitre), k = Math.sin(f.mitre);
      const into = [out[0] * c - f.toward.x * k, out[1] * c - f.toward.z * k]; // from the cut end into the rubber
      return { at, way, into, length: f.length, c, k, pocket: f.pocket };
    };
    return { out, ends: [end(-1), end(1)] };
  });
}

/** The line `d` behind a cushion's nose (before it, on the cloth, if d < 0), with as many points for every d. */
function noseLine(cushion, d, holes, steps) {
  const { out, ends } = cushion;
  const corner = (e) => { const k = d / (1 + dot(out, e.into)); return [e.at[0] + (out[0] + e.into[0]) * k, e.at[1] + (out[1] + e.into[1]) * k]; };
  const tip = (e) => {
    const from = [e.at[0] + e.into[0] * d, e.at[1] + e.into[1] * d];
    let far = d >= 0 ? Math.min(e.length, (DEEP - d * e.c) / e.k) : e.length;
    // the shadow on the cloth stops where the hole starts
    const h = holes[e.pocket], fx = from[0] - h.x, fz = from[1] - h.z, b = dot([fx, fz], e.way), q = b * b - (fx * fx + fz * fz - (h.rx + 0.004) ** 2);
    if (d < 0.001 && q > 0 && -b - Math.sqrt(q) > 0) far = Math.min(far, -b - Math.sqrt(q));
    return [from[0] + e.way[0] * far, from[1] + e.way[1] * far];
  };
  const a = corner(ends[0]), b = corner(ends[1]), size = Math.hypot(b[0] - a[0], b[1] - a[1]);
  // close together near the ends, where the light changes most
  const on = (s) => [a[0] + (b[0] - a[0]) * s / size, a[1] + (b[1] - a[1]) * s / size];
  const straight = steps > 1 ? [...NEAR_END, ...range(NEAR_END.at(-1), size - NEAR_END.at(-1), steps).slice(1, -1), ...NEAR_END.map((s) => size - s).reverse()].map(on) : [a, b];
  return [...between(tip(ends[0]), a, 3), ...straight, ...between(b, tip(ends[1]), 3)];
}

export default class RailsAndCushions {

  /** table: the PoolTable. */
  constructor(table) {
    this.table = table;
    this.pairs = [];
    this.copies = new Map();
    try { this._build(); } catch (error) { console.error('[rails] left as they were:', error && error.message); }
  }

  _build() {
    const group = this.table.group, holes = visualPocketCircles();
    const cloth = new Paint('CushionShadow', ON_CLOTH), rubber = new Paint('CushionShape', ON_RUBBER), shine = new Paint('CushionShine', ON_RUBBER + 0.0005, true);
    const wood = new Paint('RailShape', ON_WOOD), gloss = new Paint('RailShine', ON_WOOD + 0.0005, true);
    const metal = new Paint('MetalShape', ON_METAL), glint = new Paint('MetalShine', ON_METAL + 0.0005, true);
    // these belong to parts that only some venues have
    const bead = new Paint('StripShape', ON_WOOD + 0.0002), beam = new Paint('StripShine', ON_WOOD + 0.0007, true);
    bead.of = beam.of = 'RailAccent';
    this._cushions(cloth, rubber, shine, holes);
    this._cover(group, holes);
    this._rings(group, holes);
    this._wood(wood, gloss, holes, bead, beam);
    this._metal(metal, glint, holes);
    for (const paint of [cloth, rubber, shine, wood, gloss, metal, glint, bead, beam, ...this._ornaments(group)]) {
      const pair = paint.meshes();
      pair.of = paint.of;
      pair[1].visible = false;
      for (const mesh of pair) { mesh.onBeforeRender = (_r, _s, camera) => this._turn(camera); group.add(mesh); }
      this.pairs.push(pair);
      if (paint === shine) this.shine = pair[0].material;
    }
    // what they replace: the hard dark line in front of each cushion, and the two flat ones over it
    group.traverse((mesh) => { if (['CushionSeam', 'CushionShade', 'CushionLine'].includes(mesh.name)) mesh.visible = false; });
    this._smooth();
    this._show();
    // the table hands the metal a new material with every venue
    const { table } = this, before = table.applyDecor;
    if (typeof before === 'function') table.applyDecor = (decor) => { const done = before.call(table, decor); this._smooth(); this._show(); return done; };
  }

  /** The phone has been turned: the light still comes from the top left. */
  _turn(camera) {
    const m = camera && camera.matrixWorld && camera.matrixWorld.elements;
    if (!m) return;
    const way = Math.abs(m[0]) >= Math.abs(m[2]) ? 0 : 1;
    if (way === this._way) return;
    this._way = way;
    this._show();
  }

  /** Which of it is seen: the one for the way the phone is held, and only on parts this venue has. */
  _show() {
    const parts = new Map();
    this.table.group.traverse((mesh) => { if (['RailAccent', 'CornerOrnament', 'PocketOrnament'].includes(mesh.name)) parts.set(mesh.name, mesh.visible || parts.get(mesh.name) === true); });
    for (const pair of this.pairs) pair.forEach((mesh, k) => { mesh.visible = k === (this._way || 0) && (!pair.of || parts.get(pair.of) === true); });
  }

  /**
   * The gold ornaments. They were flat shapes, half under the band, the strip and the pocket's metal. Now each lies whole on
   * the bare wood between the band and the strip, midway between the metal and the next sight, with a raised edge.
   */
  _ornaments(group) {
    const found = ['CornerOrnament', 'PocketOrnament'].map((name) => { const list = []; group.traverse((m) => { if (m.name === name) list.push(m); }); return [name, list]; });
    const points = createFlourishShape().getPoints(5), at = new THREE.Vector3(), out = [], size = 0.205, across = (BAND_ENDS + STRIP[0]) / 2, top = TABLE_VISUAL.RAIL_SURFACE_Y + 0.0105;
    const high = TABLE_VISUAL.ORNAMENT_THICKNESS + TABLE_VISUAL.ORNAMENT_BEVEL;
    for (const [name, list] of found) {
      const dark = new Paint('OrnamentShape', ON_WOOD + 0.0002), light = new Paint('OrnamentShine', ON_WOOD + 0.0007, true);
      dark.of = light.of = name;
      for (const mesh of list) {
        const sx = Math.sign(mesh.position.x), sz = Math.sign(mesh.position.z);
        mesh.scale.setScalar(size);
        mesh.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
        // its middle is 0.04 above the shape's own zero
        mesh.position.set(sx * (EDGE_X - across - 0.04 * size), top - high * size, sz * (name === 'CornerOrnament' ? Z - 0.65 : 0.74));
        mesh.updateMatrix();
        const edge = points.map((p) => { at.set(p.x, 0, -p.y).applyMatrix4(mesh.matrix); return [at.x, at.z]; }).filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 1e-4);
        if (Math.hypot(edge[0][0] - edge.at(-1)[0], edge[0][1] - edge.at(-1)[1]) < 1e-4) edge.pop();
        const n = edge.length, area = edge.reduce((sum, p, i) => { const q = edge[(i + 1) % n]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0), way = Math.sign(area);
        const looks = edge.map((_, i) => { const a = edge[(i + n - 1) % n], b = edge[(i + 1) % n], x = (b[1] - a[1]) * way, z = -(b[0] - a[0]) * way, l = Math.hypot(x, z) || 1; return [x / l, z / l]; });
        const rows = [0.011, 0.0035, 0.001, -0.003, -0.009, -0.016], ring = [...edge.keys(), 0];
        const lines = rows.map((d) => ring.map((i) => [edge[i][0] + looks[i][0] * d, edge[i][1] + looks[i][1] * d]));
        dark.sheet(lines, (i, j, lamp) => { const f = dot(looks[ring[j]], lamp); return [0, 0.42 * (1 - 0.6 * f), 0.5 * (1 - 0.6 * f), 0.34 * Math.max(0, -f), 0.13 * Math.max(0, -f), 0][i]; });
        light.sheet(lines, (i, j, lamp) => { const f = dot(looks[ring[j]], lamp); return [[0, 0, 0.1, 0.5, 0.2, 0.05][i] * Math.max(0, f), 1, 0.96, 0.86]; });
      }
      out.push(dark, light);
    }
    return out;
  }

  _cushions(cloth, rubber, shine, holes) {
    for (const cushion of noses()) {
      const { out, ends } = cushion, steps = 10, count = noseLine(cushion, 0, holes, steps).length;
      // which way the edge looks at each point: into the pocket at the ends, to the middle of the table between them
      const looks = (j) => (j < 4 ? ends[0].into : j >= count - 4 ? ends[1].into : out).map((v) => -v);
      // on the cloth the shadow turns with the corner; a fold there would show as a line
      const turns = (j) => { const a = looks(Math.max(0, j - 1)), b = looks(Math.min(count - 1, j + 1)), n = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1; return [(a[0] + b[0]) / n, (a[1] + b[1]) / n]; };
      const paint = (to, stops, tone, from = 1) => {
        const rows = both(stops);
        to.sheet(rows.map((d) => noseLine(cushion, d * from, holes, steps)), (i, j, lamp) => tone(level(stops, rows[i]), dot(looks(j), lamp), j));
      };
      paint(rubber, RELIEF.RUBBER_SHADE, (a, lit) => a * (1 - 0.28 * lit));
      paint(shine, RELIEF.RUBBER_LIGHT, (a, lit) => a * (0.8 + 0.42 * lit));
      // the shadow is longer on the side the light comes from
      const rows = both(RELIEF.CLOTH_SHADE);
      cloth.sheet(rows.map((d) => noseLine(cushion, -d, holes, steps)), (i, j, lamp) => {
        const lit = dot(turns(j), lamp);
        // the wide part of it runs out toward the pocket; only what lies close under the rubber goes round the end
        const from = Math.min(j, count - 1 - j), far = Math.max(0, rows[i]), at = from < 4 ? (1 - from / 3) * 0.2 : -NEAR_END[Math.min(from - 4, 5)];
        const k = Math.min(1, Math.max(0, (at + 1.6 * far + 0.02) / (0.24 + 0.6 * far))), open = 1 - k * k * (3 - 2 * k) * Math.min(1, far / 0.035);
        return level(RELIEF.CLOTH_SHADE, rows[i] <= 0 ? rows[i] : rows[i] / (1 - 0.34 * lit)) * (1 - 0.18 * lit) * open * (rows[i] >= 0.2 ? 0 : 1);
      });
    }
  }

  /**
   * The ends of the cushions, in one clean shape: cloth on top, and all round the front an upright side that gets darker
   * toward the table. The table's own ends had cracks, stood out past the nose and showed as bright green points.
   */
  _cover(group, holes) {
    const { cushion, cloth } = this.table.materials;
    const part = (position, uv, index, material, name, extra) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(position.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
      if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
      if (extra) geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(extra), 3));
      geometry.setIndex(index);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      group.add(mesh);
      return mesh;
    };
    const top = ON_RUBBER - 0.0015, position = [], uv = [], index = [], side = [], shade = [], faces = [];
    for (const line of noses()) {
      const front = noseLine(line, -0.0022, holes, 2), back = noseLine(line, DEEP, holes, 2), last = front.length - 1;
      for (const at of [range(0, 7, 7), range(last - 7, last, 7)]) { // from the pocket to 0.13 along the cushion
        const first = position.length / 3;
        for (const [x, z] of [...at.map((k) => front[k]), ...at.map((k) => back[k])]) { position.push(x, top, z); uv.push(x, z); }
        for (let i = 0; i < 7; i += 1) { const a = first + i, b = a + 8; upward(index, position, a, b, a + 1); upward(index, position, b, b + 1, a + 1); }
      }
      // the last bit of each end follows the hole to the wood
      const round = line.ends.map((end, k) => {
        const h = holes[end.pocket], tip = front[k ? last : 0], heel = back[k ? last : 0], long = Math.abs(line.out[0]) > 0.5;
        const r = Math.max(h.rx, Math.hypot(tip[0] - h.x, tip[1] - h.z)), deep = (long ? X : Z) + DEEP, side = Math.sign(long ? heel[1] - h.z : heel[0] - h.x);
        const half = Math.sqrt(Math.max(0, r * r - (deep - Math.abs(long ? h.x : h.z)) ** 2)), to = long ? [heel[0], h.z + side * half] : [h.x + side * half, heel[1]];
        const a = Math.atan2(tip[1] - h.z, tip[0] - h.x), b = Math.atan2(to[1] - h.z, to[0] - h.x), turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
        const points = range(0, 1, 3).map((q) => [h.x + r * Math.cos(a + turn * q), h.z + r * Math.sin(a + turn * q)]);
        const first = position.length / 3;
        for (const [x, z] of [heel, ...points]) { position.push(x, top, z); uv.push(x, z); }
        for (let i = 1; i < points.length; i += 1) upward(index, position, first, first + i, first + i + 1);
        return points;
      });
      // the upright side, a hair in front of what stands there already
      const edge = [...round[0].slice(1).reverse(), ...front, ...round[1].slice(1)];
      const from = side.length / 3, levels = [[top, 0.78], [top * 0.6, 0.5], [0.0036, 0.2]];
      // the part that looks into the pocket lies in its shade
      edge.forEach(([x, z], k) => { const dim = k < 3 || k >= edge.length - 3 ? 0.3 : 1; for (const [y, c] of levels) { side.push(x, y, z); shade.push(c * dim, c * dim, c * dim); } });
      for (let i = 0; i < edge.length - 1; i += 1) for (let j = 0; j < 2; j += 1) { const a = from + i * 3 + j, b = a + 3; faces.push(a, b, a + 1, b, b + 1, a + 1, a, a + 1, b, b, a + 1, b + 1); }
    }
    if (cloth && cloth.map && !cushion.map) { cushion.map = cloth.map; cushion.needsUpdate = true; }
    part(position, uv, index, cushion, 'CushionCover');
    const dark = cushion.clone();
    dark.map = null; dark.vertexColors = true; dark.side = THREE.FrontSide; dark.userData = {};
    const skirt = part(side, null, faces, dark, 'CushionSide', shade);
    skirt.onBeforeRender = () => { dark.color.copy(cushion.color); }; // the venue may have changed the cloth since
    group.traverse((mesh) => { if (mesh.name === 'CushionFacing') mesh.visible = false; });
  }

  /** The leather ring runs on over the edge of the wood, up to the cushion. It used to stop short, with a step beside it. */
  _rings(group, holes) {
    const { pocketLeather } = this.table.materials, position = [], index = [], y = TABLE_VISUAL.RAIL_SURFACE_Y + 0.0024;
    if (!pocketLeather) return;
    const X1 = X + DEEP + 0.004, Z1 = Z + DEEP + 0.004, X0 = X + DEEP - 0.0205, Z0 = Z + DEEP - 0.0205;
    for (const h of holes) {
      const sx = Math.sign(h.x), sz = Math.sign(h.z);
      // where the ring, r wide, crosses the line `at` of a long rail or of a short one
      const cross = (r, at, long) => {
        const c = long ? Math.abs(h.x) : Math.abs(h.z), half = Math.sqrt(Math.max(0, r * r - (at - c) * (at - c)));
        return { at, half };
      };
      const put = (long, side) => {
        const first = position.length / 3, steps = 3;
        for (let i = 0; i <= steps; i += 1) for (const r of [h.rx * 0.993, h.rimX]) {
          const at = long ? X1 + (X0 - X1) * i / steps : Z1 + (Z0 - Z1) * i / steps, { half } = cross(r, at, long);
          if (long) position.push(sx * at, y, h.z + side * half); else position.push(h.x + side * half, y, sz * at);
        }
        for (let i = 0; i < steps; i += 1) { const a = first + i * 2; upward(index, position, a, a + 1, a + 2); upward(index, position, a + 1, a + 3, a + 2); }
      };
      if (h.corner) { put(true, -sz); put(false, -sx); } else { put(true, 1); put(true, -1); }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(position.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(position.length / 3 * 2).map((_, i) => position[(i >> 1) * 3 + (i % 2) * 2]), 2));
    geometry.setIndex(index);
    const mesh = new THREE.Mesh(geometry, pocketLeather);
    mesh.name = 'PocketRingEnds';
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    group.add(mesh);
  }

  _wood(wood, gloss, holes, bead, beam) {
    const rows = both(range(0.036, ACROSS, 22), RELIEF.WOOD_SHADE, RELIEF.WOOD_LIGHT).filter((e) => e >= 0.036 - 1e-9);
    const corner = holes.find((h) => h.x > 0 && h.z > 0 && h.corner), side = holes.find((h) => h.x > 0 && !h.corner);
    /** From where to where the wood is bare, at this distance from the table's edge. */
    const long = (e) => {
      const x = EDGE_X - e, plate = half(x, side.x, x >= side.x ? side.rimX + PLATE : side.rimX);
      const c = half(x, corner.x, corner.rimX);
      return [plate ?? 0, Math.min(EDGE_Z - ARM, c === null ? Infinity : corner.z - c)];
    };
    const short = (e) => {
      const z = EDGE_Z - e, c = half(z, corner.z, corner.rimZ);
      const end = Math.min(EDGE_X - ARM, c === null ? Infinity : corner.x - c);
      return [-end, end];
    };
    const steps = 18, near = [0, 0.012, 0.034, 0.07];
    /** One length of wood. put(e, s) gives [x, z]; out is the way to the table's edge; lamps are where it shines most. */
    const length = (ends, put, out, lamps, spread) => {
      const lines = rows.map((e) => {
        const [a, b] = ends(e), inner = range(a + near[3], b - near[3], steps);
        return [...near.slice(0, 3).map((n) => a + n), ...inner, ...near.slice(0, 3).reverse().map((n) => b - n)].map((s) => [...put(e, s), s, Math.min(s - a, b - s)]);
      });
      const lit = (lamp) => dot(out, lamp);
      wood.sheet(lines, (i, j, lamp) => {
        const e = rows[i], k = lit(lamp), gap = lines[i][j][3];
        const a = level(RELIEF.WOOD_SHADE, e) * (e < 0.2 ? 1 - 0.42 * k : 1 + 0.3 * k);
        // darker right next to the metal, which stands on the wood
        const m = gap < 0.034 ? 0.44 * (1 - gap / 0.034) ** 1.5 : 0;
        return 1 - (1 - a) * (1 - m);
      });
      gloss.sheet(lines, (i, j, lamp) => {
        const e = rows[i], k = lit(lamp), s = lines[i][j][2];
        const lampLight = 0.62 + lamps.reduce((sum, at) => sum + 0.62 * Math.exp(-((s - at) ** 2) / (2 * spread * spread)), 0);
        return [level(RELIEF.WOOD_LIGHT, e) * lampLight * (1 + 0.12 * k), 1, 0.955, 0.87];
      });
      // two fine lines: the bevel at the table's edge and the one at the cushion
      const line = (at, wide, up) => {
        const cross = [at - wide, at, at + wide], fine = cross.map((e) => { const [a, b] = ends(e); return between(put(e, a + 0.02), put(e, b - 0.02), steps); });
        gloss.sheet(fine, (i, j, lamp) => [i === 1 && j > 0 && j < steps ? up(lit(lamp)) : 0, 1, 0.965, 0.9]);
      };
      line(0.046, 0.0085, (k) => 0.15 + 0.15 * k);
      line(0.389, 0.0085, (k) => 0.12 - 0.12 * k);
      // the strip beside the pattern, where a venue has one: a round bead, let into the wood
      const w = STRIP[1] - STRIP[0], round = [-0.006, 0, 0.005, 0.016, w - 0.016, w - 0.005, w, w + 0.006];
      const along = round.map((d) => { const [a, b] = ends(STRIP[0] + d); return between(put(STRIP[0] + d, a), put(STRIP[0] + d, b), steps); });
      bead.sheet(along, (i, j, lamp) => { const k = lit(lamp); return [0, 0.5, 0.3 - 0.2 * k, 0.05 - 0.05 * k, 0.05 + 0.05 * k, 0.3 + 0.2 * k, 0.5, 0][i]; });
      beam.sheet(along, (i, j, lamp) => { const k = lit(lamp); return [[0, 0, 0.05 + 0.05 * k, 0.14 + 0.08 * k, 0.14 - 0.08 * k, 0.05 - 0.05 * k, 0, 0][i], 1, 0.97, 0.9]; });
    };
    const quarter = TABLE.PLAY_LENGTH / 4;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) length(long, (e, s) => [sx * (EDGE_X - e), sz * s], [sx, 0], [quarter], 1.05);
    for (const sz of [-1, 1]) length(short, (e, s) => [s, sz * (EDGE_Z - e)], [0, sz], [0], 0.95);

    // the table's own edge, all the way round
    const around = [], turn = 28;
    [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]].forEach(([sx, sz, from]) => {
      for (let i = 0; i <= turn; i += 1) { const a = (from + 90 * i / turn) * Math.PI / 180; around.push([sx * (EDGE_X - CORNER), sz * (EDGE_Z - CORNER), Math.cos(a), Math.sin(a)]); }
    });
    around.push(around[0]);
    const rim = [0, 0.014, 0.036];
    wood.sheet(rim.map((e) => around.map(([x, z, c, s]) => [x + c * (CORNER - e), z + s * (CORNER - e)])), (i, j, lamp) => level(RELIEF.WOOD_SHADE, rim[i]) * (1 - 0.5 * dot([around[j][2], around[j][3]], lamp)));
  }

  /** The metal round the pockets: a lip where the ball goes in, an edge outside, and a sheen that turns with the shape. */
  _metal(metal, glint, holes) {
    for (const h of holes) {
      const sx = Math.sign(h.x), sz = Math.sign(h.z);
      const reach = (c, s) => {                        // from the pocket's middle to the metal's outer edge, that way
        if (!h.corner) return Math.min(h.rimX + PLATE, c * sx > 1e-6 ? (EDGE_X - RIM - Math.abs(h.x)) / (c * sx) : Infinity);
        const px = Math.abs(h.x), pz = Math.abs(h.z), ux = c * sx, uz = s * sz, r = CORNER - RIM, ox = EDGE_X - RIM, oz = EDGE_Z - RIM;
        let t = Math.min(ux > 1e-6 ? (ox - px) / ux : Infinity, uz > 1e-6 ? (oz - pz) / uz : Infinity);
        const x = px + ux * t, z = pz + uz * t;
        if (x > ox - r && z > oz - r) {               // round the table's corner
          const fx = px - (ox - r), fz = pz - (oz - r), b = fx * ux + fz * uz, q = b * b - (fx * fx + fz * fz - r * r);
          if (q > 0) t = -b + Math.sqrt(q);
        }
        // and the two straight ends of its arms
        if (uz < 0) t = Math.min(t, (EDGE_Z - ARM - pz) / uz);
        if (ux < 0) t = Math.min(t, (EDGE_X - ARM - px) / ux);
        return t;
      };
      const middle = Math.atan2(h.corner ? sz : 0, sx), open = h.corner ? 2.32 : 92 * Math.PI / 180, steps = h.corner ? 96 : 48;
      // a line goes exactly to each corner of the metal, or the light would cut across it and leave a bright splinter
      const corners = (h.corner ? [[EDGE_X - ARM, EDGE_Z - RIM], [EDGE_X - RIM, EDGE_Z - ARM]] : [-1, 1].map((q) => [EDGE_X - RIM, q * Math.sqrt(Math.max(0, (h.rimX + PLATE) ** 2 - (EDGE_X - RIM - Math.abs(h.x)) ** 2))]))
        .map(([x, z]) => Math.atan2((h.corner ? sz : 1) * z - h.z, sx * x - h.x)).map((a) => middle + Math.atan2(Math.sin(a - middle), Math.cos(a - middle)));
      const angles = [...range(middle - open, middle + open, steps), ...corners.flatMap((a) => [a - 0.0008, a, a + 0.0008])].sort((a, b) => a - b);
      const ways = angles.map((a) => [Math.cos(a), Math.sin(a), a]).filter(([c, s]) => reach(c, s) > h.rimX + 0.004);
      if (ways.length < 3) continue;
      const parts = [0, 0.1, 0.24, 0.5, 0.8, 0.92, 1];
      const line = (k) => ways.map(([c, s]) => { const far = h.rimX + (reach(c, s) - h.rimX) * parts[k]; return [h.x + c * far, h.z + s * far]; });
      const lines = parts.map((_, k) => line(k));
      const facing = (j, lamp) => dot([ways[j][0], ways[j][1]], lamp);
      metal.sheet(lines, (i, j, lamp) => { const f = facing(j, lamp); return [0.7, 0.24, 0.03, 0.08, 0.16, 0.26, 0.6][i] * (i < 3 ? 1 + 0.35 * f : 1 - 0.45 * f); });
      glint.sheet(lines, (i, j, lamp) => {
        const f = facing(j, lamp), sheen = 0.5 + 0.5 * Math.cos(2 * (ways[j][2] - Math.atan2(lamp[1], lamp[0])));
        return [[0, 0.14, 0.27, 0.13, 0.09, 0.13, 0][i] * (0.22 + 0.78 * sheen * sheen) * (i < 3 ? 1 - 0.4 * f : 1 + 0.4 * f), 1, 0.985, 0.95];
      });
    }
  }

  /** The metal wears its own copy of the venue's silver or brass, without the blotches that made it look like stone. */
  _smooth() {
    // the small parts: as bright everywhere on the table. As real metal they were gold in the middle and brown at the ends
    this.table.group.traverse((part) => {
      if (!['RailAccent', 'RailInsert', 'Diamond', 'Stud', 'CornerOrnament', 'PocketOrnament'].includes(part.name)) return;
      const from = part.material;
      if (!from || !from.isMeshStandardMaterial || from.userData.smoothOf || !(from.metalness > 0.4)) return;
      const key = `${from.uuid} small`;
      let copy = this.copies.get(key);
      if (!copy) { copy = from.clone(); copy.roughnessMap = null; copy.metalness = 0.1; copy.roughness = 0.6; copy.userData = { smoothOf: from }; this.copies.set(key, copy); }
      part.material = copy;
      part.onBeforeRender = () => { if (part.material === copy) copy.color.copy(from.color).multiplyScalar(SMALL); };
    });
    for (const cap of this.table._arenaTrim || []) {
      const from = cap.material;
      // Step496: wood caps (classic/polished venues, Claude
      // FinalMatch) keep the rail timber itself - dimming a copy
      // would turn the pocket surround into a dark inset plate.
      if (!from || !from.isMeshStandardMaterial || from.userData.smoothOf || !(from.metalness > 0.4)) continue;
      // the plates at the middle pockets lie nearer the lamp
      const dim = cap.name === 'ArenaSidePlate' ? 0.27 : 0.42, key = `${from.uuid} ${dim}`;
      let copy = this.copies.get(key);
      if (!copy) {
        copy = from.clone();
        copy.roughnessMap = null;
        copy.userData = { smoothOf: from };
        this.copies.set(key, copy);
      }
      cap.material = copy;
      cap.onBeforeRender = () => {                    // the venue may have changed the metal's colour since
        copy.color.copy(from.color).multiplyScalar(dim);
        copy.metalness = from.metalness;
        copy.roughness = 0.5;
      };
    }
  }
}
