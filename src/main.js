import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import './style.css';

// ─── Engine geometry (a real crank-slider mechanism) ────────────────────────────
const CYLINDERS = 4;
const SPACING = 1.25;
const START_X = -((CYLINDERS - 1) * SPACING) / 2;

const CRANK_Y = -1.05;     // main crankshaft axis height
const CRANK_R = 0.3;       // crank throw radius (half the stroke)
const ROD_LEN = 0.95;      // connecting rod length
const BORE_R = 0.34;       // cylinder bore radius

// Inline-4: pistons 1&4 rise together while 2&3 fall (180° apart).
const PISTON_PHASE = [0, Math.PI, Math.PI, 0];
// Firing order 1-3-4-2 over the 720° (4π) cycle, each fires at a TDC.
const FIRE_ANGLE = [0, 3 * Math.PI, Math.PI, 2 * Math.PI];

// ─── Palette ─────────────────────────────────────────────────────────────────
const C_STRUCT = 0x5c7184;  // faint structural lines
const C_BRIGHT = 0xdfe9f4;  // moving parts
const C_IGNITE_CORE = 0xfff4e8;
const C_IGNITE_HOT = 0xff6a3d;
const C_IGNITE_WARM = 0xff9a5a;
const SPARK_COUNT = 10;

const IDLE_RPM = 1;
const MAX_RPM = 6;
const RPM_DECAY = 0.9;
const SCROLL_SENSITIVITY = 0.0045;
const BASE_CRANK_SPEED = 1.5; // rad/s at idle

// ─── DOM ─────────────────────────────────────────────────────────────────────
const container = document.getElementById('canvas-container');
// ─── Renderer / scene ──────────────────────────────────────────────────────────
const scene = new THREE.Scene();
scene.background = new THREE.Color('#06070a');
scene.fog = new THREE.FogExp2('#06070a', 0.04);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(2.1, 1.2, 6.4);
camera.lookAt(0, -0.25, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.5,
  0.6,
  0.6
);
composer.addPass(bloomPass);

// ─── Line helpers ───────────────────────────────────────────────────────────────
function lineMat(color, opacity) {
  return new THREE.LineBasicMaterial({ color, transparent: true, opacity });
}

// Horizontal ring (normal +Y) at height y
function ringXZ(radius, y, color, opacity, segments = 56) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
  }
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat(color, opacity));
}

// Ring in the Y-Z plane (normal +X), centered at local y = cy
function ringYZ(radius, cy, color, opacity, segments = 40) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(0, cy + Math.cos(a) * radius, Math.sin(a) * radius));
  }
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat(color, opacity));
}

// Open tube as a wireframe (two rings + verticals)
function tube(radius, height, color, opacity, verticals = 4) {
  const g = new THREE.Group();
  g.add(ringXZ(radius, height / 2, color, opacity));
  g.add(ringXZ(radius, -height / 2, color, opacity));
  const vpts = [];
  for (let i = 0; i < verticals; i++) {
    const a = (i / verticals) * Math.PI * 2;
    const cx = Math.cos(a) * radius;
    const cz = Math.sin(a) * radius;
    vpts.push(new THREE.Vector3(cx, height / 2, cz), new THREE.Vector3(cx, -height / 2, cz));
  }
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(vpts), lineMat(color, opacity)));
  return g;
}

// Box as edge wireframe
function boxEdges(w, h, d, color, opacity) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const edges = new THREE.EdgesGeometry(geo);
  const seg = new THREE.LineSegments(edges, lineMat(color, opacity));
  geo.dispose();
  return seg;
}

// Straight line between two points
function segment(a, b, color, opacity) {
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), lineMat(color, opacity));
}

// ─── Engine assembly ───────────────────────────────────────────────────────────
const engine = new THREE.Group();
engine.position.y = 0.15;
scene.add(engine);

const blockWidth = SPACING * 3 + 0.9;

// Structural cage: block, head, oil pan (faint)
const block = boxEdges(blockWidth, 0.95, 0.9, C_STRUCT, 0.32);
block.position.y = -0.05;
engine.add(block);

const head = boxEdges(blockWidth + 0.1, 0.22, 1.0, C_STRUCT, 0.28);
head.position.y = 0.54;
engine.add(head);

const cover = boxEdges(blockWidth - 0.2, 0.16, 0.7, C_STRUCT, 0.22);
cover.position.y = 0.72;
engine.add(cover);

