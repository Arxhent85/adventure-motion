import * as THREE from 'three';
import {
  saveHighscore,
  type AvatarPreset,
  type HudSnapshot,
  type MedalTier,
  type PlayableDisciplineId,
  type RunResult,
  type TrackDifficulty,
} from '../types/game';
import {
  computeMedalFromThresholds,
  type DifficultyTuning,
  type MiniGameScene,
  type MiniGameSceneOptions,
} from './MiniGameScene';
import { AvatarRig } from './AvatarRig';
import { GraphicsPipeline } from './GraphicsPipeline';
import { SkyEnvironment } from './SkyEnvironment';
import { WaterSurface } from './WaterShader';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import { highlightEngine } from '../photos/HighlightEngine';

type ObstacleKind = 'duck' | 'jump' | 'dodge-right' | 'dodge-left';

interface ObstacleItem {
  kind: ObstacleKind;
  group: THREE.Group;
  z: number;
  resolved: boolean;
}

interface CoinItem {
  mesh: THREE.Mesh;
  x: number;
  baseY: number;
  y: number;
  z: number;
  phase: number;
  collected: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  isRing?: boolean;
}

interface ScrolledTransform {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rx: number;
  ry: number;
  rz: number;
}

interface SpeedlineItem {
  angle: number;
  radius: number;
  z: number;
  speedMul: number;
  length: number;
}

const DIFFICULTY_CONFIG: Record<TrackDifficulty, DifficultyTuning> = {
  basic: {
    durationSec: 60,
    baseSpeed: 18,
    maxSpeed: 28,
    spawnIntervalZ: 24,
    medalThresholds: [800, 1600, 2600, 3800],
  },
  intermediate: {
    durationSec: 75,
    baseSpeed: 22,
    maxSpeed: 34,
    spawnIntervalZ: 21,
    medalThresholds: [1200, 2400, 3800, 5200],
  },
  advanced: {
    durationSec: 90,
    baseSpeed: 26,
    maxSpeed: 40,
    spawnIntervalZ: 18.5,
    medalThresholds: [1600, 3200, 5000, 7000],
  },
  endless: {
    durationSec: 9999,
    baseSpeed: 21,
    maxSpeed: 44,
    spawnIntervalZ: 20,
    medalThresholds: [1000, 2200, 4000, 6500],
  },
};

export function computeMedal(score: number, diff: TrackDifficulty): MedalTier {
  return computeMedalFromThresholds(score, DIFFICULTY_CONFIG[diff].medalThresholds);
}

