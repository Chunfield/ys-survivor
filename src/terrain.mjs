import * as THREE from 'three';
import { RING_PAD, CARGO_ROUTES, WATER, seededRandom, surfaceAt, topAt } from './world.mjs';

const colors = {
  quay: ['#9ca5a0', '#637775'], jetty: ['#bb9874', '#795b46'], pier: ['#b59875', '#755f4c'],
  bridge: ['#9ba79c', '#5b716c'], container: ['#c07858', '#a5583d'],
  ramp: ['#708986', '#536e6d'], crate: ['#caa46e', '#ac8254'], arena: ['#778f87', '#3f585b'],
  cargoStep: ['#6f9ca1', '#46686e'], cargoHigh: ['#c49b66', '#8e6549'], pontoon: ['#86a49b', '#a45e46'],
};

function paintDeck(s, index) {
  const w = s.x1 - s.x0, h = s.z1 - s.z0, canvas = document.createElement('canvas');
  const density = Math.min(78, 1536 / Math.max(w, h));
  canvas.width = Math.ceil(w * density);
  canvas.height = Math.ceil(h * density);
  const ctx = canvas.getContext('2d'), random = seededRandom(1902 + index);
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  ctx.fillStyle = colors[s.kind][0];
  ctx.fillRect(0, 0, w, h);
  const plank = ['pier', 'jetty', 'crate'].includes(s.kind);
  const corrugated = ['container', 'ramp', 'bridge'].includes(s.kind);
  const spacing = plank ? 0.32 : corrugated ? 0.25 : 2.1;
  for (let y = 0; y < h; y += spacing) {
    ctx.fillStyle = 'rgba(42,54,48,.30)';
    ctx.fillRect(0, y, w, plank ? 0.025 : 0.019);
    ctx.fillStyle = 'rgba(255,245,215,.27)';
    ctx.fillRect(0, y + 0.026, w, corrugated ? 0.046 : 0.015);
    if (s.kind === 'quay') {
      for (let x = (Math.round(y / spacing) % 2) * 1.5; x < w; x += 3.1) {
        ctx.fillStyle = '#7d8984';
        ctx.fillRect(x, y, 0.019, spacing);
      }
    } else {
      for (const x of [0.08, w - 0.11]) {
        ctx.fillStyle = 'rgba(55,59,52,.6)';
        ctx.fillRect(x, y + 0.10, 0.034, 0.036);
      }
    }
  }
  for (let i = 0; i < w * h * 64; i++) {
    ctx.fillStyle = i % 3 ? 'rgba(255,248,223,.16)' : 'rgba(48,62,59,.14)';
    ctx.fillRect(random() * w, random() * h, 0.012 + random() * (plank ? 0.13 : 0.035), 0.016);
  }
  function chevron(x, z, angle) {
    ctx.save(); ctx.translate(x, z); ctx.rotate(angle);
    ctx.beginPath(); ctx.moveTo(-0.18, 0.15); ctx.lineTo(0, 0); ctx.lineTo(0.18, 0.15);
    ctx.strokeStyle = '#e2c677'; ctx.lineWidth = 0.075; ctx.stroke(); ctx.restore();
  }
  if (s.kind === 'arena') {
    ctx.lineWidth = 0.065;
    ctx.strokeStyle = '#e9d9ab';
    ctx.strokeRect(0.43, 0.43, w - 0.86, h - 0.86);
    ctx.setLineDash([0.22, 0.17]);
    ctx.beginPath(); ctx.moveTo(w / 2, 0.48); ctx.lineTo(w / 2, h - 0.48); ctx.stroke();
    ctx.setLineDash([]);
    for (const radius of [1.06, 1.17]) {
      ctx.beginPath(); ctx.arc(w / 2, h / 2, radius, 0, Math.PI * 2); ctx.stroke();
    }
    for (const [x, z, length, angle] of [[0,0,w,0], [w,h,w,Math.PI], [w,0,h,Math.PI/2], [0,h,h,-Math.PI/2]]) {
      ctx.save(); ctx.translate(x, z); ctx.rotate(angle);
      ctx.fillStyle = '#415b5a'; ctx.fillRect(0, 0, length, 0.24);
      ctx.fillStyle = '#eabd71';
      for (let t = 0.12; t < length - 0.46; t += 0.72) {
        ctx.beginPath(); ctx.moveTo(t, 0); ctx.lineTo(t + 0.32, 0); ctx.lineTo(t + 0.51, 0.24);
        ctx.lineTo(t + 0.19, 0.24); ctx.fill();
      }
      ctx.restore();
    }
    for (const dir of [-1, 1]) {
      ctx.save(); ctx.translate(w / 2 + dir * RING_PAD.x, h / 2 + dir * RING_PAD.z);
      ctx.rotate(Math.atan2(RING_PAD.z,RING_PAD.x));
      ctx.strokeStyle = dir < 0 ? '#eee2bc' : '#e8a38a'; ctx.lineWidth = 0.10;
      ctx.beginPath(); ctx.arc(0, 0, 0.66, dir < 0 ? Math.PI / 2 : -Math.PI / 2, dir < 0 ? 1.5 * Math.PI : Math.PI / 2); ctx.stroke();
      ctx.restore();
    }
    for (const z of [-0.65, 0, 0.65]) chevron(w - 0.85, h / 2 + z, Math.PI / 2);
  } else if (s.kind === 'pontoon') {
    ctx.strokeStyle = '#f4d59c'; ctx.lineWidth = 0.10;
    ctx.strokeRect(0.20, 0.20, w - 0.40, h - 0.40);
    for (const z of [-0.65, 0, 0.65]) chevron(0.55, h / 2 + z, -Math.PI / 2);
  } else if (s.kind === 'cargoStep' || s.kind === 'cargoHigh') {
    const route = CARGO_ROUTES.find(r => r.step === s || r.high === s);
    const east = route.high.x0 > route.step.x0, low = s === route.step;
    ctx.strokeStyle = low ? '#ddede0' : '#fff0c7'; ctx.lineWidth = 0.065;
    ctx.strokeRect(0.17,0.17,w-0.34,h-0.34);
    if (low) {
      for (const z of [h*0.27,h*0.5,h*0.73]) chevron(east ? w-0.53 : 0.53,z,east ? Math.PI/2 : -Math.PI/2);
    } else {
      ctx.setLineDash([0.28,0.12]); ctx.beginPath();
      ctx.arc(w/2,h/2,0.69,0,Math.PI*2); ctx.stroke(); ctx.setLineDash([]);
    }
  } else if (s.kind === 'quay') {
    ctx.fillStyle = '#d8c478';
    for (let x = 1; x < w - 0.6; x += 1.32) ctx.fillRect(x, h - 1.44, 0.68, 0.085);
    // Worn loading-bay corners, leaving the centre open for silhouettes and pickups.
    ctx.strokeStyle = '#d7dbca'; ctx.lineWidth = 0.058;
    for (const x of [5.15, 9.60]) for (const y of [1.12, 5.85]) {
      ctx.beginPath(); ctx.moveTo(x + (x < 6 ? 0.47 : -0.47), y);
      ctx.lineTo(x, y); ctx.lineTo(x, y + (y < 3 ? 0.47 : -0.47)); ctx.stroke();
    }
    for (const y of [2.05, 2.62, 3.19]) chevron(w - 0.52, y, Math.PI / 2);
  } else if (s.kind === 'ramp') {
    for (const z of [0.82, 1.48, 2.14]) chevron(w / 2, z, 0);
  } else if (s.kind === 'bridge') {
    ctx.fillStyle = '#d7b667'; ctx.fillRect(0, 0.045, w, 0.075); ctx.fillRect(0, h - 0.125, w, 0.075);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function addDeck(scene, s, index) {
  const corners = [[s.x0,s.z0],[s.x1,s.z0],[s.x1,s.z1],[s.x0,s.z1]];
  const top = corners.map(([x,z]) => [x, topAt(s,x,z), z]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(top.flat(), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0,1, 1,1, 1,0, 0,0], 2));
  geo.setIndex([0,2,1, 0,3,2]);
  geo.computeVertexNormals();
  const deck = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: paintDeck(s, index) }));
  deck.name = s.kind;
  deck.receiveShadow = deck.castShadow = true;
  scene.add(deck);
  const side = [];
  for (let i = 0; i < 4; i++) {
    const a = top[i], b = top[(i + 1) % 4];
    const under = p => [p[0], s.kind === 'bridge' ? p[1] - 0.16 : s.base, p[2]];
    side.push(...under(a), ...a, ...b, ...under(a), ...b, ...under(b));
  }
  const wall = new THREE.BufferGeometry();
  wall.setAttribute('position', new THREE.Float32BufferAttribute(side, 3));
  wall.computeVertexNormals();
  const mesh = new THREE.Mesh(wall, new THREE.MeshLambertMaterial({ color: colors[s.kind][1] }));
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
}