const pan = boxEdges(blockWidth - 0.3, 0.45, 0.7, C_STRUCT, 0.22);
pan.position.y = -0.78;
engine.add(pan);

// Crankshaft (spins as a rigid body around X)
const crankGroup = new THREE.Group();
crankGroup.position.set(0, CRANK_Y, 0);
engine.add(crankGroup);

crankGroup.add(
  segment(
    new THREE.Vector3(-(blockWidth - 0.2) / 2, 0, 0),
    new THREE.Vector3((blockWidth - 0.2) / 2, 0, 0),
    C_BRIGHT,
    0.5
  )
);

const pistonAssemblies = [];

for (let i = 0; i < CYLINDERS; i++) {
  const x = START_X + i * SPACING;
  const phase = PISTON_PHASE[i];

  // --- Crank throw (spins with crankGroup) ---
  const throwGroup = new THREE.Group();
  throwGroup.position.x = x;
  throwGroup.rotation.x = phase;
  crankGroup.add(throwGroup);

  // arm from main axis to crank pin
  throwGroup.add(
    segment(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, CRANK_R, 0), C_BRIGHT, 0.5)
  );
  // crank pin marker
  throwGroup.add(ringYZ(0.07, CRANK_R, C_BRIGHT, 0.7, 20));
  // counterweight lobe
  throwGroup.add(ringYZ(0.24, -0.04, C_BRIGHT, 0.4, 28));

  // --- Connecting rod (a single bright line, updated each frame) ---
  const rodGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]);
  const rod = new THREE.Line(rodGeo, lineMat(C_BRIGHT, 0.75));
  engine.add(rod);

  // --- Piston (a short wireframe can that slides) ---
  const pistonGroup = new THREE.Group();
  pistonGroup.position.x = x;
  engine.add(pistonGroup);
  pistonGroup.add(tube(BORE_R - 0.04, 0.24, C_BRIGHT, 0.8, 6));
  // wrist-pin axis line for detail
  pistonGroup.add(
    segment(
      new THREE.Vector3(0, -0.02, -BORE_R + 0.04),
      new THREE.Vector3(0, -0.02, BORE_R - 0.04),
      C_BRIGHT,
      0.45
    )
  );

  // --- Cylinder bore sleeve (faint static guide) ---
  const sleeve = tube(BORE_R, 1.05, C_STRUCT, 0.3, 4);
  sleeve.position.set(x, 0.0, 0);
  engine.add(sleeve);

  // --- Ignition burst (multi-layer, off most of the time) ---
  const igniteGroup = new THREE.Group();
  igniteGroup.position.set(x, 0.5, 0);
  engine.add(igniteGroup);

  const coreMat = new THREE.MeshBasicMaterial({
    color: C_IGNITE_CORE,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 10), coreMat);
  igniteGroup.add(core);

  const haloMat = new THREE.MeshBasicMaterial({
    color: C_IGNITE_HOT,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 14), haloMat);
  igniteGroup.add(halo);

  const shockRings = [];
  for (let r = 0; r < 3; r++) {
    const shock = ringXZ(BORE_R * 0.32 + r * 0.04, 0, C_IGNITE_WARM, 0, 40);
    shock.visible = false;
    igniteGroup.add(shock);
    shockRings.push(shock);
  }

  const sparkAngles = Array.from({ length: SPARK_COUNT }, (_, s) => (s / SPARK_COUNT) * Math.PI * 2);
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPositions = new Float32Array(SPARK_COUNT * 6);
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
  const sparks = new THREE.LineSegments(sparkGeo, lineMat(C_IGNITE_CORE, 0));
  igniteGroup.add(sparks);

  // brief chamber flash inside bore
  const chamberFlash = ringXZ(BORE_R * 0.55, -0.12, C_IGNITE_HOT, 0, 32);
  igniteGroup.add(chamberFlash);

  pistonAssemblies.push({
    x,
    phase,
    fireAngle: FIRE_ANGLE[i],
    rod,
    pistonGroup,
    coreMat,
    halo,
    haloMat,
    shockRings,
    sparks,
    sparkPositions,
    sparkAngles,
    chamberFlash,
  });
}

