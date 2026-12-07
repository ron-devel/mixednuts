// The world as a little diorama in three.js: each place a platform on a ring with its picture standing behind
// it, everyone a small jointed figure (figure.js) with their portrait for a head: walking to the next place when
// they move, gesturing when they speak, standing as their mood has them, lying down asleep. The light follows the
// world's hour, lamps at night. Drag to turn, scroll or pinch to zoom.
// Loaded only when someone opens the 3D view.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bearingOf, buildFigure, pose, tint } from './figure.js';
import { readPlan, routeOn } from './plan.js';

/** A walk takes longer the further it goes, but never so long that playing the timeline outruns it. */
const walkMs = (distance) => clamp(700 + distance * 110, 900, 7000);
const STRIDE = 0.62; // ground covered per step
const GROUND = 0.5; // a platform's top
const CELL = 3; // one character of the map, on the ground
const PLATFORM = 3.2; // a place's radius
const pictureUrl = (id) => window.simPictureUrl(id); // from the world, or in a replay from the pack
const hash = (text) => [...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A canvas texture with a line of text on a rounded tag (names of places and people). */
function labelTexture(text, { size = 40, colour = '#1f2937', background = 'rgba(255,255,255,0.85)' } = {}) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const width = Math.ceil(ctx.measureText(text).width) + size;
  canvas.width = width;
  canvas.height = Math.ceil(size * 1.6);
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, size * 0.4);
  ctx.fill();
  ctx.fillStyle = colour;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: canvas.width / canvas.height };
}

function labelSprite(text, height, options) {
  const { texture, aspect } = labelTexture(text, options);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set(height * aspect, height, 1);
  return sprite;
}

/** A round portrait (or initials) with a ring, for a pawn's head. */
function faceTexture(name, pictureId, ring) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const frame = () => {
    ctx.beginPath();
    ctx.arc(128, 128, 120, 0, Math.PI * 2);
    ctx.lineWidth = 12;
    ctx.strokeStyle = ring;
    ctx.stroke();
    texture.needsUpdate = true;
  };
  const initials = () => {
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(128, 128, 122, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 96px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(), 128, 136);
    frame();
  };
  initials();
  if (pictureId) {
    const image = new Image();
    image.onload = () => {
      ctx.clearRect(0, 0, 256, 256);
      ctx.save();
      ctx.beginPath();
      ctx.arc(128, 128, 122, 0, Math.PI * 2);
      ctx.clip();
      const side = Math.min(image.width, image.height);
      ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
      ctx.restore();
      frame();
    };
    image.src = pictureUrl(pictureId);
  }
  return texture;
}

