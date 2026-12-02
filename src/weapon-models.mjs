import * as THREE from 'three';
import { WEAPON_KINDS } from './match-rules.mjs';
import { bajijiaModel } from './bajijia.mjs';

export const BRANCH_TIP = new THREE.Vector3(0.07, 0.12, 1.09);
export const SHOVEL_TIP = new THREE.Vector3(0, 0.04, 1.38);
const UP = new THREE.Vector3(0, 1, 0);

export function branchModel() {
  const branch = new THREE.Group();
  const bark = new THREE.MeshLambertMaterial({ color: 0x865936, flatShading: true });
  const lightBark = new THREE.MeshLambertMaterial({ color: 0xa07445, flatShading: true });
  const sapwood = new THREE.MeshLambertMaterial({ color: 0xe6c38c });
  function twig(a, b, r0, r1, material) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const delta = end.clone().sub(start);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, delta.length(), 7), material);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, delta.normalize());
    mesh.castShadow = true;
    branch.add(mesh);
  }
  const heel = [-0.015, 0.006, -0.18], knot = [0.015, 0.018, 0.36], fork = [-0.06, 0.066, 0.72];
  twig(heel, knot, 0.064, 0.074, bark);
  twig(knot, fork, 0.074, 0.058, bark);
  twig(fork, BRANCH_TIP.toArray(), 0.056, 0.033, lightBark);
  twig([-0.046, 0.06, 0.68], [-0.24, 0.16, 0.90], 0.043, 0.021, bark);
  twig([-0.24, 0.16, 0.90], [-0.255, 0.168, 0.918], 0.022, 0.018, sapwood);
  twig(knot, [0.14, 0.045, 0.48], 0.038, 0.021, lightBark);
  twig([0.061, 0.116, 1.067], BRANCH_TIP.toArray(), 0.034, 0.033, sapwood);
  return branch;
}

export function stoneModel() {
  const geometry = new THREE.DodecahedronGeometry(1, 0);
  const normals = geometry.getAttribute('normal'), colors = [], tint = new THREE.Color();
  for (let i = 0; i < normals.count; i++) {
    const face = Math.floor(i / 9);
    tint.set([0x778b8e, 0x8b9b9b, 0x748489, 0x9cacaa, 0x819091][face % 5]);
    colors.push(tint.r, tint.g, tint.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  mesh.scale.set(0.205, 0.15, 0.178);
  mesh.castShadow = true;
  return mesh;
}

const material = color => new THREE.MeshLambertMaterial({ color, flatShading: true });

function piece(group, geometry, surface, x, y, z) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z); mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}
function bar(group, a, b, width, height, surface) {
  const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), axis = end.clone().sub(start);
  const mesh = piece(group, new THREE.BoxGeometry(width, height, axis.length()), surface, 0, 0, 0);
  mesh.position.copy(start).lerp(end, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis.normalize());
  return mesh;
}