// ─── Kinematics ────────────────────────────────────────────────────────────────
function updateMechanism(theta) {
  pistonAssemblies.forEach((a) => {
    const ang = theta + a.phase;
    const pinY = CRANK_Y + CRANK_R * Math.cos(ang);
    const pinZ = CRANK_R * Math.sin(ang);
    const pistonY = pinY + Math.sqrt(Math.max(0, ROD_LEN * ROD_LEN - pinZ * pinZ));

    a.pistonGroup.position.y = pistonY;

    const pos = a.rod.geometry.attributes.position;
    pos.setXYZ(0, a.x, pinY, pinZ);   // crank pin
    pos.setXYZ(1, a.x, pistonY, 0);   // wrist pin
    pos.needsUpdate = true;
  });
}

function updateIgnition(cycleAngle, intensity) {
  let maxFlash = 0;
  pistonAssemblies.forEach((a) => {
    let d = (cycleAngle - a.fireAngle) % (4 * Math.PI);
    if (d < 0) d += 4 * Math.PI;
    const win = 0.38;
    let flash = d < win ? Math.pow(1 - d / win, 2.4) : 0;
    flash *= 0.75 + intensity * 0.65;
    maxFlash = Math.max(maxFlash, flash);

    // white-hot core
    a.coreMat.opacity = flash * 1.1;

    // expanding heat halo
    a.haloMat.opacity = flash * 0.4;
    a.halo.scale.setScalar(0.35 + flash * 1.1);

    // staggered shockwave rings
    a.shockRings.forEach((ring, i) => {
      const lag = i * 0.12;
      const ringFlash = Math.max(0, flash - lag);
      ring.visible = ringFlash > 0.02;
      ring.material.opacity = ringFlash * (0.65 - i * 0.15);
      ring.scale.setScalar(1 + ringFlash * (0.7 + i * 0.45));
    });

    // radial spark burst
    const sparkLen = flash * 0.18;
    a.sparks.material.opacity = flash * 0.7;
    for (let s = 0; s < SPARK_COUNT; s++) {
      const angle = a.sparkAngles[s];
      const inner = 0.025;
      const outer = inner + sparkLen * (0.5 + (s % 3) * 0.1);
      const base = s * 6;
      a.sparkPositions[base] = Math.cos(angle) * inner;
      a.sparkPositions[base + 1] = 0;
      a.sparkPositions[base + 2] = Math.sin(angle) * inner;
      a.sparkPositions[base + 3] = Math.cos(angle) * outer;
      a.sparkPositions[base + 4] = (s % 2) * 0.02;
      a.sparkPositions[base + 5] = Math.sin(angle) * outer;
    }
    a.sparks.geometry.attributes.position.needsUpdate = true;

    // chamber flash ring inside bore
    a.chamberFlash.material.opacity = flash * 0.45;
    a.chamberFlash.scale.setScalar(0.7 + flash * 0.8);
  });
  return maxFlash;
}

// ─── Scroll-to-rev ─────────────────────────────────────────────────────────────
let theta = 0;
let rpm = IDLE_RPM;
let rpmTarget = IDLE_RPM;
let lastScroll = 0;
const clock = new THREE.Clock();

window.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    rpmTarget = Math.min(MAX_RPM, rpmTarget + Math.abs(e.deltaY) * SCROLL_SENSITIVITY);
    lastScroll = performance.now();
  },
  { passive: false }
);

let touchY = 0;
window.addEventListener('touchstart', (e) => {
  touchY = e.touches[0].clientY;
});
window.addEventListener('touchmove', (e) => {
  const delta = touchY - e.touches[0].clientY;
  if (Math.abs(delta) > 2) {
    rpmTarget = Math.min(MAX_RPM, rpmTarget + Math.abs(delta) * 0.009);
    lastScroll = performance.now();
    touchY = e.touches[0].clientY;
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// ─── Render loop ───────────────────────────────────────────────────────────────
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (performance.now() - lastScroll > 600) {
    rpmTarget = THREE.MathUtils.lerp(rpmTarget, IDLE_RPM, 1 - RPM_DECAY);
  }

  rpm = THREE.MathUtils.lerp(rpm, rpmTarget, 0.07);
  const intensity = (rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM);

  theta += dt * BASE_CRANK_SPEED * rpm;
  const cycleAngle = theta % (4 * Math.PI);

  crankGroup.rotation.x = theta;
  updateMechanism(theta);
  const maxFlash = updateIgnition(cycleAngle, intensity);

  engine.rotation.y = Math.sin(clock.elapsedTime * 0.15) * 0.05;

  bloomPass.strength = 0.38 + intensity * 0.18 + maxFlash * 0.45;

  composer.render();
}

animate();
