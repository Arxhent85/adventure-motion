import * as THREE from 'three';
import type { AvatarPreset, PoseState } from '../types/game';
import { LM } from '../tracking/PoseEngine';

export type AvatarMode = 'rail-cart' | 'raft';

export interface AvatarRigOptions {
  opacity?: number;
  mode?: AvatarMode;
  castShadow?: boolean;
}

export type VrmExpressionName = 'neutral' | 'happy' | 'hit';

/**
 * Adapter interface prepared for future `.vrm` humanoid avatars
 * (e.g., powered by `@pixiv/three-vrm` + `kalidokit`) without
 * introducing runtime dependencies today.
 */
export interface VrmAvatarAdapter {
  /** Root 3D object of the loaded VRM scene to mount inside AvatarRig.group */
  readonly scene: THREE.Object3D;
  /** Update VRM humanoid bone rotations from MediaPipe PoseState */
  updateFromPose(pose: PoseState, mode: AvatarMode, dt: number): void;
  /** Optional tilt / bank feedback from cart or raft */
  setTilt?(rollRad: number, pitchRad: number): void;
  /** Optional facial / blendshape expression trigger */
  triggerExpression?(expression: VrmExpressionName, durationSec?: number): void;
  /** Optional world-space hand positions for pin/ring collection */
  getHandWorldPositions?(leftOut: THREE.Vector3, rightOut: THREE.Vector3): boolean;
  /** Release VRM GPU resources */
  dispose(): void;
}

interface LimbSegment {
  mesh: THREE.Mesh;
  baseLength: number;
}

/**
 * Expressive 3D Adventurer Avatar (Kinect Adventures / Nintendo arcade style)
 * mapped in real time to the 33 MediaPipe Pose landmarks, with rich procedural
 * fallback poses for demo/keyboard play, dynamic raft counter-balance, hit/celebrate
 * reactions, and VRM adapter scaffolding.
 */
export class AvatarRig {
  public readonly group = new THREE.Group();

  private proceduralRoot = new THREE.Group();
  private vrmAdapter: VrmAvatarAdapter | null = null;

  private mode: AvatarMode = 'rail-cart';
  private targetRoll = 0;
  private targetPitch = 0;
  private currentRoll = 0;
  private currentPitch = 0;

  private hitTimer = 0;
  private celebrateTimer = 0;
  private animTime = 0;

  private head: THREE.Group;
  private torso: THREE.Mesh;
  private belt: THREE.Mesh;
  private backpack: THREE.Group;
  private leftUpperArm: LimbSegment;
  private leftForearm: LimbSegment;
  private rightUpperArm: LimbSegment;
  private rightForearm: LimbSegment;
  private leftThigh: LimbSegment;
  private leftShin: LimbSegment;
  private rightThigh: LimbSegment;
  private rightShin: LimbSegment;
  private leftHandSphere: THREE.Mesh;
  private rightHandSphere: THREE.Mesh;
  private leftBoot: THREE.Mesh;
  private rightBoot: THREE.Mesh;

  // Reusable scratch math objects (zero per-frame GC allocations)
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private tmpTorsoDir = new THREE.Vector3();
  private tmpOffset = new THREE.Vector3();
  private upVec = new THREE.Vector3(0, 1, 0);
  private quat = new THREE.Quaternion();

  // Reusable joint pool for pose mapping
  private pNose = new THREE.Vector3();
  private pLSh = new THREE.Vector3();
  private pRSh = new THREE.Vector3();
  private pLElb = new THREE.Vector3();
  private pRElb = new THREE.Vector3();
  private pLWri = new THREE.Vector3();
  private pRWri = new THREE.Vector3();
  private pLHp = new THREE.Vector3();
  private pRHp = new THREE.Vector3();
  private pLKn = new THREE.Vector3();
  private pRKn = new THREE.Vector3();
  private pLAk = new THREE.Vector3();
  private pRAk = new THREE.Vector3();

