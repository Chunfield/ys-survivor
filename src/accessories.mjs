import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LOOK_SLOTS, ORIGINAL_LOOK, normalizeLook } from './appearance.mjs';

const palette = {
  yellow: 0xf2b333, honey: 0xcb851e, cream: 0xffebc6, brass: 0xc89752,
  navy: 0x243950, rubber: 0x344245, canvas: 0xa1784b, leather: 0x734d36,
  coral: 0xec6549, red: 0xae4235, teal: 0x298b91, paper: 0xe2cea1,
  smoke: 0x587c80, blueGlass: 0x67cbd0, clearGlass: 0xd9e5cb,
  fern: 0x46886c, mint: 0xa3c784, ivy: 0x627e45, pupil: 0x38352f, lagoon: 0x32786f,
  pumpkin: 0xf28832, flesh: 0xffbf68, umber: 0x603723,
};
const finishes = new Map();
function finish(color) {
  if (!finishes.has(color)) {
    const opacity = { smoke: 0.38, blueGlass: 0.42, clearGlass: 0.14 }[color] ?? 1;
    finishes.set(color, new THREE.MeshStandardMaterial({
      color: palette[color], roughness: opacity < 1 ? 0.21 : 0.73,
      metalness: color === 'brass' ? 0.42 : 0.02,
      transparent: opacity < 1, opacity, depthWrite: opacity === 1,
      vertexColors: color === 'pumpkin',
    }));
  }
  return finishes.get(color);
}

function piece(group, geometry, color, position = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, finish(color));
  mesh.position.fromArray(position);
  group.add(mesh);
  return mesh;
}
function block(group, size, position, color, radius = 0.012) {
  return piece(group, new RoundedBoxGeometry(...size, 1, radius), color, position);
}
function oval(group, size, position, color) {
  const mesh = piece(group, new THREE.SphereGeometry(1, 24, 12), color, position);
  mesh.scale.fromArray(size);
  return mesh;
}
function profile(group, outline, depth, color, opening = 0) {
  const points = outline.map(([r, y]) => new THREE.Vector2(r, y));
  const mesh = piece(group, new THREE.LatheGeometry(points, 32, opening, 2 * Math.PI - 2 * opening), color);
  mesh.scale.z = depth;
  return mesh;
}
function cord(group, points, radius, color) {
  const curve = new THREE.CatmullRomCurve3(points.map(xyz => new THREE.Vector3(...xyz)));
  return piece(group, new THREE.TubeGeometry(curve, points.length * 3, radius, 6, false), color);
}
function hoop(group, radius, tube, position, color, arc = Math.PI * 2) {
  return piece(group, new THREE.TorusGeometry(radius, tube, 8, Math.ceil(32 * arc / (2 * Math.PI)), arc), color, position);
}
function cylinder(group, radius, height, y, color) {
  return piece(group, new THREE.CylinderGeometry(radius, radius, height, 20), color, [0, y, 0]);
}

