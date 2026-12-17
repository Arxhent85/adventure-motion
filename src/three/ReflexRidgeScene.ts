import * as THREE from 'three';
import {
  DIFFICULTY_SKY_MOOD,
  saveHighscore,
  type AvatarPreset,
  type HudSnapshot,
  type MedalTier,
  type PlayableDisciplineId,
  type PlayerSlot,
  type RunResult,
  type TrackDifficulty,
} from '../types/game';
import {
  computeMedalFromThresholds,
  FAIR_DIFFICULTY_TUNING,
  type MiniGameScene,
  type MiniGameSceneOptions,
} from './MiniGameScene';
import { AvatarRig } from './AvatarRig';
import { GraphicsPipeline } from './GraphicsPipeline';
import { SkyEnvironment } from './SkyEnvironment';
import { WaterSurface } from './WaterShader';
import { createPbrTextureSet, type PbrTextureSet } from './ProceduralTextures';
import { CanyonTerrain } from './TerrainBuilder';
import { FoliageField } from './FoliageAndProps';
import { ActionCameraRig } from './ActionCameraRig';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import { highlightEngine } from '../photos/HighlightEngine';

type ObstacleKind = 'duck' | 'jump' | 'dodge-right' | 'dodge-left';

interface ObstacleItem {
  kind: ObstacleKind;
  group: THREE.Group;
  z: number;
  resolved: boolean;
  passed?: boolean;
}

interface CoinItem {
  mesh: THREE.Object3D;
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

export function computeMedal(score: number, diff: TrackDifficulty): MedalTier {
  return computeMedalFromThresholds(score, FAIR_DIFFICULTY_TUNING[diff].medalThresholds);
}

interface SpeedlineItem {
  angle: number;
  radius: number;
  z: number;
  speedMul: number;
  length: number;
}

export class ReflexRidgeScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'reflex-ridge';

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private actionCamera: ActionCameraRig;
  private pipeline: GraphicsPipeline;
  private sky: SkyEnvironment;
  private water: WaterSurface;
  private terrain: CanyonTerrain;
  private foliage: FoliageField;
  private avatar: AvatarRig;
  private cartGroup: THREE.Group;

  private difficulty: TrackDifficulty;
  private playerIndex: PlayerSlot;
  private isSplitscreen: boolean;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // PBR texture sets (disposed cleanly on exit)
  private woodTextures!: PbrTextureSet;
  private railTextures!: PbrTextureSet;

  // Instanced scrolling trestle ties & pillars (zero per-frame allocations)
  private readonly dummy = new THREE.Object3D();
  private tieInstances!: THREE.InstancedMesh;
  private tiePositions: number[] = [];
  private pillarInstances!: THREE.InstancedMesh;
  private pillarPositions: number[] = [];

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
  private coinGeo!: THREE.OctahedronGeometry;
  private coinRingGeo!: THREE.TorusGeometry;
  private coinMat!: THREE.MeshStandardMaterial;
  private coinRingMat!: THREE.MeshStandardMaterial;
  private pennantGeo!: THREE.ConeGeometry;
  private pennantMats: THREE.MeshStandardMaterial[] = [];
  private startGateGroup: THREE.Group | null = null;
  private startGateZ = -12;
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
  private resizeObserver: ResizeObserver | null = null;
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
  private hitNonce = 0;
  private dodged = 0;
  private distance = 0;
  private elapsedPlay = 0;
  private speed = 20;
  private boostTimer = 0;
  private boostVisual = 0;
  private hitFlashTimer = 0;
  private nextSpawnZ = -34;
  private calloutId = 1;
  private callouts: { id: number; text: string; color: string; expiresAt: number }[] = [];

  // True parabolic jump physics
  private jumpVisualY = 0;
  private jumpVy = 0;
  private isAirborne = false;
  private wasJumping = false;
  private cartPitch = 0;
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
    this.playerIndex = opts.playerIndex ?? 0;
    this.isSplitscreen = Boolean(opts.isSplitscreen);
    this.onHudUpdate = opts.onHudUpdate;
    this.onFinish = opts.onFinish;
    this.speed = FAIR_DIFFICULTY_TUNING[this.difficulty].baseSpeed;

