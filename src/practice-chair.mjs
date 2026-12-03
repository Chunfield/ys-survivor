import { Body, Cylinder } from 'cannon-es';
import { BOT_GROUP, CHAIR_GROUP, PLAYER_GROUP, makeRingWorld } from './ring-physics.mjs';
import { CHAIR_HEIGHT, Wheelchair } from './wheelchair.mjs';
import { GROUND, PRACTICE_SURFACES, START, TARGET, WATER } from './world.mjs';

// Practice fighters use walking capsules. Give them upright contact bodies so
// the same chair motor, wheels and front-impact check work on the practice dock.
export class PracticeWheelchair extends Wheelchair {
  constructor(mover, partners, dummy) {
    const { world, deck } = makeRingWorld(PRACTICE_SURFACES);
    super(world, { x: 1.8, z: 3.1, heading: Math.PI }, PRACTICE_SURFACES);
    this.deck = deck;
    this.mover = mover;
    this.partners = partners;
    this.dummy = dummy;
    this.targets = [];
    this.addTarget(PLAYER_GROUP, { x: TARGET.x, y: GROUND, z: TARGET.z }, TARGET.radius, TARGET.height);
  }
  addTarget(group, player, radius, height) {
    const trunk = new Body({ type: Body.KINEMATIC, shape: new Cylinder(radius, radius, height, 12),
      collisionFilterGroup: group, collisionFilterMask: CHAIR_GROUP });
    this.world.addBody(trunk);
    this.targets.push({ player, group, parts: { trunk }, height });
  }
  syncTargets() {
    const partners = this.partners?.active ?? [];
    while (this.targets.length > partners.length + 1) this.world.removeBody(this.targets.pop().parts.trunk);
    for (const [i, partner] of partners.entries()) {
      if (!this.targets[i + 1]) this.addTarget(BOT_GROUP << i, partner.player, 0.34, partner.visual.height);
      this.targets[i + 1].player = partner.player;
      this.targets[i + 1].partner = partner;
    }
    for (const { player, height, parts } of this.targets) {
      parts.trunk.position.set(player.x, player.y + height / 2, player.z);
      parts.trunk.aabbNeedsUpdate = true;
    }
  }
  syncRider() {
    const { position: p, velocity: v } = this.body;
    Object.assign(this.rider, { x: p.x, y: p.y - CHAIR_HEIGHT, z: p.z,
      vx: v.x, vy: v.y, vz: v.z, grounded: this.grounded, dash: 0, landing: 0 });
  }
  toggleRider() {
    this.syncTargets();
    const player = this.mover.player;
    if (this.rider) {
      const point = this.exitPoint(this.targets);
      if (!point) return;
      this.rider = null;
      player.seated = false;
      this.charge = 0; this.ramming = false;
      this.mover.reposition(point);
    } else if (this.canMountAt(player, player.grounded)) {
      this.rider = player;
      player.seated = true;
      this.touching.clear();
      this.syncRider();
    }
  }
  step(intent, dt, chanting) {
    if (dt <= 0) return false;
    this.syncTargets();
    this.drive(intent, dt, chanting);
    this.world.step(dt);
    const hits = this.contacts(this.deck, this.targets);
    for (const { target } of hits) {
      const dx = Math.sin(this.heading), dz = Math.cos(this.heading);
      if (target.partner) {
        const p = target.partner;
        p.attack = null; p.stagger = 0.78;
        p.mover.shove(dx, dz, Math.max(8, this.speed * 1.4));
        p.player.grounded = false; p.player.vy = Math.max(p.player.vy, 3.4);
      } else this.dummy.hit(dx, dz, 1.8);
    }
    if (!this.rider) return false;
    this.syncRider();
    if (this.rider.y >= WATER + 0.04) return false;
    this.rider.seated = false; this.rider = null;
    this.park();
    this.mover.reposition(START, 0.45);
    return true;
  }
}