function addWater(scene) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 384;
  const ctx = canvas.getContext('2d'), random = seededRandom(831);
  ctx.fillStyle = '#558f97'; ctx.fillRect(0, 0, 384, 384);
  for (let i = 0; i < 250; i++) {
    const x = random() * 384, y = random() * 384, width = 3 + random() ** 2 * 36;
    ctx.strokeStyle = i % 6 ? 'rgba(176,218,206,.18)' : 'rgba(223,240,218,.54)';
    ctx.lineWidth = 0.7 + random() * 1.6;
    for (const offset of [0, -384]) {
      ctx.beginPath(); ctx.moveTo(x + offset,y);
      ctx.quadraticCurveTo(x + offset + width * 0.52, y + 1.8, x + offset + width, y); ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 24);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(180,180), new THREE.MeshLambertMaterial({ map: texture }));
  water.rotation.x = -Math.PI / 2; water.position.y = WATER; water.receiveShadow = true; scene.add(water);
  return texture;
}

export function addTerrain(scene, surfaces) {
  surfaces.forEach((s,index) => addDeck(scene,s,index));
  return addWater(scene);
}

export function makeFootShadow(scene, surfaces) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d'), grad = ctx.createRadialGradient(32,32,1,32,32,32);
  grad.addColorStop(0,'rgba(33,52,57,.80)'); grad.addColorStop(0.55,'rgba(33,52,57,.47)');
  grad.addColorStop(1,'rgba(33,52,57,0)'); ctx.fillStyle = grad; ctx.fillRect(0,0,64,64);
  const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1,1), mat);
  const axis = new THREE.Vector3(0,0,1), normal = new THREE.Vector3();
  shadow.renderOrder = 1;
  scene.add(shadow);
  return player => {
    const surface = surfaceAt(player.x, player.z,surfaces);
    const floor = surface ? topAt(surface, player.x, player.z) : -Infinity;
    shadow.visible = player.hp !== 0 && Number.isFinite(floor) && player.y >= floor - 0.12;
    if (!shadow.visible) return;
    const above = Math.max(0, player.y - floor);
    shadow.position.set(player.x, floor + 0.018, player.z);
    shadow.quaternion.setFromUnitVectors(axis, normal.set(-surface.slopeX, 1, -surface.slopeZ).normalize());
    shadow.scale.set(0.91 + 0.12 * above, 0.66 + 0.09 * above, 1);
    mat.opacity = 0.51 / (1 + 0.48 * above);
  };
}