export class ReflexRidgeScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'reflex-ridge';

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pipeline: GraphicsPipeline;
  private sky: SkyEnvironment;
  private water: WaterSurface;
  private avatar: AvatarRig;
  private cartGroup: THREE.Group;

  private difficulty: TrackDifficulty;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // Instanced scrolling canyon props (zero per-frame allocations)
  private readonly dummy = new THREE.Object3D();
  private tieInstances!: THREE.InstancedMesh;
  private tiePositions: number[] = [];
  private pillarInstances!: THREE.InstancedMesh;
  private pillarPositions: number[] = [];

  private mesaInstances!: THREE.InstancedMesh;
  private mesaData: ScrolledTransform[] = [];
  private rockInstances!: THREE.InstancedMesh;
  private rockData: ScrolledTransform[] = [];
  private treeTrunkInstances!: THREE.InstancedMesh;
  private treeCone1Instances!: THREE.InstancedMesh;
  private treeCone2Instances!: THREE.InstancedMesh;
  private treeData: ScrolledTransform[] = [];
  private cactusInstances!: THREE.InstancedMesh;
  private cactusData: ScrolledTransform[] = [];
  private archInstances!: THREE.InstancedMesh;
  private archData: ScrolledTransform[] = [];

  // Boost speedline tunnel
  private speedlineInstances!: THREE.InstancedMesh;
  private speedlineMat!: THREE.MeshBasicMaterial;
  private speedlines: SpeedlineItem[] = [];

  // Active gameplay pools
  private obstacles: ObstacleItem[] = [];
  private coins: CoinItem[] = [];
  private particles: SparkParticle[] = [];

  // Tracked shared disposables
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private sparkMaterials = new Map<string, THREE.MeshBasicMaterial>();

  // Shared gameplay geometries & bloom-friendly emissive materials
  private coinGeo!: THREE.CylinderGeometry;
  private coinMat!: THREE.MeshStandardMaterial;
  private sparkGeo!: THREE.OctahedronGeometry;
  private ringGeo!: THREE.RingGeometry;

  private duckBarGeo!: THREE.CapsuleGeometry;
  private duckBarMat!: THREE.MeshStandardMaterial;
  private postGeo!: THREE.CylinderGeometry;
  private postMat!: THREE.MeshStandardMaterial;
  private jumpHurdleGeo!: THREE.CapsuleGeometry;
  private jumpHurdleMat!: THREE.MeshStandardMaterial;
  private boostPadGeo!: THREE.PlaneGeometry;
  private boostPadMat!: THREE.MeshStandardMaterial;
  private dodgeWallGeo!: THREE.BoxGeometry;
  private dodgeWallMat!: THREE.MeshStandardMaterial;
  private dodgeTrimGeo!: THREE.BoxGeometry;
  private dodgeTrimMat!: THREE.MeshStandardMaterial;

  // Runtime state
  private rafId: number | null = null;
  private finishTimeoutId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private finished = false;
  private disposed = false;
  private countdownTimer = 3.2;
  private lastCountdownInt = 4;

  private score = 0;
  private coinsCollected = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private dodged = 0;
  private distance = 0;
  private elapsedPlay = 0;
  private speed = 20;
  private boostTimer = 0;
  private boostVisual = 0;
  private hitFlashTimer = 0;
  private shakeTimer = 0;
  private nextSpawnZ = -34;
  private calloutId = 1;
  private callouts: { id: number; text: string; color: string; expiresAt: number }[] = [];

  // Jump smoothing
  private jumpVisualY = 0;
  private wasJumping = false;
  private pauseHoldMs = 0;

  // Photo trigger flags
  private snappedJump = false;
  private snappedDuck = false;
  private snappedCombo = false;

  // FPS tracking
  private renderFrames = 0;
  private fpsCheckAt = performance.now();
  private renderFps = 60;
  private lastHudEmit = 0;

  constructor(options: MiniGameSceneOptions);
  constructor(
    container: HTMLElement,
    avatarPreset: AvatarPreset,
    difficulty: TrackDifficulty,
    onHudUpdate: (hud: HudSnapshot) => void,
    onFinish: (result: RunResult) => void
  );
  constructor(
    containerOrOptions: HTMLElement | MiniGameSceneOptions,
    avatarPresetArg?: AvatarPreset,
    difficultyArg?: TrackDifficulty,
    onHudUpdateArg?: (hud: HudSnapshot) => void,
    onFinishArg?: (result: RunResult) => void
  ) {
    const opts: MiniGameSceneOptions =
      containerOrOptions instanceof HTMLElement
        ? {
            container: containerOrOptions,
            avatarPreset: avatarPresetArg!,
            difficulty: difficultyArg!,
            onHudUpdate: onHudUpdateArg!,
            onFinish: onFinishArg!,
          }
        : containerOrOptions;

    this.container = opts.container;
    this.difficulty = opts.difficulty;
    this.onHudUpdate = opts.onHudUpdate;
    this.onFinish = opts.onFinish;
    this.speed = DIFFICULTY_CONFIG[this.difficulty].baseSpeed;

    highlightEngine.reset();

    // WebGLRenderer (configured & DPR-managed by GraphicsPipeline)
    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // Postprocessing handles AA / MSAA
      powerPreference: 'high-performance',
    });
    const initW = Math.max(1, this.container.clientWidth);
    const initH = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(initW, initH);
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(62, initW / initH, 0.15, 250);
    this.camera.position.set(0, 2.75, 4.6);
    this.camera.lookAt(0, 1.35, -14);

    // Golden-Hour Canyon Sky, Sun Shadows & Procedural PMREM Reflections
    this.sky = new SkyEnvironment(this.renderer, this.scene, {
      theme: 'canyon-golden',
      enableClouds: true,
      enablePmrem: true,
    });

    // Post-processing GraphicsPipeline (Selective Bloom, Vignette, CA, ACES Filmic)
    this.pipeline = new GraphicsPipeline(this.renderer, this.scene, this.camera, {
      bloomIntensity: 0.65,
      bloomThreshold: 0.9,
      vignetteDarkness: 0.28,
      chromaticAberration: true,
    });
    this.pipeline.setSize(initW, initH);

    // Shimmering Canyon River far below the trestle bridge
    this.water = new WaterSurface({
      width: 130,
      length: 260,
      widthSegments: 26,
      lengthSegments: 52,
      variant: 'canyon-river',
      flowSpeed: 10,
      sunDirection: this.sky.sunDirection,
    });
    this.water.mesh.position.set(0, -6.4, -100);
    this.scene.add(this.water.mesh);

    // Build shared assets, canyon environment & speedline tunnel
    this.initSharedAssets();
    this.buildEnvironment();
    this.buildSpeedlines();

    // Build Adventure Rail Cart
    this.cartGroup = this.buildCart();
    this.scene.add(this.cartGroup);

    // Build Semi-Transparent 3D Avatar
    this.avatar = new AvatarRig(opts.avatarPreset, 0.78);
    this.scene.add(this.avatar.group);

    // Pre-populate initial obstacles & pins
    for (let i = 0; i < 6; i++) {
      this.spawnWave(this.nextSpawnZ);
      this.nextSpawnZ -= DIFFICULTY_CONFIG[this.difficulty].spawnIntervalZ;
    }

    window.addEventListener('resize', this.handleResize);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private initSharedAssets(): void {
    // Glowing golden Adventure Pin (bloom-friendly HDR emissive)
    this.coinGeo = this.trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.11, 18));
    this.coinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#f59e0b',
        emissiveIntensity: 1.45,
        metalness: 0.75,
        roughness: 0.18,
      })
    );

    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.12, 0));
    this.ringGeo = this.trackGeo(new THREE.RingGeometry(0.28, 0.42, 22));

    // Duck high barrier (vibrant red-coral emissive)
    this.duckBarGeo = this.trackGeo(new THREE.CapsuleGeometry(0.3, 3.6, 8, 16));
    this.duckBarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#dc2626',
        emissiveIntensity: 1.05,
        roughness: 0.28,
        metalness: 0.2,
      })
    );
    this.postGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 2.25, 10));
    this.postMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#64748b',
        metalness: 0.78,
        roughness: 0.25,
      })
    );

    // Jump hurdle + luminous cyan "Jump for Speed" boost pad
    this.jumpHurdleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.23, 3.3, 8, 16));
    this.jumpHurdleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#0ea5e9',
        emissiveIntensity: 1.3,
        roughness: 0.22,
        metalness: 0.25,
      })
    );
    this.boostPadGeo = this.trackGeo(new THREE.PlaneGeometry(2.5, 3.2));
    this.boostPadMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#22d3ee',
        emissiveIntensity: 1.65,
        roughness: 0.2,
        metalness: 0.1,
        transparent: true,
        opacity: 0.75,
      })
    );

    // Dodge wall (vivid violet with glowing neon edge trim)
    this.dodgeWallGeo = this.trackGeo(new THREE.BoxGeometry(1.9, 2.25, 0.65));
    this.dodgeWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#9333ea',
        emissive: '#7e22ce',
        emissiveIntensity: 0.9,
        roughness: 0.3,
        metalness: 0.25,
      })
    );
    this.dodgeTrimGeo = this.trackGeo(new THREE.BoxGeometry(1.96, 0.18, 0.7));
    this.dodgeTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f0abfc',
        emissive: '#e879f9',
        emissiveIntensity: 1.4,
        roughness: 0.2,
      })
    );
  }

  private getSparkMaterial(hexColor: string): THREE.MeshBasicMaterial {
    let mat = this.sparkMaterials.get(hexColor);
    if (!mat) {
      const col = new THREE.Color(hexColor).multiplyScalar(1.6); // HDR pop for bloom
      mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
      });
      this.sparkMaterials.set(hexColor, mat);
    }
    return mat;
  }

  private buildEnvironment(): void {
    // Sunlit terracotta canyon banks flanking the gorge
    const bankGeo = this.trackGeo(new THREE.PlaneGeometry(78, 270));
    const bankMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#b4532a',
        roughness: 0.9,
        metalness: 0.04,
      })
    );
    const leftBank = new THREE.Mesh(bankGeo, bankMat);
    leftBank.rotation.x = -Math.PI / 2;
    leftBank.rotation.z = -0.22;
    leftBank.position.set(-42, -1.6, -100);
    leftBank.receiveShadow = true;
    this.scene.add(leftBank);

    const rightBank = new THREE.Mesh(bankGeo, bankMat);
    rightBank.rotation.x = -Math.PI / 2;
    rightBank.rotation.z = 0.22;
    rightBank.position.set(42, -1.6, -100);
    rightBank.receiveShadow = true;
    this.scene.add(rightBank);

    // Distant warm-lit canyon mountain silhouettes
    const mtnGeo = this.trackGeo(new THREE.ConeGeometry(1, 1, 7));
    const mtnMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7c4a52',
        roughness: 0.95,
      })
    );
    const mtnSpecs: [number, number, number, number, number][] = [
      [-62, 16, -172, 42, 48],
      [-14, 24, -195, 56, 66],
      [48, 20, -178, 48, 54],
      [92, 14, -162, 36, 42],
    ];
    for (const [x, y, z, r, h] of mtnSpecs) {
      const mtn = new THREE.Mesh(mtnGeo, mtnMat);
      mtn.scale.set(r, h, r);
      mtn.position.set(x, y - 9, z);
      this.scene.add(mtn);
    }

    // Polished Steel Rails (catch golden sun + PMREM sky reflections!)
    const railGeo = this.trackGeo(new THREE.BoxGeometry(0.15, 0.16, 230));
    const railMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        metalness: 0.88,
        roughness: 0.18,
      })
    );
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-1.35, 0, -100);
    leftRail.receiveShadow = true;
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(1.35, 0, -100);
    rightRail.receiveShadow = true;
    this.scene.add(leftRail, rightRail);

    // Wooden trestle guardrails
    const guardGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.18, 230));
    const guardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#78350f',
        roughness: 0.82,
      })
    );
    const leftGuard = new THREE.Mesh(guardGeo, guardMat);
    leftGuard.position.set(-2.38, 0.65, -100);
    const rightGuard = new THREE.Mesh(guardGeo, guardMat);
    rightGuard.position.set(2.38, 0.65, -100);
    this.scene.add(leftGuard, rightGuard);

    // Instanced wooden trestle ties (68 ties -> 1 draw call)
    const tieGeo = this.trackGeo(new THREE.BoxGeometry(3.9, 0.18, 0.38));
    const tieMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#92400e',
        roughness: 0.85,
      })
    );
    const tieCount = 68;
    this.tieInstances = new THREE.InstancedMesh(tieGeo, tieMat, tieCount);
    this.tieInstances.receiveShadow = true;
    for (let i = 0; i < tieCount; i++) {
      const z = 8 - i * 3.1;
      this.tiePositions.push(z);
      this.dummy.position.set(0, -0.1, z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.tieInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.tieInstances.instanceMatrix.needsUpdate = true;
    this.scene.add(this.tieInstances);

    // Instanced wooden trestle bridge support pillars descending to the canyon river
    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 7.2, 0.28));
    const pillarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#6b2f0e',
        roughness: 0.9,
      })
    );
    const pillarCount = 34;
    this.pillarInstances = new THREE.InstancedMesh(pillarGeo, pillarMat, pillarCount);
    for (let i = 0; i < pillarCount; i++) {
      const z = 6 - i * 6.2;
      this.pillarPositions.push(z);
      const side = i % 2 === 0 ? -1.85 : 1.85;
      this.dummy.position.set(side, -3.7, z);
      this.dummy.rotation.set(0, 0, side > 0 ? -0.06 : 0.06);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.pillarInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.pillarInstances.instanceMatrix.needsUpdate = true;
    this.scene.add(this.pillarInstances);

    // Instanced Canyon Mesas (flat-top red-rock buttes with terracotta color variation)
    const mesaGeo = this.trackGeo(new THREE.CylinderGeometry(0.68, 1.0, 1.0, 7));
    const mesaMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.9,
        metalness: 0.05,
      })
    );
    const mesaColors = [
      new THREE.Color('#c25934'),
      new THREE.Color('#d97736'),
      new THREE.Color('#a34828'),
      new THREE.Color('#cc6b3d'),
    ];
    const mesaCount = 26;
    this.mesaInstances = new THREE.InstancedMesh(mesaGeo, mesaMat, mesaCount);
    for (let i = 0; i < mesaCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const sx = 6.5 + (i % 4) * 3.2;
      const sy = 10 + (i % 5) * 4.5;
      const sz = 6.0 + (i % 3) * 2.8;
      const item: ScrolledTransform = {
        x: side * (22 + (i % 4) * 7.5),
        y: sy * 0.42 - 5.5,
        z: 10 - i * 8.6,
        sx,
        sy,
        sz,
        rx: 0,
        ry: (i * 1.1) % Math.PI,
        rz: 0,
      };
      this.mesaData.push(item);
      this.applyTransform(this.mesaInstances, i, item);
      this.mesaInstances.setColorAt(i, mesaColors[i % mesaColors.length]);
    }
    this.mesaInstances.instanceMatrix.needsUpdate = true;
    if (this.mesaInstances.instanceColor) {
      this.mesaInstances.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.mesaInstances);

    // Instanced Canyon Boulders
    const rockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.75, 0));
    const rockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        roughness: 0.92,
      })
    );
    const rockColors = [
      new THREE.Color('#9a5b3c'),
      new THREE.Color('#8c5339'),
      new THREE.Color('#b06c47'),
    ];
    const rockCount = 26;
    this.rockInstances = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    for (let i = 0; i < rockCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const item: ScrolledTransform = {
        x: side * (5.4 + (i % 4) * 2.9),
        y: -2.4 + (i % 3) * 0.45,
        z: 8 - i * 8.4,
        sx: 1.1 + (i % 3) * 0.4,
        sy: 0.8 + (i % 3) * 0.35,
        sz: 1.2 + (i % 2) * 0.35,
        rx: i * 0.4,
        ry: i * 0.7,
        rz: i * 0.2,
      };
      this.rockData.push(item);
      this.applyTransform(this.rockInstances, i, item);
      this.rockInstances.setColorAt(i, rockColors[i % rockColors.length]);
    }
    this.rockInstances.instanceMatrix.needsUpdate = true;
    if (this.rockInstances.instanceColor) {
      this.rockInstances.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.rockInstances);

    // Instanced Desert-Alpine Pines (46 trees -> 3 draw calls total!)
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6));
    const trunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#5c3a21', roughness: 0.9 })
    );
    const foliageGeo = this.trackGeo(new THREE.ConeGeometry(2.1, 5.6, 7));
    const foliageMat1 = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.84 })
    );
    const foliageMat2 = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.82 })
    );
    const treeCount = 46;
    this.treeTrunkInstances = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    this.treeCone1Instances = new THREE.InstancedMesh(foliageGeo, foliageMat1, treeCount);
    this.treeCone2Instances = new THREE.InstancedMesh(foliageGeo, foliageMat2, treeCount);

    for (let i = 0; i < treeCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const s = 0.82 + (i % 4) * 0.22;
      const item: ScrolledTransform = {
        x: side * (7.2 + (i % 5) * 3.1),
        y: -2.4,
        z: 12 - i * 4.7,
        sx: s,
        sy: s,
        sz: s,
        rx: 0,
        ry: (i * 0.9) % Math.PI,
        rz: 0,
      };
      this.treeData.push(item);
      this.updateTreeInstance(i, item);
    }
    this.treeTrunkInstances.instanceMatrix.needsUpdate = true;
    this.treeCone1Instances.instanceMatrix.needsUpdate = true;
    this.treeCone2Instances.instanceMatrix.needsUpdate = true;
    this.scene.add(this.treeTrunkInstances, this.treeCone1Instances, this.treeCone2Instances);

    // Instanced Saguaro Cacti along sun-drenched canyon rims
    const cactusGeo = this.trackGeo(new THREE.CapsuleGeometry(0.32, 2.2, 5, 8));
    const cactusMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#4d7c0f', roughness: 0.82 })
    );
    const cactusCount = 22;
    this.cactusInstances = new THREE.InstancedMesh(cactusGeo, cactusMat, cactusCount);
    for (let i = 0; i < cactusCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const s = 0.8 + (i % 3) * 0.25;
      const item: ScrolledTransform = {
        x: side * (5.6 + (i % 4) * 2.4),
        y: -1.1,
        z: 4 - i * 9.8,
        sx: s,
        sy: s,
        sz: s,
        rx: 0,
        ry: i * 0.6,
        rz: (i % 3 - 1) * 0.06,
      };
      this.cactusData.push(item);
      this.applyTransform(this.cactusInstances, i, item);
    }
    this.cactusInstances.instanceMatrix.needsUpdate = true;
    this.scene.add(this.cactusInstances);

    // Instanced Dramatic Red-Rock Canyon Arches spanning high over the track
    const archGeo = this.trackGeo(new THREE.TorusGeometry(13.5, 1.55, 7, 18, Math.PI));
    const archMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#b8542e',
        roughness: 0.9,
      })
    );
    const archCount = 5;
    this.archInstances = new THREE.InstancedMesh(archGeo, archMat, archCount);
    for (let i = 0; i < archCount; i++) {
      const item: ScrolledTransform = {
        x: (i % 2 === 0 ? -1 : 1) * 1.4,
        y: -1.5,
        z: -28 - i * 44,
        sx: 1.0 + (i % 2) * 0.16,
        sy: 0.95 + (i % 3) * 0.12,
        sz: 1.25,
        rx: 0,
        ry: (i % 2 === 0 ? 1 : -1) * 0.12,
        rz: 0,
      };
      this.archData.push(item);
      this.applyTransform(this.archInstances, i, item);
    }
    this.archInstances.instanceMatrix.needsUpdate = true;
    this.scene.add(this.archInstances);
  }

  private buildSpeedlines(): void {
    const lineGeo = this.trackGeo(new THREE.BoxGeometry(0.045, 0.045, 1));
    this.speedlineMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#7dd3fc').multiplyScalar(1.8), // HDR bloom-friendly
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    const count = 32;
    this.speedlineInstances = new THREE.InstancedMesh(lineGeo, this.speedlineMat, count);
    this.speedlineInstances.frustumCulled = false;

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.17;
      const radius = 3.1 + (i % 4) * 0.75;
      const z = -2 - Math.random() * 24;
      this.speedlines.push({
        angle,
        radius,
        z,
        speedMul: 1.6 + (i % 3) * 0.45,
        length: 2.2 + (i % 4) * 0.9,
      });
    }
    this.scene.add(this.speedlineInstances);
  }

  private applyTransform(
    mesh: THREE.InstancedMesh,
    index: number,
    t: ScrolledTransform
  ): void {
    this.dummy.position.set(t.x, t.y, t.z);
    this.dummy.rotation.set(t.rx, t.ry, t.rz);
    this.dummy.scale.set(t.sx, t.sy, t.sz);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(index, this.dummy.matrix);
  }

  private updateTreeInstance(index: number, t: ScrolledTransform): void {
    const s = t.sx;
    // Trunk
    this.dummy.position.set(t.x, t.y + 1.6 * s, t.z);
    this.dummy.rotation.set(0, t.ry, 0);
    this.dummy.scale.set(s, s, s);
    this.dummy.updateMatrix();
    this.treeTrunkInstances.setMatrixAt(index, this.dummy.matrix);

    // Lower foliage cone
    this.dummy.position.set(t.x, t.y + 4.6 * s, t.z);
    this.dummy.scale.set(s, s, s);
    this.dummy.updateMatrix();
    this.treeCone1Instances.setMatrixAt(index, this.dummy.matrix);

    // Upper foliage cone
    this.dummy.position.set(t.x, t.y + 6.9 * s, t.z);
    this.dummy.scale.set(s * 0.76, s * 0.72, s * 0.76);
    this.dummy.updateMatrix();
    this.treeCone2Instances.setMatrixAt(index, this.dummy.matrix);
  }

  private buildCart(): THREE.Group {
    const group = new THREE.Group();

    // Red Adventure Platform Deck
    const deck = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.85, 0.24, 2.6)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#dc2626',
          roughness: 0.3,
          metalness: 0.28,
        })
      )
    );
    deck.position.y = 0.14;
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);

    // Metallic border trim
    const trim = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(2.98, 0.12, 2.72)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#e2e8f0',
          metalness: 0.85,
          roughness: 0.2,
        })
      )
    );
    trim.position.y = 0.06;
    trim.castShadow = true;
    group.add(trim);

    // Glowing target ring on the platform (bloom-friendly)
    const ring = new THREE.Mesh(
      this.trackGeo(new THREE.RingGeometry(0.55, 0.72, 28)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#facc15',
          emissiveIntensity: 1.35,
          side: THREE.DoubleSide,
          roughness: 0.25,
        })
      )
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.27;
    group.add(ring);

    // Front Headlight (bright HDR emissive for bloom)
    const lightHousing = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.22, 0.26, 0.24, 14)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#f59e0b',
          emissiveIntensity: 1.8,
        })
      )
    );
    lightHousing.rotation.x = Math.PI / 2;
    lightHousing.position.set(0, 0.26, -1.32);
    group.add(lightHousing);

    return group;
  }

  private spawnWave(zPos: number): void {
    const kinds: ObstacleKind[] = ['duck', 'jump', 'dodge-right', 'dodge-left'];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];

    const group = new THREE.Group();
    group.position.set(0, 0, zPos);

    if (kind === 'duck') {
      const bar = new THREE.Mesh(this.duckBarGeo, this.duckBarMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.y = 1.68;
      bar.castShadow = true;
      group.add(bar);

      const lp = new THREE.Mesh(this.postGeo, this.postMat);
      lp.position.set(-2.1, 1.1, 0);
      lp.castShadow = true;
      const rp = new THREE.Mesh(this.postGeo, this.postMat);
      rp.position.set(2.1, 1.1, 0);
      rp.castShadow = true;
      group.add(lp, rp);

      this.spawnCoinLine(0, 0.78, zPos + 3.5, zPos - 3.5, 3);
    } else if (kind === 'jump') {
      const hurdle = new THREE.Mesh(this.jumpHurdleGeo, this.jumpHurdleMat);
      hurdle.rotation.z = Math.PI / 2;
      hurdle.position.y = 0.56;
      hurdle.castShadow = true;
      group.add(hurdle);

      // Glowing cyan boost pad on the rails telegraphing "Jump for Speed!"
      const pad = new THREE.Mesh(this.boostPadGeo, this.boostPadMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(0, 0.04, 1.4);
      group.add(pad);

      this.spawnCoin(0, 1.75, zPos + 2.5);
      this.spawnCoin(0, 2.25, zPos);
      this.spawnCoin(0, 1.75, zPos - 2.5);
    } else if (kind === 'dodge-right') {
      const wall = new THREE.Mesh(this.dodgeWallGeo, this.dodgeWallMat);
      wall.position.set(-0.95, 1.25, 0);
      wall.castShadow = true;
      const trim = new THREE.Mesh(this.dodgeTrimGeo, this.dodgeTrimMat);
      trim.position.set(-0.95, 2.36, 0);
      group.add(wall, trim);

      this.spawnCoinLine(1.05, 1.35, zPos + 4, zPos - 4, 3);
    } else {
      const wall = new THREE.Mesh(this.dodgeWallGeo, this.dodgeWallMat);
      wall.position.set(0.95, 1.25, 0);
      wall.castShadow = true;
      const trim = new THREE.Mesh(this.dodgeTrimGeo, this.dodgeTrimMat);
      trim.position.set(0.95, 2.36, 0);
      group.add(wall, trim);

      this.spawnCoinLine(-1.05, 1.35, zPos + 4, zPos - 4, 3);
    }

    this.scene.add(group);
    this.obstacles.push({ kind, group, z: zPos, resolved: false });
  }

  private spawnCoin(x: number, y: number, z: number): void {
    const mesh = new THREE.Mesh(this.coinGeo, this.coinMat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.coins.push({
      mesh,
      x,
      baseY: y,
      y,
      z,
      phase: z * 0.25 + x,
      collected: false,
    });
  }

  private spawnCoinLine(
    x: number,
    y: number,
    zStart: number,
    zEnd: number,
    count: number
  ): void {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      this.spawnCoin(x, y, zStart + (zEnd - zStart) * t);
    }
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    color: string,
    count = 10,
    withShockwave = false
  ): void {
    const mat = this.getSparkMaterial(color);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(x, y, z);
      this.scene.add(mesh);
      const life = 0.48 + Math.random() * 0.28;
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 7.5,
        vy: Math.random() * 5.2 + 1.4,
        vz: (Math.random() - 0.5) * 6.5,
        life,
        maxLife: life,
      });
    }

    if (withShockwave) {
      const ring = new THREE.Mesh(this.ringGeo, mat);
      ring.position.set(x, y, z);
      ring.scale.setScalar(0.4);
      this.scene.add(ring);
      this.particles.push({
        mesh: ring,
        vx: 0,
        vy: 0.4,
        vz: 0,
        life: 0.36,
        maxLife: 0.36,
        isRing: true,
      });
    }
  }

  private addCallout(text: string, color = '#bef264'): void {
    const id = this.calloutId++;
    this.callouts.push({ id, text, color, expiresAt: performance.now() + 1350 });
    if (this.callouts.length > 3) this.callouts.shift();
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      soundEngine.stopMusic();
    } else if (this.countdownTimer <= 0 && !this.finished) {
      soundEngine.startAdventureMusic();
    }
    this.emitHud();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pipeline.setSize(w, h);
  };

  private loop = (now: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Render FPS measurement
    this.renderFrames++;
    if (now - this.fpsCheckAt >= 1000) {
      this.renderFps = Math.round((this.renderFrames * 1000) / (now - this.fpsCheckAt));
      this.renderFrames = 0;
      this.fpsCheckAt = now;
    }

    const pose = poseEngine.getState();

    // Pause gesture detection during active gameplay
    if (!this.paused && !this.finished && this.countdownTimer <= 0) {
      if (pose.pauseGestureActive) {
        this.pauseHoldMs += dt * 1000;
        if (this.pauseHoldMs > 950) {
          this.pauseHoldMs = 0;
          this.setPaused(true);
        }
      } else {
        this.pauseHoldMs = 0;
      }
    }

    if (!this.paused && !this.finished) {
      this.updateSimulation(dt, now);
    }

    // Keep sky clouds & canyon river alive even during countdown/idle
    const envSpeed = this.paused || this.countdownTimer > 0 ? 5 : this.speed;
    this.sky.update(dt, envSpeed);
    this.water.update(dt, envSpeed * 0.52, this.boostTimer > 0 ? 0.55 : 0.34);

    // Always keep avatar responsive to player pose
    const cartX = Math.max(-1.15, Math.min(1.15, pose.leanX * 1.15));
    this.avatar.updateFromPose(pose, cartX, this.jumpVisualY);

    // Smooth dynamic FOV & post-processing boost/hit effects
    const targetBoost = this.boostTimer > 0 ? Math.min(1, this.boostTimer / 0.6) : 0;
    this.boostVisual += (targetBoost - this.boostVisual) * Math.min(1, dt * 8);
    this.pipeline.setBoostEffect(this.boostVisual);
    this.pipeline.setHitFlash(Math.min(1, this.hitFlashTimer / 0.45));

    const targetFov = 62 + this.boostVisual * 7.5;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 7);
      this.camera.updateProjectionMatrix();
    }

    // Subtle camera follow & hit shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      shakeX = (Math.random() - 0.5) * 0.28;
      shakeY = (Math.random() - 0.5) * 0.22;
    }
    this.camera.position.x += (cartX * 0.35 + shakeX - this.camera.position.x) * 0.12;
    this.camera.position.y +=
      (2.75 + this.jumpVisualY * 0.3 + shakeY - this.camera.position.y) * 0.12;
    this.camera.lookAt(cartX * 0.2, 1.3, -15);

    this.pipeline.render(dt);

    if (now - this.lastHudEmit > 80) {
      this.lastHudEmit = now;
      this.emitHud();
    }
  };

  private updateSimulation(dt: number, now: number): void {
    const cfg = DIFFICULTY_CONFIG[this.difficulty];
    const pose = poseEngine.getState();

    // Countdown before moving
    if (this.countdownTimer > 0) {
      this.countdownTimer -= dt;
      const curInt = Math.ceil(this.countdownTimer);
      if (curInt < this.lastCountdownInt && curInt >= 0) {
        this.lastCountdownInt = curInt;
        soundEngine.playCountdown(curInt === 0);
        if (curInt === 0) {
          this.addCallout('LOS GEHT’S!', '#bef264');
          soundEngine.startAdventureMusic();
        }
      }
      return;
    }

    this.elapsedPlay += dt;
    const isJumping = pose.stance === 'jumping';
    if (isJumping && !this.wasJumping) {
      soundEngine.playJump();
      this.spawnBurst(pose.leanX * 1.1, 0.25, 0.2, '#38bdf8', 10, true);
    }
    this.wasJumping = isJumping;

    const targetJumpY = isJumping ? 0.85 : 0;
    this.jumpVisualY += (targetJumpY - this.jumpVisualY) * Math.min(1, dt * 14);
    this.cartGroup.position.y = this.jumpVisualY * 0.45;

    // Speed & Boost logic
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);

    const progressRatio =
      this.difficulty === 'endless'
        ? Math.min(1, this.elapsedPlay / 120)
        : Math.min(1, this.elapsedPlay / cfg.durationSec);

    const targetSpeed =
      cfg.baseSpeed +
      (cfg.maxSpeed - cfg.baseSpeed) * progressRatio +
      Math.min(6, this.combo * 0.55) +
      (this.boostTimer > 0 ? 8.5 : 0);

    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 3.5);
    const dz = this.speed * dt;
    this.distance += dz;

    // Scroll instanced ties & pillars (zero allocations)
    for (let i = 0; i < this.tiePositions.length; i++) {
      let z = this.tiePositions[i] + dz;
      if (z > 10) z -= this.tiePositions.length * 3.1;
      this.tiePositions[i] = z;
      this.dummy.position.set(0, -0.1, z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.tieInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.tieInstances.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.pillarPositions.length; i++) {
      let z = this.pillarPositions[i] + dz;
      if (z > 10) z -= this.pillarPositions.length * 6.2;
      this.pillarPositions[i] = z;
      const side = i % 2 === 0 ? -1.85 : 1.85;
      this.dummy.position.set(side, -3.7, z);
      this.dummy.rotation.set(0, 0, side > 0 ? -0.06 : 0.06);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.pillarInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.pillarInstances.instanceMatrix.needsUpdate = true;

    // Scroll instanced mesas, rocks, trees, cacti & canyon arches
    const mesaSpan = this.mesaData.length * 8.6;
    for (let i = 0; i < this.mesaData.length; i++) {
      const m = this.mesaData[i];
      m.z += dz;
      if (m.z > 22) m.z -= mesaSpan;
      this.applyTransform(this.mesaInstances, i, m);
    }
    this.mesaInstances.instanceMatrix.needsUpdate = true;

    const rockSpan = this.rockData.length * 8.4;
    for (let i = 0; i < this.rockData.length; i++) {
      const r = this.rockData[i];
      r.z += dz;
      if (r.z > 14) r.z -= rockSpan;
      this.applyTransform(this.rockInstances, i, r);
    }
    this.rockInstances.instanceMatrix.needsUpdate = true;

    const treeSpan = this.treeData.length * 4.7;
    for (let i = 0; i < this.treeData.length; i++) {
      const t = this.treeData[i];
      t.z += dz;
      if (t.z > 14) t.z -= treeSpan;
      this.updateTreeInstance(i, t);
    }
    this.treeTrunkInstances.instanceMatrix.needsUpdate = true;
    this.treeCone1Instances.instanceMatrix.needsUpdate = true;
    this.treeCone2Instances.instanceMatrix.needsUpdate = true;

    const cactusSpan = this.cactusData.length * 9.8;
    for (let i = 0; i < this.cactusData.length; i++) {
      const c = this.cactusData[i];
      c.z += dz;
      if (c.z > 14) c.z -= cactusSpan;
      this.applyTransform(this.cactusInstances, i, c);
    }
    this.cactusInstances.instanceMatrix.needsUpdate = true;

    const archSpan = this.archData.length * 44;
    for (let i = 0; i < this.archData.length; i++) {
      const a = this.archData[i];
      a.z += dz;
      if (a.z > 18) a.z -= archSpan;
      this.applyTransform(this.archInstances, i, a);
    }
    this.archInstances.instanceMatrix.needsUpdate = true;

    // Update radial boost speedlines
    const speedFactor = Math.max(0, (this.speed - 25) / 18);
    const lineIntensity = Math.min(1, this.boostVisual * 0.9 + speedFactor * 0.35);
    this.speedlineMat.opacity = lineIntensity * 0.72;
    this.speedlineInstances.visible = lineIntensity > 0.03;
    if (this.speedlineInstances.visible) {
      for (let i = 0; i < this.speedlines.length; i++) {
        const sl = this.speedlines[i];
        sl.z += dz * sl.speedMul * (1.2 + this.boostVisual);
        if (sl.z > 5) sl.z -= 28;
        const r = sl.radius * (1.0 - this.boostVisual * 0.14);
        this.dummy.position.set(
          Math.cos(sl.angle) * r,
          2.2 + Math.sin(sl.angle) * (r * 0.62),
          sl.z
        );
        this.dummy.rotation.set(0, 0, sl.angle);
        this.dummy.scale.set(1, 1, sl.length * (0.7 + lineIntensity * 1.4));
        this.dummy.updateMatrix();
        this.speedlineInstances.setMatrixAt(i, this.dummy.matrix);
      }
      this.speedlineInstances.instanceMatrix.needsUpdate = true;
    }

    // Spawn new obstacle waves ahead
    this.nextSpawnZ += dz;
    while (this.nextSpawnZ > -135) {
      this.nextSpawnZ -= cfg.spawnIntervalZ;
      this.spawnWave(this.nextSpawnZ);
    }

    const playerX = Math.max(-1.15, Math.min(1.15, pose.leanX * 1.15));

    // Update & check obstacles
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const ob = this.obstacles[i];
      ob.z += dz;
      ob.group.position.z = ob.z;

      if (!ob.resolved && ob.z >= -0.65 && ob.z <= 0.75) {
        ob.resolved = true;
        let dodgedCleanly = false;

        if (ob.kind === 'duck') {
          dodgedCleanly = pose.stance === 'ducking';
        } else if (ob.kind === 'jump') {
          dodgedCleanly = pose.stance === 'jumping' || this.jumpVisualY > 0.35;
        } else if (ob.kind === 'dodge-right') {
          dodgedCleanly = playerX > 0.22;
        } else if (ob.kind === 'dodge-left') {
          dodgedCleanly = playerX < -0.22;
        }

        if (dodgedCleanly) {
          this.dodged++;
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          const pts = 100 + this.combo * 20;
          this.score += pts;

          if (ob.kind === 'jump') {
            this.boostTimer = 2.6;
            soundEngine.playBoost();
            this.addCallout(`SPEED BOOST! +${pts}`, '#38bdf8');
            this.spawnBurst(playerX, 0.65, 0, '#38bdf8', 18, true);
            if (!this.snappedJump) {
              this.snappedJump = true;
              highlightEngine.captureMoment('Perfekter Sprung-Boost!', 'AIR TIME', this.score);
            }
          } else if (ob.kind === 'duck') {
            soundEngine.playDodge();
            this.addCallout(`SAUBER GEDUCKT! +${pts}`, '#bef264');
            if (!this.snappedDuck) {
              this.snappedDuck = true;
              highlightEngine.captureMoment('Knapp unter dem Balken!', 'LIMBO PRO', this.score);
            }
          } else {
            soundEngine.playDodge();
            this.addCallout(`AUSGEWICHEN! +${pts}`, '#bef264');
          }

          if (this.combo >= 5 && !this.snappedCombo) {
            this.snappedCombo = true;
            highlightEngine.captureMoment(`${this.combo}x Mega-Combo!`, 'ON FIRE', this.score);
          }
        } else {
          this.hits++;
          this.combo = 0;
          this.boostTimer = 0;
          this.hitFlashTimer = 0.45;
          this.shakeTimer = 0.35;
          soundEngine.playHit();
          this.addCallout('AUTSCH! TREFFER', '#fb7185');
          this.spawnBurst(playerX, 1.2, 0, '#fb7185', 18, true);

          if (this.difficulty === 'endless' && this.hits >= 3) {
            this.finishRun();
            return;
          }
        }
      }

      if (ob.z > 8) {
        this.scene.remove(ob.group);
        this.obstacles.splice(i, 1);
      }
    }

    // Update & check glowing Adventure Pins
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += dz;
      c.y = c.baseY + Math.sin(this.elapsedPlay * 4.2 + c.phase) * 0.1;
      c.mesh.position.set(c.x, c.y, c.z);
      c.mesh.rotation.z += dt * 3.8;

      if (!c.collected && c.z >= -0.95 && c.z <= 0.95) {
        const playerCenterY =
          pose.stance === 'ducking' ? 0.78 : 1.25 + this.jumpVisualY;
        const bodyDist = Math.hypot(c.x - playerX, c.y - playerCenterY);
        const leftHandDist = pose.leftHand.visible
          ? Math.hypot(
              c.x - (playerX + pose.leftHand.x * 0.8),
              c.y - (pose.leftHand.y * 2.1 + this.jumpVisualY)
            )
          : 99;
        const rightHandDist = pose.rightHand.visible
          ? Math.hypot(
              c.x - (playerX + pose.rightHand.x * 0.8),
              c.y - (pose.rightHand.y * 2.1 + this.jumpVisualY)
            )
          : 99;

        if (Math.min(bodyDist, leftHandDist, rightHandDist) < 1.08) {
          c.collected = true;
          this.coinsCollected++;
          const coinPts = 40 + Math.min(60, this.combo * 10);
          this.score += coinPts;
          soundEngine.playCoin(this.combo);
          this.spawnBurst(c.x, c.y, c.z, '#fde047', 10, true);
          this.scene.remove(c.mesh);
          this.coins.splice(i, 1);
          continue;
        }
      }

      if (c.z > 6) {
        this.scene.remove(c.mesh);
        this.coins.splice(i, 1);
      }
    }

    // Update punchy particles & shockwave rings
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      const ratio = Math.max(0, p.life / p.maxLife);

      if (p.isRing) {
        const expand = 0.4 + (1 - ratio) * 2.4;
        p.mesh.scale.setScalar(expand);
        p.mesh.position.y += p.vy * dt;
      } else {
        p.vy -= 11.5 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.mesh.rotation.x += dt * 7;
        p.mesh.rotation.y += dt * 5;
        p.mesh.scale.setScalar(Math.max(0.01, ratio * 1.45));
      }

      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    // Clean expired callouts
    this.callouts = this.callouts.filter((c) => c.expiresAt > now);

    // Check timed finish
    if (this.difficulty !== 'endless' && this.elapsedPlay >= cfg.durationSec) {
      this.finishRun();
    }
  }

  private finishRun(): void {
    if (this.finished) return;
    this.finished = true;
    soundEngine.stopMusic();
    soundEngine.playVictory();

    highlightEngine.captureMoment('Zieleinlauf in Reflex Ridge!', 'FINISH', this.score, 0);

    const { isNewHighscore, previousHighscore } = saveHighscore(
      'reflex-ridge',
      this.difficulty,
      this.score
    );

    const result: RunResult = {
      discipline: 'reflex-ridge',
      difficulty: this.difficulty,
      score: this.score,
      coins: this.coinsCollected,
      maxCombo: this.maxCombo,
      dodged: this.dodged,
      hits: this.hits,
      distanceMeters: Math.round(this.distance),
      medal: computeMedal(this.score, this.difficulty),
      isNewHighscore,
      previousHighscore,
      photos: highlightEngine.getPhotos(),
    };

    this.emitHud();
    this.finishTimeoutId = window.setTimeout(() => {
      if (!this.disposed) {
        this.onFinish(result);
      }
    }, 650);
  }

  private emitHud(): void {
    const cfg = DIFFICULTY_CONFIG[this.difficulty];
    const remaining =
      this.difficulty === 'endless'
        ? Math.max(0, 3 - this.hits)
        : Math.max(0, Math.ceil(cfg.durationSec - this.elapsedPlay));

    const progress =
      this.difficulty === 'endless'
        ? (this.distance % 500) / 500
        : Math.min(1, this.elapsedPlay / cfg.durationSec);

    this.onHudUpdate({
      discipline: 'reflex-ridge',
      score: this.score,
      coins: this.coinsCollected,
      combo: this.combo,
      maxCombo: this.maxCombo,
      speedKmh: Math.round(this.speed * 3.1),
      progress,
      distanceMeters: Math.round(this.distance),
      timeRemaining: remaining,
      hits: this.hits,
      dodged: this.dodged,
      boostActive: this.boostTimer > 0,
      statusLabel: this.boostTimer > 0 ? 'SPEED BOOST' : undefined,
      countdown: Math.max(0, Math.ceil(this.countdownTimer)),
      callouts: this.callouts.map(({ id, text, color }) => ({ id, text, color })),
      renderFps: this.renderFps,
      paused: this.paused,
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.finishTimeoutId !== null) clearTimeout(this.finishTimeoutId);
    window.removeEventListener('resize', this.handleResize);
    soundEngine.stopMusic();

    this.tieInstances?.dispose();
    this.pillarInstances?.dispose();
    this.mesaInstances?.dispose();
    this.rockInstances?.dispose();
    this.treeTrunkInstances?.dispose();
    this.treeCone1Instances?.dispose();
    this.treeCone2Instances?.dispose();
    this.cactusInstances?.dispose();
    this.archInstances?.dispose();
    this.speedlineInstances?.dispose();

    for (const geo of this.sharedGeos) geo.dispose();
    for (const mat of this.sharedMats) mat.dispose();
    for (const mat of this.sparkMaterials.values()) mat.dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.sparkMaterials.clear();

    this.avatar.dispose();
    this.water.dispose();
    this.sky.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
