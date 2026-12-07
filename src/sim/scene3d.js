// The world as a little diorama in three.js: each place a platform on a ring with its picture standing behind
// it, everyone a small jointed figure (figure.js) with their portrait for a head: walking to the next place when
// they move, gesturing when they speak, standing as their mood has them, lying down asleep. The light follows the
// world's hour, lamps at night. Drag to turn, scroll or pinch to zoom.
// Loaded only when someone opens the 3D view.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bearingOf, buildFigure, pose, tint } from './figure.js';

/** A walk takes longer the further it goes, but never so long that playing the timeline outruns it. */
const walkMs = (distance) => clamp(700 + distance * 110, 900, 3200);
const STRIDE = 0.62; // ground covered per step
const GROUND = 0.5; // a platform's top
const PLATFORM = 3.2; // a place's radius
const pictureUrl = (id) => `/api/world/pictures/${id}`;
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

  /** The places on a ring, each a platform with its picture behind it and a lamp for the night. */
  function buildPlaces(view) {
    placesGroup.clear();
    places.clear();
    const list = [...view.bible.places.map((p) => p.name)];
    if (Object.values(view.state.characters).some((c) => !list.includes(c.location))) list.push('Elsewhere');
    const radius = Math.max(9, (list.length * (PLATFORM * 2 + 2.6)) / (2 * Math.PI));
    const path = new THREE.Mesh(new THREE.RingGeometry(radius - 0.45, radius + 0.45, 96), new THREE.MeshStandardMaterial({ color: '#d8c9a3', roughness: 1 }));
    path.rotation.x = -Math.PI / 2;
    path.position.y = 0.01;
    path.receiveShadow = true;
    placesGroup.add(path);
    list.forEach((name, i) => {
      const angle = (i / list.length) * Math.PI * 2 - Math.PI / 2;
      const centre = new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      const group = new THREE.Group();
      group.position.copy(centre);
      group.lookAt(0, 0, 0); // +z faces the middle: the picture stands behind, on the outside
      const colour = new THREE.Color().setHSL((hash(name) % 360) / 360, 0.28, 0.62);
      const platform = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM, PLATFORM + 0.25, 0.5, 48), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.9 }));
      platform.position.y = 0.25;
      platform.userData.place = name;
      platform.receiveShadow = true;
      platform.castShadow = true;
      group.add(platform);
      const pictureId = view.pictures?.place?.[name];
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(6.4, 3.6),
        new THREE.MeshStandardMaterial({ color: pictureId ? '#ffffff' : colour.clone().multiplyScalar(0.8), roughness: 0.8, side: THREE.DoubleSide }),
      );
      if (pictureId) {
        new THREE.TextureLoader().load(pictureUrl(pictureId), (texture) => {
          texture.colorSpace = THREE.SRGBColorSpace;
          board.material.map = texture;
          board.material.needsUpdate = true;
        });
      }
      board.position.set(0, 2.6, -PLATFORM - 0.2);
      board.userData.place = name;
      board.castShadow = true;
      board.material.transparent = true;
      group.add(board);
      const label = labelSprite(name, 0.9);
      label.position.set(0, 5.1, -PLATFORM - 0.2);
      group.add(label);
      const lamp = new THREE.PointLight('#ffc27a', 0, 12, 1.6);
      lamp.position.set(0, 3, 0);
      group.add(lamp);
      placesGroup.add(group);
      places.set(name, { group, centre, lamp, board, facing: centre.clone().negate().normalize() });
    });
    controls.target.set(0, 0, 0);
    camera.position.set(0, radius * 1.6 + 6, radius * 2 + 8);
    home = { position: camera.position.clone(), target: new THREE.Vector3() };
    worldRadius = radius;
    fly = null;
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
        const r = names.length === 1 ? 0 : Math.min(2.2, 0.9 + names.length * 0.2);
        const a = (i / names.length) * Math.PI * 2;
        result[name] = new THREE.Vector3(centre.x + Math.cos(a) * r, 0.5, centre.z + Math.sin(a) * r);
      });
    }
    return result;
  }

  /**
   * Shows `view` (now, or an hour from the timeline). `hour`: the world's hour, for the light. `speaking`: the
   * names of those who said something in the hour shown.
   */
  function update(view, { hour = 12, glide = true, speaking = [] } = {}) {
    const key = JSON.stringify([view.bible.places.map((p) => p.name), view.pictures?.place ?? {}]);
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
      }
      const target = where[name];
      if (!pawn.to.equals(target)) {
        pawn.from = glide ? pawn.group.position.clone() : target.clone();
        pawn.to = target.clone();
        pawn.start = now;
        pawn.ms = walkMs(pawn.from.distanceTo(pawn.to));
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
      const e = ease(t);
      const distance = pawn.from.distanceTo(pawn.to);
      pawn.group.position.lerpVectors(pawn.from, pawn.to, e);
      // Between two places they step down to the ground and up again.
      const far = distance > PLATFORM;
      const offPlatform = far ? clamp(Math.min(e, 1 - e) * distance - 0.4, 0, 1) : 0;
      pawn.group.position.y = GROUND * (1 - offPlatform);
      const walking = t < 1 && distance > 0.05 && !pawn.state.asleep && !pawn.state.dead;
      const facing = walking ? Math.atan2(pawn.to.x - pawn.from.x, pawn.to.z - pawn.from.z) : pawn.facing;
      pose(pawn.figure, { ...pawn.state, walking, stride: ((e * distance) / STRIDE) * Math.PI }, time / 1000, dt, facing);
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
    flyTo(place.centre.clone().addScaledVector(place.facing, 11).setY(7.5), place.centre.clone().setY(1.5));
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
