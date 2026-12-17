import * as THREE from 'three';
import type { AvatarPreset, PlayerSlot, PoseState } from '../types/game';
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

type AccessoryKind = 'goggles' | 'headband' | 'visor' | 'cap';

const SCARF_SEGMENTS = 14;
const SCARF_COLS = 3;

/**
 * Injects an Aurelia-style warm sunlit Fresnel rim highlight into a MeshStandardMaterial
 * so the hero silhouette pops crisply against both bright canyon skies and deep rapids.
 */
function applyWarmFresnelRim(
  mat: THREE.MeshStandardMaterial,
  strength = 0.32
): void {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float avatarRim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.8);
      outgoingLight += avatarRim * vec3(1.0, 0.72, 0.36) * ${strength.toFixed(2)};
      #include <opaque_fragment>
      `
    );
  };
  mat.customProgramCacheKey = () => `avatar-warm-rim-${strength.toFixed(2)}`;
}

/**
 * Iconic Nintendo / Zelda / Aurelia-inspired 3D Hero Adventurer Avatar.
 * Features sculpted proportions, layered tunic & expedition backpack, expressive eyes/hair,
 * per-preset signature accessories (goggles/headband/visor/cap), warm Fresnel rim lighting,
 * a multi-segment wind-driven ribbon scarf, zero-GC pose tracking, and VRM adapter scaffolding.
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

  private targetWindSpeed = 0.55;
  private currentWindSpeed = 0.55;
  private prevJumpY = 0;
  private verticalVel = 0;
  private currentLean = 0;

  private hitTimer = 0;
  private celebrateTimer = 0;
  private animTime = 0;
  private zeroGravity = false;
  private hologramMode = false;
  private playerBadgeSlot: PlayerSlot | null = null;
  private currentFlapImpulse = 0;
  private flightVel = new THREE.Vector3();
  private smoothFlightVel = new THREE.Vector3();
  private savedMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private hologramMat: THREE.ShaderMaterial;

  // Body parts
  private head: THREE.Group;
  private accessoryGroups: Record<AccessoryKind, THREE.Group>;
  private headbandTails: THREE.Group | null = null;

  private torsoGroup: THREE.Group;
  private backpack: THREE.Group;
  private scarfCollar: THREE.Mesh;
  private scarfMesh: THREE.Mesh;
  private scarfGeo: THREE.BufferGeometry;
  private scarfPosAttr: THREE.BufferAttribute;
  private scarfColorAttr: THREE.BufferAttribute;

  private leftUpperArm: LimbSegment;
  private leftForearm: LimbSegment;
  private rightUpperArm: LimbSegment;
  private rightForearm: LimbSegment;
  private leftThigh: LimbSegment;
  private leftShin: LimbSegment;
  private rightThigh: LimbSegment;
  private rightShin: LimbSegment;
  private leftHandGroup: THREE.Group;
  private rightHandGroup: THREE.Group;
  private leftHandSphere: THREE.Mesh;
  private rightHandSphere: THREE.Mesh;
  private leftBoot: THREE.Group;
  private rightBoot: THREE.Group;
  private collarBadgeRing: THREE.Mesh;
  private leftWristBadgeRing: THREE.Mesh;
  private rightWristBadgeRing: THREE.Mesh;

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

  // Damped live-camera limb targets (zero allocations, guarantees zero limb detachment)
  private smoothLElb = new THREE.Vector3();
  private smoothLWri = new THREE.Vector3();
  private smoothRElb = new THREE.Vector3();
  private smoothRWri = new THREE.Vector3();
  private tmpLmDir = new THREE.Vector3();
  private hasSmoothLimbs = false;

  // Materials
  private shirtMat: THREE.MeshStandardMaterial;
  private pantsMat: THREE.MeshStandardMaterial;
  private accentMat: THREE.MeshStandardMaterial;
  private skinMat: THREE.MeshStandardMaterial;
  private hairMat: THREE.MeshStandardMaterial;
  private glowAccentMat: THREE.MeshStandardMaterial;
  private leatherMat: THREE.MeshStandardMaterial;
  private bootSoleMat: THREE.MeshStandardMaterial;
  private scarfMat: THREE.MeshStandardMaterial;
  private lensMat: THREE.MeshStandardMaterial;
  private eyeWhiteMat: THREE.MeshStandardMaterial;
  private eyeDarkMat: THREE.MeshStandardMaterial;
  private playerBadgeMat: THREE.MeshStandardMaterial;

  private baseShirtColor = new THREE.Color();
  private baseAccentColor = new THREE.Color();
  private hitEmissiveColor = new THREE.Color('#ff3b30');
  private celebrateEmissiveColor = new THREE.Color('#facc15');
  private tmpColorA = new THREE.Color();
  private tmpColorB = new THREE.Color();
  private tmpColorGold = new THREE.Color('#fde047');

  constructor(
    preset: AvatarPreset,
    opacityOrOptions: number | AvatarRigOptions = 0.86
  ) {
    const opts: AvatarRigOptions =
      typeof opacityOrOptions === 'number'
        ? { opacity: opacityOrOptions }
        : opacityOrOptions ?? {};

    const opacity = opts.opacity ?? 0.86;
    this.mode = opts.mode ?? 'rail-cart';
    const castShadow = opts.castShadow ?? false;
    const isTransparent = opacity < 0.98;

    const makeMat = (
      color: string,
      roughness = 0.5,
      metalness = 0.08,
      emissiveIntensity = 0.06,
      rimStrength = 0.3
    ) => {
      const m = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity,
        roughness,
        metalness,
        transparent: isTransparent,
        opacity,
        depthWrite: opacity > 0.88,
      });
      if (rimStrength > 0) {
        applyWarmFresnelRim(m, rimStrength);
      }
      return m;
    };

    this.shirtMat = makeMat(preset.shirtColor, 0.56, 0.06, 0.09, 0.34);
    this.pantsMat = makeMat(preset.pantsColor, 0.65, 0.05, 0.03, 0.24);
    this.accentMat = makeMat(preset.accentColor, 0.36, 0.2, 0.14, 0.28);
    this.skinMat = makeMat(preset.skinColor, 0.52, 0.02, 0.04, 0.22);
    this.hairMat = makeMat(preset.hairColor, 0.58, 0.08, 0.03, 0.38);
    this.leatherMat = makeMat('#6b3f24', 0.62, 0.12, 0.03, 0.25);
    this.bootSoleMat = makeMat('#1e293b', 0.52, 0.18, 0.02, 0.12);

    this.glowAccentMat = new THREE.MeshStandardMaterial({
      color: preset.accentColor,
      emissive: preset.accentColor,
      emissiveIntensity: 1.05,
      roughness: 0.2,
      metalness: 0.28,
      transparent: isTransparent,
      opacity: Math.min(1, opacity + 0.1),
      depthWrite: opacity > 0.88,
    });

    this.lensMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#0284c7',
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.72,
      transparent: isTransparent,
      opacity: Math.min(1, opacity + 0.1),
    });

    this.eyeWhiteMat = makeMat('#f8fafc', 0.25, 0.02, 0.08, 0);
    this.eyeDarkMat = makeMat('#0f172a', 0.2, 0.05, 0.0, 0);

    this.playerBadgeMat = new THREE.MeshStandardMaterial({
      color: '#84cc16',
      emissive: '#22d3ee',
      emissiveIntensity: 1.45,
      roughness: 0.18,
      metalness: 0.3,
      transparent: isTransparent,
      opacity: Math.min(1, opacity + 0.12),
      depthWrite: opacity > 0.88,
    });

    this.hologramMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 },
        uCoreColor: { value: new THREE.Color('#38bdf8') },
        uRimColorA: { value: new THREE.Color('#22d3ee') },
        uRimColorB: { value: new THREE.Color('#fde047') },
        uFlash: { value: 0 },
      },
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPosition.xyz;
          vNormalView = normalize(normalMatrix * normal);
          vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uCoreColor;
        uniform vec3 uRimColorA;
        uniform vec3 uRimColorB;
        uniform float uFlash;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormalView);
          vec3 V = normalize(vViewPos);
          float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 2.2);
          float scan = 0.92 + 0.08 * sin(vWorldPos.y * 28.0 - uTime * 4.5);
          float goldMix = smoothstep(-0.2, 0.85, N.y) * 0.55;
          vec3 rimCol = mix(uRimColorA, uRimColorB, goldMix);
          vec3 baseCol = mix(uCoreColor * 0.55, rimCol * 1.35, fresnel);
          vec3 finalCol = mix(baseCol, vec3(1.0, 0.32, 0.24), uFlash * 0.75) * scan;
          float alpha = clamp(0.11 + fresnel * 0.68 + uFlash * 0.2, 0.08, 0.85);
          gl_FragColor = vec4(finalCol, alpha);
        }
      `,
    });

    this.scarfMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.04,
      side: THREE.DoubleSide,
      transparent: isTransparent,
      opacity: Math.min(1, opacity + 0.08),
      depthWrite: opacity > 0.88,
    });
    applyWarmFresnelRim(this.scarfMat, 0.42);

    this.baseShirtColor.set(preset.shirtColor);
    this.baseAccentColor.set(preset.accentColor);

    this.group.add(this.proceduralRoot);

    // --- HEAD, EXPRESSIVE FACE, LAYERED HAIR & ACCESSORIES ---
    this.head = new THREE.Group();
    const headMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.158, 20, 18),
      this.skinMat
    );
    headMesh.scale.set(0.96, 1.04, 0.98);
    headMesh.castShadow = castShadow;
    this.head.add(headMesh);

    // Subtle nose + ears
    const noseMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 8, 8),
      this.skinMat
    );
    noseMesh.position.set(0, -0.008, -0.155);
    this.head.add(noseMesh);

    const earGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const lEar = new THREE.Mesh(earGeo, this.skinMat);
    lEar.position.set(-0.15, -0.005, 0.01);
    lEar.scale.set(0.55, 1.0, 0.8);
    const rEar = new THREE.Mesh(earGeo, this.skinMat);
    rEar.position.set(0.15, -0.005, 0.01);
    rEar.scale.set(0.55, 1.0, 0.8);
    this.head.add(lEar, rEar);

    // Expressive stylized eyes & brows (on front -Z face)
    const eyeScleraGeo = new THREE.SphereGeometry(0.028, 10, 10);
    const irisGeo = new THREE.SphereGeometry(0.017, 10, 10);
    const catchlightGeo = new THREE.SphereGeometry(0.006, 6, 6);
    const browGeo = new THREE.BoxGeometry(0.048, 0.012, 0.014);

    for (const side of [-1, 1]) {
      const sclera = new THREE.Mesh(eyeScleraGeo, this.eyeWhiteMat);
      sclera.position.set(side * 0.056, 0.016, -0.132);
      sclera.scale.set(1.0, 1.15, 0.55);
      this.head.add(sclera);

      const iris = new THREE.Mesh(irisGeo, this.eyeDarkMat);
      iris.position.set(side * 0.056, 0.016, -0.145);
      iris.scale.set(1.0, 1.15, 0.55);
      this.head.add(iris);

      const catchlight = new THREE.Mesh(catchlightGeo, this.eyeWhiteMat);
      catchlight.position.set(side * 0.056 + 0.007, 0.025, -0.152);
      this.head.add(catchlight);

      const brow = new THREE.Mesh(browGeo, this.hairMat);
      brow.position.set(side * 0.058, 0.054, -0.136);
      brow.rotation.z = side * -0.12;
      this.head.add(brow);
    }

    // Layered windswept hair crown + back & side tufts
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.168, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
      this.hairMat
    );
    hairCap.position.set(0, 0.018, 0.01);
    hairCap.castShadow = castShadow;
    this.head.add(hairCap);

    const tuftGeo = new THREE.ConeGeometry(0.055, 0.14, 7);
    const tuftSpecs: [number, number, number, number, number, number][] = [
      [0, 0.04, 0.16, 1.15, 0, 0],
      [-0.085, 0.02, 0.14, 1.05, 0, 0.45],
      [0.085, 0.02, 0.14, 1.05, 0, -0.45],
      [-0.12, 0.09, 0.04, 0.3, 0, 0.95],
      [0.12, 0.09, 0.04, 0.3, 0, -0.95],
      [0.03, 0.155, -0.05, -0.55, 0, -0.25],
    ];
    for (const [x, y, z, rx, ry, rz] of tuftSpecs) {
      const tuft = new THREE.Mesh(tuftGeo, this.hairMat);
      tuft.position.set(x, y, z);
      tuft.rotation.set(rx, ry, rz);
      tuft.castShadow = castShadow;
      this.head.add(tuft);
    }

    // Per-preset accessories
    this.accessoryGroups = {
      goggles: this.buildGogglesAccessory(),
      headband: this.buildHeadbandAccessory(),
      visor: this.buildVisorAccessory(),
      cap: this.buildCapAccessory(),
    };
    this.head.add(
      this.accessoryGroups.goggles,
      this.accessoryGroups.headband,
      this.accessoryGroups.visor,
      this.accessoryGroups.cap
    );
    this.setActiveAccessory(preset.accessory ?? 'goggles');
    this.proceduralRoot.add(this.head);

    // --- LAYERED HERO TORSO & TUNIC ---
    this.torsoGroup = new THREE.Group();
    const chestMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.168, 0.3, 10, 18),
      this.shirtMat
    );
    chestMesh.scale.set(1.06, 1.0, 0.86);
    chestMesh.castShadow = castShadow;
    this.torsoGroup.add(chestMesh);

    // Flared adventurer tunic hem
    const tunicHem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.165, 0.215, 0.15, 16),
      this.shirtMat
    );
    tunicHem.position.y = -0.21;
    tunicHem.scale.set(1.04, 1.0, 0.88);
    tunicHem.castShadow = castShadow;
    this.torsoGroup.add(tunicHem);

    // Hem accent trim
    const hemTrim = new THREE.Mesh(
      new THREE.TorusGeometry(0.195, 0.015, 8, 22),
      this.accentMat
    );
    hemTrim.rotation.x = Math.PI / 2;
    hemTrim.position.y = -0.275;
    hemTrim.scale.set(1.04, 0.88, 1);
    this.torsoGroup.add(hemTrim);

    // Shoulder pads
    const shoulderPadGeo = new THREE.SphereGeometry(0.088, 12, 10);
    for (const side of [-1, 1]) {
      const pad = new THREE.Mesh(shoulderPadGeo, this.accentMat);
      pad.position.set(side * 0.2, 0.16, 0);
      pad.scale.set(1.05, 0.72, 0.92);
      pad.castShadow = castShadow;
      this.torsoGroup.add(pad);
    }

    // Utility belt + brass buckle + side pouch
    const belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.178, 0.182, 0.055, 18),
      this.leatherMat
    );
    belt.position.y = -0.125;
    belt.scale.set(1.05, 1, 0.88);
    this.torsoGroup.add(belt);

    const buckle = new THREE.Mesh(
      new THREE.BoxGeometry(0.068, 0.052, 0.03),
      this.glowAccentMat
    );
    buckle.position.set(0, -0.125, -0.155);
    this.torsoGroup.add(buckle);

    const sidePouch = new THREE.Mesh(
      new THREE.BoxGeometry(0.065, 0.085, 0.085),
      this.leatherMat
    );
    sidePouch.position.set(0.19, -0.145, 0.02);
    this.torsoGroup.add(sidePouch);

    // Scarf neck collar
    this.scarfCollar = new THREE.Mesh(
      new THREE.TorusGeometry(0.142, 0.044, 10, 22),
      this.scarfMat
    );
    this.scarfCollar.rotation.x = Math.PI / 2;
    this.scarfCollar.position.set(0, 0.245, 0.005);
    this.torsoGroup.add(this.scarfCollar);

    // Optional glowing P1/P2 collar badge ring (enabled via setPlayerBadge)
    this.collarBadgeRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.168, 0.017, 10, 26),
      this.playerBadgeMat
    );
    this.collarBadgeRing.rotation.x = Math.PI / 2;
    this.collarBadgeRing.position.set(0, 0.255, 0.005);
    this.collarBadgeRing.visible = false;
    this.torsoGroup.add(this.collarBadgeRing);

    this.proceduralRoot.add(this.torsoGroup);

    // --- SCULPTED EXPEDITION BACKPACK (prominent from behind!) ---
    this.backpack = new THREE.Group();
    const packBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.31, 0.14),
      this.leatherMat
    );
    packBody.castShadow = castShadow;
    this.backpack.add(packBody);

    const packFlap = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.095, 0.155),
      this.accentMat
    );
    packFlap.position.set(0, 0.11, 0.005);
    this.backpack.add(packFlap);

    // Top bedroll cylinder
    const bedroll = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.048, 0.27, 12),
      this.shirtMat
    );
    bedroll.rotation.z = Math.PI / 2;
    bedroll.position.set(0, 0.185, 0.01);
    bedroll.castShadow = castShadow;
    this.backpack.add(bedroll);

    // Glowing compass / beacon emblem on back
    const beaconRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.042, 0.01, 8, 18),
      this.glowAccentMat
    );
    beaconRing.position.set(0, 0.02, 0.075);
    this.backpack.add(beaconRing);

    const beaconCore = new THREE.Mesh(
      new THREE.CircleGeometry(0.03, 14),
      this.lensMat
    );
    beaconCore.position.set(0, 0.02, 0.076);
    this.backpack.add(beaconCore);

    // Twin leather backpack straps + lower pocket
    const strapGeo = new THREE.BoxGeometry(0.042, 0.28, 0.03);
    for (const side of [-1, 1]) {
      const strap = new THREE.Mesh(strapGeo, this.leatherMat);
      strap.position.set(side * 0.085, 0.02, -0.078);
      this.backpack.add(strap);
    }

    const packPocket = new THREE.Mesh(
      new THREE.BoxGeometry(0.21, 0.11, 0.055),
      this.pantsMat
    );
    packPocket.position.set(0, -0.085, 0.08);
    this.backpack.add(packPocket);

    this.proceduralRoot.add(this.backpack);

    // --- MULTI-SEGMENT WIND-DRIVEN RIBBON SCARF ---
    const vertCount = (SCARF_SEGMENTS + 1) * (SCARF_COLS + 1);
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];

    for (let i = 0; i < SCARF_SEGMENTS; i++) {
      for (let k = 0; k < SCARF_COLS; k++) {
        const j = i * (SCARF_COLS + 1) + k;
        indices.push(
          j,
          j + 1,
          j + SCARF_COLS + 1,
          j + 1,
          j + SCARF_COLS + 2,
          j + SCARF_COLS + 1
        );
      }
    }

    this.scarfPosAttr = new THREE.BufferAttribute(positions, 3);
    this.scarfPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.scarfColorAttr = new THREE.BufferAttribute(colors, 3);

    this.scarfGeo = new THREE.BufferGeometry();
    this.scarfGeo.setAttribute('position', this.scarfPosAttr);
    this.scarfGeo.setAttribute('color', this.scarfColorAttr);
    this.scarfGeo.setIndex(indices);

    this.scarfMesh = new THREE.Mesh(this.scarfGeo, this.scarfMat);
    this.scarfMesh.frustumCulled = false;
    this.scarfMesh.castShadow = castShadow;
    this.proceduralRoot.add(this.scarfMesh);

    this.updateScarfColors(preset.scarfColor ?? preset.accentColor);

    // --- ARTICULATED LIMBS ---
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
    this.leftForearm = makeLimb(0.05, this.skinMat);
    this.rightUpperArm = makeLimb(0.062, this.shirtMat);
    this.rightForearm = makeLimb(0.05, this.skinMat);

    this.leftThigh = makeLimb(0.082, this.pantsMat);
    this.leftShin = makeLimb(0.066, this.pantsMat);
    this.rightThigh = makeLimb(0.082, this.pantsMat);
    this.rightShin = makeLimb(0.066, this.pantsMat);

    // Articulated explorer gloves with glowing wrist rings
    const makeHand = () => {
      const g = new THREE.Group();
      const palm = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 12, 12),
        this.leatherMat
      );
      const wristGlow = new THREE.Mesh(
        new THREE.TorusGeometry(0.058, 0.018, 8, 16),
        this.glowAccentMat
      );
      wristGlow.rotation.x = Math.PI / 2;
      wristGlow.position.y = 0.045;
      const badgeRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.068, 0.015, 8, 18),
        this.playerBadgeMat
      );
      badgeRing.rotation.x = Math.PI / 2;
      badgeRing.position.y = 0.066;
      badgeRing.visible = false;
      g.add(palm, wristGlow, badgeRing);
      this.proceduralRoot.add(g);
      return { group: g, palm, badgeRing };
    };

    const lHand = makeHand();
    const rHand = makeHand();
    this.leftHandGroup = lHand.group;
    this.rightHandGroup = rHand.group;
    this.leftHandSphere = lHand.palm;
    this.rightHandSphere = rHand.palm;
    this.leftWristBadgeRing = lHand.badgeRing;
    this.rightWristBadgeRing = rHand.badgeRing;

    // Two-tone hiking boots with dark sole + rolled cuff
    const makeBoot = () => {
      const g = new THREE.Group();
      const upper = new THREE.Mesh(
        new THREE.BoxGeometry(0.115, 0.082, 0.21),
        this.leatherMat
      );
      upper.position.set(0, 0.02, -0.02);
      upper.castShadow = castShadow;

      const sole = new THREE.Mesh(
        new THREE.BoxGeometry(0.122, 0.032, 0.225),
        this.bootSoleMat
      );
      sole.position.set(0, -0.032, -0.022);

      const cuff = new THREE.Mesh(
        new THREE.CylinderGeometry(0.068, 0.064, 0.045, 12),
        this.accentMat
      );
      cuff.position.set(0, 0.068, 0.025);

      g.add(upper, sole, cuff);
      this.proceduralRoot.add(g);
      return g;
    };

    this.leftBoot = makeBoot();
    this.rightBoot = makeBoot();
  }

  private buildGogglesAccessory(): THREE.Group {
    const g = new THREE.Group();
    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(0.164, 0.016, 8, 24),
      this.leatherMat
    );
    strap.rotation.x = Math.PI / 2;
    strap.position.y = 0.068;
    g.add(strap);

    const rimGeo = new THREE.TorusGeometry(0.046, 0.012, 8, 18);
    const lensGeo = new THREE.CircleGeometry(0.038, 16);
    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(rimGeo, this.accentMat);
      rim.position.set(side * 0.056, 0.078, -0.148);
      rim.rotation.y = side * -0.18;
      g.add(rim);

      const lens = new THREE.Mesh(lensGeo, this.lensMat);
      lens.position.set(side * 0.056, 0.078, -0.152);
      lens.rotation.y = Math.PI + side * -0.18;
      g.add(lens);
    }
    return g;
  }

  private buildHeadbandAccessory(): THREE.Group {
    const g = new THREE.Group();
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.163, 0.024, 8, 24),
      this.glowAccentMat
    );
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.052;
    g.add(band);

    const emblem = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.034, 0.018),
      this.accentMat
    );
    emblem.position.set(0, 0.054, -0.164);
    g.add(emblem);

    // Trailing cloth knot & tails on back (+Z)
    const tails = new THREE.Group();
    tails.position.set(0, 0.048, 0.166);
    const knot = new THREE.Mesh(
      new THREE.SphereGeometry(0.026, 8, 8),
      this.glowAccentMat
    );
    tails.add(knot);

    const tailGeo = new THREE.BoxGeometry(0.032, 0.16, 0.012);
    const leftTail = new THREE.Mesh(tailGeo, this.glowAccentMat);
    leftTail.position.set(-0.024, -0.07, 0.03);
    leftTail.rotation.set(0.35, 0, 0.22);
    const rightTail = new THREE.Mesh(tailGeo, this.glowAccentMat);
    rightTail.position.set(0.024, -0.085, 0.04);
    rightTail.rotation.set(0.45, 0, -0.2);
    tails.add(leftTail, rightTail);
    g.add(tails);
    this.headbandTails = tails;
    return g;
  }

  private buildVisorAccessory(): THREE.Group {
    const g = new THREE.Group();
    const visorBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.168, 0.168, 0.058, 20, 1, true, Math.PI * 0.65, Math.PI * 0.7),
      this.lensMat
    );
    visorBand.position.set(0, 0.024, 0.004);
    g.add(visorBand);

    const frame = new THREE.Mesh(
      new THREE.TorusGeometry(0.164, 0.013, 8, 24),
      this.bootSoleMat
    );
    frame.rotation.x = Math.PI / 2;
    frame.position.y = 0.045;
    g.add(frame);

    const nodeGeo = new THREE.SphereGeometry(0.022, 8, 8);
    for (const side of [-1, 1]) {
      const node = new THREE.Mesh(nodeGeo, this.glowAccentMat);
      node.position.set(side * 0.164, 0.032, 0);
      g.add(node);
    }
    return g;
  }

  private buildCapAccessory(): THREE.Group {
    const g = new THREE.Group();
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.172, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
      this.accentMat
    );
    dome.position.set(0, 0.045, 0.005);
    g.add(dome);

    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.18, 0.018, 16, 1, false, Math.PI * 0.72, Math.PI * 0.56),
      this.bootSoleMat
    );
    brim.position.set(0, 0.052, -0.065);
    brim.rotation.x = 0.12;
    g.add(brim);

    const badge = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.024, 0),
      this.glowAccentMat
    );
    badge.position.set(0, 0.11, -0.155);
    g.add(badge);
    return g;
  }

  private setActiveAccessory(kind: AccessoryKind): void {
    (Object.keys(this.accessoryGroups) as AccessoryKind[]).forEach((k) => {
      this.accessoryGroups[k].visible = k === kind;
    });
  }

  private updateScarfColors(scarfHex: string): void {
    this.tmpColorA.set(scarfHex);
    this.tmpColorB.copy(this.tmpColorA).offsetHSL(0, 0.05, 0.12);

    const arr = this.scarfColorAttr.array as Float32Array;
    for (let i = 0; i <= SCARF_SEGMENTS; i++) {
      const isStripe = i === SCARF_SEGMENTS - 3 || i === SCARF_SEGMENTS - 2;
      for (let k = 0; k <= SCARF_COLS; k++) {
        const j = (i * (SCARF_COLS + 1) + k) * 3;
        const c = isStripe
          ? this.tmpColorGold
          : k === 0 || k === SCARF_COLS
            ? this.tmpColorB
            : this.tmpColorA;
        arr[j] = c.r;
        arr[j + 1] = c.g;
        arr[j + 2] = c.b;
      }
    }
    this.scarfColorAttr.needsUpdate = true;

    // Also tint the scarf collar mesh via vertex-less fallback color? Wait: scarfMat uses vertexColors!
    // Give scarfCollar its own vertex color buffer so it matches scarfHex cleanly.
    const collarGeo = this.scarfCollar.geometry;
    const count = collarGeo.attributes.position.count;
    let collarColor = collarGeo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!collarColor) {
      collarColor = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
      collarGeo.setAttribute('color', collarColor);
    }
    const cArr = collarColor.array as Float32Array;
    for (let i = 0; i < count; i++) {
      cArr[i * 3] = this.tmpColorA.r;
      cArr[i * 3 + 1] = this.tmpColorA.g;
      cArr[i * 3 + 2] = this.tmpColorA.b;
    }
    collarColor.needsUpdate = true;
  }

  private updateScarfRibbon(dt: number, duckAmount: number): void {
    const windLerp = Math.min(1, dt * 6);
    this.currentWindSpeed += (this.targetWindSpeed - this.currentWindSpeed) * windLerp;

    const speed = Math.max(0.35, this.currentWindSpeed);
    const t = this.animTime * (1.35 + speed * 1.35);
    const waveFreq = 5.0;
    // Heroic 1.05m..1.42m flowing scarf streaming cleanly backward (+Z) behind the backpack
    const length = 1.05 + speed * 0.32;
    const whipX = -this.currentLean * 0.42 - this.currentRoll * 0.48;
    const dropLift = Math.max(-0.18, Math.min(0.45, -this.verticalVel * 0.085));

    // Anchor cleanly behind the neck collar and just over the backpack bedroll (zero clipping!)
    this.tmpOffset.set(0.03, 0.25, 0.20).applyQuaternion(this.torsoGroup.quaternion);
    const ax = this.torsoGroup.position.x + this.tmpOffset.x;
    const ay = this.torsoGroup.position.y + this.tmpOffset.y;
    const az = this.torsoGroup.position.z + this.tmpOffset.z;

    const posArr = this.scarfPosAttr.array as Float32Array;

    for (let i = 0; i <= SCARF_SEGMENTS; i++) {
      const s = i / SCARF_SEGMENTS;
      const s2 = s * s;
      const wave = waveFreq * t - 6.2 * s;
      const swayX = (0.065 + 0.05 * speed) * s * Math.sin(wave * 0.85);
      const waveY = (0.06 + 0.04 * speed) * s * Math.sin(wave * 1.15);
      const twist = 0.38 * Math.sin(wave * 0.78) + 0.18 * Math.cos(2.8 * t - 4.2 * s);

      // Smooth arch right over the backpack top, then graceful wind-swept stream backward
      const clearPackArc = Math.sin(Math.min(1, s * 2.4) * Math.PI) * 0.085;

      const cx =
        ax +
        s * 0.06 +
        s2 * whipX +
        swayX;
      const cy =
        ay +
        clearPackArc +
        s * (-0.08 + 0.07 * speed + dropLift + duckAmount * 0.12) +
        waveY;
      const cz =
        az +
        s * length +
        0.035 * s * Math.cos(wave * 0.7);

      const halfWidth = 0.064 + 0.034 * Math.sin(Math.PI * s);

      for (let k = 0; k <= SCARF_COLS; k++) {
        const v = (k / SCARF_COLS) * 2 - 1; // -1..+1
        const edge = v * halfWidth;
        const notch =
          i >= SCARF_SEGMENTS - 2
            ? (1 - Math.abs(v)) * (i - SCARF_SEGMENTS + 2) * 0.045
            : 0;

        const idx = (i * (SCARF_COLS + 1) + k) * 3;
        posArr[idx] = cx + edge * Math.cos(twist);
        posArr[idx + 1] = cy + edge * Math.sin(twist);
        posArr[idx + 2] = cz - notch;
      }
    }

    this.scarfPosAttr.needsUpdate = true;
    this.scarfGeo.computeVertexNormals();

    if (this.headbandTails && this.accessoryGroups.headband.visible) {
      this.headbandTails.rotation.x = 0.25 + speed * 0.6 + Math.sin(t * 4.2) * 0.18;
      this.headbandTails.rotation.z = whipX * 0.5;
    }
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

    this.updateScarfColors(preset.scarfColor ?? preset.accentColor);
    this.setActiveAccessory(preset.accessory ?? 'goggles');
  }

  public setMode(mode: AvatarMode): void {
    this.mode = mode;
  }

  public getMode(): AvatarMode {
    return this.mode;
  }

  public setWindSpeed(speedNorm: number): void {
    this.targetWindSpeed = Math.max(0, Math.min(1.5, speedNorm));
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
   * Highlights the avatar with a distinct glowing 2P collar & wrist ring accent:
   * P1 (slot 0) = bright lime/cyan; P2 (slot 1) = vibrant orange/magenta.
   */
  public setPlayerBadge(slot: PlayerSlot): void {
    this.playerBadgeSlot = slot;
    if (slot === 0) {
      this.playerBadgeMat.color.set('#84cc16');
      this.playerBadgeMat.emissive.set('#22d3ee');
      this.hologramMat.uniforms.uRimColorA.value.set('#22d3ee');
      this.hologramMat.uniforms.uRimColorB.value.set('#a3e635');
    } else {
      this.playerBadgeMat.color.set('#f97316');
      this.playerBadgeMat.emissive.set('#e879f9');
      this.hologramMat.uniforms.uRimColorA.value.set('#fb923c');
      this.hologramMat.uniforms.uRimColorB.value.set('#f472b6');
    }
    this.playerBadgeMat.emissiveIntensity = 1.5;
    const showRings = !this.hologramMode;
    this.collarBadgeRing.visible = showRings;
    this.leftWristBadgeRing.visible = showRings;
    this.rightWristBadgeRing.visible = showRings;
  }

  /**
   * Transforms the avatar into a sleek, translucent Fresnel glass/hologram explorer
   * (ideal for Rally Ball so incoming balls remain crystal clear right through the body).
   */
  public setHologramMode(enabled: boolean): void {
    if (this.hologramMode === enabled) return;
    this.hologramMode = enabled;

    if (enabled) {
      this.proceduralRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (!this.savedMaterials.has(obj)) {
            this.savedMaterials.set(obj, obj.material);
          }
          obj.material = this.hologramMat;
        }
      });
      // Hide extra wrist/collar rings in hologram mode for a clean glass silhouette
      this.collarBadgeRing.visible = false;
      this.leftWristBadgeRing.visible = false;
      this.rightWristBadgeRing.visible = false;
    } else {
      this.savedMaterials.forEach((origMat, mesh) => {
        mesh.material = origMat;
      });
      this.savedMaterials.clear();
      if (this.playerBadgeSlot !== null) {
        this.collarBadgeRing.visible = true;
        this.leftWristBadgeRing.visible = true;
        this.rightWristBadgeRing.visible = true;
      }
    }
  }

  /**
   * Enables gentle Zero-G floating leg tuck and arm-flap responsiveness for Raumknall.
   */
  public setZeroGravity(enabled: boolean): void {
    this.zeroGravity = enabled;
    if (!enabled) {
      this.flightVel.set(0, 0, 0);
      this.smoothFlightVel.set(0, 0, 0);
    }
  }

  /**
   * Sets current 3D Zero-G flight velocity so the avatar smoothly pitches and banks
   * into the travel direction while floating in Raumknall.
   */
  public setFlightVelocity(vx: number, vy: number, vz: number): void {
    this.flightVel.set(vx, vy, vz);
  }

  /**
   * Optional hook for attaching a future VRM avatar adapter (`@pixiv/three-vrm`).
   * Passing `null` restores the built-in procedural hero avatar.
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

  private updateReactions(dt: number, armsSpread: boolean): void {
    this.animTime += dt;

    if (this.hitTimer > 0) {
      this.hitTimer = Math.max(0, this.hitTimer - dt);
    }
    if (this.celebrateTimer > 0) {
      this.celebrateTimer = Math.max(0, this.celebrateTimer - dt);
    }

    const lerpAlpha = Math.min(1, dt * 12);
    this.currentRoll += (this.targetRoll - this.currentRoll) * lerpAlpha;
    this.currentPitch += (this.targetPitch - this.currentPitch) * lerpAlpha;
    this.smoothFlightVel.lerp(this.flightVel, Math.min(1, dt * 8));

    let wobbleZ = 0;
    let recoilX = 0;
    if (this.hitTimer > 0) {
      const t = this.hitTimer / 0.55;
      wobbleZ = Math.sin(t * Math.PI * 6) * 0.18 * t;
      recoilX = -0.25 * t;
    }

    let flightBankZ = 0;
    let flightPitchX = 0;
    if (this.zeroGravity) {
      // Smooth lateral banking on vx
      flightBankZ = Math.max(-0.38, Math.min(0.38, -this.smoothFlightVel.x * 0.15));
      // Avatar faces -Z: forward breaststroke (vz < 0) pitches forward (-X) into sleek swimmer posture;
      // treading upward (vy > 0) uprights gracefully; reverse-rowing (vz > 0) leans slightly back.
      const forwardSwim = Math.max(0, -this.smoothFlightVel.z);
      const backwardRow = Math.max(0, this.smoothFlightVel.z);
      const upwardLift = Math.max(0, this.smoothFlightVel.y);
      const diveDown = Math.max(0, -this.smoothFlightVel.y - 1.1);
      const targetSwimmerPitch =
        -forwardSwim * 0.24 - diveDown * 0.14 + backwardRow * 0.14 + upwardLift * 0.11;
      flightPitchX = Math.max(-0.52, Math.min(0.3, targetSwimmerPitch));
    }

    this.group.rotation.set(
      this.currentPitch + recoilX + flightPitchX,
      0,
      this.currentRoll + wobbleZ + flightBankZ
    );

    if (this.hologramMode) {
      this.hologramMat.uniforms.uTime.value = this.animTime;
      this.hologramMat.uniforms.uFlash.value =
        this.hitTimer > 0
          ? Math.sin((this.hitTimer / 0.55) * Math.PI * 5) * 0.5 + 0.5
          : 0;
    }

    if (this.hitTimer > 0) {
      const flash = Math.sin((this.hitTimer / 0.55) * Math.PI * 5) * 0.5 + 0.5;
      this.shirtMat.emissive.copy(this.hitEmissiveColor);
      this.shirtMat.emissiveIntensity = 0.25 + flash * 0.95;
      this.glowAccentMat.emissive.copy(this.hitEmissiveColor);
      this.glowAccentMat.emissiveIntensity = 1.5;
    } else if (this.celebrateTimer > 0) {
      const pulse = Math.sin(this.animTime * 18) * 0.5 + 0.5;
      this.shirtMat.emissive.copy(this.baseShirtColor);
      this.shirtMat.emissiveIntensity = 0.18 + pulse * 0.25;
      this.glowAccentMat.emissive.copy(this.celebrateEmissiveColor);
      this.glowAccentMat.emissiveIntensity = 1.3 + pulse * 0.8;
    } else {
      this.shirtMat.emissive.copy(this.baseShirtColor);
      this.shirtMat.emissiveIntensity = 0.09;
      this.glowAccentMat.emissive.copy(this.baseAccentColor);
      this.glowAccentMat.emissiveIntensity = armsSpread ? 1.65 : 1.05;
    }

    const handScale = armsSpread || this.celebrateTimer > 0 ? 1.24 : 1.0;
    this.leftHandGroup.scale.setScalar(handScale);
    this.rightHandGroup.scale.setScalar(handScale);

    if (this.playerBadgeSlot !== null) {
      const badgePulse = 1.35 + Math.sin(this.animTime * 4.5) * 0.25;
      this.playerBadgeMat.emissiveIntensity = badgePulse;
    }
  }

  private applyProceduralPose(pose: PoseState): void {
    const isRaft = this.mode === 'raft';
    const isZeroG = this.zeroGravity;
    const duck =
      pose.stance === 'ducking'
        ? Math.max(0.68, pose.duckAmount)
        : pose.duckAmount * 0.5;
    const jump =
      pose.stance === 'jumping' ? Math.max(0.72, pose.jumpHeight) : 0;
    const lean = pose.leanX;
    const celeb =
      this.celebrateTimer > 0
        ? Math.sin((1 - this.celebrateTimer / 1.1) * Math.PI)
        : 0;

    const stanceCrouch = isZeroG
      ? 0.06
      : (isRaft ? 0.11 : 0) + duck * 0.42;
    const stanceWidth = isZeroG ? 0.145 : isRaft ? 0.19 : 0.135;
    const bob = isZeroG
      ? Math.sin(this.animTime * 2.4) * 0.065
      : isRaft
        ? Math.sin(this.animTime * 5.2) * 0.024
        : Math.sin(this.animTime * 3.8) * 0.012;

    const hipY = Math.max(
      0.45,
      (isZeroG ? 0.96 : 0.88) - stanceCrouch + bob + celeb * 0.08
    );
    const torsoTiltX = lean * 0.22;
    const torsoForwardZ = isZeroG
      ? -0.06 - Math.sin(this.animTime * 1.9) * 0.03
      : -duck * 0.24 - (isRaft ? 0.05 : 0);
    const shY = hipY + (0.46 - (isZeroG ? 0.02 : duck * 0.09));

    if (isZeroG) {
      // Sleek swimmer/diver floating legs with responsive flutter-kick when swimming forward/up
      const swimIntensity = Math.min(
        1,
        Math.hypot(this.smoothFlightVel.z, Math.max(0, this.smoothFlightVel.y)) * 0.45
      );
      const forwardStream = Math.max(0, Math.min(0.28, -this.smoothFlightVel.z * 0.12));
      const kickFreq = 2.4 + swimIntensity * 5.2;
      const kickAmp = 0.065 + swimIntensity * 0.06;
      const driftL = Math.sin(this.animTime * kickFreq) * kickAmp;
      const driftR = Math.sin(this.animTime * kickFreq + Math.PI) * kickAmp;
      const climbTuck = Math.max(-0.08, Math.min(0.14, this.smoothFlightVel.y * 0.05));
      this.pLKn.set(
        -stanceWidth * 1.08 + lean * 0.06,
        hipY - 0.27 + driftL * 0.45 + climbTuck,
        0.16 + forwardStream * 0.7 + driftL * 0.4
      );
      this.pRKn.set(
        stanceWidth * 1.08 + lean * 0.06,
        hipY - 0.29 + driftR * 0.45 + climbTuck,
        0.19 + forwardStream * 0.7 + driftR * 0.4
      );
      this.pLAk.set(
        -stanceWidth * 0.94 + lean * 0.04,
        hipY - 0.54 + driftL + climbTuck * 1.25,
        0.4 + forwardStream * 1.15 + driftL * 0.65
      );
      this.pRAk.set(
        stanceWidth * 0.94 + lean * 0.04,
        hipY - 0.51 + driftR + climbTuck * 1.25,
        0.43 + forwardStream * 1.15 + driftR * 0.65
      );
    } else {
      const ankleY = 0.08 + jump * 0.15;
      const kneeBendZ = -0.05 - stanceCrouch * 0.36 - jump * 0.24;
      const kneeY = (hipY + ankleY) * 0.52 + jump * 0.09;

      this.pLAk.set(-stanceWidth, ankleY, 0.02);
      this.pRAk.set(stanceWidth, ankleY, 0.02);
      this.pLKn.set(-stanceWidth * 1.05 + lean * 0.04, kneeY, kneeBendZ);
      this.pRKn.set(stanceWidth * 1.05 + lean * 0.04, kneeY, kneeBendZ);
    }

    this.pLHp.set(-0.12 + torsoTiltX * 0.35, hipY, 0);
    this.pRHp.set(0.12 + torsoTiltX * 0.35, hipY, 0);

    this.pLSh.set(-0.22 + torsoTiltX, shY, torsoForwardZ);
    this.pRSh.set(0.22 + torsoTiltX, shY, torsoForwardZ);
    this.pNose.set(
      torsoTiltX * 1.12,
      shY + 0.23 - duck * 0.05,
      torsoForwardZ - 0.03
    );

    const counterRoll = this.currentRoll + lean * 0.45;
    const spreadFactor = pose.armsSpread || pose.hoverSpread ? 1 : 0;

    if (celeb > 0.05) {
      const wave = Math.sin(this.animTime * 16) * 0.08;
      this.pLElb.set(-0.36 + torsoTiltX, shY + 0.16, torsoForwardZ - 0.04);
      this.pLWri.set(-0.46 + torsoTiltX, shY + 0.45 + wave, torsoForwardZ - 0.08);
      this.pRElb.set(0.36 + torsoTiltX, shY + 0.16, torsoForwardZ - 0.04);
      this.pRWri.set(0.46 + torsoTiltX, shY + 0.45 - wave, torsoForwardZ - 0.08);
    } else if (isZeroG) {
      const flap = this.currentFlapImpulse;
      const flapAngle =
        flap > 0.04
          ? Math.sin(this.animTime * 18) * 0.26 * flap
          : Math.sin(this.animTime * 2.6) * 0.04;
      const wingReach = pose.hoverSpread ? 0.72 : 0.56 + flap * 0.12;
      const elbowReach = wingReach * 0.62;
      this.pLElb.set(
        -elbowReach + torsoTiltX,
        shY + 0.03 + flapAngle * 0.6,
        torsoForwardZ - 0.05
      );
      this.pLWri.set(
        -wingReach + torsoTiltX,
        shY + 0.08 + flapAngle,
        torsoForwardZ - 0.1
      );
      this.pRElb.set(
        elbowReach + torsoTiltX,
        shY + 0.03 + flapAngle * 0.6,
        torsoForwardZ - 0.05
      );
      this.pRWri.set(
        wingReach + torsoTiltX,
        shY + 0.08 + flapAngle,
        torsoForwardZ - 0.1
      );
    } else if (spreadFactor > 0) {
      this.pLElb.set(-0.46 + torsoTiltX, shY + 0.02, torsoForwardZ - 0.05);
      this.pLWri.set(-0.74 + torsoTiltX, shY + 0.08, torsoForwardZ - 0.08);
      this.pRElb.set(0.46 + torsoTiltX, shY + 0.02, torsoForwardZ - 0.05);
      this.pRWri.set(0.74 + torsoTiltX, shY + 0.08, torsoForwardZ - 0.08);
    } else if (jump > 0.2) {
      this.pLElb.set(-0.38 + torsoTiltX, shY + 0.06, torsoForwardZ - 0.08);
      this.pLWri.set(-0.5 + torsoTiltX, shY + 0.28, torsoForwardZ - 0.16);
      this.pRElb.set(0.38 + torsoTiltX, shY + 0.06, torsoForwardZ - 0.08);
      this.pRWri.set(0.5 + torsoTiltX, shY + 0.28, torsoForwardZ - 0.16);
    } else if (isRaft) {
      const leftLift = Math.max(-0.18, Math.min(0.28, -counterRoll * 0.36));
      const rightLift = Math.max(-0.18, Math.min(0.28, counterRoll * 0.36));
      this.pLElb.set(
        -0.38 + torsoTiltX,
        shY - 0.11 + leftLift * 0.6,
        torsoForwardZ - 0.05
      );
      this.pLWri.set(
        -0.57 + torsoTiltX,
        shY - 0.13 + leftLift,
        torsoForwardZ - 0.12
      );
      this.pRElb.set(
        0.38 + torsoTiltX,
        shY - 0.11 + rightLift * 0.6,
        torsoForwardZ - 0.05
      );
      this.pRWri.set(
        0.57 + torsoTiltX,
        shY - 0.13 + rightLift,
        torsoForwardZ - 0.12
      );
    } else {
      this.pLElb.set(-0.33 + torsoTiltX, shY - 0.24, torsoForwardZ - 0.02);
      this.pLWri.set(
        -0.38 + torsoTiltX,
        shY - 0.44 + duck * 0.18,
        torsoForwardZ - 0.1
      );
      this.pRElb.set(0.33 + torsoTiltX, shY - 0.24, torsoForwardZ - 0.02);
      this.pRWri.set(
        0.38 + torsoTiltX,
        shY - 0.44 + duck * 0.18,
        torsoForwardZ - 0.1
      );
    }

    this.applyJointPositions();
  }

  private applyJointPositions(): void {
    const midSh = this.tmpA.addVectors(this.pLSh, this.pRSh).multiplyScalar(0.5);
    const midHp = this.tmpB.addVectors(this.pLHp, this.pRHp).multiplyScalar(0.5);

    // Head
    this.head.position.set(
      this.pNose.x,
      Math.max(midSh.y + 0.17, this.pNose.y),
      this.pNose.z
    );

    // Torso Group & Backpack
    this.torsoGroup.position.addVectors(midSh, midHp).multiplyScalar(0.5);
    this.tmpTorsoDir.subVectors(midSh, midHp);
    if (this.tmpTorsoDir.lengthSq() < 0.0001) {
      this.tmpTorsoDir.set(0, 1, 0);
    } else {
      this.tmpTorsoDir.normalize();
    }
    this.quat.setFromUnitVectors(this.upVec, this.tmpTorsoDir);
    this.torsoGroup.quaternion.copy(this.quat);

    this.tmpOffset.set(0, 0.03, 0.165).applyQuaternion(this.quat);
    this.backpack.position.copy(this.torsoGroup.position).add(this.tmpOffset);
    this.backpack.quaternion.copy(this.quat);

    // Arms & Gloves
    this.placeSegment(this.leftUpperArm, this.pLSh, this.pLElb);
    this.placeSegment(this.leftForearm, this.pLElb, this.pLWri);
    this.placeSegment(this.rightUpperArm, this.pRSh, this.pRElb);
    this.placeSegment(this.rightForearm, this.pRElb, this.pRWri);
    this.leftHandGroup.position.copy(this.pLWri);
    this.rightHandGroup.position.copy(this.pRWri);

    // Legs & Boots
    this.placeSegment(this.leftThigh, this.pLHp, this.pLKn);
    this.placeSegment(this.leftShin, this.pLKn, this.pLAk);
    this.placeSegment(this.rightThigh, this.pRHp, this.pRKn);
    this.placeSegment(this.rightShin, this.pRKn, this.pRAk);

    this.leftBoot.position.set(
      this.pLAk.x,
      Math.max(0.055, this.pLAk.y - 0.02),
      this.pLAk.z - 0.02
    );
    this.rightBoot.position.set(
      this.pRAk.x,
      Math.max(0.055, this.pRAk.y - 0.02),
      this.pRAk.z - 0.02
    );
  }

  /**
   * Computes a direction-only bone endpoint strictly rooted at `parent` with exact `boneLen`
   * from two MediaPipe landmarks. Guarantees limbs can NEVER detach or stretch!
   */
  private placeBoneFromLandmarks(
    parent: THREE.Vector3,
    lmFrom: { x: number; y: number; z: number },
    lmTo: { x: number; y: number; z: number },
    boneLen: number,
    out: THREE.Vector3
  ): void {
    const dx = lmTo.x - lmFrom.x;
    const dy = -(lmTo.y - lmFrom.y); // MediaPipe Y is top-down -> Three.js Y is up
    const dz = Math.max(-0.4, Math.min(0.4, (lmTo.z - lmFrom.z) * 0.45));
    this.tmpLmDir.set(dx, dy, dz);
    if (this.tmpLmDir.lengthSq() < 0.0001) {
      this.tmpLmDir.set(0, -1, 0);
    } else {
      this.tmpLmDir.normalize();
    }
    out.copy(parent).addScaledVector(this.tmpLmDir, boneLen);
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

    // Track vertical velocity, flap impulse & lean for scarf/Zero-G physics
    const rawVel = (jumpVisualY - this.prevJumpY) / safeDt;
    this.verticalVel += (rawVel - this.verticalVel) * Math.min(1, safeDt * 10);
    this.prevJumpY = jumpVisualY;
    this.currentLean += (pose.leanX - this.currentLean) * Math.min(1, safeDt * 10);
    const targetFlap = pose.flapImpulse ?? 0;
    this.currentFlapImpulse +=
      (targetFlap - this.currentFlapImpulse) * Math.min(1, safeDt * 14);

    this.updateReactions(safeDt, Boolean(pose.armsSpread || pose.hoverSpread));

    if (this.vrmAdapter) {
      this.vrmAdapter.updateFromPose(pose, this.mode, safeDt);
      return;
    }

    // 1. Always compute the rigid, grounded Pelvis -> Torso -> Shoulders/Head baseline first.
    // This guarantees head, torso, backpack, shoulders, and hips can NEVER separate!
    this.applyProceduralPose(pose);

    const lms = pose.landmarks;
    if (!pose.detected || lms.length < 29) {
      this.hasSmoothLimbs = false;
      this.updateScarfRibbon(safeDt, pose.duckAmount);
      return;
    }

    // In Demo Mode, keep procedural Zero-G / celebration poses, otherwise drive expressive
    // fixed-bone FK arms toward the demo landmarks so 1000 Lecks & Rally Ball visibly reach!
    if (pose.demoMode && (this.zeroGravity || this.celebrateTimer > 0)) {
      this.hasSmoothLimbs = false;
      this.updateScarfRibbon(safeDt, pose.duckAmount);
      return;
    }

    // Fixed anatomical bone lengths
    const UPPER_ARM_LEN = 0.28;
    const FOREARM_LEN = 0.26;
    const THIGH_LEN = 0.40;
    const SHIN_LEN = 0.38;
    const damp = Math.min(1, safeDt * 14);

    const lSh = lms[LM.LEFT_SHOULDER];
    const rSh = lms[LM.RIGHT_SHOULDER];
    const lElb = lms[LM.LEFT_ELBOW];
    const rElb = lms[LM.RIGHT_ELBOW];
    const lWri = lms[LM.LEFT_WRIST];
    const rWri = lms[LM.RIGHT_WRIST];
    const lHip = lms[LM.LEFT_HIP];
    const rHip = lms[LM.RIGHT_HIP];
    const lKnee = lms[LM.LEFT_KNEE];
    const rKnee = lms[LM.RIGHT_KNEE];
    const lAnk = lms[LM.LEFT_ANKLE];
    const rAnk = lms[LM.RIGHT_ANKLE];

    // 2. Drive Left & Right Arms strictly via normalized landmark directions * fixed bone lengths
    // rooted at rigid shoulder anchors pLSh / pRSh (falling back smoothly to procedural pose if occluded)
    if (lSh.visibility >= 0.45 && lElb.visibility >= 0.45) {
      this.placeBoneFromLandmarks(this.pLSh, lSh, lElb, UPPER_ARM_LEN, this.tmpA);
      if (lWri.visibility >= 0.45) {
        this.placeBoneFromLandmarks(this.tmpA, lElb, lWri, FOREARM_LEN, this.tmpB);
      } else {
        this.tmpB.copy(this.pLWri);
      }
      if (!this.hasSmoothLimbs) {
        this.smoothLElb.copy(this.tmpA);
        this.smoothLWri.copy(this.tmpB);
      } else {
        this.smoothLElb.lerp(this.tmpA, damp);
        this.smoothLWri.lerp(this.tmpB, damp);
      }
      this.pLElb.copy(this.smoothLElb);
      this.pLWri.copy(this.smoothLWri);
    } else {
      this.smoothLElb.copy(this.pLElb);
      this.smoothLWri.copy(this.pLWri);
    }

    if (rSh.visibility >= 0.45 && rElb.visibility >= 0.45) {
      this.placeBoneFromLandmarks(this.pRSh, rSh, rElb, UPPER_ARM_LEN, this.tmpA);
      if (rWri.visibility >= 0.45) {
        this.placeBoneFromLandmarks(this.tmpA, rElb, rWri, FOREARM_LEN, this.tmpB);
      } else {
        this.tmpB.copy(this.pRWri);
      }
      if (!this.hasSmoothLimbs) {
        this.smoothRElb.copy(this.tmpA);
        this.smoothRWri.copy(this.tmpB);
      } else {
        this.smoothRElb.lerp(this.tmpA, damp);
        this.smoothRWri.lerp(this.tmpB, damp);
      }
      this.pRElb.copy(this.smoothRElb);
      this.pRWri.copy(this.smoothRWri);
    } else {
      this.smoothRElb.copy(this.pRElb);
      this.smoothRWri.copy(this.pRWri);
    }
    this.hasSmoothLimbs = true;

    // 3. Legs: use grounded procedural stance legs whenever in Zero-G, ducking, OR any lower-body landmark
    // has visibility < 0.55 (common on iPad/table cameras!). Otherwise use strict fixed-bone FK.
    const legsVisible =
      !pose.demoMode &&
      !this.zeroGravity &&
      pose.stance !== 'ducking' &&
      Math.min(
        lHip.visibility,
        rHip.visibility,
        lKnee.visibility,
        rKnee.visibility,
        lAnk.visibility,
        rAnk.visibility
      ) >= 0.55;

    if (legsVisible) {
      this.placeBoneFromLandmarks(this.pLHp, lHip, lKnee, THIGH_LEN, this.pLKn);
      this.placeBoneFromLandmarks(this.pLKn, lKnee, lAnk, SHIN_LEN, this.pLAk);
      this.placeBoneFromLandmarks(this.pRHp, rHip, rKnee, THIGH_LEN, this.pRKn);
      this.placeBoneFromLandmarks(this.pRKn, rKnee, rAnk, SHIN_LEN, this.pRAk);
      this.pLAk.y = Math.max(0.06, this.pLAk.y);
      this.pRAk.y = Math.max(0.06, this.pRAk.y);
    }

    if (this.mode === 'raft') {
      const balanceBias = this.currentRoll * 0.14;
      this.pLWri.y += Math.max(-0.1, Math.min(0.14, -balanceBias));
      this.pRWri.y += Math.max(-0.1, Math.min(0.14, balanceBias));
    }

    if (this.celebrateTimer > 0) {
      const lift = Math.sin((1 - this.celebrateTimer / 1.1) * Math.PI) * 0.25;
      this.pLWri.y += lift;
      this.pRWri.y += lift;
    }

    this.applyJointPositions();
    this.updateScarfRibbon(safeDt, pose.duckAmount);
  }

  public dispose(): void {
    if (this.hologramMode) {
      this.setHologramMode(false);
    }
    this.hologramMat.dispose();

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
