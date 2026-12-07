// A small jointed figure for the 3D scene: coat, legs, arms with elbows, and a place for the portrait as its
// head. No model files: built from a few shapes and moved in code, so each loop (standing, walking, talking,
// brooding, sleeping) follows what the person is doing in the simulation. Faces +z when not turned.
import * as THREE from 'three';

const hash = (text) => [...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const HIPS = 0.8; // leg length: the hips' height when standing
const NECK = 0.98; // from hips to the neck
const SCALE = 1.2; // against the platforms they stand on

let shapes = null;
/** The shapes every figure shares. */
function parts() {
  shapes ??= {
    torso: new THREE.CapsuleGeometry(0.29, 0.42, 5, 14),
    coat: new THREE.CylinderGeometry(0.3, 0.4, 0.5, 14, 1, true),
    leg: new THREE.CapsuleGeometry(0.11, 0.5, 4, 10),
    shoe: new THREE.BoxGeometry(0.2, 0.12, 0.36),
    upper: new THREE.CapsuleGeometry(0.09, 0.24, 4, 10),
    fore: new THREE.CapsuleGeometry(0.078, 0.22, 4, 10),
    hand: new THREE.SphereGeometry(0.1, 10, 8),
    hit: new THREE.CapsuleGeometry(0.5, 1.2, 4, 8),
  };
  return shapes;
}

/** A child, from how the bible says they look ("nine years old", "a girl of 12"). */
function isChild(looks) {
  const age = /\b(\d{1,2})\s*(?:-|\s)?\s*years?(?:-|\s)old\b/i.exec(looks) ?? /\b(?:aged?|of)\s+(\d{1,2})\b/i.exec(looks);
  const words = { six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13 };
  const spelled = new RegExp(`\\b(${Object.keys(words).join('|')})(?:-|\\s)years?(?:-|\\s)old\\b`, 'i').exec(looks);
  if (age) return Number(age[1]) < 14;
  if (spelled) return true;
  return /\b(child|little girl|little boy|small girl|small boy)\b/i.test(looks);
}

/**
 * Builds a figure. `looks`: the bible's line on how they look (only read for "is this a child").
 * Gives { root, head, joints, ... }: put the portrait on `head`, and call `pose` every frame.
 */
export function buildFigure(name, looks = '') {
  const g = parts();
  const h = hash(name);
  const hue = h % 360;
  const size = isChild(looks) ? 0.68 : 0.94 + ((h >>> 3) % 15) / 100;
  const wide = 0.92 + ((h >>> 7) % 20) / 100;
  // three.js reads hsl() with commas only.
  const colours = {
    coat: `hsl(${hue}, 45%, 42%)`,
    trim: `hsl(${hue}, 40%, 28%)`,
    legs: `hsl(${(hue + 200) % 360}, 14%, 22%)`,
    shoes: '#22201e',
    hands: `hsl(${hue}, 30%, 74%)`,
  };
  const materials = Object.fromEntries(Object.entries(colours).map(([k, c]) => [k, new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, side: k === 'trim' ? THREE.DoubleSide : THREE.FrontSide })]));
  const mesh = (shape, material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(shape, materials[material]);
    m.position.set(x, y, z);
    m.castShadow = true;
    return m;
  };
  const pivot = (x = 0, y = 0, z = 0, ...children) => {
    const p = new THREE.Group();
    p.position.set(x, y, z);
    if (children.length) p.add(...children);
    return p;
  };

  const leg = (side) => pivot(side * 0.16, 0, 0, mesh(g.leg, 'legs', 0, -0.37), mesh(g.shoe, 'shoes', 0, -0.74, 0.07));
  const arm = (side) => {
    const fore = pivot(0, -0.42, 0, mesh(g.fore, 'coat', 0, -0.19), mesh(g.hand, 'hands', 0, -0.42));
    const upper = pivot(side * 0.4 * wide, 0.8, 0, mesh(g.upper, 'coat', 0, -0.21), fore);
    return { upper, fore };
  };
  const legs = [leg(1), leg(-1)];
  const arms = [arm(1), arm(-1)];
  const head = pivot(0, 0.56, 0);
  const neck = pivot(0, NECK, 0, head);
  const torso = mesh(g.torso, 'coat', 0, 0.44);
  torso.scale.x = wide;
  const spine = pivot(0, 0, 0, torso, arms[0].upper, arms[1].upper, neck);
  // Half of them wear a long coat.
  if ((h >>> 11) % 2 === 0) {
    const coat = mesh(g.coat, 'trim', 0, -0.05);
    coat.scale.x = wide;
    spine.add(coat);
  }
  const hips = pivot(0, HIPS, 0, legs[0], legs[1], spine);
  // What a click lands on: easier to hit than thin arms and legs.
  const hit = new THREE.Mesh(g.hit, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  hit.position.y = 1.1;
  const tilt = pivot(0, 0, 0, hips, hit);
  const turn = pivot(0, 0, 0, tilt);
  const root = pivot(0, 0, 0, turn);
  root.scale.setScalar(size * SCALE);

  return { name, root, turn, tilt, hips, spine, neck, head, legs, arms, hit, materials, colours, size, seed: (h % 1000) / 1000, pose: null, yaw: 0, lying: 0 };
}

