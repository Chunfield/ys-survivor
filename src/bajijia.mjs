import * as THREE from 'three';

const tip = new THREE.Vector3(0, 0.084, 1.18);
const hinge = 0.09, maxAngle = 1.08, arcRadius = (tip.z - hinge) / maxAngle;
const maxDeflection = arcRadius * (1 - Math.cos(maxAngle));
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const smooth = THREE.MathUtils.smoothstep;

// Bend each section around an arc. The grip and flared base stay fixed.
function bendPoint(out, x, y, z, dx, dy) {
  if (z <= hinge) return out.set(x, y, z);
  const angle = (z - hinge) / arcRadius, c = Math.cos(angle), s = Math.sin(angle);
  const radial = x * dx + y * dy, offset = (arcRadius - radial) * (1 - c);
  return out.set(x + dx * offset, y + dy * offset, hinge + (arcRadius - radial) * s);
}
const tipOffsets = directions.map(([x, y]) => bendPoint(new THREE.Vector3(), tip.x, tip.y, tip.z, x, y).sub(tip));

export function bajijiaModel() {
  // Axial distance from the palm and the radius at each change in silhouette.
  const profile = [
    [-0.18, 0.138], [-0.171, 0.171], [-0.151, 0.178], [-0.125, 0.169], [-0.088, 0.125],
    [-0.045, 0.105], [0.04, 0.103], [0.19, 0.117], [0.38, 0.131], [0.60, 0.138],
    [0.78, 0.133], [0.866, 0.120], [0.891, 0.116], [0.910, 0.141], [0.931, 0.164],
    [0.956, 0.167], [1.00, 0.154], [1.056, 0.135], [1.105, 0.106], [1.148, 0.073], [1.174, 0.030],
  ];
  const skin = new THREE.Color(0xe1a38e), crown = new THREE.Color(0xd68e83);
  const groove = new THREE.Color(0xb67768), ridge = new THREE.Color(0xf0b9a0), tint = new THREE.Color();
  const positions = [], colors = [], indices = [], sides = 40;
  function ring(z, radius) {
    const u = Math.max(0, z / tip.z);
    const body = smooth(z, 0.07, 0.23) * (1 - smooth(z, 0.78, 0.89));
    const lip = smooth(z, 0.85, 0.91) * (1 - smooth(z, 0.99, 1.15));
    const neck = (z - 0.89) / 0.022, crease = Math.exp(-neck * neck);
    for (let i = 0; i < sides; i++) {
      const a = i * 2 * Math.PI / sides;
      // Molded transverse ribs cross three winding, tapered longitudinal ridges.
      const wave = 0.5 + 0.5 * Math.cos((z + 0.019 * Math.sin(a + 5 * z)) * 2 * Math.PI / 0.148);
      const ribs = wave ** 5 * body;
      const veinAt = angle => Math.exp(-55 * (1 - Math.cos(a - angle)));
      const main = 0.48 * Math.sin(8 * z) + 0.42 * z;
      const fork = veinAt(main + (z - 0.36) * 2.9) * smooth(z, 0.34, 0.46) * (1 - smooth(z, 0.61, 0.75));
      const veins = body * Math.max(veinAt(main), veinAt(2.24 - 0.50 * Math.sin(6 * z)),
        0.86 * veinAt(4.47 + 0.38 * Math.sin(10 * z)), 0.83 * fork);
      const r = radius + 0.012 * ribs + 0.022 * veins;
      const height = z + 0.025 * Math.sin(a) * lip;
      positions.push(r * Math.cos(a), r * Math.sin(a) + tip.y * u ** 1.8, height);
      tint.copy(skin).lerp(crown, smooth(z, 0.86, 0.94))
        .lerp(groove, 0.48 * crease + 0.18 * body * (1 - wave))
        .lerp(ridge, 0.39 * veins + 0.20 * ribs);
      colors.push(tint.r, tint.g, tint.b);
    }
  }
  ring(...profile[0]);
  for (let i = 1; i < profile.length; i++) {
    const [z0, r0] = profile[i - 1], [z1, r1] = profile[i];
    const steps = Math.ceil((z1 - z0) / 0.018);
    for (let j = 1; j <= steps; j++) ring(z0 + (z1 - z0) * j / steps, r0 + (r1 - r0) * j / steps);
  }
  const last = positions.length / 3 - sides;
  const base = last + sides, nose = base + 1;
  positions.push(0, 0, -0.151, tip.x, tip.y, tip.z);
  colors.push(skin.r, skin.g, skin.b, crown.r, crown.g, crown.b);
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    indices.push(base, next, i, last + i, last + next, nose);
    for (let row = 0; row < last; row += sides) {
      const a = row + i, b = row + next;
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  // Absolute targets share the same seam-free surface, including its lighting normals.
  const v = new THREE.Vector3();
  geo.morphAttributes.position = [];
  geo.morphAttributes.normal = [];
  for (const [dx, dy] of directions) {
    const coords = new Float32Array(positions.length);
    for (let i = 0; i < coords.length; i += 3) bendPoint(v, positions[i], positions[i + 1], positions[i + 2], dx, dy).toArray(coords, i);
    const shape = new THREE.BufferGeometry().setIndex(geo.index);
    shape.setAttribute('position', new THREE.BufferAttribute(coords, 3));
    shape.computeVertexNormals();
    geo.morphAttributes.position.push(shape.attributes.position);
    geo.morphAttributes.normal.push(shape.attributes.normal);
  }
  geo.userData.tipVertex = nose;
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.57, metalness: 0 }));
  mesh.name = '八级甲'; mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

