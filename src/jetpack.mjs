import { dropAtFeet, floorAt } from './world.mjs';

export const JET_FUEL_CAPACITY = 4;
export const JET_FUEL_SECONDS = 8;
export const JET_AIR_SPEED = 6.5;
const BURN_PER_SECOND = JET_FUEL_CAPACITY / JET_FUEL_SECONDS;
const IGNITION_DELAY = 0.15;

export class Jetpack {
  constructor(home, surfaces) {
    this.surfaces = surfaces;
    this.home = { x: home.x, y: floorAt(home.x, home.z, surfaces), z: home.z };
    this.ceiling = Math.min(...surfaces.map(s => s.y)) + 5.5;
    this.fuel = JET_FUEL_CAPACITY;
    this.reset();
  }
  reset() {
    this.position = { ...this.home };
    this.equipped = false;
    this.cutEngine();
  }
  cutEngine() {
    this.thrusting = false;
    this.holdTime = 0;
  }
  distanceTo(p) {
    return Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }
  canToggle(p, grounded) {
    if (!grounded || Math.abs(p.y - floorAt(p.x, p.z, this.surfaces)) > 0.45) return false;
    return this.equipped || (Math.abs(p.y - this.position.y) < 0.55 && this.distanceTo(p) < 1.55);
  }
  toggle(p, grounded, heading) {
    if (!this.canToggle(p, grounded)) return false;
    if (this.equipped) this.position = dropAtFeet(p, heading, this.surfaces);
    this.equipped = !this.equipped;
    this.cutEngine();
    return true;
  }
  // Return the fraction of this simulation step actually powered, including the
  // first and last partial burn. Tapping jump never consumes propellant.
  throttle(held, _grounded, dt, blocked) {
    if (!this.equipped || !held || blocked) {
      this.cutEngine();
      return 0;
    }
    const delay = IGNITION_DELAY - this.holdTime;
    this.holdTime = Math.min(IGNITION_DELAY, this.holdTime + dt);
    const powered = Math.min(this.fuel / BURN_PER_SECOND, Math.max(0, dt - delay));
    this.fuel -= powered * BURN_PER_SECOND;
    this.thrusting = powered > 0;
    return this.thrusting ? powered / dt : 0;
  }
  lift(y, vy, gravity) {
    const climb = Math.max(-2.5, Math.min(4.2, (this.ceiling - y) * 2));
    return Math.max(0, Math.min(gravity + 19, gravity + (climb - vy) * 5));
  }
}
