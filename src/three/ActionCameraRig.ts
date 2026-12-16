import * as THREE from 'three';

export interface ActionCameraConfig {
  baseFov: number;
  boostFovDelta?: number;
  followOffset: THREE.Vector3;
  lookOffset: THREE.Vector3;
  springStiffness?: number;
  bankFactor?: number;
  handheldAmp?: number;
}

export interface ActionCameraState {
  targetX: number;
  targetY: number;
  targetZ?: number;
  leanX: number;
  speedNorm: number;
  boostIntensity: number;
  airborneY?: number;
  lookDownPitch?: number;
}

/**
 * Action-movie 3rd-person camera rig with elastic spring follow-lag,
 * organic multi-frequency handheld micro-shake, turn banking (Dutch tilt),
 * adrenaline FOV pump, waterfall abyss tilt, and impact/landing jolts.
 * Zero per-frame allocations.
 */
export class ActionCameraRig {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly baseFov: number;
  private readonly boostFovDelta: number;
  private readonly followOffset = new THREE.Vector3();
  private readonly lookOffset = new THREE.Vector3();
  private readonly springStiffness: number;
  private readonly bankFactor: number;
  private readonly handheldAmp: number;

  // Persistent state (reused every frame)
  private readonly currentPos = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();

  private elapsed = 0;
  private currentBank = 0;
  private currentFov: number;
  private impactTimer = 0;
  private impactStrength = 0;
  private thudTimer = 0;
  private thudStrength = 0;
  private initialized = false;

  constructor(camera: THREE.PerspectiveCamera, config: ActionCameraConfig) {
    this.camera = camera;
    this.baseFov = config.baseFov;
    this.currentFov = config.baseFov;
    this.boostFovDelta = config.boostFovDelta ?? 8.5;
    this.followOffset.copy(config.followOffset);
    this.lookOffset.copy(config.lookOffset);
    this.springStiffness = config.springStiffness ?? 9.5;
    this.bankFactor = config.bankFactor ?? 0.065;
    this.handheldAmp = config.handheldAmp ?? 0.045;
  }

  public addImpactKick(strength = 1.0): void {
    const s = Math.max(0.15, Math.min(1.6, strength));
    this.impactTimer = Math.max(this.impactTimer, 0.38);
    this.impactStrength = Math.max(this.impactStrength, s);
    // Sharp horizontal + backward jolt
    this.velocity.x += (Math.random() < 0.5 ? -1 : 1) * s * 3.2;
    this.velocity.y += s * 1.4;
    this.velocity.z += s * 2.8;
  }

  public addLandingThud(strength = 1.0): void {
    const s = Math.max(0.15, Math.min(1.6, strength));
    this.thudTimer = Math.max(this.thudTimer, 0.42);
    this.thudStrength = Math.max(this.thudStrength, s);
    // Heavy downward spring compression on landing
    this.velocity.y -= s * 6.4;
    this.velocity.z += s * 1.6;
  }

  /**
   * Shifts internal vertical camera coordinates atomically when the world
   * performs a seamless vertical reference reset (e.g. after an 18m waterfall drop)
   * so there is zero visible pop.
   */
  public shiftVerticalFrame(deltaY: number): void {
    this.currentPos.y += deltaY;
    this.currentLook.y += deltaY;
    this.camera.position.y += deltaY;
  }

  public reset(): void {
    this.velocity.set(0, 0, 0);
    this.currentBank = 0;
    this.impactTimer = 0;
    this.impactStrength = 0;
    this.thudTimer = 0;
    this.thudStrength = 0;
    this.currentFov = this.baseFov;
    this.initialized = false;
  }

