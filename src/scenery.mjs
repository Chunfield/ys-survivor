import * as THREE from 'three';
import { GROUND, WATER, TARGET, DOCK_SURFACES, PRACTICE_SURFACES, BOUT_SURFACES, RING_DECK, RING_X, CARGO_ROUTES, seededRandom } from './world.mjs';
import { addTerrain } from './terrain.mjs';

const up = new THREE.Vector3(0, 1, 0);
class Batch {
  constructor(scene, playerCenter) {
    this.scene = scene;
    this.groups = new Map();
    this.shapes = {
      box: new THREE.BoxGeometry(1, 1, 1),
      wood: new THREE.CylinderGeometry(0.86, 1, 1, 8),
      rod: new THREE.CylinderGeometry(1, 1, 1, 7),
      tire: new THREE.TorusGeometry(0.70, 0.30, 7, 14),
      disc: new THREE.CylinderGeometry(1, 0.94, 1, 12),
    };
    this.matrix = new THREE.Object3D();
    this.lit = new THREE.MeshLambertMaterial();
    // Fade only fragments of foreground scenery that cover the player.
    this.lit.onBeforeCompile = (shader) => {
      shader.uniforms.playerCenter = { value: playerCenter };
      shader.vertexShader =
        'uniform vec3 playerCenter; varying vec3 toPlayer;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n toPlayer=mvPosition.xyz-(viewMatrix*vec4(playerCenter,1.)).xyz;',
        );
      shader.fragmentShader =
        'varying vec3 toPlayer;\n' +
        shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `
        #include <clipping_planes_fragment>
        if(toPlayer.z>.48){
          float cover=1.-smoothstep(.68,1.22,length(toPlayer.xy/vec2(.66,1.02)));
          float stipple=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
          if(stipple<cover*.87) discard;
        }`,
        );
    };

  }
  put(kind, x, y, z, sx, sy, sz, color, yaw = 0, roll = 0, pitch = 0) {
    const obj = this.matrix;
    obj.position.set(x, y, z);
    obj.scale.set(sx, sy, sz);
    obj.rotation.set(pitch, yaw, roll, 'YXZ');
    obj.updateMatrix();
    this.record(kind, color);
  }
  record(kind, color) {
    if (!this.groups.has(kind)) this.groups.set(kind, []);
    this.groups.get(kind).push([this.matrix.matrix.clone(), color]);
  }
  beam(a, b, r, color, kind = 'rod') {
    const from = new THREE.Vector3(...a),
      to = new THREE.Vector3(...b),
      delta = to.clone().sub(from);
    const length = delta.length();
    if (length < 0.0001) return;
    const obj = this.matrix;
    obj.position.copy(from).lerp(to, 0.5);
    obj.scale.set(r, length, r);
    obj.quaternion.setFromUnitVectors(up, delta.multiplyScalar(1 / length));
    obj.updateMatrix();
    this.record(kind, color);
  }
  finish() {
    for (const [kind, list] of this.groups) {
      const mesh = new THREE.InstancedMesh(this.shapes[kind], this.lit, list.length);
      const color = new THREE.Color();
      list.forEach(([matrix, hex], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color.set(hex));
      });
      mesh.name = kind;
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
    }
  }
}
export function makePracticeTarget(scene) {
  const stand = new THREE.Group(), doll = new THREE.Group();
  stand.name = 'Practice target';
  stand.position.set(TARGET.x, GROUND, TARGET.z);
  stand.add(doll);
  scene.add(stand);
  const timber = new THREE.MeshLambertMaterial({ color: 0x76553d });
  const straw = new THREE.MeshLambertMaterial({ color: 0xc89d5e, flatShading: true });
  const rope = new THREE.MeshLambertMaterial({ color: 0xe4c99b });
  const pad = new THREE.MeshLambertMaterial({ color: 0xa95740, emissive: 0xee9c50, emissiveIntensity: 0 });
  function cylinder(parent, material, top, bottom, height, x, y, z) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, height, 12), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  cylinder(stand, timber, 0.36, 0.44, 0.16, 0, 0.08, 0);
  cylinder(stand, rope, 0.33, 0.36, 0.055, 0, 0.18, 0);
  cylinder(doll, timber, 0.107, 0.13, 1.25, 0, 0.71, 0);
  cylinder(doll, straw, 0.32, 0.29, 0.75, 0, 0.99, 0);
  const crossbar = cylinder(doll, straw, 0.108, 0.108, 1.24, 0, 1.17, 0);
  crossbar.rotation.z = Math.PI / 2;
  for (const x of [-0.52, 0.52]) {
    cylinder(doll, rope, 0.113, 0.113, 0.09, x, 1.17, 0).rotation.z = Math.PI / 2;
  }
  for (const y of [0.71, 0.78, 1.29]) cylinder(doll, rope, 0.322, 0.322, 0.035, 0, y, 0);
  cylinder(doll, straw, 0.165, 0.18, 0.32, 0, TARGET.height - 0.16, 0);
  cylinder(doll, pad, 0.18, 0.18, 0.045, 0, 1.60, 0);
  for (const [radius, depth, material] of [[0.248, 0.307, pad], [0.141, 0.331, rope], [0.081, 0.354, pad]]) {
    cylinder(doll, material, radius, radius, 0.034, 0, 1.05, depth).rotation.x = Math.PI / 2;
  }
  let age = 1, xDirection = 0, zDirection = 0;
  return {
    hit(dx, dz, strength = 1) {
      const length = Math.hypot(dx, dz) || 1;
      xDirection = strength * dx / length;
      zDirection = strength * dz / length;
      age = 0;
    },
    tick(dt) {
      age = Math.min(1, age + dt);
      const sway = 0.27 * Math.sin(age * 21) * Math.exp(-6.5 * age);
      doll.rotation.set(zDirection * sway, 0, -xDirection * sway);
      pad.emissiveIntensity = 0.72 * Math.max(0, 1 - age / 0.19);
    },
  };
}