function shovelModel() {
  const group = new THREE.Group(), wood = material(0xab7547), trim = material(0xe5b65f);
  const dark = material(0x3c5757), steel = material(0x97b8bd), edge = material(0xc7dad5);
  bar(group, [0,0,-0.08], [0,0,0.94], 0.065, 0.08, wood);
  for (const side of [-1,1]) bar(group, [0,0,-0.06], [side*0.105,0,-0.2], 0.044, 0.055, dark);
  bar(group, [-0.115,0,-0.2], [0.115,0,-0.2], 0.06, 0.075, trim);
  bar(group, [0,0,0.75], [0,0,0.99], 0.09, 0.085, dark);
  const outline = [[-0.18,0,0.89],[-0.22,0.012,1.10],[-0.16,0.028,1.25],[0,0.043,1.38],
    [0.16,0.028,1.25],[0.22,0.012,1.10],[0.18,0,0.89]];
  const vertices = [], indices = [];
  for (let i = 0; i < outline.length; i++) {
    const next = (i + 1) % outline.length;
    vertices.push(...outline[i], ...outline[next], 0,0.073,1.015);
    indices.push(i < 3 ? 0 : 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  indices.forEach((index, i) => geometry.addGroup(i * 3, 3, index));
  steel.side = edge.side = THREE.DoubleSide;
  piece(group, geometry, [steel, edge], 0,0,0);
  return group;
}

function crossbowModel() {
  const group = new THREE.Group(), wood = material(0xa16840), band = material(0xd5a95c);
  const limb = material(0x46767a), tip = material(0x86a8a4), cord = material(0xf9daa0);
  bar(group, [0,-0.04,-0.32], [0,0.015,0.52], 0.105, 0.118, wood);
  bar(group, [0,0.077,-0.07], [0,0.077,0.55], 0.051, 0.042, band);
  bar(group, [0,-0.02,-0.02], [0,-0.15,-0.065], 0.084, 0.085, limb);
  for (const side of [-1,1]) {
    bar(group, [0,0.025,0.36], [side*0.36,0.045,0.29], 0.089, 0.095, limb);
    bar(group, [side*0.36,0.045,0.29], [side*0.56,0.065,0.14], 0.059, 0.066, tip);
    bar(group, [side*0.56,0.065,0.14], [0,0.096,-0.065], 0.017, 0.017, cord);
  }
  piece(group, new THREE.BoxGeometry(0.205,0.13,0.13), band, 0,0.015,0.35);
  const loaded = boltModel();
  loaded.name = 'Loaded bolt'; loaded.position.set(0, 0.123, 0.61);
  group.add(loaded);
  return group;
}

function spellbookModel() {
  const book = new THREE.Group(), leather = material(0x62406d), gold = material(0xeab555);
  const parchment = material(0xffe6b1), ink = material(0x9d7052), ribbon = material(0xb3443d);
  const rune = new THREE.MeshBasicMaterial({ color: 0xff7a36 });
  piece(book, new THREE.BoxGeometry(0.075, 0.12, 0.46), gold, 0, -0.015, 0.12);
  for (const side of [-1, 1]) {
    const leaf = new THREE.Group();
    leaf.rotation.z = side * 0.17; leaf.position.z = 0.12; book.add(leaf);
    piece(leaf, new THREE.BoxGeometry(0.32, 0.043, 0.46), leather, side * 0.16, -0.038, 0);
    piece(leaf, new THREE.BoxGeometry(0.288, 0.066, 0.415), parchment, side * 0.152, 0.012, 0);
    for (const z of [-0.20, 0.20]) piece(leaf, new THREE.BoxGeometry(0.068, 0.05, 0.06), gold, side * 0.285, -0.034, z);
    for (const z of [-0.12, 0.12]) piece(leaf, new THREE.BoxGeometry(0.18, 0.005, 0.013), ink, side * 0.15, 0.047, z);
    if (side < 0) {
      for (const z of [-0.055, 0.007, 0.063]) piece(leaf, new THREE.BoxGeometry(0.14, 0.005, 0.012), ink, -0.14, 0.047, z);
    } else {
      const seal = piece(leaf, new THREE.OctahedronGeometry(1, 0), rune, 0.15, 0.054, 0);
      seal.scale.set(0.068, 0.021, 0.089);
    }
  }
  piece(book, new THREE.BoxGeometry(0.045, 0.012, 0.16), ribbon, -0.043, 0.018, -0.123);
  return book;
}

const factories = { branch: branchModel, stone: stoneModel, shovel: shovelModel, crossbow: crossbowModel, spellbook: spellbookModel, bajijia: bajijiaModel };
const prototypes = new Map();
export function weaponModel(kind) {
  if (!prototypes.has(kind)) prototypes.set(kind, factories[kind]());
  return prototypes.get(kind).clone();
}
export function weaponModels() {
  return Object.fromEntries(WEAPON_KINDS.map(kind => [kind, weaponModel(kind)]));
}

let bolt;
export function boltModel() {
  if (!bolt) {
    bolt = new THREE.Group();
    const shaft = material(0xffcb79), fletch = material(0xef7951), point = material(0xb7cdcc);
    bar(bolt, [0,0,-0.54], [0,0,-0.045], 0.031, 0.031, shaft);
    const nose = piece(bolt, new THREE.ConeGeometry(0.049,0.13,4), point, 0,0,-0.065);
    nose.rotation.x = Math.PI / 2;
    for (const roll of [0, Math.PI / 2]) {
      const fin = piece(bolt, new THREE.OctahedronGeometry(1,0), fletch, 0,0,-0.48);
      fin.scale.set(0.084,0.016,0.104); fin.rotation.z = roll;
    }
  }
  return bolt.clone();
}
