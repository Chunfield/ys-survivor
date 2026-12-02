import { dropAtFeet, floorAt } from './world.mjs';

export const JET_FUEL_SECONDS = 4;
export const JET_AIR_SPEED = 6.5;
const REFILL_SECONDS = 8;
const IGNITION_DELAY = 0.15;

export class Jetpack {
  constructor(home, surfaces) {
    this.surfaces = surfaces;
    this.home = { x: home.x, y: floorAt(home.x, home.z, surfaces), z: home.z };
    this.ceiling = Math.min(...surfaces.map(s => s.y)) + 5.5;
    this.reset();
  }
  reset() {
    this.position = { ...this.home };
    this.equipped = false;
    this.fuel = JET_FUEL_SECONDS;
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
  throttle(held, grounded, dt, blocked) {
    if (!this.equipped || !held || blocked) {
      this.cutEngine();
      if (this.equipped && grounded && !held)
        this.fuel = Math.min(JET_FUEL_SECONDS, this.fuel + dt * JET_FUEL_SECONDS / REFILL_SECONDS);
      return 0;
    }
    const delay = IGNITION_DELAY - this.holdTime;
    this.holdTime = Math.min(IGNITION_DELAY, this.holdTime + dt);
    const burn = Math.min(this.fuel, Math.max(0, dt - delay));
    this.fuel -= burn;
    this.thrusting = burn > 0;
    return this.thrusting ? burn / dt : 0;
  }
  lift(y, vy, gravity) {
    const climb = Math.max(-2.5, Math.min(4.2, (this.ceiling - y) * 2));
    return Math.max(0, Math.min(gravity + 19, gravity + (climb - vy) * 5));
  }
}