function cargoDetails(b, s) {
  const w = s.x1 - s.x0, d = s.z1 - s.z0, h = s.y - s.base;
  const cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2, cy = s.base + h / 2;
  if (s.kind === 'container') {
    for (const side of [-1, 1]) {
      const z = cz + side * (d / 2 + 0.01), x = cx + side * (w / 2 + 0.01);
      for (let rib = s.x0 + 0.18; rib < s.x1 - 0.10; rib += 0.22)
        b.put('box', rib, cy, z, 0.064, h - 0.18, 0.042, 0xb56447);
      for (const y of [s.base + 0.058, s.y - 0.058])
        b.put('box', cx, y, z, w, 0.115, 0.065, 0x854d3d);
      for (const dz of [-0.8, -0.28, 0.28, 0.8]) {
        b.put('rod', x, cy, cz + dz, 0.028, h - 0.12, 0.028, 0xc1b294);
        b.put('box', x, cy - 0.18, cz + dz + 0.07, 0.05, 0.036, 0.19, 0x686e63);
      }
    }
  } else {
    for (const z of [s.z0 - 0.01, s.z1 + 0.01]) {
      for (const x of [s.x0 + 0.08, s.x1 - 0.08]) b.put('box', x, cy, z, 0.12, h, 0.048, 0x98734d);
      b.beam([s.x0 + 0.09, s.base + 0.10, z], [s.x1 - 0.09, s.y - 0.10, z], 0.049, 0xc39d68);
    }
  }
}

function moorings(b, surfaces) {
  for (const s of surfaces) {
    if (s.kind === 'container' || s.kind === 'crate') cargoDetails(b, s);
    if (s.kind !== 'jetty' && s.kind !== 'pier') continue;
    for (const x of [s.x0 + 0.18, s.x1 - 0.18]) for (const z of [s.z0 + 0.20, s.z1 - 0.20]) {
      const base = WATER - 0.35, height = s.base - base;
      b.put('wood',x,base + height / 2,z,0.14,height,0.14,0x675d50);
      b.put('disc',x,WATER + 0.23,z,0.15,0.095,0.15,0x465853);
    }
  }
  for (const [x,z] of [[-6.6,4.20],[-3.2,4.20],[3.2,4.20],[-0.85,6.57],[1.05,6.57],[6.48,2.99],[8.99,2.99]]) {
    const y = x > 5 ? GROUND + 0.05 : GROUND - 0.40;
    b.put('tire',x,y,z + 0.057,0.34,0.34,0.34,0x3d4b4b,0.05,0.10);
    b.beam([x-0.08,y+0.19,z+0.076],[x-0.14,y+0.39,z-0.04],0.020,0x998775);
  }
  // Waterline and fenders on the front of the concrete quay.
  for (const [left,right] of [[surfaces[0].x0,-1.4],[1.65,4.20]]) {
    b.put('box',(left+right)/2,GROUND-0.16,4.16,right-left,0.12,0.05,0xc9b583);
    for (let x = left+0.20; x < right; x += 0.69) b.put('box',x,GROUND-0.16,4.19,0.19,0.12,0.02,0x555e58);
  }
}

