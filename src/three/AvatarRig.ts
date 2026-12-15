import * as THREE from 'three';
import type { AvatarPreset, PoseState } from '../types/game';
import { LM } from '../tracking/PoseEngine';

interface LimbSegment {
  mesh: THREE.Mesh;
  baseLength: number;
}

/**
 * Semi-transparent 3D Adventurer Avatar (Kinect Adventures style)
 * mapped in real time to the 33 MediaPipe Pose landmarks.
 * Semi-transparency ensures upcoming obstacles are always clearly visible through the player!
 */
export class AvatarRig {
  public readonly group = new THREE.Group();

  private head: THREE.Group;
  private torso: THREE.Mesh;
  private backpack: THREE.Mesh;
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

  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();
  private upVec = new THREE.Vector3(0, 1, 0);
  private quat = new THREE.Quaternion();

  private shirtMat: THREE.MeshStandardMaterial;
  private pantsMat: THREE.MeshStandardMaterial;
  private accentMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private hairMat: THREE.MeshStandardMaterial;

  constructor(preset: AvatarPreset, opacity = 0.78) {
    const makeMat = (color: string, roughness = 0.45) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness: 0.08,
        transparent: true,
        opacity,
        depthWrite: opacity > 0.92,
      });

    this.shirtMat = makeMat(preset.shirtColor, 0.42);
    this.pantsMat = makeMat(preset.pantsColor, 0.55);
    this.accentMat = makeMat(preset.accentColor, 0.35);
    this.skinMat = makeMat(preset.skinColor, 0.5);
    this.hairMat = makeMat(preset.hairColor, 0.6);

    // Head + hair + adventure headband
    this.head = new THREE.Group();
    const headMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 18, 16),
      this.skinMat
    );
    this.head.add(headMesh);

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.168, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      this.hairMat
    );
    hairCap.position.y = 0.015;
    this.head.add(hairCap);

    const headband = new THREE.Mesh(
      new THREE.TorusGeometry(0.158, 0.022, 8, 24),
      this.accentMat
    );
    headband.rotation.x = Math.PI / 2;
    headband.position.y = 0.04;
    this.head.add(headband);
    this.group.add(this.head);

    // Torso
    this.torso = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.17, 0.32, 8, 16),
      this.shirtMat
    );
    this.group.add(this.torso);

    // Adventure backpack (facing camera since avatar is seen from behind!)
    this.backpack = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.3, 0.14),
      this.accentMat
    );
    this.group.add(this.backpack);

    // Limb factory
    const makeLimb = (radius: number, mat: THREE.Material): LimbSegment => {
      const mesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(radius, 1, 6, 12),
        mat
      );
      this.group.add(mesh);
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

    // Glowing wrist/hand indicators for coin collection feedback
    const handGeo = new THREE.SphereGeometry(0.075, 12, 12);
    this.leftHandSphere = new THREE.Mesh(handGeo, this.accentMat);
    this.rightHandSphere = new THREE.Mesh(handGeo, this.accentMat);
    this.group.add(this.leftHandSphere, this.rightHandSphere);
  }

  public applyPreset(preset: AvatarPreset): void {
    this.shirtMat.color.set(preset.shirtColor);
    this.pantsMat.color.set(preset.pantsColor);
    this.accentMat.color.set(preset.accentColor);
    this.skinMat.color.set(preset.skinColor);
    this.hairMat.color.set(preset.hairColor);
  }

  private placeSegment(seg: LimbSegment, a: THREE.Vector3, b: THREE.Vector3): void {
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
    // Player is viewed from behind (looking down the canyon in -Z)
    const x = (lm.x - centerX) * scale;
    const y = Math.max(0.08, (baseY - lm.y) * scale);
    const z = Math.max(-0.35, Math.min(0.35, lm.z * scale * 0.35));
    return out.set(x, y, z);
  }

  public updateFromPose(pose: PoseState, cartX: number, jumpVisualY: number): void {
    this.group.position.set(cartX, 0.22 + jumpVisualY, 0);

    const lms = pose.landmarks;
    if (!pose.detected || lms.length < 29) {
      // Idle standing pose when no player detected
      this.head.position.set(0, 1.56, 0);
      this.torso.position.set(0, 1.15, 0);
      this.torso.rotation.set(0, 0, 0);
      this.backpack.position.set(0, 1.18, 0.16);
      this.placeSegment(
        this.leftUpperArm,
        new THREE.Vector3(-0.22, 1.32, 0),
        new THREE.Vector3(-0.32, 1.05, 0)
      );
      this.placeSegment(
        this.leftForearm,
        new THREE.Vector3(-0.32, 1.05, 0),
        new THREE.Vector3(-0.35, 0.82, -0.05)
      );
      this.placeSegment(
        this.rightUpperArm,
        new THREE.Vector3(0.22, 1.32, 0),
        new THREE.Vector3(0.32, 1.05, 0)
      );
      this.placeSegment(
        this.rightForearm,
        new THREE.Vector3(0.32, 1.05, 0),
        new THREE.Vector3(0.35, 0.82, -0.05)
      );
      this.placeSegment(
        this.leftThigh,
        new THREE.Vector3(-0.12, 0.88, 0),
        new THREE.Vector3(-0.14, 0.48, 0)
      );
      this.placeSegment(
        this.leftShin,
        new THREE.Vector3(-0.14, 0.48, 0),
        new THREE.Vector3(-0.14, 0.08, 0)
      );
      this.placeSegment(
        this.rightThigh,
        new THREE.Vector3(0.12, 0.88, 0),
        new THREE.Vector3(0.14, 0.48, 0)
      );
      this.placeSegment(
        this.rightShin,
        new THREE.Vector3(0.14, 0.48, 0),
        new THREE.Vector3(0.14, 0.08, 0)
      );
      this.leftHandSphere.position.set(-0.35, 0.82, -0.05);
      this.rightHandSphere.position.set(0.35, 0.82, -0.05);
      return;
    }

    const lHip = lms[LM.LEFT_HIP];
    const rHip = lms[LM.RIGHT_HIP];
    const lAnk = lms[LM.LEFT_ANKLE];
    const rAnk = lms[LM.RIGHT_ANKLE];

    const centerX = (lHip.x + rHip.x) * 0.5;
    const footY = Math.max(lAnk.y, rAnk.y, 0.78);
    const scale = 2.05;

    const getPt = (idx: number) =>
      this.lmToLocal(lms[idx], centerX, footY, scale, new THREE.Vector3());

    const nose = getPt(LM.NOSE);
    const lSh = getPt(LM.LEFT_SHOULDER);
    const rSh = getPt(LM.RIGHT_SHOULDER);
    const lElb = getPt(LM.LEFT_ELBOW);
    const rElb = getPt(LM.RIGHT_ELBOW);
    const lWri = getPt(LM.LEFT_WRIST);
    const rWri = getPt(LM.RIGHT_WRIST);
    const lHp = getPt(LM.LEFT_HIP);
    const rHp = getPt(LM.RIGHT_HIP);
    const lKn = getPt(LM.LEFT_KNEE);
    const rKn = getPt(LM.RIGHT_KNEE);
    const lAk = getPt(LM.LEFT_ANKLE);
    const rAk = getPt(LM.RIGHT_ANKLE);

    const midSh = this.tmpA.addVectors(lSh, rSh).multiplyScalar(0.5);
    const midHp = this.tmpB.addVectors(lHp, rHp).multiplyScalar(0.5);

    // Head
    this.head.position.set(nose.x, Math.max(midSh.y + 0.16, nose.y), nose.z);

    // Torso & Backpack
    this.torso.position.addVectors(midSh, midHp).multiplyScalar(0.5);
    const torsoDir = new THREE.Vector3().subVectors(midSh, midHp).normalize();
    this.quat.setFromUnitVectors(this.upVec, torsoDir);
    this.torso.quaternion.copy(this.quat);

    this.backpack.position.copy(this.torso.position).add(new THREE.Vector3(0, 0.03, 0.16));
    this.backpack.quaternion.copy(this.quat);

    // Arms & Hands
    this.placeSegment(this.leftUpperArm, lSh, lElb);
    this.placeSegment(this.leftForearm, lElb, lWri);
    this.placeSegment(this.rightUpperArm, rSh, rElb);
    this.placeSegment(this.rightForearm, rElb, rWri);
    this.leftHandSphere.position.copy(lWri);
    this.rightHandSphere.position.copy(rWri);

    // Legs
    this.placeSegment(this.leftThigh, lHp, lKn);
    this.placeSegment(this.leftShin, lKn, lAk);
    this.placeSegment(this.rightThigh, rHp, rKn);
    this.placeSegment(this.rightShin, rKn, rAk);
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
