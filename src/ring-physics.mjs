import { Body, Box, ConeTwistConstraint, ConvexPolyhedron, Quaternion, Sphere, Vec3, World } from 'cannon-es';
import { BOUT_SURFACES, RING_DECK, RING_X, RING_Z, RING_PAD, SPARRING_PADS, floorAt, topAt } from './world.mjs';
import { SIP_SECONDS, BOOST_SECONDS, BOOST_SPEED, BOOST_FORCE, BOOST_ATTACK_RATE, BOOST_HIT_TAKEN, TAP_SECONDS } from './energy.mjs';
import { JET_AIR_SPEED } from './jetpack.mjs';
import { SLOT_COMMANDS, WeaponInventory, isWeapon } from './inventory.mjs';
import { ATTACKS, BOLT_IMPACT_GAIN, CHANT_MOVE_SCALE, CHANT_SECONDS, FIREBALL, advanceAttack, bajijiaSwing, shovelCharge, usesAttackHold } from './match-rules.mjs';
import { YS_MODIFIERS } from './character-stats.mjs';
import { BajijiaFlex } from './bajijia.mjs';

export const STEP = 1 / 90;
// Measured with the articulated fighter pushing against the 1.68 m cargo wall.
const JUMP_SPEED = 9.7, JUMP_FORWARD_SPEED = 2.8;
const GROUND_GRACE = 0.08, JUMP_BUFFER = 0.12;
const RUN_SPEED = 4.65;
export const FLOOR_GROUP = 1,
  PLAYER_GROUP = 2,
  BOT_GROUP = 4,
  THROWN_GROUP = BOT_GROUP << SPARRING_PADS.length,
  CHAIR_GROUP = THROWN_GROUP << 1;
// Each puppet has its own bit so its limbs can collide with other puppets but not each other.
export const FIGHTER_GROUPS = SPARRING_PADS.reduce((mask, _, i) => mask | (BOT_GROUP << i), PLAYER_GROUP);
export const HEAVY_COOLDOWN = 3, HEAVY_MISS_RECOVERY = 0.65;
export const STRIKES = {
  fist: { time: 0.35, from: 0.3, to: 0.72, damage: ATTACKS.fist.damage, push: 32, lift: 5, stagger: 0.2, feedback: 0.35 },
  heavy: { time: 0.88, from: 0.46, to: 0.67, damage: 45, push: 55, lift: 14, stagger: 0.57, feedback: 0.82 },
  branch: { time: 0.59, from: 0.32, to: 0.77, damage: ATTACKS.branch.damage, push: 51, lift: 12, stagger: 0.52, feedback: 0.7, shaftRadius: 0.11, tipRadius: 0.13 },
  bajijia: { time: ATTACKS.bajijia.duration, from: ATTACKS.bajijia.from, to: ATTACKS.bajijia.to,
    damage: ATTACKS.bajijia.damage, push: 44, lift: 9, stagger: 0.37, feedback: 0.56, shaftRadius: 0.14, tipRadius: 0.16 },
  stone: { time: 0.53, from: 0.51, to: 0.51, projectile: true, damage: ATTACKS.stone.damage, push: 26, lift: 5, stagger: 0.34, feedback: 0.5 },
  shovel: { time: 0.75, from: 0.38, to: 0.73, damage: ATTACKS.shovel.damage, push: 56, lift: 27, stagger: 0.57, feedback: 0.78, shaftRadius: 0.11, tipRadius: 0.23 },
  crossbow: { time: ATTACKS.crossbow.duration, from: ATTACKS.crossbow.release },
  bolt: { projectile: true, damage: ATTACKS.crossbow.damage, push: 25 * BOLT_IMPACT_GAIN, lift: 6 * BOLT_IMPACT_GAIN, stagger: 0.29, feedback: 0.48 },
  spellbook: { time: ATTACKS.spellbook.duration, from: ATTACKS.spellbook.release },
  fireball: { projectile: true, damage: ATTACKS.spellbook.damage, push: FIREBALL.impulse, lift: 38, stagger: 0.7, feedback: 1 },
  ram: { damage: 52, push: 68, lift: 16, stagger: 0.78, feedback: 1 },
};