function hardHat(g) {
  oval(g, [0.401, 0.022, 0.237], [0, 0.002, 0.018], 'honey');
  profile(g, [[0.35, 0], [0.375, 0.028], [0.357, 0.081], [0.295, 0.141],
    [0.197, 0.188], [0.082, 0.204], [0, 0.207]], 0.57, 'yellow');
  for (const x of [-0.117, 0, 0.117]) {
    const lift = x === 0 ? 0.013 : 0;
    cord(g, [[x, 0.074, -0.177], [x, 0.162, -0.112], [x, 0.200 + lift, 0],
      [x, 0.162, 0.112], [x, 0.074, 0.177]], 0.014, 'yellow');
  }
  block(g, [0.131, 0.063, 0.036], [0, 0.072, 0.196], 'rubber');
  block(g, [0.105, 0.041, 0.016], [0, 0.072, 0.22], 'cream');
}
function rescueCap(g) {
  profile(g, [[0.346, -0.017], [0.369, 0.015], [0.35, 0.093], [0.275, 0.151],
    [0.14, 0.186], [0, 0.193]], 0.55, 'coral');
  const bill = oval(g, [0.279, 0.021, 0.165], [0, -0.006, 0.16], 'red');
  bill.rotation.x = 0.11;
  oval(g, [0.035, 0.017, 0.028], [0, 0.196, 0], 'red');
  const badge = hoop(g, 0.038, 0.010, [0, 0.073, 0.194], 'cream');
  badge.rotation.x = -0.25;
  block(g, [0.115, 0.019, 0.018], [0, 0.072, 0.192], 'cream');
}
function sailorHat(g) {
  profile(g, [[0.342, -0.015], [0.36, -0.011], [0.369, 0.065]], 0.55, 'navy');
  profile(g, [[0.362, 0.04], [0.394, 0.076], [0.42, 0.156], [0.398, 0.184],
    [0.28, 0.197], [0, 0.203]], 0.57, 'cream');
  profile(g, [[0.363, 0.006], [0.366, 0.019]], 0.56, 'brass');
  for (const side of [-1, 1]) {
    const ribbon = block(g, [0.061, 0.181, 0.018], [side * 0.051, -0.07, -0.196], 'navy');
    ribbon.rotation.z = side * 0.31;
  }
}