  public update(dt: number, state: ActionCameraState): void {
    const clampedDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsed += clampedDt;

    const targetZ = state.targetZ ?? 0;
    const airborneY = state.airborneY ?? 0;
    const lookDown = Math.max(0, Math.min(1, state.lookDownPitch ?? 0));
    const boost = Math.max(0, Math.min(1, state.boostIntensity));
    const speedNorm = Math.max(0, Math.min(1.8, state.speedNorm));

    // Desired camera position (lifts cleanly above & behind raft over waterfall abyss — never clips cliff lip!)
    const rawDesiredY =
      state.targetY + this.followOffset.y + airborneY * 0.35 + lookDown * 1.85;
    this.desiredPos.set(
      state.targetX + this.followOffset.x,
      Math.max(state.targetY + 2.4, rawDesiredY),
      targetZ + this.followOffset.z + boost * 0.48 + lookDown * 0.6
    );

    // Desired look target (tilts dramatically down into the bright lower basin during waterfall approach/drop)
    this.desiredLook.set(
      state.targetX * 0.52 + this.lookOffset.x,
      state.targetY + this.lookOffset.y + airborneY * 0.22 - lookDown * 10.5,
      targetZ + this.lookOffset.z
    );

    if (!this.initialized) {
      this.currentPos.copy(this.desiredPos);
      this.currentLook.copy(this.desiredLook);
      this.initialized = true;
    }

    // Critically damped elastic spring follow-lag
    const k = this.springStiffness * (1 + lookDown * 0.45);
    const d = 2 * Math.sqrt(k) * 0.92;

    const ax = (this.desiredPos.x - this.currentPos.x) * k - this.velocity.x * d;
    const ay = (this.desiredPos.y - this.currentPos.y) * k - this.velocity.y * d;
    const az = (this.desiredPos.z - this.currentPos.z) * k - this.velocity.z * d;

    this.velocity.x += ax * clampedDt;
    this.velocity.y += ay * clampedDt;
    this.velocity.z += az * clampedDt;

    this.currentPos.x += this.velocity.x * clampedDt;
    this.currentPos.y += this.velocity.y * clampedDt;
    this.currentPos.z += this.velocity.z * clampedDt;

    const lookLerp = Math.min(1, clampedDt * (8.5 + lookDown * 4.5));
    this.currentLook.lerp(this.desiredLook, lookLerp);

    // Organic multi-frequency handheld micro-shake
    const energy = 0.35 + speedNorm * 0.65 + boost * 0.45 + lookDown * 0.35;
    const amp = this.handheldAmp * energy;
    const t = this.elapsed;
    let shakeX =
      (Math.sin(t * 7.3) * 0.55 + Math.sin(t * 13.7 + 1.1) * 0.3 + Math.sin(t * 21.1) * 0.15) *
      amp;
    let shakeY =
      (Math.cos(t * 8.1 + 0.7) * 0.55 + Math.sin(t * 15.3) * 0.3 + Math.cos(t * 23.4) * 0.15) *
      amp *
      0.85;

    // Impact kick & landing thud shake overlays
    let impactRoll = 0;
    if (this.impactTimer > 0) {
      this.impactTimer = Math.max(0, this.impactTimer - clampedDt);
      const decay = this.impactTimer / 0.38;
      const mag = this.impactStrength * decay * decay;
      shakeX += Math.sin(t * 48) * 0.24 * mag;
      shakeY += Math.cos(t * 53) * 0.18 * mag;
      impactRoll = Math.sin(t * 36) * 0.075 * mag;
    } else {
      this.impactStrength = 0;
    }

    if (this.thudTimer > 0) {
      this.thudTimer = Math.max(0, this.thudTimer - clampedDt);
      const decay = this.thudTimer / 0.42;
      const mag = this.thudStrength * decay * decay;
      shakeY += Math.sin(t * 38) * 0.22 * mag;
      shakeX += Math.cos(t * 31) * 0.1 * mag;
    } else {
      this.thudStrength = 0;
    }

    // Apply position & lookAt (enforce safe clearance above targetY so camera never clips terrain/lip)
    const finalY = Math.max(state.targetY + 2.4, this.currentPos.y + shakeY);
    this.camera.position.set(
      this.currentPos.x + shakeX,
      finalY,
      this.currentPos.z
    );
    this.camera.lookAt(this.currentLook);

    // Apply smooth turn banking (Dutch tilt) + impact roll
    const targetBank = -state.leanX * this.bankFactor;
    this.currentBank += (targetBank - this.currentBank) * Math.min(1, clampedDt * 7.5);
    this.camera.rotation.z += this.currentBank + impactRoll;

    // Adrenaline FOV pump (boost + high speed + waterfall drop +10 deg!)
    const speedFov = Math.max(0, speedNorm - 0.85) * 4.5;
    const targetFov =
      this.baseFov + boost * this.boostFovDelta + speedFov + lookDown * 10.0;
    if (Math.abs(this.currentFov - targetFov) > 0.04) {
      this.currentFov += (targetFov - this.currentFov) * Math.min(1, clampedDt * 5.8);
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
