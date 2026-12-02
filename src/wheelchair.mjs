import { Body, Box, PointToPointConstraint, Quaternion, Sphere, Vec3 } from 'cannon-es';
import { BOUT_SURFACES, RING_DECK, RING_X, RING_Z, floorAt } from './world.mjs';
import { CHAIR_GROUP, FLOOR_GROUP, FIGHTER_GROUPS, LIMBS } from './ring-physics.mjs';

const UP = new Vec3(0, 1, 0);
export const CHAIR_HEIGHT = 0.39;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const wheelPoints = [-0.36, 0.36].flatMap((x) => [-0.3, 0.36].map((z) => new Vec3(x, -0.28, z)));
const wheelPosition = new Vec3();

function placeRider(fighter, corePosition, yaw, seated, velocity) {
  const rotation = new Quaternion().setFromAxisAngle(UP, yaw);
  const soles = corePosition.vsub(new Vec3(...LIMBS[0].center));
  for (const part of LIMBS) {
    const body = fighter.parts[part.id];
    body.quaternion.copy(rotation);
    if (part.joint && seated) {
      const angle = part.id.endsWith('Leg') ? -1.36 : part.id.endsWith('Arm') ? -0.62 : 0;
      rotation.mult(new Quaternion().setFromEuler(angle, 0, 0), body.quaternion);
      const anchor = rotation.vmult(new Vec3(...part.joint));
      const link = new Vec3(...part.center).vsub(new Vec3(...part.joint));
      body.quaternion.vmult(link, body.position);
      body.position.vadd(anchor, body.position);
    } else rotation.vmult(new Vec3(...part.center), body.position);
    body.position.vadd(soles, body.position);
    body.previousPosition.copy(body.position);
    body.previousQuaternion.copy(body.quaternion);
    body.velocity.copy(velocity);
    body.angularVelocity.setZero();
    body.force.setZero();
    body.torque.setZero();
    if (seated) body.collisionFilterMask &= ~FLOOR_GROUP;
    else body.collisionFilterMask |= FLOOR_GROUP;
    body.aabbNeedsUpdate = true;
    body.wakeUp();
  }
  fighter.seated = seated;
  fighter.heading = yaw;
  fighter.attack = null;
  fighter.dash = 0;
  fighter.attackHand = 'rightArm';
  fighter.readPose();
}