// Centres and joint anchors are measured from the soles of the photo doll in metres.
// The same bind points drive the rendered skin, held objects, and contact shapes.
export const LIMBS = [
  { id: 'trunk', center: [0, 0.88, 0], mass: 6.2, radius: 0.35 },
  { id: 'head', center: [0, 1.64, 0], joint: [0, 1.37, 0], mass: 1.15, radius: 0.3, cone: 0.72 },
  ...[-1, 1].map((side) => ({
    id: side < 0 ? 'rightArm' : 'leftArm',
    side,
    center: [side * 0.32, 1.065, 0.012],
    joint: [side * 0.215, 1.31, 0],
    mass: 0.5,
    radius: 0.19,
    cone: 2.25,
  })),
  ...[-1, 1].map((side) => ({
    id: side < 0 ? 'rightLeg' : 'leftLeg',
    side,
    center: [side * 0.165, 0.39, 0],
    joint: [side * 0.125, 0.72, 0],
    mass: 0.86,
    radius: 0.22,
    cone: 1.55,
  })),
];
const UP = new Vec3(0, 1, 0);
const forwardAxis = new Vec3(0, 0, 1);
const desired = new Quaternion(),
  local = new Quaternion(),
  inv = new Quaternion(),
  error = new Quaternion();
const offset = new Vec3(),
  velocity = new Vec3(),
  driveForce = new Vec3();
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const smooth = (a, b, t) => {
  const n = clamp((t - a) / (b - a), 0, 1);
  return n * n * (3 - 2 * n);
};

export function makeRingWorld(surfaces = BOUT_SURFACES) {
  const world = new World({ gravity: new Vec3(0, -18, 0) });
  world.solver.iterations = 16;
  // Cannon caps each friction equation in impulse units at this fixed step.
  world.frictionGravity = world.gravity.scale(STEP);
  world.defaultContactMaterial.friction = 0.52;
  world.defaultContactMaterial.restitution = 0.035;
  const main = surfaces[0];
  const deck = new Body({
    mass: 0,
    position: new Vec3((main.x0 + main.x1) / 2, (main.y + main.base) / 2, (main.z0 + main.z1) / 2),
    collisionFilterGroup: FLOOR_GROUP,
  });
  for (const s of surfaces) {
    const x = (s.x0 + s.x1) / 2, z = (s.z0 + s.z1) / 2;
    const center = new Vec3(x, (topAt(s, x, z) + s.base) / 2, z);
    let shape;
    if (s.slopeX || s.slopeZ) {
      // A solid wedge aligns the wheels with the visible bridge/ramp, including its low lip.
      const corners = [[s.x0,s.z0], [s.x1,s.z0], [s.x1,s.z1], [s.x0,s.z1]];
      const bottom = Math.min(s.base, ...corners.map(([x,z]) => topAt(s,x,z) - 0.015));
      const vertices = [false, true].flatMap(top => corners.map(([x,z]) =>
        new Vec3(x - center.x, (top ? topAt(s,x,z) : bottom) - center.y, z - center.z)));
      shape = new ConvexPolyhedron({ vertices, faces: [[0,1,2,3], [4,7,6,5], [0,4,5,1], [1,5,6,2], [2,6,7,3], [3,7,4,0]] });
    } else {
      shape = new Box(new Vec3((s.x1 - s.x0) / 2, (s.y - s.base) / 2, (s.z1 - s.z0) / 2));
    }
    deck.addShape(shape, center.vsub(deck.position));
  }
  world.addBody(deck);
  return { world, deck };
}

// A damped angular spring tracks a pose. Weakening the springs releases the joints
// to the constraint solver while gravity, friction and impacts still act on them.
function poseMuscle(body, target, stiffness, damping) {
  body.quaternion.conjugate(inv);
  target.mult(inv, error);
  const k = (error.w < 0 ? -2 : 2) * stiffness;
  const w = body.angularVelocity,
    t = body.torque;
  t.x += k * error.x - damping * w.x;
  t.y += k * error.y - damping * w.y;
  t.z += k * error.z - damping * w.z;
}