function harbourCrane(b) {
  // The crane stands beyond the quay. Its hook hangs over the water channel.
  const x = 5.95, z = -4.95, yellow = 0xc59c4f, dark = 0x5e726c;
  b.put('box',x,WATER+0.43,z,1.92,1.25,1.62,0x738783);
  for (const side of [-1,1]) {
    const xx = x + side * 0.51;
    for (const dz of [-0.39,0.39]) b.put('box',xx,0.84,z+dz,0.14,3.02,0.14,yellow);
    for (let level=0; level<3; level++) {
      const y = -0.4 + level * 0.90;
      b.beam([xx,y,z-0.39],[xx,y+0.9,z+0.39],0.047,yellow);
      b.beam([x-0.51,y,z+side*0.39],[x+0.51,y+0.9,z+side*0.39],0.053,yellow);
    }
  }
  b.put('box',x,2.42,z,1.75,0.22,1.52,dark);
  b.put('box',x-0.35,2.80,z,0.90,0.83,1.0,0xc6a368);
  b.put('box',x-0.35,2.88,z+0.511,0.69,0.38,0.03,0x47676d);
  const left = x-1.40, right = x+3.1, base=3.18;
  for (const dz of [-0.22,0.22]) {
    b.beam([left,base,z+dz],[right,base,z+dz],0.071,yellow);
    b.beam([left,base+0.47,z+dz],[right,base+0.47,z+dz],0.064,yellow);
    for (let i=0;i<8;i++) {
      const xa=left+(right-left)*i/8, xb=left+(right-left)*(i+1)/8;
      b.beam([xa,base+(i%2)*0.47,z+dz],[xb,base+((i+1)%2)*0.47,z+dz],0.041,yellow);
    }
  }
  b.put('box',left+0.38,base-0.16,z,0.85,0.48,0.72,dark);
  b.beam([right-0.18,base,z],[right-0.18,1.18,z],0.019,0x485c5b);
  b.put('tire',right-0.18,1.09,z,0.13,0.17,0.13,yellow);
}

function bargeFenders(b) {
  const d = RING_DECK, width = d.x1-d.x0;
  for (const {step, high} of CARGO_ROUTES) {
    for (const tier of [step,high]) {
      const mid = (tier.x0+tier.x1)/2, height = tier.y-tier.base;
      for (const z of [tier.z0-0.006,tier.z1+0.006]) {
        b.put('box',mid,tier.y-0.095,z,tier.x1-tier.x0,0.085,0.028,0xd2bd93);
        for (let x=tier.x0+0.13; x<tier.x1-0.075; x+=0.45) {
          b.put('box',x,tier.base+height*0.48,z,0.057,height-0.22,0.032,tier===high ? 0x946b50 : 0x55787c);
        }
      }
    }
  }
  for (const side of [-1,1]) {
    const z = side < 0 ? d.z0 : d.z1;
    b.put('box',RING_X,d.y-0.24,z,width,0.10,0.053,0xd7bd85);
    b.put('box',RING_X,WATER+0.37,z,width,0.13,0.07,0x996653);
    for (const x of [d.x0+0.62,RING_X-1.48,RING_X+1.48,d.x1-0.62]) {
      b.put('tire',x,d.y-0.57,z+side*0.07,0.30,0.30,0.30,0x394b4b);
      b.beam([x,d.y-0.35,z+side*0.08],[x-0.09,d.y-0.12,z],0.024,0x9a9078);
    }
  }
}

function warehouses(b) {
  const random = seededRandom(42);
  for (let i=0;i<20;i++) {
    const x=-27+i*2.9, z=-17-random()*6, h=1.8+random()*3.4;
    b.put('box',x,WATER+h/2,z,2.5+random()*1.4,h,3.8, i%3 ? 0x788d8d : 0x9a9984);
    if (i%3===0) b.put('rod',x+0.65,WATER+h+0.85,z,0.18,1.7,0.18,0x7b8986);
  }
}

export function addEnvironment(scene, playerCenter, inRing, practice = false) {
  const surfaces = inRing ? BOUT_SURFACES : practice ? PRACTICE_SURFACES : DOCK_SURFACES;
  const water = addTerrain(scene, surfaces);
  const b = new Batch(scene, playerCenter);
  if (inRing) {
    bargeFenders(b);
  } else {
    moorings(b, surfaces);
    harbourCrane(b);
    warehouses(b);
  }
  b.finish();
  return { surfaces, water };
}