export class Wheelchair {
  constructor(world, home = { x: RING_X - 4.55, z: RING_Z + 0.55 }) {
    this.world = world;
    this.home = home;
    this.rider = null;
    this.joint = null;
    this.body = new Body({
      mass: 7.6,
      linearDamping: 0.09,
      angularDamping: 0.36,
      collisionFilterGroup: CHAIR_GROUP,
      collisionFilterMask: FLOOR_GROUP | FIGHTER_GROUPS,
    });
    this.body.angularFactor.set(0, 1, 0);
    this.body.addShape(new Box(new Vec3(0.43, 0.14, 0.49)), new Vec3(0, -0.05, 0.015));
    this.body.addShape(new Box(new Vec3(0.34, 0.22, 0.055)), new Vec3(0, 0.39, -0.33));
    for (const point of wheelPoints) this.body.addShape(new Sphere(0.11), point);
    world.addBody(this.body);
    this.park();
  }
  park() {
    const b = this.body;
    const { x, z } = this.home;
    b.position.set(x, floorAt(x, z, BOUT_SURFACES) + CHAIR_HEIGHT + 0.015, z);
    b.quaternion.setFromAxisAngle(UP, Math.atan2(RING_X - x, RING_Z - z));
    b.previousPosition.copy(b.position);
    b.previousQuaternion.copy(b.quaternion);
    b.velocity.setZero();
    b.angularVelocity.setZero();
    b.force.setZero();
    b.torque.setZero();
    b.aabbNeedsUpdate = true;
    this.grounded = true;
    this.charge = this.speed = this.roll = 0;
    this.ramming = false;
    this.touching = new Set();
  }
  get heading() {
    const q = this.body.quaternion;
    return 2 * Math.atan2(q.y, q.w);
  }
  canMount(f) {
    const p = this.body.position;
    return (
      !this.rider &&
      !f.locked &&
      f.upright > 0.52 &&
      this.grounded &&
      f.grounded &&
      Math.abs(f.player.y - (p.y - CHAIR_HEIGHT)) < 0.45 &&
      Math.hypot(f.player.x - p.x, f.player.z - p.z) < 1.65
    );
  }
  exitPoint(opponents) {
    if (!this.grounded) return null;
    const others = Array.isArray(opponents) ? opponents : [opponents];
    const b = this.body;
    for (const [x, z] of [
      [-1.2, 0],
      [1.2, 0],
      [0, -1.35],
      [0, 1.45],
    ]) {
      const p = b.pointToWorldFrame(new Vec3(x, 0, z)),
        y = floorAt(p.x, p.z, BOUT_SURFACES);
      if (
        !Number.isFinite(y) ||
        Math.abs(y - (b.position.y - CHAIR_HEIGHT)) > 0.22 ||
        others.some(other => !other.out && Math.hypot(other.player.x - p.x, other.player.z - p.z) < 0.85)
      )
        continue;
      if (
        [
          [0.28, 0],
          [-0.28, 0],
          [0, 0.28],
          [0, -0.28],
        ].some(([dx, dz]) => floorAt(p.x + dx, p.z + dz, BOUT_SURFACES) !== y)
      )
        continue;
      p.y = y + LIMBS[0].center[1] + 0.02;
      return p;
    }
    return null;
  }
  toggle(f, other) {
    if (this.rider === f) {
      const p = this.exitPoint(other);
      if (!p) return false;
      this.world.removeConstraint(this.joint);
      this.joint = null;
      this.rider = null;
      this.body.collisionFilterMask |= f.group;
      const v = this.body.velocity.scale(0.35);
      if (v.length() > 2.7) v.scale(2.7 / v.length(), v);
      placeRider(f, p, this.heading, false, v);
      this.charge = 0;
      this.ramming = false;
      return true;
    }
    if (!this.canMount(f)) return false;
    const seat = new Vec3(0, 0.25, -0.055),
      hip = new Vec3(0, -0.21, 0);
    const p = this.body.pointToWorldFrame(seat);
    p.y -= hip.y;
    placeRider(f, p, this.heading, true, this.body.velocity);
    this.body.collisionFilterMask &= ~f.group;
    this.joint = new PointToPointConstraint(this.body, seat, f.core, hip, 3400);
    this.joint.collideConnected = false;
    this.world.addConstraint(this.joint);
    this.rider = f;
    this.touching.clear();
    return true;
  }
  drive(intent, dt) {
    const b = this.body,
      f = this.rider,
      yaw = this.heading;
    const nx = Math.sin(yaw),
      nz = Math.cos(yaw);
    this.speed = b.velocity.x * nx + b.velocity.z * nz;
    this.roll += (this.speed * dt) / 0.38;
    if (!f) {
      this.charge = 0;
      this.ramming = false;
      if (this.grounded) {
        b.force.x -= b.velocity.x * 22;
        b.force.z -= b.velocity.z * 22;
      }
      if (b.position.y < RING_DECK.base - 2) this.park();
      return;
    }
    f.heading = yaw;
    const held = !!intent.dashHeld,
      amount = Math.min(1, Math.hypot(intent.x, intent.z));
    this.charge = held ? Math.min(1, this.charge + dt / 0.72) : 0;
    const maxTurn = held ? 2.65 : 6.3;
    const wanted = amount > 0.08 ? Math.atan2(intent.x, intent.z) : yaw;
    b.angularVelocity.y = clamp(
      Math.atan2(Math.sin(wanted - yaw), Math.cos(wanted - yaw)) * 7,
      -maxTurn,
      maxTurn,
    );
    this.ramming = held && this.charge > 0.3 && this.speed > 3.4 && this.grounded;
    if (!this.grounded) return;
    const speed = (held ? 4.2 + 6.6 * this.charge : 4.2 * amount) * f.speedScale;
    const dx = nx * speed - b.velocity.x,
      dz = nz * speed - b.velocity.z;
    const gain = Math.min(110, (held ? 460 : 325) / Math.max(0.01, Math.hypot(dx, dz)));
    b.force.x += dx * gain;
    b.force.z += dz * gain;
  }
  contacts(deck, opponents) {
    this.grounded = false;
    const hits = [], touches = new Set();
    const b = this.body,
      nx = Math.sin(this.heading),
      nz = Math.cos(this.heading);
    for (const c of this.world.contacts) {
      if (c.bi !== b && c.bj !== b) continue;
      const chairFirst = c.bi === b,
        other = chairFirst ? c.bj : c.bi;
      if (other === deck && (chairFirst ? -c.ni.y : c.ni.y) > 0.52) this.grounded = true;
      if (!this.rider || other === deck) continue;
      const opponent = opponents.find(f => f.group === other.collisionFilterGroup);
      if (!opponent) continue;
      touches.add(opponent);
      if (!this.ramming || this.touching.has(opponent)) continue;
      const point = other.position.vadd(chairFirst ? c.rj : c.ri);
      const forward = nx * (point.x - b.position.x) + nz * (point.z - b.position.z);
      if (forward > 0.12) {
        const part = LIMBS.find((part) => opponent.parts[part.id] === other);
        this.touching.add(opponent);
        hits.push({ target: opponent, body: other, point, part: part.id });
      }
    }
    // The solver can separate a rolling wheel from the deck by millimetres for
    // one step. Keep the motor engaged only while a wheel is still supported.
    if (!this.grounded && Math.abs(b.velocity.y) < 0.85) {
      this.grounded = wheelPoints.some((wheel) => {
        b.pointToWorldFrame(wheel, wheelPosition);
        const floor = floorAt(wheelPosition.x, wheelPosition.z, BOUT_SURFACES);
        return Math.abs(wheelPosition.y - 0.11 - floor) < 0.028;
      });
    }
    this.touching = touches;
    return hits;
  }
}