export class Puppet {
  constructor(world, side, slot = 0, capacity = 1, { moveSpeed = 1, power = 1 } = {}) {
    const pad = side < 0 ? { x: -RING_PAD.x, z: -RING_PAD.z } : SPARRING_PADS[slot];
    this.baseSpeed = moveSpeed * YS_MODIFIERS.moveSpeed;
    this.basePower = power * YS_MODIFIERS.power;
    this.group = side < 0 ? PLAYER_GROUP : BOT_GROUP << slot;
    this.heading = Math.atan2(-pad.x, -pad.z);
    this.parts = {};
    this.joints = [];
    this.out = false;
    this.heavyCooldown = this.heavyRecovery = 0;
    this.stagger = this.dash = this.cooldown = this.phase = 0;
    this.grounded = true;
    this.inventory = new WeaponInventory(capacity);
    this.bolts = [];
    this.incomingVelocity = new Vec3();
    this.disarmCooldown = 0;
    this.attack = null;
    this.seated = false;
    this.hasDrink = this.drinking = false;
    this.sipTime = this.boostLeft = this.jumpLock = 0;
    this.groundGrace = this.jumpBuffer = 0;
    this.nextLeft = false;
    this.attackHand = 'rightArm';
    this.player = { x: 0, y: RING_DECK.y, z: RING_Z };
    this.lastHand = new Vec3();
    this.lastTip = new Vec3();
    this.hand = new Vec3();
    this.tip = new Vec3();
    this.shaft = new Vec3();
    const start = new Vec3(RING_X + pad.x, RING_DECK.y + 0.015, RING_Z + pad.z);
    const facing = new Quaternion().setFromAxisAngle(UP, this.heading);
    for (const part of LIMBS) {
      const body = new Body({
        mass: part.mass,
        angularDamping: 0.17,
        linearDamping: 0.035,
        collisionFilterGroup: this.group,
        collisionFilterMask: FLOOR_GROUP | (FIGHTER_GROUPS & ~this.group) | THROWN_GROUP | CHAIR_GROUP,
      });
      body.quaternion.copy(facing);
      facing.vmult(new Vec3(...part.center), body.position);
      body.position.vadd(start, body.position);
      body.previousPosition.copy(body.position);
      body.previousQuaternion.copy(body.quaternion);
      if (part.id === 'trunk') {
        body.addShape(new Box(new Vec3(0.245, 0.37, 0.18)), new Vec3(0, 0.1, 0));
        body.addShape(new Sphere(0.25), new Vec3(0, -0.63, 0));
        this.core = body;
      } else if (part.id === 'head') body.addShape(new Sphere(part.radius));
      else {
        const leg = part.id.endsWith('Leg'),
          radius = leg ? 0.105 : 0.1,
          half = leg ? 0.24 : 0.15;
        body.addShape(new Box(new Vec3(radius, half, radius)));
        body.addShape(new Sphere(radius), new Vec3(0, -half, 0.025));
      }
      world.addBody(body);
      this.parts[part.id] = body;
      if (!part.joint) continue;
      const anchor = new Vec3(...part.joint);
      const axis = new Vec3(0, part.id === 'head' ? 1 : -1, 0);
      const joint = new ConeTwistConstraint(this.core, body, {
        pivotA: anchor.vsub(new Vec3(...LIMBS[0].center)),
        pivotB: anchor.vsub(new Vec3(...part.center)),
        axisA: axis,
        axisB: axis,
        angle: part.cone,
        twistAngle: 0.78,
        maxForce: 1600,
        collideConnected: false,
      });
      world.addConstraint(joint);
      this.joints.push(joint);
    }
    this.readPose();
  }

