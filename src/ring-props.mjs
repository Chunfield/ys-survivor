import * as THREE from 'three';
import { BOOST_SECONDS } from './energy.mjs';
import { surfaceAt, topAt } from './world.mjs';

const UP = new THREE.Vector3(0, 1, 0);
const lit = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: 0.18 });
function piece(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}
function strut(parent, a, b, r, material) {
  const start = new THREE.Vector3(...a),
    dir = new THREE.Vector3(...b).sub(start);
  const rod = piece(parent, new THREE.CylinderGeometry(r, r, dir.length(), 7), material, 0, 0, 0);
  rod.position.copy(start).addScaledVector(dir, 0.5);
  rod.quaternion.setFromUnitVectors(UP, dir.normalize());
}

export function canModel() {
  const can = new THREE.Group(),
    tin = lit(0xd8dfcc),
    dark = lit(0x234e42),
    lime = lit(0xa7d747);
  can.name = 'Energy drink';
  piece(can, new THREE.CylinderGeometry(0.128, 0.128, 0.36, 14), dark, 0, 0, 0);
  piece(can, new THREE.CylinderGeometry(0.131, 0.131, 0.22, 14), lime, 0, 0, 0);
  const rim = new THREE.CylinderGeometry(0.12, 0.13, 0.032, 14);
  piece(can, rim, tin, 0, 0.187, 0);
  piece(can, rim, tin, 0, -0.188, 0);
  const tab = piece(can, new THREE.TorusGeometry(0.035, 0.008, 5, 12), dark, 0, 0.205, 0.015);
  tab.rotation.x = Math.PI / 2;
  tab.scale.y = 1.4;
  const bolt = new THREE.Shape();
  bolt.moveTo(0.042, 0.1);
  bolt.lineTo(-0.07, -0.014);
  bolt.lineTo(-0.008, -0.014);
  bolt.lineTo(-0.038, -0.102);
  bolt.lineTo(0.075, 0.023);
  bolt.lineTo(0.011, 0.023);
  bolt.closePath();
  const label = new THREE.ShapeGeometry(bolt);
  for (const side of [-1, 1])
    piece(can, label, dark, 0, 0.005, side * 0.134).rotation.y = side === 1 ? 0 : Math.PI;
  return can;
}