/** Grey when dead, their own colours otherwise. */
export function tint(figure, dead) {
  for (const [key, material] of Object.entries(figure.materials)) material.color.set(dead ? '#7b7b7b' : figure.colours[key]);
}

const MOODS = [
  ['low', /\b(sad|griev|mourn|weary|tired|exhaust|drain|defeat|hopeless|despair|asham|guilt|numb|lonely|resign|hollow|heavy|wistful|brood|melanchol|burden|anguish|strain|worn|bleak)/i],
  ['tense', /\b(afraid|fear|anxious|nervous|tense|worr|wary|uneasy|suspicio|scared|frighten|dread|panic|cornered|guarded|restless|on edge|shaken|watchful|scheming|furtive|alarm)/i],
  ['hot', /\b(angry|anger|furious|bitter|resent|defian|indignant|irritat|frustrat|outrag|seeth|hostile|stubborn|cold fury|contempt|impatient|reckless|fervent|fierce)/i],
  ['bright', /\b(happy|hopeful|relie|cheer|proud|glad|content|warm|grateful|elated|joy|playful|excited|eager|triumph|curious|tender|wry|earnest|amused|fond)/i],
  ['firm', /\b(determin|resol|focus|patient|steady|stern|grim|calculat|composed|certain|intent)/i],
];
/** How someone holds themselves, from their mood in words: 'low', 'tense', 'hot', 'bright', 'firm' or 'calm'. */
export function bearingOf(mood = '') {
  return MOODS.find(([, words]) => words.test(mood))?.[0] ?? 'calm';
}

const REST = () => ({
  legs: [0, 0],
  // Per arm: the upper arm forward (x) and out from the body (z), then the elbow forward (x) and across (z).
  arms: [
    [0, 0.1, -0.15, 0],
    [0, 0.1, -0.15, 0],
  ],
  lean: 0, // the back bends forward
  sway: 0, // and to the side
  nod: 0, // the head forward
  cock: 0, // and to the side
  bob: 0, // the whole body up
  breath: 0,
});

/**
 * The pose `state` asks for at `seconds`. state: { walking, stride (radians along the walk), talking, bearing,
 * hungry, hurt, asleep, dead }. Each loop is a few sines; the person's `seed` keeps them out of step.
 */