  readPose(dt = 0) {
    const p = this.core.position;
    this.player.x = p.x;
    this.player.y = p.y - LIMBS[0].center[1];
    this.player.z = p.z;
    this.core.quaternion.vmult(UP, offset);
    this.upright = offset.y;
    const left = this.attackHand === 'leftArm';
    const arm = this.parts[this.attackHand];
    arm.pointToWorldFrame(offset.set(left ? 0.068 : -0.068, -0.22, 0.04), this.hand);
    const attack = this.attack;
    const t = attack ? attack.age / STRIKES[attack.kind].time : 0;
    const kind = attack?.kind ?? this.weapon, shovel = kind === 'shovel';
    const sweep = kind === 'bajijia' ? bajijiaSwing(t) :
      attack?.kind === 'branch' ? -0.92 * smooth(0, 0.29, t) + 2.0 * smooth(0.29, 0.76, t) : -0.22;
    const draw = shovelCharge(attack?.heldSeconds) * (1 - smooth(0.30, 0.55, t));
    const rise = shovel ? 0.24 - 0.60 * smooth(0, 0.36, t) - 0.14 * draw + 1.06 * smooth(0.37, 0.68, t) : 0.18;
    this.core.quaternion.vmult(offset.set(Math.sin(sweep), rise, Math.cos(sweep)), this.shaft);
    this.shaft.normalize();
    if (kind === 'bajijia') {
      this.bajijiaFlex ??= new BajijiaFlex();
      local.setFromVectors(forwardAxis, this.shaft);
      this.bajijiaFlex.step(dt, this.hand, local);
      this.tip.copy(this.bajijiaFlex.tip);
    } else {
      if (this.bajijiaFlex) this.bajijiaFlex.ready = false;
      this.shaft.scale(shovel ? 1.38 : 1.08, this.tip);
      this.hand.vadd(this.tip, this.tip);
    }
  }