export function makeEnergyAura(parent, calm) {
  const aura = new THREE.Group();
  aura.name = 'Golden energy aura';
  aura.visible = false;
  parent.add(aura);
  const positions = [],
    colors = [],
    phases = [],
    index = [];
  for (let layer = 0; layer < 2; layer++)
    for (let strand = 0; strand < 11; strand++) {
      const angle = (strand * 2 * Math.PI) / 11 + layer * 0.24,
        first = positions.length / 3;
      const height = 1.72 + 0.54 * (0.5 + 0.5 * Math.sin(strand * 4.3 + layer));
      for (const [row, t] of [0, 0.38, 0.71, 1].entries()) {
        const radius = 0.4 + layer * 0.095 + 0.15 * Math.sin(t * Math.PI) + 0.085 * t;
        const halfWidth = [0.18, 0.21, 0.12, 0.006][row] * (layer ? 0.55 : 1);
        for (const side of [-1, 1]) {
          const a = angle + side * halfWidth + 0.13 * t + 0.07 * Math.sin(strand + row);
          positions.push(Math.cos(a) * radius, 0.04 + height * t, Math.sin(a) * radius);
          const color = new THREE.Color(
            layer ? (row > 1 ? 0xfffac0 : 0xffce2a) : row > 1 ? 0xffe651 : 0xf29522,
          );
          colors.push(color.r, color.g, color.b, [0.08, 0.48, 0.6, 0.15][row]);
          phases.push(angle, t);
        }
        if (row > 0) {
          const k = first + row * 2;
          index.push(k - 2, k - 1, k, k, k - 1, k + 1);
        }
      }
    }
  const geo = new THREE.BufferGeometry(),
    pos = new THREE.Float32BufferAttribute(positions, 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pos);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geo.setIndex(index);
  const fire = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  fire.frustumCulled = false;
  fire.renderOrder = 3;
  aura.add(fire);
  const sparks = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({ color: 0xffef87, toneMapped: false }),
    calm ? 6 : 16,
  );
  sparks.frustumCulled = false;
  aura.add(sparks);
  const stamp = new THREE.Object3D(),
    halo = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.55, 40),
      new THREE.MeshBasicMaterial({
        color: 0xffcf45,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.04;
  aura.add(halo);
  return {
    root: aura,
    update(trunk, remaining, time) {
      aura.visible = remaining > 0;
      if (!aura.visible) return;
      aura.position.copy(trunk.position);
      aura.position.y -= 0.78;
      const clock = calm ? time * 0.6 : time * 4;
      for (let i = 0; i < pos.count; i++) {
        const a = phases[i * 2],
          t = phases[i * 2 + 1],
          wave = Math.sin(clock * 2.1 + a * 3 + t * 2) * t;
        pos.setXYZ(
          i,
          positions[3 * i] + Math.cos(a) * wave * (calm ? 0.012 : 0.07),
          positions[3 * i + 1] + wave * (calm ? 0.035 : 0.2),
          positions[3 * i + 2] + Math.sin(a) * wave * (calm ? 0.012 : 0.07),
        );
      }
      pos.needsUpdate = true;
      const age = BOOST_SECONDS - remaining;
      halo.scale.setScalar(1 + (age < 0.55 ? age * 2.4 : 0.07 * Math.sin(clock)));
      halo.material.opacity = age < 0.55 ? 0.85 - age : 0.43;
      for (let i = 0; i < sparks.count; i++) {
        const phase = (i * 0.618 + time * (calm ? 0.32 : 0.86)) % 1,
          a = i * 2.4 + 0.26 * clock,
          r = 0.46 + phase * 0.26;
        stamp.position.set(Math.cos(a) * r, 0.18 + 2.22 * phase, Math.sin(a) * r);
        const size = 0.018 + 0.023 * Math.sin(Math.PI * phase);
        stamp.scale.set(size, size * (calm ? 1.8 : 3.7), size);
        stamp.updateMatrix();
        sparks.setMatrixAt(i, stamp.matrix);
      }
      sparks.instanceMatrix.needsUpdate = true;
    },
  };
}

export function makeChairView(scene) {
  const root = new THREE.Group();
  root.name = 'Wheelchair';
  scene.add(root);
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.81, 0.88, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x6abcb0, transparent: true, opacity: 0.76, depthWrite: false }));
  marker.name = 'Wheelchair pickup';
  marker.visible = false;
  root.add(marker);
  const frame = lit(0xacbab5),
    rubber = lit(0x263a3b),
    cloth = lit(0x24615e),
    trim = lit(0xd8ac63),
    hub = lit(0xe08645);
  const boxes = (x, y, z, w, h, d, mat) => piece(root, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
  boxes(0, 0.235, -0.035, 0.71, 0.105, 0.62, cloth);
  boxes(0, 0.49, -0.343, 0.69, 0.46, 0.09, cloth).rotation.x = -0.095;
  boxes(0, 0.665, -0.37, 0.67, 0.033, 0.11, trim);
  const wheels = [];
  function wheel(x, y, z, r, small) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    root.add(g);
    piece(
      g,
      new THREE.TorusGeometry(r - (small ? 0.024 : 0.041), small ? 0.024 : 0.041, 7, small ? 14 : 28),
      rubber,
      0,
      0,
      0,
    ).rotation.y = Math.PI / 2;
    const axle = piece(g, new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.083, 10), hub, 0, 0, 0);
    axle.rotation.z = Math.PI / 2;
    if (!small)
      piece(g, new THREE.TorusGeometry(r * 0.83, 0.014, 5, 24), frame, Math.sign(x) * 0.065, 0, 0).rotation.y =
        Math.PI / 2;
    for (let i = 0; i < (small ? 4 : 8); i++) {
      const a = (i * 2 * Math.PI) / (small ? 4 : 8);
      strut(
        g,
        [0, 0, 0],
        [0, Math.cos(a) * (r - 0.036), Math.sin(a) * (r - 0.036)],
        small ? 0.008 : 0.011,
        frame,
      );
    }
    wheels.push({ group: g, ratio: 0.38 / r });
  }
  for (const side of [-1, 1]) {
    const x = side * 0.355;
    wheel(side * 0.45, -0.005, -0.16, 0.38, false);
    wheel(side * 0.31, -0.258, 0.395, 0.125, true);
    strut(root, [x, -0.07, -0.22], [x, 0.81, -0.407], 0.024, frame);
    strut(root, [x, 0.81, -0.407], [x, 0.82, -0.56], 0.034, rubber);
    strut(root, [x, -0.06, -0.23], [x, -0.005, 0.37], 0.027, frame);
    strut(root, [x, 0.15, -0.28], [x, -0.015, 0.36], 0.023, frame);
    strut(root, [x, 0.45, -0.25], [x, 0.45, 0.18], 0.034, rubber);
    strut(root, [x, 0.44, 0.13], [x, 0.19, 0.13], 0.018, frame);
    strut(root, [x, 0.12, 0.2], [side * 0.25, -0.2, 0.54], 0.022, frame);
    boxes(side * 0.17, -0.205, 0.54, 0.245, 0.045, 0.22, rubber);
    strut(root, [side * 0.31, -0.01, 0.36], [side * 0.31, -0.26, 0.395], 0.019, frame);
  }
  strut(root, [-0.36, 0.12, -0.24], [0.36, -0.055, 0.26], 0.022, frame);
  strut(root, [0.36, 0.12, -0.24], [-0.36, -0.055, 0.26], 0.022, frame);
  const trails = new THREE.Group();
  root.add(trails);
  const streak = new THREE.MeshBasicMaterial({
    color: 0xaff7e0,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
  });
  for (const side of [-1, 1])
    for (let i = 0; i < 2; i++) {
      const line = piece(
        trails,
        new THREE.ConeGeometry(0.029, 0.85, 4),
        streak,
        side * (0.39 + i * 0.095),
        -0.12 + i * 0.12,
        -0.62 - i * 0.15,
      );
      line.rotation.x = -Math.PI / 2;
    }
  const q = new THREE.Quaternion(), normal = new THREE.Vector3();
  return {
    root,
    update(chair, blend, canMount = false) {
      const b = chair.body;
      root.position.copy(b.previousPosition).lerp(b.position, blend);
      root.quaternion.copy(b.previousQuaternion).slerp(q.copy(b.quaternion), blend);
      for (const wheel of wheels) wheel.group.rotation.x = chair.roll * wheel.ratio;
      trails.visible = chair.ramming;
      trails.scale.z = 0.7 + chair.charge * 0.8;
      const { x, y, z } = root.position;
      const surface = !chair.rider && chair.grounded && surfaceAt(x, z, chair.surfaces);
      marker.visible = Boolean(surface);
      if (surface) {
        // The chair turns with its wheels. Keep the marker on the terrain plane beneath it.
        q.copy(root.quaternion).invert();
        marker.position.set(0, topAt(surface, x, z) + 0.02 - y, 0).applyQuaternion(q);
        marker.quaternion.setFromUnitVectors(UP, normal.set(-surface.slopeX, 1, -surface.slopeZ).normalize().applyQuaternion(q));
        marker.material.color.setHex(canMount ? 0xc4ffeb : 0x6abcb0);
        marker.material.opacity = canMount ? 1 : 0.76;
        marker.scale.setScalar(canMount ? 1.08 : 1);
      }
    },
  };
}