    if (this.playerIndex === 0) {
      highlightEngine.reset();
    }

    // WebGLRenderer (configured & DPR-managed by GraphicsPipeline; capped <= 1.25 in 2P splitscreen)
    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // Postprocessing handles AA / MSAA
      powerPreference: 'high-performance',
    });
    const initW = Math.max(1, this.container.clientWidth || window.innerWidth);
    const initH = Math.max(1, this.container.clientHeight || window.innerHeight);
    if (this.isSplitscreen) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    }
    this.renderer.setSize(initW, initH, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const baseFov = this.isSplitscreen ? 66 : 62;
    this.camera = new THREE.PerspectiveCamera(baseFov, initW / initH, 0.15, 280);
    this.actionCamera = new ActionCameraRig(this.camera, {
      baseFov,
      boostFovDelta: 8.5,
      followOffset: new THREE.Vector3(0, 2.88, 5.15),
      lookOffset: new THREE.Vector3(0, 1.48, -16),
      springStiffness: 11.0,
      bankFactor: 0.055,
      handheldAmp: 0.036,
    });

    // Golden-Hour Canyon Sky with difficulty mood, Sun Shadows, Sun-Shafts & PMREM Reflections
    this.sky = new SkyEnvironment(this.renderer, this.scene, {
      theme: 'canyon-golden',
      mood: DIFFICULTY_SKY_MOOD[this.difficulty],
      enableClouds: true,
      enablePmrem: true,
      enableSunShafts: true,
    });

    // Post-processing GraphicsPipeline (Selective Bloom, Vignette, CA, ACES Filmic)
    this.pipeline = new GraphicsPipeline(this.renderer, this.scene, this.camera, {
      bloomIntensity: 0.65,
      bloomThreshold: 0.9,
      vignetteDarkness: 0.28,
      chromaticAberration: true,
    });
    this.pipeline.setSize(initW, initH);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    if (this.isSplitscreen) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    }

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

    // Build shared assets, sculpted canyon terrain, foliage/wildlife, trestle & speedline tunnel
    this.initSharedAssets();
    this.terrain = new CanyonTerrain({
      biome: 'canyon-mesa',
      length: 140,
      width: 132,
      corridorHalfWidth: 5.6,
      seed: 1337,
    });
    this.scene.add(this.terrain.group);

    this.foliage = new FoliageField({
      theme: 'canyon',
      length: 220,
      corridorHalfWidth: 5.6,
      getHeightAt: (x: number, z: number) => this.terrain.getHeightAt(x, z),
    });
    this.scene.add(this.foliage.group);

    this.buildEnvironment();
    this.buildSpeedlines();

    // Build Adventure Rail Cart
    this.cartGroup = this.buildCart();
    this.scene.add(this.cartGroup);

    // Build Semi-Transparent 3D Avatar
    this.avatar = new AvatarRig(opts.avatarPreset, 0.8);
    if (this.isSplitscreen) {
      this.avatar.setPlayerBadge?.(this.playerIndex);
    }
    this.scene.add(this.avatar.group);

    // Pre-populate initial obstacles & pins
    for (let i = 0; i < 6; i++) {
      this.spawnWave(this.nextSpawnZ);
      this.nextSpawnZ -= FAIR_DIFFICULTY_TUNING[this.difficulty].spawnIntervalZ;
    }

    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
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
    this.woodTextures = createPbrTextureSet('wood-plank', 2, 1);
    this.railTextures = createPbrTextureSet('rail-metal', 1, 24);

    // Iconic Kinect Adventures Golden Adventure Pin (bright star core + high-contrast dark-bronze outer rim)
    this.coinGeo = this.trackGeo(new THREE.OctahedronGeometry(0.29, 0));
    this.coinGeo.scale(1.0, 1.16, 0.48);
    this.coinRingGeo = this.trackGeo(new THREE.TorusGeometry(0.41, 0.068, 8, 20));
    this.coinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#f59e0b',
        emissiveIntensity: 1.65,
        metalness: 0.78,
        roughness: 0.14,
      })
    );
    this.coinRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#5c2d0c',
        emissive: '#b45309',
        emissiveIntensity: 0.45,
        metalness: 0.88,
        roughness: 0.22,
      })
    );

    // Colorful Kinect Adventures expedition pennants (gold, emerald, sky, coral)
    this.pennantGeo = this.trackGeo(new THREE.ConeGeometry(0.26, 0.72, 3));
    const pennantColors = ['#ffc82c', '#22b155', '#1aa7ec', '#f05a28'];
    for (const hex of pennantColors) {
      this.pennantMats.push(
        this.trackMat(
          new THREE.MeshStandardMaterial({
            color: hex,
            emissive: hex,
            emissiveIntensity: 0.22,
            roughness: 0.5,
          })
        )
      );
    }

    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.12, 0));
    this.ringGeo = this.trackGeo(new THREE.RingGeometry(0.28, 0.42, 22));

    // Duck high barrier (high-contrast crimson-red bar clearly readable 40m ahead)
    this.duckBarGeo = this.trackGeo(new THREE.CapsuleGeometry(0.32, 3.65, 8, 16));
    this.duckBarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dc2626',
        emissive: '#b91c1c',
        emissiveIntensity: 1.15,
        roughness: 0.24,
        metalness: 0.26,
      })
    );
    this.postGeo = this.trackGeo(new THREE.CylinderGeometry(0.12, 0.14, 2.25, 10));
    this.postMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#273244',
        metalness: 0.82,
        roughness: 0.24,
      })
    );

    // Jump hurdle + luminous cyan "Jump for Speed" boost pad
    this.jumpHurdleGeo = this.trackGeo(new THREE.CapsuleGeometry(0.25, 3.35, 8, 16));
    this.jumpHurdleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0284c7',
        emissive: '#0ea5e9',
        emissiveIntensity: 1.4,
        roughness: 0.2,
        metalness: 0.3,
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

    // Dodge canyon barrier (dark timber/iron gate + hazard chevrons + glowing violet energy trim)
    this.dodgeWallGeo = this.trackGeo(new THREE.BoxGeometry(1.78, 2.05, 0.38));
    this.dodgeWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2b1f33',
        map: this.woodTextures.map,
        bumpMap: this.woodTextures.bumpMap,
        bumpScale: 0.24,
        roughness: 0.7,
        metalness: 0.28,
      })
    );
    this.dodgeTrimGeo = this.trackGeo(new THREE.BoxGeometry(1.94, 0.16, 0.48));
    this.dodgeTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e879f9',
        emissive: '#a855f7',
        emissiveIntensity: 1.55,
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

    // Polished Brushed-Steel Rails (catch golden sun + PMREM sky reflections!)
    const railGeo = this.trackGeo(new THREE.BoxGeometry(0.15, 0.16, 230));
    const railMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        map: this.railTextures.map,
        bumpMap: this.railTextures.bumpMap,
        bumpScale: 0.09,
        roughnessMap: this.railTextures.roughnessMap,
        metalness: 0.9,
        roughness: 0.2,
      })
    );
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-1.35, 0, -100);
    leftRail.receiveShadow = true;
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(1.35, 0, -100);
    rightRail.receiveShadow = true;
    this.scene.add(leftRail, rightRail);

    // Weathered timber trestle guardrails
    const guardGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.18, 230));
    const guardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#854d27',
        map: this.woodTextures.map,
        bumpMap: this.woodTextures.bumpMap,
        bumpScale: 0.1,
        roughness: 0.82,
      })
    );
    const leftGuard = new THREE.Mesh(guardGeo, guardMat);
    leftGuard.position.set(-2.38, 0.65, -100);
    const rightGuard = new THREE.Mesh(guardGeo, guardMat);
    rightGuard.position.set(2.38, 0.65, -100);
    this.scene.add(leftGuard, rightGuard);

    // Instanced weathered wooden trestle ties (68 ties -> 1 draw call)
    const tieGeo = this.trackGeo(new THREE.BoxGeometry(3.9, 0.18, 0.38));
    const tieMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#9a5422',
        map: this.woodTextures.map,
        bumpMap: this.woodTextures.bumpMap,
        bumpScale: 0.12,
        roughnessMap: this.woodTextures.roughnessMap,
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
        color: '#6b3617',
        map: this.woodTextures.map,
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

    // Colorful Expedition Start Gate (scrolls past on launch, connecting visually with Basecamp!)
    this.startGateGroup = new THREE.Group();
    const gatePostGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 4.6, 8));
    const gatePostMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7a441f',
        map: this.woodTextures.map,
        roughness: 0.85,
      })
    );
    const gateLeft = new THREE.Mesh(gatePostGeo, gatePostMat);
    gateLeft.position.set(-2.9, 2.2, 0);
    const gateRight = new THREE.Mesh(gatePostGeo, gatePostMat);
    gateRight.position.set(2.9, 2.2, 0);
    const gateBeam = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(6.3, 0.34, 0.32)),
      gatePostMat
    );
    gateBeam.position.set(0, 4.35, 0);
    this.startGateGroup.add(gateLeft, gateRight, gateBeam);

    for (let i = 0; i < 8; i++) {
      const p = new THREE.Mesh(
        this.pennantGeo,
        this.pennantMats[i % this.pennantMats.length]
      );
      p.rotation.x = Math.PI;
      p.position.set(-2.25 + i * 0.64, 3.82, 0);
      this.startGateGroup.add(p);
    }
    this.startGateGroup.position.set(0, 0, this.startGateZ);
    this.scene.add(this.startGateGroup);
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

      // Expedition warning pennants atop duck-barrier posts
      const lf = new THREE.Mesh(this.pennantGeo, this.pennantMats[3]);
      lf.rotation.z = -Math.PI / 2;
      lf.position.set(-2.45, 2.1, 0);
      const rf = new THREE.Mesh(this.pennantGeo, this.pennantMats[0]);
      rf.rotation.z = Math.PI / 2;
      rf.position.set(2.45, 2.1, 0);

      group.add(lp, rp, lf, rf);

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
    } else {
      const side = kind === 'dodge-right' ? -1 : 1;
      const cx = side * 0.95;

      // Detailed canyon timber/iron barrier panel
      const wall = new THREE.Mesh(this.dodgeWallGeo, this.dodgeWallMat);
      wall.position.set(cx, 1.22, 0);
      wall.castShadow = true;

      // Iron side posts framing the barrier
      const leftPost = new THREE.Mesh(this.postGeo, this.postMat);
      leftPost.position.set(cx - 0.88, 1.15, 0);
      const rightPost = new THREE.Mesh(this.postGeo, this.postMat);
      rightPost.position.set(cx + 0.88, 1.15, 0);

      // Glowing violet top & bottom energy trim rails
      const topTrim = new THREE.Mesh(this.dodgeTrimGeo, this.dodgeTrimMat);
      topTrim.position.set(cx, 2.28, 0);
      const midChevronA = new THREE.Mesh(this.dodgeTrimGeo, this.dodgeTrimMat);
      midChevronA.scale.set(0.76, 0.75, 0.95);
      midChevronA.position.set(cx, 1.52, 0.04);
      midChevronA.rotation.z = side * -0.34;
      const midChevronB = new THREE.Mesh(this.dodgeTrimGeo, this.dodgeTrimMat);
      midChevronB.scale.set(0.76, 0.75, 0.95);
      midChevronB.position.set(cx, 0.94, 0.04);
      midChevronB.rotation.z = side * -0.34;

      group.add(wall, leftPost, rightPost, topTrim, midChevronA, midChevronB);

      this.spawnCoinLine(-side * 1.05, 1.35, zPos + 4, zPos - 4, 3);
    }

    this.scene.add(group);
    this.obstacles.push({ kind, group, z: zPos, resolved: false });
  }

  private spawnCoin(x: number, y: number, z: number): void {
    const pinGroup = new THREE.Group();
    const core = new THREE.Mesh(this.coinGeo, this.coinMat);
    const halo = new THREE.Mesh(this.coinRingGeo, this.coinRingMat);
    pinGroup.add(core, halo);
    pinGroup.position.set(x, y, z);
    this.scene.add(pinGroup);
    this.coins.push({
      mesh: pinGroup,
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
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.pipeline.setSize(w, h);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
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

    const pose = poseEngine.getPlayerPose(this.playerIndex);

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

    // Always keep avatar responsive to player pose + dynamic wind scarf
    const cartX = Math.max(-1.15, Math.min(1.15, pose.leanX * 1.15));
    this.avatar.updateFromPose(pose, cartX, this.jumpVisualY, dt);
    const windNorm = this.paused
      ? 0.15
      : Math.min(1.5, this.speed / 16 + this.boostVisual * 0.45);
    this.avatar.setWindSpeed(windNorm);

    // Smooth post-processing boost effect (hitFlash decays inside pipeline via triggerHitFlash)
    const targetBoost = this.boostTimer > 0 ? Math.min(1, this.boostTimer / 0.6) : 0;
    this.boostVisual += (targetBoost - this.boostVisual) * Math.min(1, dt * 8);
    this.pipeline.setBoostEffect(this.boostVisual);

    // Action-movie camera rig (rail-rumble handheld shake, banking, FOV pump, impact kicks)
    this.actionCamera.update(dt, {
      targetX: cartX * 0.42,
      targetY: 0,
      targetZ: 0,
      leanX: pose.leanX,
      speedNorm: this.paused || this.countdownTimer > 0 ? 0.15 : this.speed / 16,
      boostIntensity: this.boostVisual,
      airborneY: this.jumpVisualY,
    });

    this.pipeline.render(dt);

    if (now - this.lastHudEmit > 80) {
      this.lastHudEmit = now;
      this.emitHud();
    }
  };

  private updateSimulation(dt: number, now: number): void {
    const cfg = FAIR_DIFFICULTY_TUNING[this.difficulty];
    const pose = poseEngine.getPlayerPose(this.playerIndex);

    // Countdown before moving
    if (this.countdownTimer > 0) {
      if (pose.detected && pose.stance === 'standing') {
        (
          poseEngine as typeof poseEngine & {
            captureStandingBaseline?: (slot?: PlayerSlot) => boolean;
          }
        ).captureStandingBaseline?.(this.playerIndex);
      }
      this.countdownTimer -= dt;
      const curInt = Math.ceil(this.countdownTimer);
      if (curInt < this.lastCountdownInt && curInt >= 0) {
        this.lastCountdownInt = curInt;
        if (this.playerIndex === 0) {
          soundEngine.playCountdown(curInt === 0);
        }
        if (curInt === 0) {
          this.addCallout('LOS GEHT’S!', '#bef264');
          if (this.playerIndex === 0) {
            soundEngine.startAdventureMusic();
          }
        }
      }
      this.foliage.update(dt, 0);
      return;
    }

    this.elapsedPlay += dt;
    // Hands-Up-Jump: rising edge only triggers true parabolic jump (0% unwanted hopping when standing!)
    const isJumping = pose.stance === 'jumping' || Boolean(pose.handsRaisedJump);
    if (isJumping && !this.wasJumping && !this.isAirborne) {
      this.isAirborne = true;
      this.jumpVy = 12.6; // High clear parabolic arc (~1.4s airtime with gravity 18.0)
      soundEngine.playJump();
      this.spawnBurst(pose.leanX * 1.1, 0.25, 0.2, '#38bdf8', 10, true);
    }
    this.wasJumping = isJumping;

    if (this.isAirborne) {
      this.jumpVy -= 18.0 * dt;
      this.jumpVisualY += this.jumpVy * dt;
      if (this.jumpVisualY <= 0) {
        this.jumpVisualY = 0;
        this.jumpVy = 0;
        this.isAirborne = false;
        this.actionCamera.addLandingThud(0.45);
        this.spawnBurst(pose.leanX * 1.1, 0.12, 0.15, '#fde68a', 7, false);
      }
    }

    this.cartGroup.position.y = this.jumpVisualY * 0.72;
    const targetCartPitch = this.isAirborne
      ? THREE.MathUtils.clamp(this.jumpVy * 0.036, -0.26, 0.34)
      : 0;
    this.cartPitch += (targetCartPitch - this.cartPitch) * Math.min(1, dt * 12);
    this.cartGroup.rotation.x = this.cartPitch;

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
      Math.min(4.0, this.combo * 0.35) +
      (this.boostTimer > 0 ? 7.0 : 0);

    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 3.5);
    const dz = this.speed * dt;
    this.distance += dz;

    // Scroll sculpted canyon terrain, foliage/wildlife & start gate
    this.terrain.updateScroll(dz);
    this.foliage.update(dt, dz);
    if (this.startGateGroup) {
      this.startGateZ += dz;
      this.startGateGroup.position.z = this.startGateZ;
      if (this.startGateZ > 12) {
        this.scene.remove(this.startGateGroup);
        this.startGateGroup = null;
      }
    }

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

    // Update radial boost speedlines
    const speedFactor = Math.max(0, (this.speed - 17) / 14);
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

      if (!ob.resolved && ob.z >= -0.65 && ob.z <= 0.85) {
        if (ob.kind === 'jump') {
          if (this.jumpVisualY > 0.2 || pose.stance === 'jumping' || Boolean(pose.handsRaisedJump)) {
            ob.passed = true;
          }
          if (!ob.passed && ob.z < 0.35) {
            // Latency-tolerant window: wait up to z = 0.35 before penalizing a late jump
            continue;
          }
        }

        ob.resolved = true;
        let dodgedCleanly = false;

        if (ob.kind === 'duck') {
          dodgedCleanly = pose.stance === 'ducking';
        } else if (ob.kind === 'jump') {
          dodgedCleanly = Boolean(ob.passed);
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
          // Obstacle hit: red screen vignette/pulse + avatar stagger + shake + audio (ZERO hit text!)
          this.hits++;
          this.hitNonce++;
          this.combo = 0;
          this.boostTimer = 0;
          this.hitFlashTimer = 0.48;
          this.pipeline.triggerHitFlash(0.95);
          this.actionCamera.addImpactKick(0.95);
          this.avatar.triggerHitReaction();
          soundEngine.playHit();
          this.spawnBurst(playerX, 1.2, 0, '#fb7185', 18, true);
          this.emitHud();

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
      c.y = c.baseY + Math.sin(this.elapsedPlay * 4.2 + c.phase) * 0.12;
      c.mesh.position.set(c.x, c.y, c.z);
      c.mesh.rotation.y += dt * 3.4;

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
    const cfg = FAIR_DIFFICULTY_TUNING[this.difficulty];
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
      speedKmh: Math.round(this.speed * 3.4),
      progress,
      distanceMeters: Math.round(this.distance),
      timeRemaining: remaining,
      hits: this.hits,
      dodged: this.dodged,
      boostActive: this.boostTimer > 0,
      hitFlash: Math.min(1, this.hitFlashTimer / 0.48),
      hitNonce: this.hitNonce,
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
    this.jumpVisualY = 0;
    this.jumpVy = 0;
    this.isAirborne = false;
    this.wasJumping = false;

    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.finishTimeoutId !== null) clearTimeout(this.finishTimeoutId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.handleResize);
    soundEngine.stopMusic();

    this.terrain.dispose();
    this.foliage.dispose();
    this.woodTextures.dispose();
    this.railTextures.dispose();

    this.tieInstances?.dispose();
    this.pillarInstances?.dispose();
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