  get attackPower() {
    return this.basePower * (this.boostLeft > 0 ? BOOST_FORCE : 1);
  }
  get speedScale() {
    return this.baseSpeed * (this.boostLeft > 0 ? BOOST_SPEED : 1);
  }
  get hitTakenScale() {
    return YS_MODIFIERS.hitTaken * (this.boostLeft > 0 ? BOOST_HIT_TAKEN : 1);
  }
  // Convert between the attack clock and real time, including boosts that expire mid-action.
  attackTimeIn(seconds) {
    return seconds + Math.min(seconds, this.boostLeft) * (BOOST_ATTACK_RATE - 1);
  }
  secondsForAttack(baseSeconds) {
    const boostedSeconds = Math.min(this.boostLeft, baseSeconds / BOOST_ATTACK_RATE);
    return baseSeconds - boostedSeconds * (BOOST_ATTACK_RATE - 1);
  }
  get weapon() { return this.inventory.weapon; }
  get hasBranch() { return this.inventory.slots.includes('branch'); }
  get stones() { return this.inventory.slots.filter(kind => kind === 'stone').length; }
  get locked() {
    return !!this.attack || this.heavyRecovery > 0 || this.stagger > 0.08 || this.upright < 0.52;
  }
  get chanting() { return this.attack?.kind === 'spellbook' && !this.attack.released; }
  get hasChantSupport() {
    return this.grounded || (!this.seated && this.groundGrace > 0 &&
      Math.abs(this.player.y - floorAt(this.player.x, this.player.z, BOUT_SURFACES)) < 0.13);
  }
  get canHeavy() {
    if (this.out || this.locked || this.seated || this.heavyCooldown > 0 || this.dash > 0 ||
        this.jumpLock > 0 || Math.abs(this.core.velocity.y) >= 1.2) return false;
    const p = this.player;
    return this.grounded || (this.groundGrace > 0 && Math.abs(p.y - floorAt(p.x, p.z, BOUT_SURFACES)) < 0.1);
  }
  finishAttack() {
    if (this.attack?.kind === 'heavy' && !this.attack.hit) this.heavyRecovery = this.secondsForAttack(HEAVY_MISS_RECOVERY);
    this.attack = null;
    this.attackHand = 'rightArm';
  }
  stopDrinking() {
    this.drinking = false;
    this.sipTime = 0;
  }
  drinkStep(held, dt) {
    this.boostLeft = Math.max(0, this.boostLeft - dt);
    if (!this.drinking) return;
    if (!held) {
      this.stopDrinking();
      return;
    }
    this.sipTime += dt;
    if (this.sipTime + 1e-8 >= SIP_SECONDS) {
      this.stopDrinking();
      this.hasDrink = false;
      this.boostLeft = BOOST_SECONDS;
    }
  }
  command(action, input) {
    if (this.attack?.charging) {
      if (action === 'attackUp') this.attack.charging = false;
      else if (action === 'cancelHold') this.finishAttack();
      return;
    }
    if (this.chanting && (action === 'cancelHold' || action === 'attackUp')) {
      this.finishAttack();
      return;
    }
    if (action === 'cancelHold') {
      this.stopDrinking();
      return;
    }
    if (action === 'attackUp') {
      const tap = this.drinking && this.sipTime < TAP_SECONDS;
      this.stopDrinking();
      if (!tap) return;
      action = 'tap';
    }
    if (this.locked || this.out) return;
    if (action === 'attack' && this.hasDrink && !usesAttackHold(this.weapon)) {
      this.drinking = true;
      this.attackHand = 'rightArm';
      return;
    }
    if (action === 'jump' && !this.seated && this.jumpLock === 0) {
      if (!this.grounded && this.groundGrace === 0) {
        this.jumpBuffer = JUMP_BUFFER;
        return;
      }
      const takeoff = new Vec3(input.x, 0, input.z);
      const strength = Math.min(1, takeoff.length());
      takeoff.normalize();
      const forward = Math.max(0, this.core.velocity.dot(takeoff));
      takeoff.scale(Math.max(0, JUMP_FORWARD_SPEED * strength - forward), takeoff);
      takeoff.y = Math.max(0, JUMP_SPEED - this.core.velocity.y);
      // Give every joint the same change in velocity, including a push-off from rest.
      for (const body of Object.values(this.parts)) {
        takeoff.scale(body.mass, offset);
        body.applyImpulse(offset);
      }
      this.grounded = false;
      this.jumpBuffer = this.groundGrace = 0;
      this.jumpLock = 0.22;
    } else if (action === 'dash' && this.cooldown === 0 && this.grounded && !this.seated) {
      this.dash = 0.18;
      this.cooldown = 0.63;
      this.core.applyImpulse(new Vec3(26 * Math.sin(this.heading), 0, 26 * Math.cos(this.heading)));
    } else if (action === 'fist' || isWeapon(action) || SLOT_COMMANDS.includes(action)) {
      this.inventory.select(action);
      this.attackHand = 'rightArm';
    } else if (action === 'attack' || action === 'heavy' || action === 'tap') {
      const kind = action === 'heavy' ? 'heavy' : this.weapon;
      if (kind === 'spellbook') {
        if (!input.attackHeld || !this.hasChantSupport) return;
        this.dash = this.jumpBuffer = 0;
        for (const body of Object.values(this.parts)) { body.velocity.x = 0; body.velocity.z = 0; }
      }
      if (kind === 'heavy') {
        if (!this.canHeavy) return;
        this.heavyCooldown = this.secondsForAttack(HEAVY_COOLDOWN);
        this.dash = this.jumpBuffer = 0;
      }
      this.stopDrinking();
      if (!this.seated && (Number.isFinite(input.facing) || input.x || input.z))
        this.heading = input.facing ?? Math.atan2(input.x, input.z);
      this.attackHand = kind === 'fist' && this.nextLeft ? 'leftArm' : 'rightArm';
      if (kind === 'fist') this.nextLeft = !this.nextLeft;
      this.attack = {
        kind,
        age: 0,
        hit: false,
        released: false,
        lunged: false,
        airborne: !this.grounded,
        power: this.attackPower,
      };
      if (kind === 'shovel' && action === 'attack')
        Object.assign(this.attack, { charging: true, heldSeconds: 0 });
      if (kind === 'spellbook') this.attack.chantSeconds = this.secondsForAttack(CHANT_SECONDS);
    }
  }