const target = new THREE.Vector3(), delta = new THREE.Vector3(), inverse = new THREE.Quaternion();

// A damped tip follows the moving wrist in world space. Renderers share the geometry,
// while each fighter owns the spring and its two lateral bending components.
export class BajijiaFlex {
  constructor() {
    this.mass = new THREE.Vector3(); this.velocity = new THREE.Vector3(); this.previous = new THREE.Vector3();
    this.bend = new THREE.Vector2(); this.tip = new THREE.Vector3();
    this.ready = false;
  }
  step(dt, hand, rotation) {
    target.copy(tip).applyQuaternion(rotation).add(hand);
    if (!this.ready || dt > 0.2 || target.distanceToSquared(this.previous) > 6.25) {
      this.mass.copy(target); this.velocity.set(0, 0, 0); this.ready = true;
    } else if (dt > 0) {
      const steps = Math.ceil(dt * 120), h = dt / steps, damping = Math.exp(-13 * h);
      for (let i = 1; i <= steps; i++) {
        delta.lerpVectors(this.previous, target, i / steps).sub(this.mass);
        this.velocity.multiplyScalar(damping).addScaledVector(delta, 360 * h);
        this.mass.addScaledVector(this.velocity, h);
      }
    }
    this.previous.copy(target);
    delta.subVectors(this.mass, target).applyQuaternion(inverse.copy(rotation).conjugate());
    this.bend.set(delta.x / maxDeflection, delta.y / maxDeflection).clampLength(0, 1);
    const { x, y } = this.bend;
    this.tip.copy(tip).addScaledVector(tipOffsets[x < 0 ? 1 : 0], Math.abs(x))
      .addScaledVector(tipOffsets[y < 0 ? 3 : 2], Math.abs(y)).applyQuaternion(rotation).add(hand);
  }
  apply(mesh) {
    const { x, y } = this.bend, weights = mesh.morphTargetInfluences;
    weights[0] = Math.max(0, x); weights[1] = Math.max(0, -x);
    weights[2] = Math.max(0, y); weights[3] = Math.max(0, -y);
  }
}

export function makeBajijiaAnimator() {
  let last, spring;
  const hand = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
  return (mesh, dt) => {
    if (last !== mesh) {
      if (last) last.morphTargetInfluences.fill(0);
      if (spring) spring.ready = false;
      last = mesh;
    }
    if (!mesh) return false;
    spring ??= new BajijiaFlex();
    mesh.updateWorldMatrix(true, false);
    mesh.matrixWorld.decompose(hand, rotation, scale);
    spring.step(dt, hand, rotation.normalize());
    spring.apply(mesh);
    return spring.mass.distanceToSquared(spring.previous) > 0.000001 || spring.velocity.lengthSq() > 0.0001;
  };
}