export function makeJetpackView(scene, back, mountY, outfit, calm) {
  const pack = new THREE.Group(), jets = new THREE.Group();
  pack.name = 'Jetpack';
  jets.name = 'Jet exhaust';
  pack.add(jets);
  const steel = lit(0x6d8589), graphite = lit(0x293e46), tank = lit(0xe38246), stripe = lit(0xffcf87);
  const plume = new THREE.MeshBasicMaterial({ color: 0x55e6ee, transparent: true, opacity: 0.74, depthWrite: false });
  const core = new THREE.MeshBasicMaterial({ color: 0xf2ffda, toneMapped: false });
  const bottle = new THREE.CylinderGeometry(0.145, 0.145, 0.45, 10);
  const cap = new THREE.SphereGeometry(0.145, 10, 7);
  const band = new THREE.CylinderGeometry(0.151, 0.151, 0.058, 10);
  const nozzle = new THREE.CylinderGeometry(0.105, 0.152, 0.15, 10);
  piece(pack, new THREE.BoxGeometry(0.48, 0.46, 0.12), graphite, 0, 0, 0.09);
  for (const side of [-1, 1]) {
    const x = side * 0.205;
    piece(pack, bottle, tank, x, 0, 0);
    piece(pack, cap, steel, x, 0.225, 0).scale.y = 0.72;
    for (const y of [-0.16, 0.13]) piece(pack, band, stripe, x, y, 0);
    piece(pack, nozzle, graphite, x, -0.292, 0);
    piece(pack, new THREE.CylinderGeometry(0.15, 0.15, 0.035, 10), steel, x, -0.36, 0);
    strut(pack, [x, 0.23, 0.04], [side * 0.13, 0.27, 0.15], 0.029, graphite);
    piece(jets, new THREE.ConeGeometry(0.123, 0.6, 9), plume, x, -0.3, 0).rotation.z = Math.PI;
    piece(jets, new THREE.ConeGeometry(0.075, 0.32, 8), core, x, -0.16, 0).rotation.z = Math.PI;
  }
  jets.position.y = -0.377;
  jets.traverse(node => { node.castShadow = false; });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.43, 0.49, 30).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffa95d, depthWrite: false, side: THREE.DoubleSide }));
  halo.name = 'Jetpack pickup';
  const normal = new THREE.Vector3();
  scene.add(pack, halo);
  let worn = false, lastSpot, clock = 0;
  return (state, dt) => {
    const equipped = Boolean(state?.equipped);
    if (equipped !== worn) {
      worn = equipped;
      outfit?.setBackVisible?.(!worn);
      (worn ? back : scene).add(pack);
      if (worn) {
        pack.position.set(0, mountY, -0.255);
        pack.rotation.set(0, 0, 0);
      }
      lastSpot = null;
    }
    pack.visible = Boolean(state);
    halo.visible = Boolean(state) && !worn;
    jets.visible = worn && state.thrusting;
    if (halo.visible && state.position !== lastSpot) {
      const { x, y, z } = state.position, s = surfaceAt(x, z, state.surfaces);
      halo.position.set(x, y + 0.015, z);
      halo.quaternion.setFromUnitVectors(UP, normal.set(-s.slopeX, 1, -s.slopeZ).normalize());
      pack.position.copy(halo.position).addScaledVector(normal, 0.38);
      pack.quaternion.copy(halo.quaternion);
      pack.rotateY(0.45);
      lastSpot = state.position;
    }
    if (jets.visible) {
      clock += dt;
      jets.scale.y = calm ? 1 : 1 + 0.14 * Math.sin(clock * 24);
    }
  };
}