  drive(input, dt, jetpack) {
    if (this.attack?.charging && !input.attackHeld) this.attack.charging = false;
    if (this.chanting && (!input.attackHeld || !this.hasChantSupport)) this.finishAttack();
    this.disarmCooldown = Math.max(0, this.disarmCooldown - dt);
    this.heavyCooldown = Math.max(0, this.heavyCooldown - dt);
    this.heavyRecovery = Math.max(0, this.heavyRecovery - dt);
    this.stagger = Math.max(0, this.stagger - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.jumpLock = Math.max(0, this.jumpLock - dt);
    this.groundGrace = this.grounded && !this.seated && this.jumpLock === 0
      ? GROUND_GRACE
      : Math.max(0, this.groundGrace - dt);
    if (this.jumpBuffer > 0 && this.grounded) {
      this.jumpBuffer = 0;
      this.command('jump', input);
    }
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.dash = Math.max(0, this.dash - dt);
    const attack = this.attack;
    const canSteer = !attack || attack.kind === 'crossbow' || attack.kind === 'spellbook';
    const moving = Math.hypot(input.x, input.z);
    const braced = this.stagger <= 0.03;
    if (!this.seated && (canSteer || attack?.charging) && braced && (moving || input.facing !== undefined)) {
      const aim = input.facing ?? Math.atan2(input.x, input.z);
      this.heading += clamp(
        Math.atan2(Math.sin(aim - this.heading), Math.cos(aim - this.heading)),
        -13 * dt,
        13 * dt,
      );
    }
    const blocked = this.seated || this.chanting || attack?.charging || this.heavyRecovery > 0 || attack?.kind === 'heavy' ||
      this.stagger > 0.08 || this.upright < 0.52;
    const throttle = jetpack?.throttle(input.jumpHeld, this.grounded, dt, blocked) ?? 0;
    if (throttle > 0) {
      const lift = throttle * jetpack.lift(this.player.y, this.core.velocity.y, -this.core.world.gravity.y);
      // Accelerate the whole articulated doll without cancelling impulses or moving it through colliders.
      for (const body of Object.values(this.parts)) body.force.y += body.mass * lift;
      this.jumpBuffer = this.groundGrace = 0;
    }
    const t = attack ? advanceAttack(attack, STRIKES[attack.kind].time, dt, this.attackTimeIn(dt)) : 0;
    const windEnd = attack?.kind === 'heavy' ? 0.42 : attack?.kind === 'shovel' ? 0.36 : 0.29;
    const swing = smooth(windEnd - 0.04, windEnd + 0.23, t) * (1 - smooth(0.75, 1, t));
    const wind = smooth(0, windEnd - 0.09, t) * (1 - smooth(windEnd - 0.04, windEnd + 0.16, t));
    const fatigue = clamp(1 - this.stagger * 2.4, 0.06, 1);
    const speed = (throttle > 0 ? JET_AIR_SPEED : this.chanting ? RUN_SPEED * CHANT_MOVE_SCALE : this.heavyRecovery > 0 ? 1.05 : this.dash > 0 ? 7.5 :
      canSteer ? RUN_SPEED : 2.45) * this.speedScale;
    let ax = input.x / Math.max(1, moving),
      az = input.z / Math.max(1, moving);
    if (this.dash > 0) {
      ax = Math.sin(this.heading);
      az = Math.cos(this.heading);
    }
    const steering = !this.grounded && moving ? YS_MODIFIERS.airSteering : 1;
    const grip = (braced ? 1 : 0.08) * (this.grounded ? 1 : 0.32 + 0.65 * throttle) * steering;
    const v = this.core.velocity;
    driveForce.set(ax * speed - v.x, 0, az * speed - v.z);
    // At walking speed the motor still needs enough force to overcome deck friction.
    const gain = Math.min(this.chanting ? 200 : 66, 230 / Math.max(0.01, driveForce.length())) * grip;
    driveForce.scale(gain, driveForce);
    if (!this.seated) this.core.applyForce(driveForce, offset.set(0, this.grounded ? -0.51 : 0, 0));
    if (!this.seated && attack && !attack.lunged && t >= windEnd && ATTACKS[attack.kind]?.release === undefined) {
      const push = attack.kind === 'heavy' ? 18 : attack.kind === 'shovel' ? 16 : attack.kind === 'branch' ? 14 : 10;
      this.core.applyImpulse(new Vec3(Math.sin(this.heading) * push, 0, Math.cos(this.heading) * push));
      attack.lunged = true;
    }
    this.phase += dt * Math.min(14, Math.hypot(v.x, v.z) * 3.2);
    const gait = Math.sin(this.phase) * Math.min(1, moving) * (1 - throttle) * (attack && attack.kind !== 'crossbow' ? 0.33 : 1);
    const pitch = this.heavyRecovery > 0 ? 0.28 : this.dash > 0 ? 0.2 : attack?.kind === 'heavy' ? -0.15 * wind + 0.35 * swing : (0.07 + 0.13 * throttle) * Math.min(1, moving);
    desired.setFromEuler(pitch, this.heading, 0, 'YXZ');
    poseMuscle(this.core, desired, 193 * fatigue, 20 * (0.26 + 0.74 * fatigue));
    for (const part of LIMBS.slice(1)) {
      let rx = 0,
        ry = 0,
        rz = 0;
      if (part.id.endsWith('Arm')) {
        rx = this.seated ? -0.62 : -0.22 + part.side * gait * 0.37;
        rz = part.side * throttle * 0.33;
        if (this.drinking && part.id === 'rightArm') {
          rx = -2.32;
          ry = 0.48;
          rz = 0.15;
        } else if ((attack?.kind ?? this.weapon) === 'crossbow') {
          const release = STRIKES.crossbow.from;
          const recoil = smooth(release, release + 0.04, t) * (1 - smooth(release + 0.04, 0.51, t));
          const reload = smooth(0.47, 0.65, t) * (1 - smooth(0.73, 0.94, t));
          rx = part.side < 0 ? -1.10 - 0.19 * recoil : -0.98 + 0.30 * reload;
          ry = -part.side * (0.31 + 0.14 * reload); rz = part.side * 0.10;
        } else if ((attack?.kind ?? this.weapon) === 'spellbook') {
          const release = STRIKES.spellbook.from;
          const gather = Math.min(1, t / release) * (1 - smooth(release, 1, t));
          const cast = smooth(release - 0.012, release + 0.032, t) * (1 - smooth(release + 0.052, 1, t));
          rx = part.id === 'rightArm' ? -1.05 - 0.38 * gather : -0.48 - 0.78 * gather - 1.12 * cast;
          ry = -part.side * (0.32 + 0.27 * gather);
          if (part.id === 'leftArm') rz = gather * 0.19 * Math.sin(t * Math.PI * 4);
        } else if ((attack?.kind ?? this.weapon) === 'bajijia' && part.id === 'rightArm') {
          rx -= 0.36 - 0.37 * wind + 1.06 * swing;
          ry = 0.78 * bajijiaSwing(t); rz = -0.15 - 0.28 * wind;
        } else if (attack?.kind === 'shovel') {
          rx -= (part.side < 0 ? 0.24 * wind + 2.08 * swing : 0.48 + 0.78 * swing);
          ry = part.side * (0.37 - 0.54 * swing);
        } else if (attack?.kind === 'heavy') {
          rx -= 0.42 * wind + 1.45 * swing;
          rz = part.side * 0.3 * wind;
        } else if (attack && part.id === this.attackHand) {
          rx += attack.kind === 'stone' ? -2.65 * wind - 1.58 * swing : 0.65 * wind - 1.65 * swing;
          ry = attack.kind === 'branch' ? -0.85 * wind + 1.23 * swing : -part.side * 0.18 * swing;
        } else if (attack) rx -= 0.52 * wind;
      } else if (part.id.endsWith('Leg')) {
        rx = this.seated ? -1.36 : -part.side * gait * 0.51 + (!this.grounded ? 0.24 * part.side : 0) + 0.22 * throttle;
      } else rx = this.drinking ? -0.17 : -pitch * 0.65;
      local.setFromEuler(rx, ry, rz, 'YXZ');
      this.core.quaternion.mult(local, desired);
      const stiffness = part.id.endsWith('Arm') ? 9 : 13;
      poseMuscle(
        this.parts[part.id],
        desired,
        stiffness * fatigue,
        (part.id === 'head' ? 0.77 : 0.53) * (0.28 + 0.72 * fatigue),
      );
    }
    this.lastHand.copy(this.hand);
    this.lastTip.copy(this.tip);
  }
}

// Return the first body touched by the swept glove, shaft or shoulder.
export function sweepParts(target, start, end, radius) {
  const dx = end.x - start.x,
    dy = end.y - start.y,
    dz = end.z - start.z,
    len = dx * dx + dy * dy + dz * dz;
  let best = null,
    earliest = Infinity;
  for (const part of LIMBS) {
    const body = target.parts[part.id],
      c = body.position;
    const ox = start.x - c.x,
      oy = start.y - c.y,
      oz = start.z - c.z,
      reach = radius + part.radius;
    const dot = ox * dx + oy * dy + oz * dz,
      outside = ox * ox + oy * oy + oz * oz - reach * reach;
    let fraction = 0;
    if (outside > 0) {
      const disc = dot * dot - len * outside;
      if (len < 1e-9 || disc < 0) continue;
      fraction = (-dot - Math.sqrt(disc)) / len;
      if (fraction < 0 || fraction > 1) continue;
    }
    if (fraction >= earliest) continue;
    earliest = fraction;
    const point = new Vec3(start.x + dx * fraction, start.y + dy * fraction, start.z + dz * fraction);
    best = { body, point, part: part.id, fraction };
  }
  return best;
}

export function strikeContact(attacker, defender) {
  const kind = attacker.attack.kind;
  const strike = STRIKES[kind];
  if (strike.shaftRadius)
    return (
      sweepParts(defender, attacker.hand, attacker.tip, strike.shaftRadius) ??
      sweepParts(defender, attacker.lastTip, attacker.tip, strike.tipRadius)
    );
  if (kind === 'heavy') {
    const chest = attacker.core.pointToWorldFrame(new Vec3(0, 0.21, 0.08));
    const shoulder = attacker.core.pointToWorldFrame(new Vec3(0, 0.25, 0.78));
    return sweepParts(defender, chest, shoulder, 0.27);
  }
  const glove = attacker.hand.vadd(
    new Vec3(0.15 * Math.sin(attacker.heading), 0, 0.15 * Math.cos(attacker.heading)),
  );
  return sweepParts(defender, attacker.lastHand, glove, 0.205);
}

export function impact(target, source, kind, contact, direction, airborne = false, power = source.attackPower, liftPower = power) {
  const profile = STRIKES[kind],
    dx = direction.x,
    dz = direction.z;
  const length = Math.hypot(dx, dz) || 1;
  let nx = dx / length,
    nz = dz / length;
  if (kind === 'branch') {
    const x = nx;
    nx = 0.91 * x + 0.415 * nz;
    nz = 0.91 * nz - 0.415 * x;
  }
  source.core.getVelocityAtWorldPoint(contact.point, velocity);
  const rush =
    profile.projectile
      ? clamp(length / 8, 0.65, 1.4)
      : 1 + clamp((velocity.x * nx + velocity.z * nz) * 0.043, -0.12, 0.3);
  const magnitude = profile.push * rush * power * (airborne && !profile.projectile ? 1.14 : 1);
  const kick = new Vec3(nx * magnitude, liftPower * profile.lift * (target.grounded ? 1 : 0.57), nz * magnitude);
  if (!profile.projectile) source.core.applyImpulse(kick.scale(-0.12));
  const taken = target.hitTakenScale;
  kick.scale(taken, kick);
  // Splitting the impulse transfers momentum to the trunk and twists the struck joint.
  const fraction = contact.body === target.core ? 1 : 0.81;
  contact.point.vsub(target.core.position, offset);
  offset.scale(0.72, offset);
  target.core.applyImpulse(kick.scale(fraction), offset);
  if (fraction < 1) {
    contact.point.vsub(contact.body.position, offset);
    contact.body.applyImpulse(kick.scale(1 - fraction), offset);
  }
  target.stagger = Math.max(target.stagger, profile.stagger * taken);
  target.dash = 0;
  target.attack = null;
  return kick.length();
}