  private shirtMat: THREE.MeshStandardMaterial;
  private pantsMat: THREE.MeshStandardMaterial;
  private accentMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private hairMat: THREE.MeshStandardMaterial;
  private glowAccentMat: THREE.MeshStandardMaterial;
  private bootMat: THREE.MeshStandardMaterial;

  private baseShirtColor = new THREE.Color();
  private baseAccentColor = new THREE.Color();
  private hitEmissiveColor = new THREE.Color('#ff3b30');
  private celebrateEmissiveColor = new THREE.Color('#facc15');
  private tmpColor = new THREE.Color();

  constructor(
    preset: AvatarPreset,
    opacityOrOptions: number | AvatarRigOptions = 0.82
  ) {
    const opts: AvatarRigOptions =
      typeof opacityOrOptions === 'number'
        ? { opacity: opacityOrOptions }
        : opacityOrOptions ?? {};

    const opacity = opts.opacity ?? 0.82;
    this.mode = opts.mode ?? 'rail-cart';
    const castShadow = opts.castShadow ?? false;
    const isTransparent = opacity < 0.98;

    const makeMat = (
      color: string,
      roughness = 0.42,
      metalness = 0.1,
      emissiveIntensity = 0.08
    ) =>
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity,
        roughness,
        metalness,
        transparent: isTransparent,
        opacity,
        depthWrite: opacity > 0.9,
      });

    this.shirtMat = makeMat(preset.shirtColor, 0.38, 0.12, 0.12);
    this.pantsMat = makeMat(preset.pantsColor, 0.52, 0.08, 0.04);
    this.accentMat = makeMat(preset.accentColor, 0.3, 0.22, 0.18);
    this.skinMat = makeMat(preset.skinColor, 0.48, 0.04, 0.04);
    this.hairMat = makeMat(preset.hairColor, 0.56, 0.08, 0.03);
    this.glowAccentMat = new THREE.MeshStandardMaterial({
      color: preset.accentColor,
      emissive: preset.accentColor,
      emissiveIntensity: 0.95,
      roughness: 0.22,
      metalness: 0.25,
      transparent: isTransparent,
      opacity: Math.min(1, opacity + 0.12),
      depthWrite: opacity > 0.9,
    });
    this.bootMat = makeMat('#1e293b', 0.45, 0.2, 0.04);

    this.baseShirtColor.set(preset.shirtColor);
    this.baseAccentColor.set(preset.accentColor);

    this.group.add(this.proceduralRoot);

    // Head + hair + glowing adventure headband + sporty goggles
    this.head = new THREE.Group();
    const headMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 18, 16),
      this.skinMat
    );
    headMesh.castShadow = castShadow;
    this.head.add(headMesh);

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.169, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      this.hairMat
    );
    hairCap.position.y = 0.016;
    hairCap.castShadow = castShadow;
    this.head.add(hairCap);

    const headband = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.022, 8, 24),
      this.glowAccentMat
    );
    headband.rotation.x = Math.PI / 2;
    headband.position.y = 0.045;
    this.head.add(headband);

    // Subtle rim-highlight visor on front (-Z)
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.06, 0.05),
      this.bootMat
    );
    visor.position.set(0, 0.02, -0.145);
    this.head.add(visor);
    this.proceduralRoot.add(this.head);

    // Torso + waist belt
    this.torso = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.17, 0.32, 8, 16),
      this.shirtMat
    );
    this.torso.castShadow = castShadow;
    this.proceduralRoot.add(this.torso);

    this.belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.176, 0.176, 0.055, 16),
      this.accentMat
    );
    this.proceduralRoot.add(this.belt);

    // Adventure backpack (facing camera since avatar is viewed from behind!)
    this.backpack = new THREE.Group();
    const packBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.3, 0.14),
      this.accentMat
    );
    packBody.castShadow = castShadow;
    this.backpack.add(packBody);

    const packStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.05, 0.025),
      this.glowAccentMat
    );
    packStripe.position.set(0, 0.05, 0.072);
    this.backpack.add(packStripe);

    const packPocket = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.11, 0.05),
      this.pantsMat
    );
    packPocket.position.set(0, -0.07, 0.075);
    this.backpack.add(packPocket);
    this.proceduralRoot.add(this.backpack);

    // Limb factory
    const makeLimb = (radius: number, mat: THREE.Material): LimbSegment => {
      const mesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(radius, 1, 6, 12),
        mat
      );
      mesh.castShadow = castShadow;
      this.proceduralRoot.add(mesh);
      return { mesh, baseLength: 1 };
    };

    this.leftUpperArm = makeLimb(0.062, this.shirtMat);
    this.leftForearm = makeLimb(0.052, this.skinMat);
    this.rightUpperArm = makeLimb(0.062, this.shirtMat);
    this.rightForearm = makeLimb(0.052, this.skinMat);

    this.leftThigh = makeLimb(0.082, this.pantsMat);
    this.leftShin = makeLimb(0.068, this.pantsMat);
    this.rightThigh = makeLimb(0.082, this.pantsMat);
    this.rightShin = makeLimb(0.068, this.pantsMat);

    // Glowing wrist/hand indicators for pin/ring collection feedback
    const handGeo = new THREE.SphereGeometry(0.078, 12, 12);
    this.leftHandSphere = new THREE.Mesh(handGeo, this.glowAccentMat);
    this.rightHandSphere = new THREE.Mesh(handGeo, this.glowAccentMat);
    this.proceduralRoot.add(this.leftHandSphere, this.rightHandSphere);

    // Boots
    const bootGeo = new THREE.BoxGeometry(0.11, 0.085, 0.21);
    this.leftBoot = new THREE.Mesh(bootGeo, this.bootMat);
    this.rightBoot = new THREE.Mesh(bootGeo, this.bootMat);
    this.leftBoot.castShadow = castShadow;
    this.rightBoot.castShadow = castShadow;
    this.proceduralRoot.add(this.leftBoot, this.rightBoot);
  }

  public applyPreset(preset: AvatarPreset): void {
    this.baseShirtColor.set(preset.shirtColor);
    this.baseAccentColor.set(preset.accentColor);

    this.shirtMat.color.set(preset.shirtColor);
    this.shirtMat.emissive.set(preset.shirtColor);
    this.pantsMat.color.set(preset.pantsColor);
    this.pantsMat.emissive.set(preset.pantsColor);
    this.accentMat.color.set(preset.accentColor);
    this.accentMat.emissive.set(preset.accentColor);
    this.glowAccentMat.color.set(preset.accentColor);
    this.glowAccentMat.emissive.set(preset.accentColor);
    this.skinMat.color.set(preset.skinColor);
    this.skinMat.emissive.set(preset.skinColor);
    this.hairMat.color.set(preset.hairColor);
    this.hairMat.emissive.set(preset.hairColor);
  }

  public setMode(mode: AvatarMode): void {
    this.mode = mode;
  }

  public getMode(): AvatarMode {
    return this.mode;
  }

  public setTilt(rollRad: number, pitchRad = 0): void {
    this.targetRoll = rollRad;
    this.targetPitch = pitchRad;
    this.vrmAdapter?.setTilt?.(rollRad, pitchRad);
  }

  public triggerHitReaction(): void {
    this.hitTimer = 0.55;
    this.vrmAdapter?.triggerExpression?.('hit', 0.55);
  }

  public triggerCelebrate(): void {
    this.celebrateTimer = 1.1;
    this.vrmAdapter?.triggerExpression?.('happy', 1.1);
  }

  /**
   * Optional hook for attaching a future VRM avatar adapter (`@pixiv/three-vrm`).
   * Passing `null` restores the built-in procedural arcade avatar.
   */
  public attachVrmAdapter(adapter: VrmAvatarAdapter | null): void {
    if (this.vrmAdapter) {
      this.group.remove(this.vrmAdapter.scene);
      this.vrmAdapter.dispose();
    }
    this.vrmAdapter = adapter;
    if (adapter) {
      this.proceduralRoot.visible = false;
      this.group.add(adapter.scene);
    } else {
      this.proceduralRoot.visible = true;
    }
  }

  public getHandWorldPositions(
    leftOut: THREE.Vector3,
    rightOut: THREE.Vector3
  ): void {
    this.group.updateMatrixWorld(true);
    if (this.vrmAdapter?.getHandWorldPositions?.(leftOut, rightOut)) {
      return;
    }
    this.leftHandSphere.getWorldPosition(leftOut);
    this.rightHandSphere.getWorldPosition(rightOut);
  }

  private placeSegment(
    seg: LimbSegment,
    a: THREE.Vector3,
    b: THREE.Vector3
  ): void {
    this.tmpDir.subVectors(b, a);
    const len = Math.max(0.08, this.tmpDir.length());
    seg.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.tmpDir.normalize();
    this.quat.setFromUnitVectors(this.upVec, this.tmpDir);
    seg.mesh.quaternion.copy(this.quat);
    seg.mesh.scale.set(1, len * 0.72, 1);
  }

  private lmToLocal(
    lm: { x: number; y: number; z: number },
    centerX: number,
    baseY: number,
    scale: number,
    out: THREE.Vector3
  ): THREE.Vector3 {
    // Player is viewed from behind (looking down the canyon/river in -Z)
    const x = (lm.x - centerX) * scale;
    const y = Math.max(0.08, (baseY - lm.y) * scale);
    const z = Math.max(-0.35, Math.min(0.35, lm.z * scale * 0.35));
    return out.set(x, y, z);
  }

  private updateReactions(dt: number, armsSpread: boolean): void {
    this.animTime += dt;

    if (this.hitTimer > 0) {
      this.hitTimer = Math.max(0, this.hitTimer - dt);
    }
    if (this.celebrateTimer > 0) {
      this.celebrateTimer = Math.max(0, this.celebrateTimer - dt);
    }

    // Smoothly interpolate roll/pitch tilt + hit wobble
    const lerpAlpha = Math.min(1, dt * 12);
    this.currentRoll += (this.targetRoll - this.currentRoll) * lerpAlpha;
    this.currentPitch += (this.targetPitch - this.currentPitch) * lerpAlpha;

    let wobbleZ = 0;
    let recoilX = 0;
    if (this.hitTimer > 0) {
      const t = this.hitTimer / 0.55;
      wobbleZ = Math.sin(t * Math.PI * 6) * 0.16 * t;
      recoilX = -0.22 * t;
    }

    this.group.rotation.set(
      this.currentPitch + recoilX,
      0,
      this.currentRoll + wobbleZ
    );

    // Emissive visual feedback for hit / celebrate / armsSpread
    if (this.hitTimer > 0) {
      const flash = Math.sin((this.hitTimer / 0.55) * Math.PI * 5) * 0.5 + 0.5;
      this.shirtMat.emissive.copy(this.hitEmissiveColor);
      this.shirtMat.emissiveIntensity = 0.25 + flash * 0.95;
      this.glowAccentMat.emissive.copy(this.hitEmissiveColor);
      this.glowAccentMat.emissiveIntensity = 1.4;
    } else if (this.celebrateTimer > 0) {
      const pulse = Math.sin(this.animTime * 18) * 0.5 + 0.5;
      this.shirtMat.emissive.copy(this.baseShirtColor);
      this.shirtMat.emissiveIntensity = 0.18 + pulse * 0.25;
      this.glowAccentMat.emissive.copy(this.celebrateEmissiveColor);
      this.glowAccentMat.emissiveIntensity = 1.2 + pulse * 0.8;
    } else {
      this.shirtMat.emissive.copy(this.baseShirtColor);
      this.shirtMat.emissiveIntensity = 0.12;
      this.glowAccentMat.emissive.copy(this.baseAccentColor);
      this.glowAccentMat.emissiveIntensity = armsSpread ? 1.55 : 0.95;
    }

    const handScale = armsSpread || this.celebrateTimer > 0 ? 1.24 : 1.0;
    this.leftHandSphere.scale.setScalar(handScale);
    this.rightHandSphere.scale.setScalar(handScale);
  }

  private applyProceduralPose(pose: PoseState): void {
    const isRaft = this.mode === 'raft';
    const duck = pose.stance === 'ducking' ? Math.max(0.65, pose.duckAmount) : pose.duckAmount * 0.5;
    const jump = pose.stance === 'jumping' ? Math.max(0.7, pose.jumpHeight) : 0;
    const lean = pose.leanX;
    const celeb = this.celebrateTimer > 0 ? Math.sin((1 - this.celebrateTimer / 1.1) * Math.PI) : 0;

    // Raft mode keeps a slightly lower, wider athletic surfer/rafter stance
    const stanceCrouch = (isRaft ? 0.11 : 0) + duck * 0.42;
    const stanceWidth = isRaft ? 0.19 : 0.13;
    const bob = isRaft ? Math.sin(this.animTime * 5.2) * 0.025 : Math.sin(this.animTime * 3.8) * 0.012;

    const hipY = Math.max(0.45, 0.88 - stanceCrouch + bob + celeb * 0.08);
    const torsoTiltX = lean * 0.22;
    const torsoForwardZ = -duck * 0.22 - (isRaft ? 0.05 : 0);
    const shY = hipY + (0.46 - duck * 0.09);

    // Ankles & knees (tuck slightly when jumping)
    const ankleY = 0.08 + jump * 0.14;
    const kneeBendZ = -0.05 - stanceCrouch * 0.35 - jump * 0.22;
    const kneeY = (hipY + ankleY) * 0.52 + jump * 0.08;

    this.pLAk.set(-stanceWidth, ankleY, 0.02);
    this.pRAk.set(stanceWidth, ankleY, 0.02);
    this.pLKn.set(-stanceWidth * 1.05 + lean * 0.04, kneeY, kneeBendZ);
    this.pRKn.set(stanceWidth * 1.05 + lean * 0.04, kneeY, kneeBendZ);

    this.pLHp.set(-0.12 + torsoTiltX * 0.35, hipY, 0);
    this.pRHp.set(0.12 + torsoTiltX * 0.35, hipY, 0);

    this.pLSh.set(-0.22 + torsoTiltX, shY, torsoForwardZ);
    this.pRSh.set(0.22 + torsoTiltX, shY, torsoForwardZ);
    this.pNose.set(torsoTiltX * 1.12, shY + 0.23 - duck * 0.05, torsoForwardZ - 0.03);

    // Dynamic balance arms (especially expressive in raft mode, jump, armsSpread, celebrate)
    const counterRoll = this.currentRoll + lean * 0.45;
    const spreadFactor = pose.armsSpread ? 1 : 0;

    if (celeb > 0.05) {
      // Victory V-arms raised!
      const wave = Math.sin(this.animTime * 16) * 0.08;
      this.pLElb.set(-0.36 + torsoTiltX, shY + 0.16, torsoForwardZ - 0.04);
      this.pLWri.set(-0.46 + torsoTiltX, shY + 0.44 + wave, torsoForwardZ - 0.08);
      this.pRElb.set(0.36 + torsoTiltX, shY + 0.16, torsoForwardZ - 0.04);
      this.pRWri.set(0.46 + torsoTiltX, shY + 0.44 - wave, torsoForwardZ - 0.08);
    } else if (spreadFactor > 0) {
      // Wide collection reach
      this.pLElb.set(-0.46 + torsoTiltX, shY + 0.02, torsoForwardZ - 0.05);
      this.pLWri.set(-0.74 + torsoTiltX, shY + 0.08, torsoForwardZ - 0.08);
      this.pRElb.set(0.46 + torsoTiltX, shY + 0.02, torsoForwardZ - 0.05);
      this.pRWri.set(0.74 + torsoTiltX, shY + 0.08, torsoForwardZ - 0.08);
    } else if (jump > 0.2) {
      // Crisp airborne jump arms
      this.pLElb.set(-0.38 + torsoTiltX, shY + 0.06, torsoForwardZ - 0.08);
      this.pLWri.set(-0.48 + torsoTiltX, shY + 0.26, torsoForwardZ - 0.16);
      this.pRElb.set(0.38 + torsoTiltX, shY + 0.06, torsoForwardZ - 0.08);
      this.pRWri.set(0.48 + torsoTiltX, shY + 0.26, torsoForwardZ - 0.16);
    } else if (isRaft) {
      // Counter-balancing surfer arms responding to raft tilt/lean
      const leftLift = Math.max(-0.18, Math.min(0.28, -counterRoll * 0.35));
      const rightLift = Math.max(-0.18, Math.min(0.28, counterRoll * 0.35));
      this.pLElb.set(-0.38 + torsoTiltX, shY - 0.12 + leftLift * 0.6, torsoForwardZ - 0.05);
      this.pLWri.set(-0.56 + torsoTiltX, shY - 0.14 + leftLift, torsoForwardZ - 0.12);
      this.pRElb.set(0.38 + torsoTiltX, shY - 0.12 + rightLift * 0.6, torsoForwardZ - 0.05);
      this.pRWri.set(0.56 + torsoTiltX, shY - 0.14 + rightLift, torsoForwardZ - 0.12);
    } else {
      // Rail-cart energetic stance
      this.pLElb.set(-0.33 + torsoTiltX, shY - 0.24, torsoForwardZ - 0.02);
      this.pLWri.set(-0.38 + torsoTiltX, shY - 0.44 + duck * 0.18, torsoForwardZ - 0.1);
      this.pRElb.set(0.33 + torsoTiltX, shY - 0.24, torsoForwardZ - 0.02);
      this.pRWri.set(0.38 + torsoTiltX, shY - 0.44 + duck * 0.18, torsoForwardZ - 0.1);
    }

    this.applyJointPositions();
  }

  private applyJointPositions(): void {
    const midSh = this.tmpA.addVectors(this.pLSh, this.pRSh).multiplyScalar(0.5);
    const midHp = this.tmpB.addVectors(this.pLHp, this.pRHp).multiplyScalar(0.5);

    // Head
    this.head.position.set(
      this.pNose.x,
      Math.max(midSh.y + 0.16, this.pNose.y),
      this.pNose.z
    );

    // Torso, Belt & Backpack
    this.torso.position.addVectors(midSh, midHp).multiplyScalar(0.5);
    this.tmpTorsoDir.subVectors(midSh, midHp);
    if (this.tmpTorsoDir.lengthSq() < 0.0001) {
      this.tmpTorsoDir.set(0, 1, 0);
    } else {
      this.tmpTorsoDir.normalize();
    }
    this.quat.setFromUnitVectors(this.upVec, this.tmpTorsoDir);
    this.torso.quaternion.copy(this.quat);

    this.belt.position.lerpVectors(midHp, midSh, 0.22);
    this.belt.quaternion.copy(this.quat);

    this.tmpOffset.set(0, 0.03, 0.16).applyQuaternion(this.quat);
    this.backpack.position.copy(this.torso.position).add(this.tmpOffset);
    this.backpack.quaternion.copy(this.quat);

    // Arms & Hands
    this.placeSegment(this.leftUpperArm, this.pLSh, this.pLElb);
    this.placeSegment(this.leftForearm, this.pLElb, this.pLWri);
    this.placeSegment(this.rightUpperArm, this.pRSh, this.pRElb);
    this.placeSegment(this.rightForearm, this.pRElb, this.pRWri);
    this.leftHandSphere.position.copy(this.pLWri);
    this.rightHandSphere.position.copy(this.pRWri);

    // Legs & Boots
    this.placeSegment(this.leftThigh, this.pLHp, this.pLKn);
    this.placeSegment(this.leftShin, this.pLKn, this.pLAk);
    this.placeSegment(this.rightThigh, this.pRHp, this.pRKn);
    this.placeSegment(this.rightShin, this.pRKn, this.pRAk);

    this.leftBoot.position.set(this.pLAk.x, Math.max(0.05, this.pLAk.y - 0.02), this.pLAk.z - 0.04);
    this.rightBoot.position.set(this.pRAk.x, Math.max(0.05, this.pRAk.y - 0.02), this.pRAk.z - 0.04);
  }

  public updateFromPose(
    pose: PoseState,
    xOffset: number,
    jumpVisualY: number,
    dt = 1 / 60
  ): void {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    const baseY = this.mode === 'raft' ? 0.16 : 0.22;
    this.group.position.set(xOffset, baseY + jumpVisualY, 0);

    this.updateReactions(safeDt, pose.armsSpread);

    if (this.vrmAdapter) {
      this.vrmAdapter.updateFromPose(pose, this.mode, safeDt);
      return;
    }

    const lms = pose.landmarks;
    if (!pose.detected || lms.length < 29) {
      this.applyProceduralPose(pose);
      return;
    }

    const lHip = lms[LM.LEFT_HIP];
    const rHip = lms[LM.RIGHT_HIP];
    const lAnk = lms[LM.LEFT_ANKLE];
    const rAnk = lms[LM.RIGHT_ANKLE];

    const centerX = (lHip.x + rHip.x) * 0.5;
    const footY = Math.max(lAnk.y, rAnk.y, 0.78);
    const scale = 2.05;

    this.lmToLocal(lms[LM.NOSE], centerX, footY, scale, this.pNose);
    this.lmToLocal(lms[LM.LEFT_SHOULDER], centerX, footY, scale, this.pLSh);
    this.lmToLocal(lms[LM.RIGHT_SHOULDER], centerX, footY, scale, this.pRSh);
    this.lmToLocal(lms[LM.LEFT_ELBOW], centerX, footY, scale, this.pLElb);
    this.lmToLocal(lms[LM.RIGHT_ELBOW], centerX, footY, scale, this.pRElb);
    this.lmToLocal(lms[LM.LEFT_WRIST], centerX, footY, scale, this.pLWri);
    this.lmToLocal(lms[LM.RIGHT_WRIST], centerX, footY, scale, this.pRWri);
    this.lmToLocal(lms[LM.LEFT_HIP], centerX, footY, scale, this.pLHp);
    this.lmToLocal(lms[LM.RIGHT_HIP], centerX, footY, scale, this.pRHp);
    this.lmToLocal(lms[LM.LEFT_KNEE], centerX, footY, scale, this.pLKn);
    this.lmToLocal(lms[LM.RIGHT_KNEE], centerX, footY, scale, this.pRKn);
    this.lmToLocal(lms[LM.LEFT_ANKLE], centerX, footY, scale, this.pLAk);
    this.lmToLocal(lms[LM.RIGHT_ANKLE], centerX, footY, scale, this.pRAk);

    // Subtle raft knee-bend & counter-balance blend on top of live tracking
    if (this.mode === 'raft') {
      const balanceBias = this.currentRoll * 0.14;
      this.pLWri.y += Math.max(-0.1, Math.min(0.14, -balanceBias));
      this.pRWri.y += Math.max(-0.1, Math.min(0.14, balanceBias));
    }

    // Brief celebration lift overlay
    if (this.celebrateTimer > 0) {
      const lift = Math.sin((1 - this.celebrateTimer / 1.1) * Math.PI) * 0.25;
      this.pLWri.y += lift;
      this.pRWri.y += lift;
    }

    // Keep tmpColor referenced so TS never flags unused if optimized
    this.tmpColor.copy(this.baseShirtColor);

    this.applyJointPositions();
  }

  public dispose(): void {
    if (this.vrmAdapter) {
      this.group.remove(this.vrmAdapter.scene);
      this.vrmAdapter.dispose();
      this.vrmAdapter = null;
    }

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    this.proceduralRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
  }
}