// Sweep a closed crown from the nape to an open oval around the doll's face.
// The lower front rim leaves the eye line clear for separately equipped glasses.
function openHood(g, radii, centerY, cloth, piping, ribs = 0) {
  const [rx, ry, rz] = radii, end = 2.3;
  const rows = ribs ? 42 : 28, sides = ribs ? 80 : 48;
  const positions = [0, centerY, -rz], uvs = [0.5, 0], indices = [], lip = [];
  const colors = [1, 1, 1];
  const groove = (x, z) => ((1 - Math.cos(ribs * Math.atan2(x, z))) / 2) ** 3;
  function surface(theta, angle) {
    const front = THREE.MathUtils.smoothstep(theta, 1.45, end);
    const radius = Math.sin(theta), side = Math.cos(angle);
    const x = rx * radius * side, z = -rz * Math.cos(theta) - 0.065 * front * side * side;
    let y = centerY + ry * radius * Math.sin(angle) * (1 - 0.14 * front) - 0.09 * front;
    const scale = 1 - 0.12 * groove(x, z);
    if (ribs) y -= Math.sign(y - centerY) * 0.028 * Math.max(0, 1 - Math.hypot(x, z) / 0.15) ** 2;
    return new THREE.Vector3(x * scale, y, z * scale);
  }
  for (let row = 1; row <= rows; row++) {
    const first = 1 + (row - 1) * sides;
    for (let i = 0; i < sides; i++) {
      const p = surface(end * row / rows, 2 * Math.PI * i / sides);
      positions.push(p.x, p.y, p.z);
      uvs.push(i / sides, row / rows);
      if (ribs) {
        const shade = groove(p.x, p.z);
        colors.push(1 - 0.18 * shade, 1 - 0.37 * shade, 1 - 0.24 * shade);
      }
      if (row === rows) lip.push(p);
      const a = first + i, b = first + (i + 1) % sides;
      if (row === 1) indices.push(0, b, a);
      else indices.push(a - sides, b - sides, a, b - sides, b, a);
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shell.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (ribs) shell.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  shell.setIndex(indices);
  shell.computeVertexNormals();
  piece(g, shell, cloth);
  const edge = new THREE.CatmullRomCurve3(lip, true);
  piece(g, new THREE.TubeGeometry(edge, sides * 2, 0.016, 8, true), piping);
  return surface;
}

function dinosaurHood(g) {
  openHood(g, [0.457, 0.384, 0.304], -0.139, 'fern', 'mint');
  oval(g, [0.283, 0.087, 0.16], [0, 0.05, 0.237], 'mint');
  for (const side of [-1, 1]) {
    oval(g, [0.022, 0.013, 0.01], [side * 0.111, 0.083, 0.372], 'ivy');
    oval(g, [0.068, 0.078, 0.061], [side * 0.228, 0.123, 0.162], 'cream');
    oval(g, [0.031, 0.041, 0.021], [side * 0.225, 0.127, 0.217], 'pupil');
    oval(g, [0.009, 0.01, 0.006], [side * 0.225 - 0.009, 0.14, 0.235], 'cream');
    for (const [x, y, z] of [[0.142, -0.01, 0.33], [0.222, 0, 0.286]]) {
      const tooth = piece(g, new THREE.ConeGeometry(0.022, 0.054, 6), 'cream', [side * x, y, z]);
      tooth.rotation.z = Math.PI + side * 0.12;
    }
    oval(g, [0.014, 0.033, 0.041], [side * 0.449, -0.087, 0.002], 'mint');
    oval(g, [0.012, 0.02, 0.025], [side * 0.438, -0.138, -0.077], 'mint');
  }
  const crest = [[0.269, 0.022, 0.113, -0.12], [0.242, -0.088, 0.119, -0.34],
    [0.184, -0.182, 0.109, -0.63], [0.087, -0.256, 0.099, -0.95], [-0.035, -0.298, 0.084, -1.23]];
  for (const [y, z, height, tilt] of crest) {
    const plate = piece(g, new THREE.ConeGeometry(1, 1, 4), 'honey', [0, y, z]);
    plate.scale.set(0.038, height, 0.062);
    plate.rotation.x = tilt;
  }
}

function longSnoutHood(g) {
  block(g, [0.836, 0.58, 0.55], [0, -0.1, -0.025], 'lagoon', 0.062);
  block(g, [0.66, 0.235, 0.468], [0, -0.368, -0.001], 'mint', 0.048);
  block(g, [0.616, 0.216, 0.272], [0, -0.044, 0.239], 'lagoon', 0.038);
  block(g, [0.544, 0.205, 0.942], [0, -0.054, 0.52], 'fern', 0.028);
  block(g, [0.489, 0.026, 0.855], [0, -0.158, 0.539], 'pupil');
  block(g, [0.455, 0.126, 0.2], [0, -0.205, 0.257], 'pupil', 0.024);

  const lowerJaw = new THREE.Group();
  lowerJaw.position.set(0, -0.29, 0.065);
  lowerJaw.rotation.x = 0.056;
  g.add(lowerJaw);
  block(lowerJaw, [0.506, 0.121, 0.907], [0, 0, 0.452], 'mint', 0.027);
  block(lowerJaw, [0.445, 0.025, 0.833], [0, 0.06, 0.459], 'pupil', 0.01);

  const toothShape = new THREE.ConeGeometry(1, 1, 4);
  function tooth(parent, x, gumY, z, height) {
    const fang = piece(parent, toothShape, 'cream', [x, gumY + height / 2, z]);
    fang.scale.set(0.023, Math.abs(height), 0.036);
    if (height < 0) fang.rotation.z = Math.PI;
  }
  for (const side of [-1, 1]) {
    block(g, [0.078, 0.036, 0.014], [side * 0.157, -0.015, 0.992], 'pupil', 0.006);
    for (const [z, length] of [[0.34, 0.074], [0.46, 0.1], [0.58, 0.07], [0.7, 0.074], [0.82, 0.104], [0.93, 0.069]]) {
      tooth(g, side * 0.246, -0.148, z, -length);
    }
    tooth(g, side * 0.112, -0.148, 0.958, -0.072);
    for (const z of [0.337, 0.574, 0.824]) tooth(lowerJaw, side * 0.232, 0.057, z, 0.048);

    const eye = new THREE.Group();
    eye.position.set(side * 0.355, 0.081, 0.229);
    eye.rotation.y = side * 0.67;
    g.add(eye);
    block(eye, [0.161, 0.127, 0.074], [0, 0, 0], 'lagoon', 0.022);
    block(eye, [0.123, 0.091, 0.022], [0, 0.004, 0.046], 'yellow', 0.009);
    block(eye, [0.03, 0.069, 0.013], [-side * 0.015, 0.005, 0.061], 'pupil', 0.005);
    block(eye, [0.014, 0.016, 0.008], [-side * 0.015 - 0.008, 0.025, 0.068], 'cream', 0.003);
    const brow = block(eye, [0.185, 0.043, 0.083], [0, 0.067, 0.015], 'fern');
    brow.rotation.z = side * 0.12;
    for (const z of [-0.14, -0.046]) {
      const scale = block(g, [0.014, 0.084, 0.041], [side * 0.418, -0.142, z], 'mint', 0.005);
      scale.rotation.x = -0.3;
    }
  }
  const crestShape = new THREE.CylinderGeometry(0.46, 1, 1, 4);
  for (const [z, height] of [[0.147, 0.067], [0.038, 0.106], [-0.075, 0.131], [-0.185, 0.087]]) {
    const plate = piece(g, crestShape, 'honey', [0, 0.178 + height / 2, z]);
    plate.scale.set(0.067, height, 0.082);
    plate.rotation.set(-0.16, Math.PI / 4, 0);
  }
}

function pumpkinHood(g) {
  const surface = openHood(g, [0.515, 0.375, 0.342], -0.136, 'pumpkin', 'flesh', 10);
  // Fit the triangular lantern eyes over the curved ribs, above the face opening.
  for (const side of [-1, 1]) {
    const eye = new THREE.PlaneGeometry(1, 1, 6, 6);
    const pos = eye.getAttribute('position'), uv = eye.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const angle = Math.PI / 2 - side * (0.42 + 0.055 * v) - (u - 0.5) * 0.35 * (1 - v);
      const p = surface(2.15 - v * 0.26, angle);
      pos.setXYZ(i, p.x, p.y + 0.005, p.z + 0.008);
    }
    eye.computeVertexNormals();
    piece(g, eye, 'umber');
  }
  oval(g, [0.065, 0.031, 0.055], [0, 0.211, -0.01], 'ivy');
  cord(g, [[0, 0.199, -0.007], [0.005, 0.25, -0.012], [0.027, 0.294, -0.025],
    [0.078, 0.312, -0.019]], 0.031, 'leather');
  oval(g, [0.028, 0.031, 0.03], [0.079, 0.312, -0.019], 'leather');
  const leaf = new THREE.Group(), outline = new THREE.Shape();
  leaf.position.set(0.004, 0.247, 0.019);
  leaf.rotation.set(-0.91, -0.18, 0.17);
  g.add(leaf);
  outline.moveTo(0, 0);
  outline.quadraticCurveTo(-0.033, 0.065, -0.086, 0.052);
  outline.lineTo(-0.104, 0.071);
  outline.quadraticCurveTo(-0.142, 0.052, -0.194, 0.012);
  outline.quadraticCurveTo(-0.116, -0.054, -0.045, -0.033);
  outline.closePath();
  piece(leaf, new THREE.ExtrudeGeometry(outline, { depth: 0.008, bevelEnabled: false, curveSegments: 8 }), 'ivy');
  cord(leaf, [[0, 0, 0.01], [-0.071, 0.002, 0.01], [-0.156, 0.014, 0.01]], 0.005, 'mint');
}

function goggleStrap(g, color) {
  profile(g, [[0.371, -0.025], [0.386, -0.019], [0.386, 0.018], [0.371, 0.024]], 0.46, color, 0.77);
}
function roundedPath(width, height, radius) {
  const x = width / 2, y = height / 2, s = new THREE.Shape();
  s.moveTo(-x + radius, -y);
  s.lineTo(x - radius, -y); s.quadraticCurveTo(x, -y, x, -y + radius);
  s.lineTo(x, y - radius); s.quadraticCurveTo(x, y, x - radius, y);
  s.lineTo(-x + radius, y); s.quadraticCurveTo(-x, y, -x, y - radius);
  s.lineTo(-x, -y + radius); s.quadraticCurveTo(-x, -y, -x + radius, -y);
  return s;
}
function workGoggles(g) {
  goggleStrap(g, 'rubber');
  const rim = roundedPath(0.535, 0.155, 0.046);
  rim.holes.push(new THREE.Path(roundedPath(0.479, 0.105, 0.027).getPoints(5).reverse()));
  piece(g, new THREE.ExtrudeGeometry(rim, { depth: 0.031, bevelEnabled: false, curveSegments: 5 }), 'rubber', [0, 0, 0.156]);
  piece(g, new THREE.ShapeGeometry(roundedPath(0.488, 0.115, 0.032)), 'smoke', [0, 0, 0.184]);
  for (const side of [-1, 1]) {
    cord(g, [[side * 0.25, 0, 0.174], [side * 0.304, 0.001, 0.153], [side * 0.36, 0, 0.066]], 0.022, 'rubber');
    block(g, [0.024, 0.042, 0.012], [side * 0.253, 0, 0.19], 'yellow', 0.005);
  }
}
function swimGoggles(g) {
  goggleStrap(g, 'teal');
  for (const side of [-1, 1]) {
    const x = side * 0.132;
    const ring = hoop(g, 0.086, 0.02, [x, 0, 0.177], 'teal');
    ring.scale.set(1.31, 0.86, 1);
    oval(g, [0.108, 0.069, 0.035], [x, 0, 0.185], 'blueGlass');
    cord(g, [[side * 0.246, 0, 0.176], [side * 0.29, 0, 0.153], [side * 0.346, 0.001, 0.096]], 0.014, 'cream');
  }
  cord(g, [[-0.029, 0.012, 0.181], [0, 0.018, 0.198], [0.029, 0.012, 0.181]], 0.012, 'cream');
}
function brassGlasses(g) {
  for (const side of [-1, 1]) {
    const x = side * 0.115;
    hoop(g, 0.092, 0.011, [x, 0, 0.18], 'brass');
    oval(g, [0.087, 0.087, 0.009], [x, 0, 0.18], 'clearGlass');
    cord(g, [[side * 0.204, 0.015, 0.179], [side * 0.328, 0.021, 0.134],
      [side * 0.379, 0.002, 0.031], [side * 0.373, -0.043, -0.016]], 0.009, 'brass');
  }
  cord(g, [[-0.024, 0.01, 0.18], [0, 0.029, 0.198], [0.024, 0.01, 0.18]], 0.009, 'brass');
}

function shoulderLoops(g, color) {
  for (const side of [-1, 1]) {
    const x = side * 0.168;
    cord(g, [[x, -0.18, -0.025], [side * 0.235, -0.082, 0.117], [x, 0.066, 0.25],
      [x, 0.207, 0.205], [x, 0.242, 0.102], [x, 0.169, -0.019]], 0.018, color);
  }
}
function toolBag(g) {
  shoulderLoops(g, 'leather');
  block(g, [0.419, 0.351, 0.186], [0, -0.02, -0.077], 'canvas', 0.055);
  block(g, [0.438, 0.123, 0.058], [0, 0.077, -0.164], 'leather', 0.025);
  for (const x of [-0.116, 0.116]) {
    block(g, [0.064, 0.157, 0.028], [x, -0.015, -0.175], 'leather');
    block(g, [0.065, 0.037, 0.016], [x, -0.031, -0.197], 'brass', 0.006);
  }
  cord(g, [[-0.079, 0.152, -0.059], [-0.058, 0.202, -0.071],
    [0.058, 0.202, -0.071], [0.079, 0.152, -0.059]], 0.015, 'leather');
}
function lifebuoy(g) {
  shoulderLoops(g, 'cream');
  const center = [0, 0.033, -0.096];
  hoop(g, 0.238, 0.068, center, 'coral');
  hoop(g, 0.332, 0.01, center, 'paper');
  for (let i = 0; i < 4; i++) {
    const angle = (i + 0.5) * Math.PI / 2;
    hoop(g, 0.238, 0.070, center, 'cream', 0.46).rotation.z = angle - 0.23;
    const knot = block(g, [0.059, 0.025, 0.026],
      [0.307 * Math.cos(angle), center[1] + 0.307 * Math.sin(angle), center[2]], 'cream');
    knot.rotation.z = angle;
  }
}
function chartCase(g) {
  cord(g, [[-0.16, -0.17, -0.031], [-0.238, -0.091, 0.103], [-0.147, -0.024, 0.239],
    [0.075, 0.15, 0.258], [0.161, 0.237, 0.163], [0.171, 0.188, -0.038]], 0.02, 'leather');
  const tube = new THREE.Group();
  tube.position.set(0, 0.008, -0.083);
  tube.rotation.z = -0.63;
  g.add(tube);
  cylinder(tube, 0.095, 0.634, 0, 'navy');
  for (const y of [-0.303, 0.301]) cylinder(tube, 0.107, 0.05, y, 'brass');
  for (const y of [-0.184, 0.181]) cylinder(tube, 0.101, 0.028, y, 'leather');
  cylinder(tube, 0.073, 0.086, 0.354, 'paper');
  cylinder(tube, 0.031, 0.006, 0.398, 'canvas');
}

const defaultPreview = { yawOffset: 0, minWidth: 1.54 };
// Ordered by saved head item ID, starting at 1. Allow room for each silhouette
// under the nameplate and, for the extended jaws, around the rotating portrait.
const headwear = [
  { model: hardHat, labelLift: 0.22 }, { model: rescueCap, labelLift: 0.22 },
  { model: sailorHat, labelLift: 0.35 }, { model: dinosaurHood, labelLift: 0.3 },
  { model: pumpkinHood, labelLift: 0.32 },
  { model: longSnoutHood, labelLift: 0.74, preview: { yawOffset: -0.72, minWidth: 2.22 } },
];
const mounts = [
  { bone: 'head', point: [0, 1.832, 0], models: headwear.map(hat => hat.model) },
  { bone: 'head', point: [0, 1.653, 0], models: [workGoggles, swimGoggles, brassGlasses] },
  { bone: 'trunk', point: [0, 1.012, -0.129], models: [toolBag, lifebuoy, chartCase] },
];
const prototypes = new Map();

function modelFor(build) {
  if (prototypes.has(build)) return prototypes.get(build);
  const parts = new THREE.Group(), model = new THREE.Group(), byMaterial = new Map();
  build(parts);
  parts.updateMatrixWorld(true);
  // Each finish costs one draw call per accessory, even on a fully dressed six-player dock.
  parts.traverse(node => {
    if (!node.isMesh) return;
    const geo = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry;
    geo.applyMatrix4(node.matrixWorld);
    const batch = byMaterial.get(node.material) ?? [];
    batch.push(geo);
    byMaterial.set(node.material, batch);
  });
  for (const [material, batch] of byMaterial) {
    const mesh = new THREE.Mesh(mergeGeometries(batch), material);
    mesh.castShadow = !material.transparent;
    model.add(mesh);
  }
  prototypes.set(build, model);
  return model;
}

// Capture rest positions before the ring physics moves the bones. Dock actors use
// the same attachment coordinates directly in the animated body's local space.
export function makeWearer(body, bones) {
  const slots = mounts.map(({ bone, point }) => {
    const parent = bones ? bones[bone] : body, offset = new THREE.Vector3(...point);
    if (bones) offset.sub(parent.position);
    return { parent, offset, model: null };
  });
  let worn = ORIGINAL_LOOK, backVisible = true;
  function wear(raw) {
    const code = normalizeLook(raw);
    if (code === worn) return;
    slots.forEach((slot, i) => {
      if (code[i] === worn[i]) return;
      slot.model?.removeFromParent();
      const choice = Number(code[i]);
      slot.model = choice ? modelFor(mounts[i].models[choice - 1]).clone() : null;
      if (slot.model) {
        slot.model.name = LOOK_SLOTS[i].items[choice];
        if (i === 2) slot.model.visible = backVisible;
        slot.model.position.copy(slot.offset);
        slot.parent.add(slot.model);
      }
    });
    worn = code;
  }
  return {
    wear,
    setBackVisible(visible) {
      backVisible = visible;
      if (slots[2].model) slots[2].model.visible = visible;
    },
    get labelLift() { return headwear[Number(worn[0]) - 1]?.labelLift ?? 0; },
    get previewFraming() { return headwear[Number(worn[0]) - 1]?.preview ?? defaultPreview; },
  };
}