function target(figure, state, seconds) {
  const p = REST();
  const t = seconds + figure.seed * 40;
  if (state.dead) return p;
  if (state.asleep) {
    p.breath = Math.sin(t * 1.1);
    p.arms[0] = [0, 0.25, -0.2, 0];
    p.arms[1] = [0, 0.25, -0.2, 0];
    return p;
  }
  p.breath = Math.sin(t * 1.7);
  if (state.walking) {
    const s = Math.sin(state.stride);
    const limp = state.hurt ? 0.55 : 1;
    p.legs = [s * 0.75 * limp, -s * 0.75];
    p.arms[0] = [s * 0.5, 0.1, -0.35, 0];
    p.arms[1] = [-s * 0.5, 0.1, -0.35, 0];
    p.bob = Math.abs(Math.cos(state.stride)) * 0.07 - 0.03;
    p.lean = state.hurt || state.bearing === 'low' ? 0.22 : 0.1;
    p.sway = s * (state.hurt ? 0.09 : 0.03);
    return p;
  }
  // Standing: a slow shift of weight, then what their mood adds.
  p.sway = Math.sin(t * 0.6) * 0.03;
  p.arms[0][0] = Math.sin(t * 0.9) * 0.05;
  p.arms[1][0] = -Math.sin(t * 0.9) * 0.05;
  if (state.bearing === 'low') {
    p.lean = 0.26;
    p.nod = 0.3;
    p.arms[0] = [0.05, 0.04, -0.1, 0];
    p.arms[1] = [0.05, 0.04, -0.1, 0];
    p.sway = Math.sin(t * 0.35) * 0.025;
  } else if (state.bearing === 'tense') {
    // Arms held close, shifting from foot to foot, glancing about.
    p.arms[0] = [-0.35, 0.05, -1.75, -0.75];
    p.arms[1] = [-0.3, 0.05, -1.6, -0.8];
    p.sway = Math.sin(t * 2.3) * 0.045;
    p.cock = Math.sin(t * 1.3) * 0.12;
    p.lean = 0.08;
    p.legs = [Math.max(0, Math.sin(t * 2.3)) * 0.12, Math.max(0, -Math.sin(t * 2.3)) * 0.12];
  } else if (state.bearing === 'hot') {
    // Hands on hips, one foot tapping.
    p.arms[0] = [0.15, 0.7, -0.5, -1.35];
    p.arms[1] = [0.15, 0.7, -0.5, -1.35];
    p.legs = [0.12 + Math.max(0, Math.sin(t * 7)) * 0.1, 0];
    p.lean = -0.05;
    p.cock = Math.sin(t * 0.8) * 0.05;
  } else if (state.bearing === 'firm') {
    // Arms folded, standing square and still.
    p.arms[0] = [-0.3, 0.12, -1.65, -1.0];
    p.arms[1] = [-0.22, 0.12, -1.5, -1.05];
    p.lean = -0.04;
    p.sway = Math.sin(t * 0.4) * 0.015;
  } else if (state.bearing === 'bright') {
    p.bob = Math.abs(Math.sin(t * 2.2)) * 0.05;
    p.arms[0] = [Math.sin(t * 2.2) * 0.25, 0.18, -0.4, 0];
    p.arms[1] = [-Math.sin(t * 2.2) * 0.25, 0.18, -0.4, 0];
    p.lean = -0.04;
  }
  if (state.hungry && !state.talking) {
    // A hand on the belly, bent a little.
    p.arms[1] = [-0.45, 0.02, -1.7, -0.55];
    p.lean = Math.max(p.lean, 0.2);
    p.nod = Math.max(p.nod, 0.15);
  }
  if (state.talking) {
    // Speaking comes in bursts: one hand up and working, a nod along, then a rest, then the other hand.
    const beat = t * 0.45;
    const burst = Math.max(0, Math.sin(beat * Math.PI * 2)) ** 0.5;
    const which = Math.floor(beat) % 2;
    const wave = Math.sin(t * 6.5);
    p.arms[which] = [-0.75 * burst - 0.1, 0.2 + 0.1 * burst, -1.1 * burst - 0.25 + wave * 0.28 * burst, -0.25 * burst];
    p.nod += Math.sin(t * 3.2) * 0.07 * burst;
    p.cock += Math.sin(t * 1.6) * 0.06;
    p.lean += 0.05 * burst;
  }
  return p;
}

const mix = (a, b, k) => a + (b - a) * k;

/**
 * Moves the figure towards the pose for `state`. `dt`: seconds since the last frame; `facing`: the direction to
 * turn to (radians, 0 = +z).
 */
export function pose(figure, state, seconds, dt, facing) {
  const want = target(figure, state, seconds);
  const k = 1 - Math.exp(-dt * (state.walking ? 16 : 7));
  const p = (figure.pose ??= want);
  p.legs = p.legs.map((v, i) => mix(v, want.legs[i], k));
  p.arms = p.arms.map((arm, i) => arm.map((v, j) => mix(v, want.arms[i][j], k)));
  for (const key of ['lean', 'sway', 'nod', 'cock', 'bob', 'breath']) p[key] = mix(p[key], want[key], k);

  figure.legs.forEach((leg, i) => (leg.rotation.x = -p.legs[i]));
  figure.arms.forEach(({ upper, fore }, i) => {
    const side = i === 0 ? 1 : -1;
    const [forward, out, elbow, across] = p.arms[i];
    upper.rotation.set(forward, 0, side * out);
    fore.rotation.set(elbow, 0, side * across);
  });
  figure.spine.rotation.set(p.lean, 0, p.sway);
  figure.spine.scale.set(1 + p.breath * 0.012, 1 + p.breath * 0.018, 1 + p.breath * 0.03);
  figure.neck.rotation.set(p.nod, 0, p.cock);

  // Lying down: on their back, the middle of the body over where they stood.
  const down = state.asleep || state.dead ? 1 : 0;
  figure.lying = mix(figure.lying, down, 1 - Math.exp(-dt * 4));
  figure.tilt.rotation.x = (-Math.PI / 2) * figure.lying;
  figure.tilt.position.set(0, p.bob + 0.3 * figure.lying, 1.1 * figure.lying);

  // Turn the short way round.
  const turnBy = Math.atan2(Math.sin(facing - figure.yaw), Math.cos(facing - figure.yaw));
  figure.yaw += turnBy * (1 - Math.exp(-dt * 8));
  figure.turn.rotation.y = figure.yaw;
}