export function createScene(container, { onPick, onPlace } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'scene-canvas';
  container.replaceChildren(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#a9c9e8');
  scene.fog = new THREE.Fog(scene.background, 60, 140);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
  camera.position.set(0, 24, 30);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 6;
  controls.maxDistance = 90;
  // Pan along the ground (right-drag, Shift-drag, two fingers, or the arrow keys once the scene has focus).
  controls.screenSpacePanning = false;
  renderer.domElement.tabIndex = 0;
  controls.listenToKeyEvents(renderer.domElement);
  controls.keyPanSpeed = 14;
  let home = { position: camera.position.clone(), target: new THREE.Vector3() };
  let fly = null; // the camera on its way somewhere: { from, to, fromTarget, toTarget, start }
  let worldRadius = 20;
  function flyTo(position, target) {
    fly = { from: camera.position.clone(), to: position, fromTarget: controls.target.clone(), toTarget: target, start: performance.now() };
  }

  const hemi = new THREE.HemisphereLight('#dfefff', '#6b5a43', 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff4e0', 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 140 });
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.CircleGeometry(120, 64), new THREE.MeshStandardMaterial({ color: '#8fa37a', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const placesGroup = new THREE.Group();
  const pawnsGroup = new THREE.Group();
  scene.add(placesGroup, pawnsGroup);
  const places = new Map(); // name -> { group, centre, lamp }
  const pawns = new Map(); // name -> { group, figure, head, label, zz, from, to, start, ms, state }
  let placesKey = '';
  let light = { day: 1, target: 1 };

  const PATH = '#d8c9a3';
  let plan = null; // the bible's map, when it has one that can be read
  const cellPos = (x, y) => new THREE.Vector3((x - (plan.cols - 1) / 2) * CELL, 0, (y - (plan.rows - 1) / 2) * CELL);
  const cellAt = (v) => [Math.round(v.x / CELL + (plan.cols - 1) / 2), Math.round(v.z / CELL + (plan.rows - 1) / 2)];

  /** A place's picture on a board, its name above it, and a lamp for the night. */
  function furnish(group, name, view, colour, { width = 6.4, at, turn = 0, lampAt = new THREE.Vector3(0, 3, 0), sign = 0.9 }) {
    const pictureId = view.pictures?.place?.[name];
    const height = (width * 9) / 16;
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshStandardMaterial({ color: pictureId ? '#ffffff' : colour.clone().multiplyScalar(0.8), roughness: 0.8, side: THREE.DoubleSide }),
    );
    if (pictureId) {
      new THREE.TextureLoader().load(pictureUrl(pictureId), (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        board.material.map = texture;
        board.material.needsUpdate = true;
      });
    }
    board.position.set(at.x, height / 2 + 0.8, at.z);
    board.rotation.y = turn;
    board.userData.place = name;
    board.castShadow = true;
    board.material.transparent = true;
    const label = labelSprite(name, sign);
    label.position.set(at.x, height + 0.9 + sign * 0.7, at.z);
    const lamp = new THREE.PointLight('#ffc27a', 0, 12, 1.6);
    lamp.position.copy(lampAt);
    group.add(board, label, lamp);
    return { board, lamp };
  }

  /** A round platform facing the middle of the world (every place on the ring, and "Elsewhere" beside a map). */
  function roundPlace(name, centre, view) {
    const group = new THREE.Group();
    group.position.copy(centre);
    group.lookAt(0, 0, 0); // +z faces the middle: the picture stands behind, on the outside
    const colour = new THREE.Color().setHSL((hash(name) % 360) / 360, 0.28, 0.62);
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM, PLATFORM + 0.25, GROUND, 48), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9 }));
    platform.position.y = GROUND / 2;
    platform.userData.place = name;
    platform.receiveShadow = true;
    platform.castShadow = true;
    group.add(platform);
    const { board, lamp } = furnish(group, name, view, colour, { at: new THREE.Vector3(0, 0, -PLATFORM - 0.2) });
    placesGroup.add(group);
    places.set(name, { group, centre, lamp, board, facing: centre.clone().negate().normalize(), reach: PLATFORM, round: true, zoom: 11 });
  }

  function frameWorld(radius, position = new THREE.Vector3(0, radius * 1.6 + 6, radius * 2 + 8)) {
    controls.target.set(0, 0, 0);
    camera.position.copy(position);
    controls.maxDistance = Math.max(90, radius * 5);
    scene.fog.far = Math.max(140, radius * 8);
    scene.fog.near = scene.fog.far * 0.45;
    ground.scale.setScalar(Math.max(1, radius / 30));
    const shade = Math.max(40, radius * 1.5);
    Object.assign(sun.shadow.camera, { left: -shade, right: shade, top: shade, bottom: -shade });
    sun.shadow.camera.updateProjectionMatrix();
    home = { position: camera.position.clone(), target: new THREE.Vector3() };
    worldRadius = radius;
    fly = null;
  }

  /** The places on a ring, for a world without a map. */
  function buildRing(view, list) {
    const radius = Math.max(9, (list.length * (PLATFORM * 2 + 2.6)) / (2 * Math.PI));
    const path = new THREE.Mesh(new THREE.RingGeometry(radius - 0.45, radius + 0.45, 96), new THREE.MeshStandardMaterial({ color: PATH, roughness: 1 }));
    path.rotation.x = -Math.PI / 2;
    path.position.y = 0.01;
    path.receiveShadow = true;
    placesGroup.add(path);
    list.forEach((name, i) => {
      const angle = (i / list.length) * Math.PI * 2 - Math.PI / 2;
      roundPlace(name, new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius), view);
    });
    frameWorld(radius);
  }

  /** The world from the bible's map: a floor per place in the shape drawn, paths and water between them. */
  function buildPlan(view, list) {
    const tiles = (kind, colour, height, y, roughness) => {
      const cells = [];
      for (let cy = 0; cy < plan.rows; cy++) for (let cx = 0; cx < plan.cols; cx++) if (plan.at(cx, cy) === kind) cells.push([cx, cy]);
      if (!cells.length) return;
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, height, CELL), new THREE.MeshStandardMaterial({ color: colour, roughness }), cells.length);
      const m = new THREE.Matrix4();
      cells.forEach(([cx, cy], i) => mesh.setMatrixAt(i, m.setPosition(cellPos(cx, cy).setY(y))));
      mesh.receiveShadow = true;
      placesGroup.add(mesh);
    };
    tiles('.', PATH, 0.1, 0.05, 1);
    tiles('~', '#4f86a8', 0.06, 0.03, 0.25);

    const SIDES = [
      { out: [0, -1], turn: 0 }, // the far edge (north on the map): the picture faces south
      { out: [0, 1], turn: Math.PI },
      { out: [-1, 0], turn: Math.PI / 2 },
      { out: [1, 0], turn: -Math.PI / 2 },
    ];
    // The whole map in view, from the south and above; names of places large enough to read from there.
    const span = { x: plan.cols * CELL, z: plan.rows * CELL };
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distance = Math.max(span.x / 2 / (half * camera.aspect), (span.z * 0.8) / 2 / half) * 1.12 + span.z * 0.3;
    const sign = 0.9 * clamp(distance / 30, 1, 3);
    for (const name of list) {
      const p = plan.places[name];
      if (!p) continue;
      const centre = cellPos(...p.mid);
      const group = new THREE.Group();
      const colour = new THREE.Color().setHSL((hash(name) % 360) / 360, 0.28, 0.62);
      const floor = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9 });
      const tile = new THREE.BoxGeometry(CELL, GROUND, CELL);
      for (const [cx, cy] of p.cells) {
        const mesh = new THREE.Mesh(tile, floor);
        mesh.position.copy(cellPos(cx, cy).setY(GROUND / 2));
        mesh.userData.place = name;
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        group.add(mesh);
      }
      // The picture stands on the edge with the most nothing behind it, by preference the one facing outwards.
      const wide = p.x1 - p.x0 + 1;
      const deep = p.y1 - p.y0 + 1;
      const outward = centre.clone().setY(0).normalize();
      const side = SIDES.map((s) => {
        const along = s.out[0] ? deep : wide;
        let free = 0;
        for (let i = 0; i < along; i++) {
          const cx = s.out[0] ? (s.out[0] < 0 ? p.x0 - 1 : p.x1 + 1) : p.x0 + i;
          const cy = s.out[1] ? (s.out[1] < 0 ? p.y0 - 1 : p.y1 + 1) : p.y0 + i;
          if (!plan.walkable(cx, cy)) free++;
        }
        return { ...s, along, score: (free / along) * 2 + outward.x * s.out[0] + outward.z * s.out[1] };
      }).sort((a, b) => b.score - a.score)[0];
      const box = { x: ((p.x0 + p.x1) / 2 - (plan.cols - 1) / 2) * CELL, z: ((p.y0 + p.y1) / 2 - (plan.rows - 1) / 2) * CELL };
      const at = new THREE.Vector3(box.x + side.out[0] * ((wide * CELL) / 2 + 0.15), 0, box.z + side.out[1] * ((deep * CELL) / 2 + 0.15));
      const { board, lamp } = furnish(group, name, view, colour, { width: clamp(side.along * CELL, 4.2, 7.5), at, turn: side.turn, lampAt: centre.clone().setY(3), sign });
      placesGroup.add(group);
      const reach = (Math.min(wide, deep) * CELL) / 2;
      places.set(name, { group, centre, lamp, board, facing: new THREE.Vector3(-side.out[0], 0, -side.out[1]), reach, zoom: clamp(Math.max(wide, deep) * CELL * 1.25, 9, 22) });
    }
    const radius = (Math.hypot(plan.cols, plan.rows) * CELL) / 2;
    // People the map has no place for wait on a platform of their own, off its corner.
    if (list.includes('Elsewhere')) roundPlace('Elsewhere', cellPos(-2, plan.rows + 1), view);
    frameWorld(radius * 0.62, new THREE.Vector3(0, distance * 0.66, distance * 0.75));
  }

  function buildPlaces(view) {
    placesGroup.clear();
    places.clear();
    const list = [...view.bible.places.map((p) => p.name)];
    if (Object.values(view.state.characters).some((c) => !list.includes(c.location))) list.push('Elsewhere');
    plan = readPlan(view.bible.map, view.bible.places.map((p) => p.name));
    if (!plan.ok) plan = null;
    if (plan) buildPlan(view, list);
    else buildRing(view, list);
  }

  /** How high the floor is at a spot: a place's floor, a path, or the bare ground. */
  function floorAt(v) {
    for (const place of places.values()) if (place.round && Math.hypot(v.x - place.centre.x, v.z - place.centre.z) < PLATFORM + 0.1) return GROUND;
    if (!plan) return 0;
    const c = plan.at(...cellAt(v));
    return c === '.' ? 0.1 : c && c !== '~' ? GROUND : 0;
  }

  /** The way from one spot to another: along the map's floors and paths when there is a map and a way. */
  function wayBetween(from, to) {
    const cells = plan ? routeOn(plan, cellAt(from), cellAt(to)) : null;
    const points = cells && cells.length > 2 ? [from, ...cells.slice(1, -1).map(([x, y]) => cellPos(x, y)), to] : [from, to];
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
    return { points, lengths, distance: lengths.at(-1) };
  }

  function pawnFor(name, view) {
    const ring = `hsl(${hash(name) % 360} 45% 45%)`;
    const group = new THREE.Group();
    const figure = buildFigure(name, view.bible.characters.find((c) => c.name === name)?.looks ?? '');
    figure.hit.userData.name = name;
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: faceTexture(name, view.pictures?.portrait?.[name], ring), transparent: true, alphaTest: 0.05 }));
    // The same face size for everyone, so a child is told by the body.
    head.scale.setScalar(1.05 / figure.size);
    head.userData.name = name;
    figure.head.add(head);
    const label = labelSprite(name.split(/\s+/)[0], 0.55);
    const zz = labelSprite('z z', 0.42, { colour: '#e8ecf5', background: 'rgba(30,40,70,0.55)' });
    zz.visible = false;
    group.add(figure.root, label, zz);
    pawnsGroup.add(group);
    return { name, group, figure, head, label, zz, picture: view.pictures?.portrait?.[name] ?? null, from: null, to: null, start: 0, ms: 1, facing: 0, state: {} };
  }

  /** Where each person stands: in a circle on their place's platform. */
  function spots(view) {
    const byPlace = {};
    const known = new Set(places.keys());
    for (const name of Object.keys(view.state.characters).sort()) {
      const at = view.state.characters[name].location;
      (byPlace[known.has(at) ? at : 'Elsewhere'] ??= []).push(name);
    }
    const result = {};
    for (const [place, names] of Object.entries(byPlace)) {
      const centre = places.get(place)?.centre ?? new THREE.Vector3();
      names.forEach((name, i) => {
        const room = (places.get(place)?.reach ?? PLATFORM) - 0.7;
        const r = names.length === 1 ? 0 : clamp(0.9 + names.length * 0.2, 0.5, Math.max(0.5, Math.min(2.2, room)));
        const a = (i / names.length) * Math.PI * 2;
        result[name] = new THREE.Vector3(centre.x + Math.cos(a) * r, 0, centre.z + Math.sin(a) * r);
      });
    }
    return result;
  }

  /**
   * Shows `view` (now, or an hour from the timeline). `hour`: the world's hour, for the light. `speaking`: the
   * names of those who said something in the hour shown.
   */
  function update(view, { hour = 12, glide = true, speaking = [] } = {}) {
    const key = JSON.stringify([view.bible.places.map((p) => p.name), view.pictures?.place ?? {}, view.bible.map ?? '']);
    if (key !== placesKey) {
      buildPlaces(view);
      placesKey = key;
      glide = false;
    }
    const where = spots(view);
    const now = performance.now();
    for (const [name, pawn] of pawns) {
      if (!view.state.characters[name]) {
        pawnsGroup.remove(pawn.group);
        pawns.delete(name);
      }
    }
    for (const [name, c] of Object.entries(view.state.characters)) {
      let pawn = pawns.get(name);
      const picture = view.pictures?.portrait?.[name] ?? null;
      if (pawn && pawn.picture !== picture) {
        pawnsGroup.remove(pawn.group);
        pawn = null;
      }
      if (!pawn) {
        pawn = pawnFor(name, view);
        pawns.set(name, pawn);
        pawn.group.position.copy(where[name]);
        pawn.from = pawn.to = where[name].clone();
        pawn.way = wayBetween(pawn.from, pawn.to);
        pawn.y = floorAt(pawn.to);
      }
      const target = where[name];
      if (!pawn.to.equals(target)) {
        pawn.from = (glide ? pawn.group.position.clone() : target.clone()).setY(0);
        if (!glide) pawn.y = floorAt(target);
        pawn.to = target.clone();
        pawn.start = now;
        pawn.way = wayBetween(pawn.from, pawn.to);
        pawn.ms = walkMs(pawn.way.distance);
      }
      // Standing with others, they face the middle of the group; alone, the middle of the world.
      const place = places.get(c.location);
      const company = Object.values(view.state.characters).filter((o) => o.location === c.location).length > 1;
      const towards = company && place ? place.centre : new THREE.Vector3();
      pawn.facing = Math.atan2(towards.x - target.x, towards.z - target.z);
      pawn.state = {
        asleep: c.status === 'asleep',
        dead: c.status === 'dead',
        talking: c.status === 'awake' && speaking.includes(name),
        bearing: bearingOf(c.mood),
        hungry: (c.needs?.hunger ?? 0) >= 70,
        hurt: (c.needs?.health ?? 100) <= 50,
      };
      tint(pawn.figure, c.status === 'dead');
      pawn.head.material.opacity = c.status === 'awake' ? 1 : 0.55;
      pawn.mood = c.mood;
    }
    // Daylight from 6 to 18, strongest at noon.
    light.target = clamp(Math.sin(((hour - 6) / 12) * Math.PI), 0, 1);
    if (!glide) light.day = light.target;
  }

  const sky = { day: new THREE.Color('#a9c9e8'), night: new THREE.Color('#0d1426') };
  let lastFrame = 0;
  function frame(time) {
    // Light drifts towards the hour's.
    light.day += (light.target - light.day) * 0.04;
    const d = light.day;
    scene.background.copy(sky.night).lerp(sky.day, d);
    scene.fog.color.copy(scene.background);
    hemi.intensity = 0.25 + 0.85 * d;
    sun.intensity = 0.15 + 2.2 * d;
    sun.color.setHSL(0.1, 0.5, 0.75 + 0.2 * d);
    sun.position.set(30 * Math.cos(d * 1.2), 10 + 30 * d, 20);
    for (const place of places.values()) {
      place.lamp.intensity = (1 - d) * 18;
      // A picture board between the camera and its place fades, so it never hides the people.
      const toCamera = camera.position.clone().sub(place.centre).setY(0).normalize();
      const behind = toCamera.dot(place.facing) < -0.2;
      place.board.material.opacity += ((behind ? 0.12 : 1) - place.board.material.opacity) * 0.15;
    }

    const dt = Math.min(0.1, (time - (lastFrame || time)) / 1000);
    lastFrame = time;
    for (const pawn of pawns.values()) {
      const t = pawn.start ? clamp((time - pawn.start) / pawn.ms, 0, 1) : 1;
      const { points, lengths, distance } = pawn.way;
      // Along the way, a stretch at a time.
      const gone = ease(t) * distance;
      let i = 1;
      while (i < points.length - 1 && lengths[i] < gone) i++;
      const stretch = lengths[i] - lengths[i - 1];
      pawn.group.position.lerpVectors(points[i - 1], points[i], stretch ? clamp((gone - lengths[i - 1]) / stretch, 0, 1) : 1);
      // Up onto floors and down onto paths and the ground.
      pawn.y += (floorAt(pawn.group.position) - pawn.y) * (1 - Math.exp(-dt * 10));
      pawn.group.position.y = pawn.y;
      const walking = t < 1 && distance > 0.05 && !pawn.state.asleep && !pawn.state.dead;
      const facing = walking && stretch ? Math.atan2(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z) : pawn.facing;
      pose(pawn.figure, { ...pawn.state, walking, stride: (gone / STRIDE) * Math.PI }, time / 1000, dt, facing);
      const lying = pawn.figure.lying;
      pawn.label.position.y = (3.6 - 2.3 * lying) * pawn.figure.size;
      // Asleep: a "z z" drifting up, over and over.
      pawn.zz.visible = pawn.state.asleep && lying > 0.6;
      if (pawn.zz.visible) {
        const rise = (time / 2600 + pawn.figure.seed) % 1;
        pawn.zz.position.set(0.6, 1.7 + rise * 0.9, 0);
        pawn.zz.material.opacity = Math.sin(rise * Math.PI);
      }
    }
    if (fly) {
      const t = clamp((time - fly.start) / 900, 0, 1);
      camera.position.lerpVectors(fly.from, fly.to, ease(t));
      controls.target.lerpVectors(fly.fromTarget, fly.toTarget, ease(t));
      if (t === 1) fly = null;
    }
    // Panning stays over the world.
    const reach = worldRadius + PLATFORM * 3;
    if (controls.target.length() > reach) {
      const back = controls.target.clone().setLength(reach).sub(controls.target);
      controls.target.add(back);
      camera.position.add(back);
    }
    controls.update();
    renderer.render(scene, camera);
  }
  renderer.setAnimationLoop(frame);

  // Click (not drag) on someone: their card.
  const pointer = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  let down = null;
  const hit = (event) => {
    const box = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const targets = [...pawns.values()].flatMap((p) => [p.figure.hit, p.head]);
    const person = raycaster.intersectObjects(targets, false)[0]?.object.userData.name ?? null;
    if (person) return { person };
    const spots = [...places.values()].flatMap((p) => p.group.children.filter((o) => o.userData.place));
    return { place: raycaster.intersectObjects(spots, false)[0]?.object.userData.place ?? null };
  };
  /** Flies in to a place, looking at it from the middle of the world. */
  function zoomTo(name) {
    const place = places.get(name);
    if (!place) return;
    flyTo(place.centre.clone().addScaledVector(place.facing, place.zoom).setY(place.zoom * 0.68), place.centre.clone().setY(1.5));
  }
  renderer.domElement.addEventListener('pointerdown', (event) => (down = { x: event.clientX, y: event.clientY }));
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 5) {
      const { person, place } = hit(event);
      onPick?.(person); // null: a click on no one
      if (place) {
        zoomTo(place);
        onPlace?.(place);
      }
    }
    down = null;
  });
  renderer.domElement.addEventListener('pointermove', (event) => {
    if (event.buttons) return;
    const { person: name, place } = hit(event);
    renderer.domElement.style.cursor = name || place ? 'pointer' : 'grab';
    renderer.domElement.title = name ? `${name}${pawns.get(name)?.mood ? ` · ${pawns.get(name).mood}` : ''}` : place ? `${place}: click to go closer` : '';
  });

  const resize = () => {
    const width = container.clientWidth;
    const height = Math.round(clamp(width * 0.62, 280, 560));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(container);
  resize();

  /** Where someone's head is on the page (client pixels, just above it), or null when out of sight. */
  const at = new THREE.Vector3();
  function project(name) {
    const pawn = pawns.get(name);
    if (!pawn) return null;
    pawn.head.getWorldPosition(at);
    at.y += 1;
    at.project(camera);
    if (at.z > 1 || Math.abs(at.x) > 1.1 || Math.abs(at.y) > 1.1) return null;
    const box = renderer.domElement.getBoundingClientRect();
    return { x: box.left + ((at.x + 1) / 2) * box.width, y: box.top + ((1 - at.y) / 2) * box.height };
  }

  return {
    update,
    project,
    zoomTo,
    /** Back to the whole world. */
    overview: () => flyTo(home.position.clone(), home.target.clone()),
    pause: () => renderer.setAnimationLoop(null),
    resume: () => renderer.setAnimationLoop(frame),
  };
}
