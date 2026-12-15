import * as THREE from 'three';
import type {
  HudSnapshot,
  PlayableDisciplineId,
  RunResult,
  TrackDifficulty,
} from '../types/game';
import { saveHighscore } from '../types/game';
import {
  computeMedalFromThresholds,
  type DifficultyTuning,
  type MiniGameScene,
  type MiniGameSceneOptions,
} from './MiniGameScene';
import { GraphicsPipeline } from './GraphicsPipeline';
import { SkyEnvironment } from './SkyEnvironment';
import { WaterSurface } from './WaterShader';
import { AvatarRig } from './AvatarRig';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import { highlightEngine } from '../photos/HighlightEngine';

type RiverFeatureKind =
  | 'rock'
  | 'driftwood'
  | 'bridge-duck'
  | 'boost-pad'
  | 'ramp'
  | 'waterfall';

interface RiverFeature {
  kind: RiverFeatureKind;
  group: THREE.Group;
  laneX: number;
  z: number;
  hitRadius: number;
  resolved: boolean;
  /** Optional waterfall curtain mesh for scrolling UV/shimmer animation */
  curtainMesh?: THREE.Mesh;
}

interface RiverCollectible {
  kind: 'pin' | 'ring';
  mesh: THREE.Mesh;
  laneX: number;
  y: number;
  z: number;
  collected: boolean;
  magnetized: boolean;
}

interface ScenerySlot {
  side: -1 | 1;
  offsetX: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
}

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  baseScale: number;
  gravity: number;
  stretchZ: number;
}

const RIVER_HALF_WIDTH = 4.25;
const RIVER_SCROLL_SPAN = 220;
const CLIFF_COUNT = 72;
const TREE_COUNT = 104;
const BANK_BOULDER_COUNT = 76;
const SPRAY_POOL_SIZE = 260;
const SPARK_POOL_SIZE = 150;
const ENDLESS_MAX_HITS = 3;

const DIFFICULTY_TUNING: Record<TrackDifficulty, DifficultyTuning> = {
  basic: {
    durationSec: 65,
    baseSpeed: 17,
    maxSpeed: 27,
    spawnIntervalZ: 23,
    medalThresholds: [900, 1800, 3000, 4400],
  },
  intermediate: {
    durationSec: 80,
    baseSpeed: 21,
    maxSpeed: 33,
    spawnIntervalZ: 20,
    medalThresholds: [1400, 2700, 4200, 6000],
  },
  advanced: {
    durationSec: 95,
    baseSpeed: 25,
    maxSpeed: 40,
    spawnIntervalZ: 17.5,
    medalThresholds: [1900, 3600, 5600, 7800],
  },
  endless: {
    durationSec: 9999,
    baseSpeed: 20,
    maxSpeed: 45,
    spawnIntervalZ: 19,
    medalThresholds: [1200, 2600, 4600, 7200],
  },
};

/**
 * River Rush — Wildwasser-Rafting 3D Mini-Game Scene.
 * Winding tropical canyon river, detailed inflatable raft with live 3D avatar,
 * obstacles (rocks, driftwood, low bridges), rapid-boost currents, jump ramps,
 * dramatic waterfall drops, pooled spray/spark particles, and WebGL post-processing.
 */
export class RiverRushScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'river-rush';

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pipeline: GraphicsPipeline;
  private sky: SkyEnvironment;
  private water: WaterSurface;
  private avatar: AvatarRig;
  private raftGroup: THREE.Group;
  private raftGlowStrip!: THREE.Mesh;

  private difficulty: TrackDifficulty;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // Instanced scenery (low draw calls)
  private cliffInstanced!: THREE.InstancedMesh;
  private cliffSlots: ScenerySlot[] = [];
  private treeTrunkInstanced!: THREE.InstancedMesh;
  private treeFoliageLowerInstanced!: THREE.InstancedMesh;
  private treeFoliageUpperInstanced!: THREE.InstancedMesh;
  private treeSlots: ScenerySlot[] = [];
  private bankBoulderInstanced!: THREE.InstancedMesh;
  private bankBoulderSlots: ScenerySlot[] = [];

  // Pooled particle InstancedMeshes (zero per-frame GC churn)
  private sprayInstanced!: THREE.InstancedMesh;
  private sprayPool: PooledParticle[] = [];
  private sprayCursor = 0;

  private sparkInstanced!: THREE.InstancedMesh;
  private sparkPool: PooledParticle[] = [];
  private sparkCursor = 0;

  // Dynamic gameplay items
  private features: RiverFeature[] = [];
  private collectibles: RiverCollectible[] = [];
  private finishArch: THREE.Group | null = null;
  private finishArchZ = -9999;
  private finishArchSpawned = false;

  // Shared geometries & materials
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];

  private pinGeo!: THREE.CylinderGeometry;
  private pinMat!: THREE.MeshStandardMaterial;
  private ringGeo!: THREE.TorusGeometry;
  private ringMat!: THREE.MeshStandardMaterial;

  private riverRockGeo!: THREE.DodecahedronGeometry;
  private riverRockMat!: THREE.MeshStandardMaterial;
  private foamRingGeo!: THREE.RingGeometry;
  private foamRingMat!: THREE.MeshBasicMaterial;
  private driftwoodGeo!: THREE.CylinderGeometry;
  private driftwoodMat!: THREE.MeshStandardMaterial;
  private bridgeBeamGeo!: THREE.BoxGeometry;
  private bridgeBeamMat!: THREE.MeshStandardMaterial;
  private bridgeStripeGeo!: THREE.BoxGeometry;
  private bridgeStripeMat!: THREE.MeshStandardMaterial;
  private bridgePostGeo!: THREE.CylinderGeometry;
  private bridgePostMat!: THREE.MeshStandardMaterial;
  private boostPlaneGeo!: THREE.PlaneGeometry;
  private boostMat!: THREE.MeshBasicMaterial;
  private boostChevronGeo!: THREE.ConeGeometry;
  private boostChevronMat!: THREE.MeshBasicMaterial;
  private rampDeckGeo!: THREE.BoxGeometry;
  private rampDeckMat!: THREE.MeshStandardMaterial;
  private rampStripeGeo!: THREE.BoxGeometry;
  private rampStripeMat!: THREE.MeshStandardMaterial;
  private waterfallCrestGeo!: THREE.BoxGeometry;
  private waterfallCrestMat!: THREE.MeshBasicMaterial;
  private waterfallSheetGeo!: THREE.PlaneGeometry;
  private waterfallSheetMat!: THREE.MeshBasicMaterial;
  private waterfallTotemGeo!: THREE.CylinderGeometry;
  private waterfallTotemMat!: THREE.MeshStandardMaterial;

  // Scratch math objects (reused every frame to avoid GC)
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly leftHandWorld = new THREE.Vector3();
  private readonly rightHandWorld = new THREE.Vector3();
  private readonly tmpCamTarget = new THREE.Vector3();

  // Runtime lifecycle
  private rafId: number | null = null;
  private finishTimeoutId: number | null = null;
  private disposed = false;
  private lastTime = 0;
  private paused = false;
  private finished = false;
  private countdownTimer = 3.2;
  private lastCountdownInt = 4;

  // Gameplay stats
  private score = 0;
  private coinsCollected = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private dodged = 0;
  private distance = 0;
  private elapsedPlay = 0;
  private speed = 18;
  private boostTimer = 0;
  private hitFlashTimer = 0;
  private invulnTimer = 0;
  private shakeTimer = 0;
  private shakeIntensity = 0;
  private statusLabel: string | undefined;
  private statusLabelTimer = 0;
  private nextSpawnZ = -32;
  private nextWaterfallDist = 230;
  private waveCount = 0;
  private calloutId = 1;
  private callouts: { id: number; text: string; color: string; expiresAt: number }[] = [];

  // Raft physics
  private raftLaneX = 0;
  private raftVx = 0;
  private raftY = 0;
  private raftVy = 0;
  private raftAirborne = false;
  private raftAirTime = 0;
  private raftRoll = 0;
  private raftPitch = 0;
  private wasJumping = false;
  private bowSprayAccum = 0;
  private boostTrailAccum = 0;

  // Waterfall plunge animation state
  private waterfallPlungeTimer = 0;
  private waterfallPlungeDuration = 1.25;
  private waterfallDropY = 0;

  // Pause gesture
  private pauseHoldMs = 0;

  // Highlight photo flags
  private snappedBigAir = false;
  private snappedWaterfall = false;
  private snappedCombo = false;

  // FPS & HUD throttle
  private renderFrames = 0;
  private fpsCheckAt = performance.now();
  private renderFps = 60;
  private lastHudEmit = 0;

  constructor(options: MiniGameSceneOptions) {
    this.container = options.container;
    this.difficulty = options.difficulty;
    this.onHudUpdate = options.onHudUpdate;
    this.onFinish = options.onFinish;
    this.speed = DIFFICULTY_TUNING[this.difficulty].baseSpeed;

    highlightEngine.reset();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    // WebGLRenderer (capped DPR for crisp 60 FPS on iPad/mobile + desktop; AA handled by GraphicsPipeline)
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 280);
    this.camera.position.set(0, 3.35, 6.2);
    this.camera.lookAt(0, 1.2, -16);

    // Sky, lighting & tropical canyon atmosphere
    this.sky = new SkyEnvironment(this.renderer, this.scene, {
      theme: 'river-tropical',
      enableClouds: true,
      enablePmrem: true,
    });

    // Post-processing pipeline
    this.pipeline = new GraphicsPipeline(this.renderer, this.scene, this.camera, {
      bloomIntensity: 0.42,
      bloomThreshold: 0.84,
      vignetteDarkness: 0.3,
      chromaticAberration: true,
    });

    // Custom animated rapids water shader
    this.water = new WaterSurface({
      width: 52,
      length: 260,
      widthSegments: 28,
      lengthSegments: 96,
      variant: 'rapids',
      flowSpeed: 16,
      sunDirection: this.sky.sunDirection,
    });
    this.water.mesh.position.set(0, -0.05, -104);
    this.scene.add(this.water.mesh);

    // Shared assets, instanced canyon scenery, and particle pools
    this.initSharedAssets();
    this.buildDistantPeaks();
    this.buildInstancedScenery();
    this.buildParticlePools();

    // Expedition Raft + 3D Avatar inside
    this.raftGroup = this.buildRaft();
    this.scene.add(this.raftGroup);

    this.avatar = new AvatarRig(options.avatarPreset, 0.8);
    this.avatar.setMode('raft');
    this.raftGroup.add(this.avatar.group);

    // Pre-populate initial river waves
    const interval = DIFFICULTY_TUNING[this.difficulty].spawnIntervalZ;
    for (let i = 0; i < 6; i++) {
      this.spawnRiverWave(this.nextSpawnZ);
      this.nextSpawnZ -= interval;
    }

    // Position instanced scenery immediately for first frame
    this.updateInstancedScenery(0);

    window.addEventListener('resize', this.handleResize);
    this.lastTime = performance.now();
    this.emitHud();
    this.loop(this.lastTime);
  }

  // ---------------------------------------------------------------------------
  // River Spline & Curve Helpers
  // ---------------------------------------------------------------------------

  private getRiverCenterX(s: number): number {
    return Math.sin(s * 0.0165) * 5.0 + Math.sin(s * 0.039 + 1.2) * 1.85;
  }

  private getRiverSlopeX(s: number): number {
    return (
      Math.cos(s * 0.0165) * 5.0 * 0.0165 +
      Math.cos(s * 0.039 + 1.2) * 1.85 * 0.039
    );
  }

  /**
   * Returns the horizontal curve offset of the river centerline at screen-space Z
   * relative to the player's current river position (z = 0).
   */
  private getRiverOffsetX(z: number): number {
    const base = this.getRiverCenterX(this.distance);
    return this.getRiverCenterX(this.distance - z) - base;
  }

  // ---------------------------------------------------------------------------
  // Asset & World Construction
  // ---------------------------------------------------------------------------

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private initSharedAssets(): void {
    this.pinGeo = this.trackGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.12, 16));
    this.pinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#facc15',
        emissive: '#d97706',
        emissiveIntensity: 0.55,
        metalness: 0.72,
        roughness: 0.22,
      })
    );

    this.ringGeo = this.trackGeo(new THREE.TorusGeometry(0.88, 0.11, 10, 24));
    this.ringMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 0.85,
        metalness: 0.4,
        roughness: 0.2,
      })
    );

    this.riverRockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.0, 1));
    this.riverRockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#57534e',
        roughness: 0.78,
        metalness: 0.08,
      })
    );

    this.foamRingGeo = this.trackGeo(new THREE.RingGeometry(0.95, 1.55, 18));
    this.foamRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

    this.driftwoodGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.38, 3.4, 10));
    this.driftwoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#6b4226',
        roughness: 0.92,
      })
    );

    this.bridgeBeamGeo = this.trackGeo(new THREE.BoxGeometry(10.8, 0.58, 0.72));
    this.bridgeBeamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7c2d12',
        roughness: 0.82,
      })
    );
    this.bridgeStripeGeo = this.trackGeo(new THREE.BoxGeometry(10.6, 0.2, 0.78));
    this.bridgeStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#b91c1c',
        emissiveIntensity: 0.5,
        roughness: 0.35,
      })
    );
    this.bridgePostGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 3.6, 8));
    this.bridgePostMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#451a03',
        roughness: 0.9,
      })
    );

    this.boostPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(2.6, 7.2));
    this.boostMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#06b6d4',
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.boostChevronGeo = this.trackGeo(new THREE.ConeGeometry(0.65, 1.15, 3));
    this.boostChevronMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#a5f3fc',
        transparent: true,
        opacity: 0.9,
      })
    );

    this.rampDeckGeo = this.trackGeo(new THREE.BoxGeometry(2.8, 0.22, 4.4));
    this.rampDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#b45309',
        roughness: 0.72,
      })
    );
    this.rampStripeGeo = this.trackGeo(new THREE.BoxGeometry(2.4, 0.06, 0.48));
    this.rampStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#bef264',
        emissive: '#65a30d',
        emissiveIntensity: 0.65,
        roughness: 0.3,
      })
    );

    this.waterfallCrestGeo = this.trackGeo(new THREE.BoxGeometry(11.4, 0.42, 1.35));
    this.waterfallCrestMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#f0f9ff',
        transparent: true,
        opacity: 0.92,
      })
    );
    this.waterfallSheetGeo = this.trackGeo(new THREE.PlaneGeometry(11.6, 10.5));
    this.waterfallSheetMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#7dd3fc',
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      })
    );
    this.waterfallTotemGeo = this.trackGeo(new THREE.CylinderGeometry(0.3, 0.38, 3.8, 8));
    this.waterfallTotemMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#b45309',
        emissiveIntensity: 0.35,
        roughness: 0.55,
      })
    );
  }

  private buildDistantPeaks(): void {
    const peakGeo = this.trackGeo(new THREE.ConeGeometry(1, 1, 7));
    const peakMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e4d5c',
        roughness: 0.95,
      })
    );
    const peaks: [number, number, number, number, number][] = [
      [-64, 18, -210, 44, 58],
      [-22, 24, -230, 52, 72],
      [26, 20, -225, 48, 64],
      [72, 16, -205, 42, 54],
      [0, 14, -245, 65, 58],
    ];
    for (const [x, y, z, r, h] of peaks) {
      const m = new THREE.Mesh(peakGeo, peakMat);
      m.position.set(x, y - 10, z);
      m.scale.set(r, h, r);
      this.scene.add(m);
    }
  }

  private buildInstancedScenery(): void {
    // 1. Canyon Rock Walls (terraced cliffs lining left & right banks)
    const cliffGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.0, 1));
    const cliffMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7c5a43',
        roughness: 0.92,
        metalness: 0.04,
      })
    );
    this.cliffInstanced = new THREE.InstancedMesh(cliffGeo, cliffMat, CLIFF_COUNT);
    this.cliffInstanced.receiveShadow = true;
    const cliffPalette = [
      new THREE.Color('#8c6244'),
      new THREE.Color('#735743'),
      new THREE.Color('#6b5e4c'),
      new THREE.Color('#5f6d47'),
    ];
    for (let i = 0; i < CLIFF_COUNT; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const tier = i % 3;
      const z = 18 - (i / CLIFF_COUNT) * RIVER_SCROLL_SPAN;
      const offsetX = 9.8 + tier * 4.4 + ((i * 17) % 10) * 0.25;
      const scaleX = 4.2 + tier * 1.8;
      const scaleY = 4.6 + tier * 3.8 + (i % 4) * 1.1;
      const scaleZ = 5.4 + (i % 3) * 1.5;
      this.cliffSlots.push({
        side,
        offsetX,
        y: scaleY * 0.34 - 1.8,
        z,
        scaleX,
        scaleY,
        scaleZ,
        rotY: (i * 0.73) % (Math.PI * 2),
      });
      this.cliffInstanced.setColorAt(i, cliffPalette[i % cliffPalette.length]);
    }
    if (this.cliffInstanced.instanceColor) {
      this.cliffInstanced.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.cliffInstanced);

    // 2. Pine / Canyon Trees (3 InstancedMeshes: trunks + lower & upper foliage)
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.38, 3.0, 6));
    const trunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#5c3a21', roughness: 0.92 })
    );
    const foliageGeo = this.trackGeo(new THREE.ConeGeometry(2.0, 5.2, 7));
    const foliageMatLower = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.85 })
    );
    const foliageMatUpper = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#22c55e', roughness: 0.82 })
    );

    this.treeTrunkInstanced = new THREE.InstancedMesh(trunkGeo, trunkMat, TREE_COUNT);
    this.treeFoliageLowerInstanced = new THREE.InstancedMesh(
      foliageGeo,
      foliageMatLower,
      TREE_COUNT
    );
    this.treeFoliageUpperInstanced = new THREE.InstancedMesh(
      foliageGeo,
      foliageMatUpper,
      TREE_COUNT
    );

    const leafPalette = [
      new THREE.Color('#166534'),
      new THREE.Color('#15803d'),
      new THREE.Color('#16a34a'),
      new THREE.Color('#0f766e'),
    ];
    for (let i = 0; i < TREE_COUNT; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const row = i % 4;
      const z = 16 - (i / TREE_COUNT) * RIVER_SCROLL_SPAN;
      const offsetX = 7.8 + row * 3.6 + ((i * 13) % 7) * 0.45;
      const scale = 0.78 + (i % 5) * 0.18;
      const y = 0.4 + row * 1.45;
      this.treeSlots.push({
        side,
        offsetX,
        y,
        z,
        scaleX: scale,
        scaleY: scale,
        scaleZ: scale,
        rotY: (i * 1.17) % (Math.PI * 2),
      });
      this.treeFoliageLowerInstanced.setColorAt(i, leafPalette[i % leafPalette.length]);
      this.treeFoliageUpperInstanced.setColorAt(i, leafPalette[(i + 1) % leafPalette.length]);
    }
    if (this.treeFoliageLowerInstanced.instanceColor) {
      this.treeFoliageLowerInstanced.instanceColor.needsUpdate = true;
    }
    if (this.treeFoliageUpperInstanced.instanceColor) {
      this.treeFoliageUpperInstanced.instanceColor.needsUpdate = true;
    }
    this.scene.add(
      this.treeTrunkInstanced,
      this.treeFoliageLowerInstanced,
      this.treeFoliageUpperInstanced
    );

    // 3. Shoreline Boulders (InstancedMesh)
    const boulderGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.1, 0));
    const boulderMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.88 })
    );
    this.bankBoulderInstanced = new THREE.InstancedMesh(
      boulderGeo,
      boulderMat,
      BANK_BOULDER_COUNT
    );
    for (let i = 0; i < BANK_BOULDER_COUNT; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 16 - (i / BANK_BOULDER_COUNT) * RIVER_SCROLL_SPAN;
      const offsetX = 5.9 + (i % 3) * 1.15;
      this.bankBoulderSlots.push({
        side,
        offsetX,
        y: -0.25 + (i % 3) * 0.15,
        z,
        scaleX: 1.0 + (i % 4) * 0.35,
        scaleY: 0.65 + (i % 3) * 0.28,
        scaleZ: 1.1 + (i % 3) * 0.35,
        rotY: (i * 0.9) % (Math.PI * 2),
      });
    }
    this.scene.add(this.bankBoulderInstanced);
  }

  private buildParticlePools(): void {
    // Water spray / splash droplets
    const sprayGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.15, 0));
    const sprayMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      })
    );
    this.sprayInstanced = new THREE.InstancedMesh(sprayGeo, sprayMat, SPRAY_POOL_SIZE);
    this.sprayInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
      this.sprayPool.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        baseScale: 1,
        gravity: 11,
        stretchZ: 1,
      });
      this.dummy.position.set(0, -50, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.sprayInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.scene.add(this.sprayInstanced);

    // Sparks / glitter / boost speedlines
    const sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.13, 0));
    const sparkMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      })
    );
    this.sparkInstanced = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_POOL_SIZE);
    this.sparkInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparkPool.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        baseScale: 1,
        gravity: 8,
        stretchZ: 1,
      });
      this.dummy.position.set(0, -50, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.sparkInstanced.setMatrixAt(i, this.dummy.matrix);
      this.sparkInstanced.setColorAt(i, this.tmpColor.set('#facc15'));
    }
    if (this.sparkInstanced.instanceColor) {
      this.sparkInstanced.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.sparkInstanced);
  }

  private buildRaft(): THREE.Group {
    const group = new THREE.Group();

    const hullMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b', // Expedition amber-yellow
        roughness: 0.38,
        metalness: 0.08,
      })
    );
    const accentBlueMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0284c7',
        roughness: 0.35,
        metalness: 0.15,
      })
    );
    const accentLimeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#84cc16',
        roughness: 0.35,
        metalness: 0.1,
      })
    );
    const floorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        roughness: 0.72,
      })
    );
    const ropeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        roughness: 0.8,
      })
    );
    const paddleShaftMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        metalness: 0.65,
        roughness: 0.3,
      })
    );

    // Side inflatable pontoons
    const sideTubeGeo = this.trackGeo(new THREE.CapsuleGeometry(0.32, 2.0, 8, 16));
    const leftPontoon = new THREE.Mesh(sideTubeGeo, hullMat);
    leftPontoon.rotation.x = Math.PI / 2;
    leftPontoon.position.set(-0.92, 0.28, 0);
    leftPontoon.castShadow = true;

    const rightPontoon = new THREE.Mesh(sideTubeGeo, hullMat);
    rightPontoon.rotation.x = Math.PI / 2;
    rightPontoon.position.set(0.92, 0.28, 0);
    rightPontoon.castShadow = true;

    // Curved bow & stern tubes
    const endTubeGeo = this.trackGeo(new THREE.CapsuleGeometry(0.31, 1.32, 8, 16));
    const bowTube = new THREE.Mesh(endTubeGeo, hullMat);
    bowTube.rotation.z = Math.PI / 2;
    bowTube.position.set(0, 0.34, -1.22);
    bowTube.castShadow = true;

    const sternTube = new THREE.Mesh(endTubeGeo, hullMat);
    sternTube.rotation.z = Math.PI / 2;
    sternTube.position.set(0, 0.3, 1.22);
    sternTube.castShadow = true;

    // Racing stripes on side pontoons
    const stripeGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.14, 1.95));
    const leftStripe = new THREE.Mesh(stripeGeo, accentBlueMat);
    leftStripe.position.set(-1.22, 0.32, 0);
    const rightStripe = new THREE.Mesh(stripeGeo, accentBlueMat);
    rightStripe.position.set(1.22, 0.32, 0);

    // Ribbed interior deck floor
    const deckGeo = this.trackGeo(new THREE.BoxGeometry(1.66, 0.16, 2.26));
    const deck = new THREE.Mesh(deckGeo, floorMat);
    deck.position.set(0, 0.14, 0);
    deck.receiveShadow = true;

    // Cross thwarts (inflatable braces)
    const thwartGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 1.56, 12));
    const frontThwart = new THREE.Mesh(thwartGeo, accentBlueMat);
    frontThwart.rotation.z = Math.PI / 2;
    frontThwart.position.set(0, 0.3, -0.58);

    const rearThwart = new THREE.Mesh(thwartGeo, accentBlueMat);
    rearThwart.rotation.z = Math.PI / 2;
    rearThwart.position.set(0, 0.3, 0.62);

    // Perimeter grab ropes
    const ropeGeo = this.trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.85, 6));
    const leftRope = new THREE.Mesh(ropeGeo, ropeMat);
    leftRope.rotation.x = Math.PI / 2;
    leftRope.position.set(-1.16, 0.52, 0);
    const rightRope = new THREE.Mesh(ropeGeo, ropeMat);
    rightRope.rotation.x = Math.PI / 2;
    rightRope.position.set(1.16, 0.52, 0);

    // Twin strapped paddles on outer sides
    const shaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 1.7, 6));
    const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.04, 0.2, 0.44));
    for (const side of [-1, 1] as const) {
      const shaft = new THREE.Mesh(shaftGeo, paddleShaftMat);
      shaft.rotation.x = Math.PI / 2;
      shaft.position.set(side * 1.18, 0.44, -0.05);
      const blade = new THREE.Mesh(bladeGeo, accentLimeMat);
      blade.position.set(side * 1.18, 0.44, -0.96);
      group.add(shaft, blade);
    }

    // Glowing bow strip (pulses turquoise during Rapid Boost)
    const glowGeo = this.trackGeo(new THREE.BoxGeometry(1.05, 0.09, 0.14));
    const glowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 0.6,
        roughness: 0.2,
      })
    );
    this.raftGlowStrip = new THREE.Mesh(glowGeo, glowMat);
    this.raftGlowStrip.position.set(0, 0.56, -1.45);

    group.add(
      leftPontoon,
      rightPontoon,
      bowTube,
      sternTube,
      leftStripe,
      rightStripe,
      deck,
      frontThwart,
      rearThwart,
      leftRope,
      rightRope,
      this.raftGlowStrip
    );

    return group;
  }

  private buildFinishArch(): THREE.Group {
    const arch = new THREE.Group();
    const pillarGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.4, 6.2, 10));
    const pillarMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0f172a',
        metalness: 0.4,
        roughness: 0.45,
      })
    );
    const leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
    leftPillar.position.set(-5.2, 3.0, 0);
    const rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
    rightPillar.position.set(5.2, 3.0, 0);

    const bannerGeo = this.trackGeo(new THREE.BoxGeometry(11.2, 1.25, 0.48));
    const bannerMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#84cc16',
        emissive: '#4d7c0f',
        emissiveIntensity: 0.55,
        roughness: 0.3,
      })
    );
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, 5.7, 0);

    const trimGeo = this.trackGeo(new THREE.BoxGeometry(11.4, 0.22, 0.56));
    const trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 0.8,
        roughness: 0.2,
      })
    );
    const topTrim = new THREE.Mesh(trimGeo, trimMat);
    topTrim.position.set(0, 6.38, 0);
    const botTrim = new THREE.Mesh(trimGeo, trimMat);
    botTrim.position.set(0, 5.02, 0);

    arch.add(leftPillar, rightPillar, banner, topTrim, botTrim);
    return arch;
  }

  // ---------------------------------------------------------------------------
  // Spawning Features, Obstacles, Collectibles & Particles
  // ---------------------------------------------------------------------------

  private spawnRiverWave(zPos: number): void {
    this.waveCount++;
    const spawnDist = this.distance - zPos;

    // Schedule dramatic Waterfall Drops periodically
    if (spawnDist >= this.nextWaterfallDist) {
      this.nextWaterfallDist = spawnDist + (this.difficulty === 'endless' ? 250 : 215);
      this.spawnWaterfallDrop(zPos);
      return;
    }

    // Friendly opening wave: start with an inviting Rapid-Boost current + pins!
    if (this.waveCount === 1) {
      this.spawnBoostCurrent(zPos);
      return;
    }

    // Weighted variety so every few seconds feels exciting and fresh
    const roll = Math.random();
    if (roll < 0.24) {
      this.spawnRockCluster(zPos);
    } else if (roll < 0.44) {
      this.spawnDriftwood(zPos);
    } else if (roll < 0.62) {
      this.spawnLowBridge(zPos);
    } else if (roll < 0.8) {
      this.spawnBoostCurrent(zPos);
    } else {
      this.spawnJumpRamp(zPos);
    }
  }

  private spawnRockCluster(zPos: number): void {
    // 1 or 2 rocks leaving a clear navigable gap
    const count = this.difficulty === 'basic' ? 1 : Math.random() < 0.55 ? 2 : 1;
    const primaryLane = (Math.random() - 0.5) * 5.6;

    const addRock = (laneX: number, zOffset: number, scale: number) => {
      const group = new THREE.Group();
      const rock = new THREE.Mesh(this.riverRockGeo, this.riverRockMat);
      rock.scale.set(scale * 1.1, scale * 0.88, scale * 1.05);
      rock.position.y = scale * 0.42;
      rock.rotation.set(Math.random(), Math.random() * Math.PI, Math.random() * 0.4);
      rock.castShadow = true;

      const foam = new THREE.Mesh(this.foamRingGeo, this.foamRingMat);
      foam.rotation.x = -Math.PI / 2;
      foam.position.y = 0.04;
      foam.scale.setScalar(scale * 0.95);

      group.add(rock, foam);
      group.position.set(this.getRiverOffsetX(zPos + zOffset) + laneX, 0, zPos + zOffset);
      this.scene.add(group);

      this.features.push({
        kind: 'rock',
        group,
        laneX,
        z: zPos + zOffset,
        hitRadius: 0.95 * scale + 0.55,
        resolved: false,
      });
    };

    addRock(primaryLane, 0, 1.05 + Math.random() * 0.28);

    if (count === 2) {
      const secondLane = primaryLane > 0 ? primaryLane - 3.9 : primaryLane + 3.9;
      const clampedSecond = THREE.MathUtils.clamp(secondLane, -3.5, 3.5);
      addRock(clampedSecond, -2.5, 0.92 + Math.random() * 0.22);
    }

    // Place enticing Adventure Pins on the safe side!
    const safeLane = primaryLane > 0 ? -2.3 : 2.3;
    this.spawnPinLine(safeLane, 1.15, zPos + 4.5, zPos - 4.5, 3);
  }

  private spawnDriftwood(zPos: number): void {
    const laneX = (Math.random() - 0.5) * 4.4;
    const group = new THREE.Group();
    const log = new THREE.Mesh(this.driftwoodGeo, this.driftwoodMat);
    log.rotation.z = Math.PI / 2;
    log.position.y = 0.28;
    log.castShadow = true;

    const foam = new THREE.Mesh(this.foamRingGeo, this.foamRingMat);
    foam.rotation.x = -Math.PI / 2;
    foam.scale.set(1.6, 0.6, 1);
    foam.position.y = 0.04;

    group.add(log, foam);
    group.position.set(this.getRiverOffsetX(zPos) + laneX, 0, zPos);
    this.scene.add(group);

    this.features.push({
      kind: 'driftwood',
      group,
      laneX,
      z: zPos,
      hitRadius: 1.95,
      resolved: false,
    });

    // High pins over the log to reward hopping, plus side pins
    this.spawnPin(laneX, 2.05, zPos);
    const sideLane = laneX > 0 ? -2.7 : 2.7;
    this.spawnPinLine(sideLane, 1.15, zPos + 2.5, zPos - 2.5, 2);
  }

  private spawnLowBridge(zPos: number): void {
    const group = new THREE.Group();

    const beam = new THREE.Mesh(this.bridgeBeamGeo, this.bridgeBeamMat);
    beam.position.y = 1.72;
    beam.castShadow = true;

    const stripe = new THREE.Mesh(this.bridgeStripeGeo, this.bridgeStripeMat);
    stripe.position.y = 1.62;

    const leftPost = new THREE.Mesh(this.bridgePostGeo, this.bridgePostMat);
    leftPost.position.set(-5.1, 1.5, 0);
    const rightPost = new THREE.Mesh(this.bridgePostGeo, this.bridgePostMat);
    rightPost.position.set(5.1, 1.5, 0);

    group.add(beam, stripe, leftPost, rightPost);
    group.position.set(this.getRiverOffsetX(zPos), 0, zPos);
    this.scene.add(group);

    this.features.push({
      kind: 'bridge-duck',
      group,
      laneX: 0,
      z: zPos,
      hitRadius: 5.5,
      resolved: false,
    });

    // Low pins rewarding the duck!
    const pinLane = (Math.random() - 0.5) * 3.0;
    this.spawnPinLine(pinLane, 0.82, zPos + 4, zPos - 4, 3);
  }

  private spawnBoostCurrent(zPos: number): void {
    const laneX = (Math.random() - 0.5) * 4.8;
    const group = new THREE.Group();

    const strip = new THREE.Mesh(this.boostPlaneGeo, this.boostMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.y = 0.06;
    group.add(strip);

    for (let i = -1; i <= 1; i++) {
      const chev = new THREE.Mesh(this.boostChevronGeo, this.boostChevronMat);
      chev.rotation.x = -Math.PI / 2;
      chev.position.set(0, 0.1, i * 2.1);
      group.add(chev);
    }

    group.position.set(this.getRiverOffsetX(zPos) + laneX, 0, zPos);
    this.scene.add(group);

    this.features.push({
      kind: 'boost-pad',
      group,
      laneX,
      z: zPos,
      hitRadius: 1.75,
      resolved: false,
    });

    this.spawnPinLine(laneX, 1.15, zPos + 3.5, zPos - 5.5, 4);
  }

  private spawnJumpRamp(zPos: number): void {
    const laneX = (Math.random() - 0.5) * 4.2;
    const group = new THREE.Group();

    const deck = new THREE.Mesh(this.rampDeckGeo, this.rampDeckMat);
    deck.rotation.x = 0.25; // Slopes upward toward -Z
    deck.position.set(0, 0.56, 0);
    deck.castShadow = true;

    const stripe1 = new THREE.Mesh(this.rampStripeGeo, this.rampStripeMat);
    stripe1.rotation.x = 0.25;
    stripe1.position.set(0, 0.62, 0.5);
    const stripe2 = new THREE.Mesh(this.rampStripeGeo, this.rampStripeMat);
    stripe2.rotation.x = 0.25;
    stripe2.position.set(0, 0.88, -0.65);

    group.add(deck, stripe1, stripe2);
    group.position.set(this.getRiverOffsetX(zPos) + laneX, 0, zPos);
    this.scene.add(group);

    this.features.push({
      kind: 'ramp',
      group,
      laneX,
      z: zPos,
      hitRadius: 1.85,
      resolved: false,
    });

    // High Big-Air arc of pins + glowing Adventure Ring at the apex!
    this.spawnPin(laneX, 2.2, zPos - 4.5);
    this.spawnRing(laneX, 3.35, zPos - 9.0);
    this.spawnPin(laneX, 2.5, zPos - 13.5);
  }

  private spawnWaterfallDrop(zPos: number): void {
    const group = new THREE.Group();

    // Churning white foam crest across the river lip
    const crest = new THREE.Mesh(this.waterfallCrestGeo, this.waterfallCrestMat);
    crest.position.set(0, 0.14, 0);

    // Dramatic vertical waterfall sheet plunging down
    const sheet = new THREE.Mesh(this.waterfallSheetGeo, this.waterfallSheetMat);
    sheet.position.set(0, -5.2, -0.5);

    // Bank warning totems
    const leftTotem = new THREE.Mesh(this.waterfallTotemGeo, this.waterfallTotemMat);
    leftTotem.position.set(-5.3, 1.7, 0.4);
    const rightTotem = new THREE.Mesh(this.waterfallTotemGeo, this.waterfallTotemMat);
    rightTotem.position.set(5.3, 1.7, 0.4);

    group.add(crest, sheet, leftTotem, rightTotem);
    group.position.set(this.getRiverOffsetX(zPos), 0, zPos);
    this.scene.add(group);

    this.features.push({
      kind: 'waterfall',
      group,
      laneX: 0,
      z: zPos,
      hitRadius: 6.0,
      resolved: false,
      curtainMesh: sheet,
    });

    // Floating Adventure Ring & golden pins right over the waterfall lip!
    this.spawnRing(0, 2.8, zPos - 5.5);
    this.spawnPin(-2.1, 2.1, zPos - 3.5);
    this.spawnPin(2.1, 2.1, zPos - 3.5);
  }

  private spawnPin(laneX: number, y: number, z: number): void {
    const mesh = new THREE.Mesh(this.pinGeo, this.pinMat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(this.getRiverOffsetX(z) + laneX, y, z);
    this.scene.add(mesh);
    this.collectibles.push({
      kind: 'pin',
      mesh,
      laneX,
      y,
      z,
      collected: false,
      magnetized: false,
    });
  }

  private spawnRing(laneX: number, y: number, z: number): void {
    const mesh = new THREE.Mesh(this.ringGeo, this.ringMat);
    mesh.position.set(this.getRiverOffsetX(z) + laneX, y, z);
    this.scene.add(mesh);
    this.collectibles.push({
      kind: 'ring',
      mesh,
      laneX,
      y,
      z,
      collected: false,
      magnetized: false,
    });
  }

  private spawnPinLine(
    laneX: number,
    y: number,
    zStart: number,
    zEnd: number,
    count: number
  ): void {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      this.spawnPin(laneX, y, zStart + (zEnd - zStart) * t);
    }
  }

  private emitSpray(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale = 1.0,
    life = 0.55,
    gravity = 11.5
  ): void {
    const p = this.sprayPool[this.sprayCursor];
    this.sprayCursor = (this.sprayCursor + 1) % SPRAY_POOL_SIZE;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.maxLife = life;
    p.baseScale = scale;
    p.gravity = gravity;
    p.stretchZ = 1;
  }

  private emitSplashFountain(x: number, y: number, z: number, intensity = 1.0): void {
    const count = Math.round(18 + intensity * 20);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const radial = (1.6 + Math.random() * 3.8) * intensity;
      this.emitSpray(
        x + Math.cos(angle) * 0.55,
        y + 0.15,
        z + Math.sin(angle) * 0.55,
        Math.cos(angle) * radial,
        (3.8 + Math.random() * 5.2) * intensity,
        Math.sin(angle) * radial + 2.5,
        0.9 + Math.random() * 1.15 * intensity,
        0.55 + Math.random() * 0.4,
        12.5
      );
    }
  }

  private emitSparkBurst(
    x: number,
    y: number,
    z: number,
    colorHex: string,
    count = 12,
    speedScale = 1.0
  ): void {
    this.tmpColor.set(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
      const p = this.sparkPool[idx];
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = (Math.random() - 0.5) * 6.5 * speedScale;
      p.vy = (Math.random() * 4.5 + 1.5) * speedScale;
      p.vz = (Math.random() - 0.5) * 6.5 * speedScale;
      p.life = 0.45 + Math.random() * 0.3;
      p.maxLife = p.life;
      p.baseScale = 0.85 + Math.random() * 0.65;
      p.gravity = 9.0;
      p.stretchZ = 1;
      this.sparkInstanced.setColorAt(idx, this.tmpColor);
    }
    if (this.sparkInstanced.instanceColor) {
      this.sparkInstanced.instanceColor.needsUpdate = true;
    }
  }

  private emitSpeedline(): void {
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    const p = this.sparkPool[idx];
    const side = Math.random() < 0.5 ? -1 : 1;
    p.active = true;
    p.x = this.raftLaneX + side * (2.6 + Math.random() * 3.8);
    p.y = 0.7 + Math.random() * 3.4;
    p.z = -18 - Math.random() * 14;
    p.vx = 0;
    p.vy = 0;
    p.vz = this.speed * 1.45;
    p.life = 0.36;
    p.maxLife = 0.36;
    p.baseScale = 0.55;
    p.gravity = 0;
    p.stretchZ = 8.5;
    this.tmpColor.set(this.boostTimer > 0 ? '#67e8f9' : '#e0f2fe');
    this.sparkInstanced.setColorAt(idx, this.tmpColor);
    if (this.sparkInstanced.instanceColor) {
      this.sparkInstanced.instanceColor.needsUpdate = true;
    }
  }

  private addCallout(text: string, color = '#22d3ee'): void {
    const id = this.calloutId++;
    this.callouts.push({ id, text, color, expiresAt: performance.now() + 1350 });
    if (this.callouts.length > 3) this.callouts.shift();
  }

  private setStatus(label: string, duration = 1.6): void {
    this.statusLabel = label;
    this.statusLabelTimer = duration;
  }

  // ---------------------------------------------------------------------------
  // Public MiniGameScene Lifecycle API
  // ---------------------------------------------------------------------------

  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      soundEngine.stopMusic();
      soundEngine.stopWaterAmbience();
    } else if (this.countdownTimer <= 0 && !this.finished) {
      soundEngine.startRiverMusic();
      soundEngine.startWaterAmbience(0.45);
    }
    this.emitHud();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.pipeline.setSize(w, h);
  };

  // ---------------------------------------------------------------------------
  // Main Loop & Simulation
  // ---------------------------------------------------------------------------

  private loop = (now: number): void => {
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

    // Pause gesture detection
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

    // Update sky & water shaders even during countdown so river looks alive
    const waterFlow = this.paused ? 0 : this.countdownTimer > 0 ? 6 : this.speed;
    const skyFlow = this.paused ? 2 : this.countdownTimer > 0 ? 5 : this.speed;
    const foamBoost =
      (this.boostTimer > 0 ? 0.55 : 0) +
      (this.waterfallPlungeTimer > 0 ? 0.8 : 0) +
      Math.min(0.4, (this.speed - 17) * 0.02);
    this.sky.update(dt, skyFlow);
    this.water.update(dt, waterFlow, Math.min(1.5, 0.55 + foamBoost));
    this.water.mesh.position.x = this.getRiverOffsetX(-55) * 0.32;
    this.water.mesh.position.y = -0.05 - this.waterfallDropY * 0.35;

    // Keep avatar responsive inside raft
    this.avatar.updateFromPose(pose, pose.leanX * 0.12, 0.08, dt);
    this.avatar.setTilt(this.raftRoll * 0.45, this.raftPitch * 0.35);

    // Update post-processing effects
    const boostEffect =
      this.boostTimer > 0
        ? Math.min(1, 0.55 + (this.speed - 20) * 0.02)
        : this.waterfallPlungeTimer > 0
          ? 0.75
          : 0;
    this.pipeline.setBoostEffect(boostEffect);
    this.pipeline.setHitFlash(Math.min(1, this.hitFlashTimer * 2.2));

    // Dynamic camera follow, curve anticipation, FOV kick & shake
    this.updateCamera(dt);

    // Render through GraphicsPipeline
    this.pipeline.render(dt);

    if (now - this.lastHudEmit > 80) {
      this.lastHudEmit = now;
      this.emitHud();
    }
  };

  private updateSimulation(dt: number, now: number): void {
    const cfg = DIFFICULTY_TUNING[this.difficulty];
    const pose = poseEngine.getState();

    // Countdown before launch
    if (this.countdownTimer > 0) {
      this.countdownTimer -= dt;
      const curInt = Math.ceil(this.countdownTimer);
      if (curInt < this.lastCountdownInt && curInt >= 0) {
        this.lastCountdownInt = curInt;
        soundEngine.playCountdown(curInt === 0);
        if (curInt === 0) {
          this.addCallout('AB INS WILDWASSER!', '#22d3ee');
          soundEngine.startRiverMusic();
          soundEngine.startWaterAmbience(0.45);
        }
      }
      // Gentle idle bobbing during countdown
      const t = now * 0.001;
      this.raftGroup.position.set(0, Math.sin(t * 4.2) * 0.07, 0);
      this.raftGroup.rotation.set(Math.cos(t * 3.1) * 0.03, 0, Math.sin(t * 2.5) * 0.04);
      return;
    }

    this.elapsedPlay += dt;

    // Timers
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.statusLabelTimer > 0) {
      this.statusLabelTimer -= dt;
      if (this.statusLabelTimer <= 0) this.statusLabel = undefined;
    }

    // Speed progression
    const progressRatio =
      this.difficulty === 'endless'
        ? Math.min(1, this.elapsedPlay / 130)
        : Math.min(1, this.elapsedPlay / cfg.durationSec);

    const targetSpeed =
      cfg.baseSpeed +
      (cfg.maxSpeed - cfg.baseSpeed) * progressRatio +
      Math.min(6.5, this.combo * 0.5) +
      (this.boostTimer > 0 ? 9.5 : 0) +
      (this.waterfallPlungeTimer > 0 ? 6.0 : 0);

    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 3.8);
    const dz = this.speed * dt;
    this.distance += dz;

    // Update water ambience dynamically
    const ambienceIntensity = this.raftAirborne
      ? 0.22
      : Math.min(
          1.0,
          0.35 +
            ((this.speed - cfg.baseSpeed) / Math.max(1, cfg.maxSpeed - cfg.baseSpeed)) * 0.45 +
            (this.boostTimer > 0 ? 0.2 : 0) +
            (this.waterfallPlungeTimer > 0 ? 0.35 : 0)
        );
    soundEngine.updateWaterAmbience(ambienceIntensity);

    // Raft lateral steering (smooth spring-damped leanX + subtle river curve drift)
    const curveSlope = this.getRiverSlopeX(this.distance);
    const targetLaneX = THREE.MathUtils.clamp(pose.leanX * (RIVER_HALF_WIDTH - 0.35), -3.9, 3.9);
    const prevLaneX = this.raftLaneX;
    this.raftLaneX += (targetLaneX - this.raftLaneX) * Math.min(1, dt * 8.5);
    this.raftLaneX = THREE.MathUtils.clamp(this.raftLaneX, -3.95, 3.95);
    this.raftVx = (this.raftLaneX - prevLaneX) / dt;

    // Jump trigger on rising edge while on water
    const isJumping = pose.stance === 'jumping';
    if (isJumping && !this.wasJumping && !this.raftAirborne) {
      this.raftAirborne = true;
      this.raftAirTime = 0;
      this.raftVy = 7.4;
      soundEngine.playJump();
      soundEngine.playSplash(0.45);
      this.emitSplashFountain(this.raftLaneX, 0.1, 0.3, 0.55);
    }
    this.wasJumping = isJumping;

    // Waterfall plunge animation curve
    if (this.waterfallPlungeTimer > 0) {
      this.waterfallPlungeTimer = Math.max(0, this.waterfallPlungeTimer - dt);
      const u = 1 - this.waterfallPlungeTimer / this.waterfallPlungeDuration;
      // Smooth drop peak then recovery as raft splashes into lower basin
      this.waterfallDropY = Math.sin(u * Math.PI) * 3.2;
      if (this.waterfallPlungeTimer === 0) {
        this.waterfallDropY = 0;
      }
    } else {
      this.waterfallDropY += (0 - this.waterfallDropY) * Math.min(1, dt * 6);
    }

    // Vertical raft physics (wave bobbing vs airborne gravity)
    const waveBob =
      Math.sin(now * 0.0052 + this.distance * 0.25) * 0.09 +
      Math.cos(now * 0.0085) * 0.045;

    if (this.raftAirborne) {
      this.raftAirTime += dt;
      this.raftVy -= 20.5 * dt;
      this.raftY += this.raftVy * dt;

      if (this.raftY <= waveBob) {
        const impactStrength = THREE.MathUtils.clamp(Math.abs(this.raftVy) / 11.5, 0.35, 1.25);
        this.raftY = waveBob;
        this.raftVy = 0;
        this.raftAirborne = false;

        if (this.raftAirTime > 0.42) {
          soundEngine.playSplash(impactStrength);
          this.emitSplashFountain(this.raftLaneX, 0.1, 0.2, impactStrength);
          if (impactStrength > 0.78) {
            this.triggerShake(0.22, 0.18 * impactStrength);
          }
        }
        this.raftAirTime = 0;
      }
    } else {
      this.raftY = waveBob;
    }

    // Raft banking (roll) & pitch
    const targetRoll = THREE.MathUtils.clamp(
      -this.raftVx * 0.055 + curveSlope * 0.65,
      -0.44,
      0.44
    );
    const targetPitch = this.raftAirborne
      ? THREE.MathUtils.clamp(this.raftVy * 0.048, -0.42, 0.46)
      : Math.cos(now * 0.0052 + this.distance * 0.25) * 0.06 +
        (this.boostTimer > 0 ? 0.09 : 0);

    this.raftRoll += (targetRoll - this.raftRoll) * Math.min(1, dt * 10);
    this.raftPitch += (targetPitch - this.raftPitch) * Math.min(1, dt * 10);

    this.raftGroup.position.set(this.raftLaneX, this.raftY, 0);
    this.raftGroup.rotation.set(this.raftPitch, -this.raftVx * 0.025, this.raftRoll);

    // Glow strip pulses brighter during boost
    const glowMat = this.raftGlowStrip.material as THREE.MeshStandardMaterial;
    glowMat.emissiveIntensity = this.boostTimer > 0 ? 1.8 : 0.45;

    // Continuous bow spray while on water
    if (!this.raftAirborne) {
      this.bowSprayAccum += dt * (this.speed * 1.6);
      while (this.bowSprayAccum >= 1) {
        this.bowSprayAccum -= 1;
        for (const side of [-1, 1] as const) {
          this.emitSpray(
            this.raftLaneX + side * (0.95 + Math.random() * 0.25),
            0.12,
            -1.05 + Math.random() * 0.3,
            side * (1.5 + Math.random() * 2.2) - this.raftVx * 0.2,
            1.4 + Math.random() * 2.0,
            this.speed * 0.28 + Math.random() * 2.0,
            0.55 + Math.random() * 0.55,
            0.42 + Math.random() * 0.2,
            10.5
          );
        }
      }
    }

    // Speedlines during Rapid Boost or Waterfall Drop
    if (this.boostTimer > 0 || this.waterfallPlungeTimer > 0 || this.speed > 34) {
      this.boostTrailAccum += dt * (this.boostTimer > 0 ? 34 : 18);
      while (this.boostTrailAccum >= 1) {
        this.boostTrailAccum -= 1;
        this.emitSpeedline();
      }
    }

    // Scroll instanced canyon scenery
    this.updateInstancedScenery(dz);

    // Spawn Finish Arch for finite courses as player nears the end
    if (this.difficulty !== 'endless' && !this.finishArchSpawned) {
      const remainingSec = cfg.durationSec - this.elapsedPlay;
      if (remainingSec <= 5.2) {
        this.finishArchSpawned = true;
        this.finishArchZ = -remainingSec * this.speed;
        this.finishArch = this.buildFinishArch();
        this.finishArch.position.set(this.getRiverOffsetX(this.finishArchZ), 0, this.finishArchZ);
        this.scene.add(this.finishArch);
      }
    }

    if (this.finishArch) {
      this.finishArchZ += dz;
      this.finishArch.position.set(this.getRiverOffsetX(this.finishArchZ), 0, this.finishArchZ);
      if (this.finishArchZ >= 0.4) {
        this.finishRun();
        return;
      }
    }

    // Spawn new river waves ahead (stop spawning once Finish Arch is close)
    this.nextSpawnZ += dz;
    while (this.nextSpawnZ > -148 && !this.finishArchSpawned) {
      this.nextSpawnZ -= cfg.spawnIntervalZ;
      this.spawnRiverWave(this.nextSpawnZ);
    }

    // Update features & check collisions / triggers
    this.updateFeatures(dt, dz, pose);

    // Update collectibles (with hand reach + arms-spread magnet)
    this.updateCollectibles(dt, dz, pose);

    // Update pooled particles
    this.updateParticles(dt);

    // Clean expired callouts
    this.callouts = this.callouts.filter((c) => c.expiresAt > now);

    // Fallback timed finish if Finish Arch somehow didn't cross yet
    if (this.difficulty !== 'endless' && this.elapsedPlay >= cfg.durationSec + 1.0) {
      this.finishRun();
    }
  }

  private updateInstancedScenery(dz: number): void {
    // 1. Canyon Cliffs
    for (let i = 0; i < CLIFF_COUNT; i++) {
      const s = this.cliffSlots[i];
      s.z += dz;
      if (s.z > 20) s.z -= RIVER_SCROLL_SPAN;
      const curveX = this.getRiverOffsetX(s.z);
      this.dummy.position.set(curveX + s.side * s.offsetX, s.y - this.waterfallDropY * 0.2, s.z);
      this.dummy.rotation.set(0, s.rotY, 0);
      this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      this.dummy.updateMatrix();
      this.cliffInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.cliffInstanced.instanceMatrix.needsUpdate = true;

    // 2. Pine Trees
    for (let i = 0; i < TREE_COUNT; i++) {
      const s = this.treeSlots[i];
      s.z += dz;
      if (s.z > 18) s.z -= RIVER_SCROLL_SPAN;
      const curveX = this.getRiverOffsetX(s.z);
      const baseX = curveX + s.side * s.offsetX;
      const baseY = s.y - this.waterfallDropY * 0.2;

      // Trunk
      this.dummy.position.set(baseX, baseY + 1.5 * s.scaleY, s.z);
      this.dummy.rotation.set(0, s.rotY, 0);
      this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      this.dummy.updateMatrix();
      this.treeTrunkInstanced.setMatrixAt(i, this.dummy.matrix);

      // Lower foliage cone
      this.dummy.position.set(baseX, baseY + 4.3 * s.scaleY, s.z);
      this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      this.dummy.updateMatrix();
      this.treeFoliageLowerInstanced.setMatrixAt(i, this.dummy.matrix);

      // Upper foliage cone
      this.dummy.position.set(baseX, baseY + 6.5 * s.scaleY, s.z);
      this.dummy.scale.set(s.scaleX * 0.74, s.scaleY * 0.72, s.scaleZ * 0.74);
      this.dummy.updateMatrix();
      this.treeFoliageUpperInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.treeTrunkInstanced.instanceMatrix.needsUpdate = true;
    this.treeFoliageLowerInstanced.instanceMatrix.needsUpdate = true;
    this.treeFoliageUpperInstanced.instanceMatrix.needsUpdate = true;

    // 3. Shoreline Boulders
    for (let i = 0; i < BANK_BOULDER_COUNT; i++) {
      const s = this.bankBoulderSlots[i];
      s.z += dz;
      if (s.z > 18) s.z -= RIVER_SCROLL_SPAN;
      const curveX = this.getRiverOffsetX(s.z);
      this.dummy.position.set(curveX + s.side * s.offsetX, s.y - this.waterfallDropY * 0.25, s.z);
      this.dummy.rotation.set(0, s.rotY, 0);
      this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      this.dummy.updateMatrix();
      this.bankBoulderInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.bankBoulderInstanced.instanceMatrix.needsUpdate = true;
  }

  private updateFeatures(dt: number, dz: number, pose: ReturnType<typeof poseEngine.getState>): void {
    for (let i = this.features.length - 1; i >= 0; i--) {
      const f = this.features[i];
      f.z += dz;
      const curveX = this.getRiverOffsetX(f.z);
      f.group.position.set(curveX + f.laneX, -this.waterfallDropY * 0.3, f.z);

      // Subtle rising mist spray & shimmer near approaching waterfalls
      if (f.kind === 'waterfall') {
        if (f.curtainMesh) {
          f.curtainMesh.position.y = -5.2 + Math.sin(this.elapsedPlay * 14 + f.z) * 0.12;
        }
        if (f.z > -45 && f.z < 4 && Math.random() < dt * 28) {
          this.emitSpray(
            curveX + (Math.random() - 0.5) * 9.5,
            -0.3 + Math.random() * 1.4,
            f.z - 0.5,
            (Math.random() - 0.5) * 2.2,
            2.4 + Math.random() * 3.0,
            1.5,
            1.6 + Math.random() * 1.1,
            0.75,
            3.5
          );
        }
      }

      // Check interaction window around raft (z = 0)
      if (!f.resolved && f.z >= -1.15 && f.z <= 1.15) {
        const dx = Math.abs(this.raftLaneX - f.laneX);

        if (f.kind === 'boost-pad') {
          if (dx < f.hitRadius && !this.raftAirborne) {
            f.resolved = true;
            this.boostTimer = 2.8;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            const pts = 120 + this.combo * 20;
            this.score += pts;
            soundEngine.playRapidBoost();
            this.setStatus('STROM-BOOST!', 2.6);
            this.addCallout(`STROM-BOOST! +${pts}`, '#22d3ee');
            this.emitSparkBurst(this.raftLaneX, 0.8, 0, '#22d3ee', 16, 1.2);
          }
        } else if (f.kind === 'ramp') {
          if (dx < f.hitRadius && this.raftY < 1.1) {
            f.resolved = true;
            this.raftAirborne = true;
            this.raftAirTime = 0;
            this.raftVy = pose.stance === 'jumping' ? 13.0 : 11.2;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            const pts = 180 + this.combo * 25;
            this.score += pts;
            soundEngine.playJump();
            soundEngine.playRapidBoost();
            this.setStatus('BIG AIR!', 1.8);
            this.addCallout(`BIG AIR! +${pts}`, '#bef264');
            this.emitSplashFountain(this.raftLaneX, 0.3, 0.2, 0.85);
            this.emitSparkBurst(this.raftLaneX, 1.1, 0, '#bef264', 18, 1.25);

            if (!this.snappedBigAir) {
              this.snappedBigAir = true;
              highlightEngine.captureMoment('Mega-Sprung über die Rampe!', 'BIG AIR', this.score);
            }
          }
        } else if (f.kind === 'waterfall') {
          f.resolved = true;
          this.raftAirborne = true;
          this.raftAirTime = 0;
          const jumpBonus = pose.stance === 'jumping';
          this.raftVy = jumpBonus ? 9.6 : 6.6;
          this.waterfallPlungeTimer = this.waterfallPlungeDuration;
          this.boostTimer = Math.max(this.boostTimer, 2.0);
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          const pts = (jumpBonus ? 300 : 200) + this.combo * 25;
          this.score += pts;
          soundEngine.playWaterfallDrop();
          this.setStatus('WASSERFALL!', 2.0);
          this.addCallout(
            jumpBonus ? `MEGA WASSERFALL! +${pts}` : `WASSERFALL-DROP! +${pts}`,
            '#38bdf8'
          );
          this.emitSplashFountain(this.raftLaneX, 0.2, -0.4, 1.35);
          this.triggerShake(0.32, 0.2);

          if (!this.snappedWaterfall) {
            this.snappedWaterfall = true;
            highlightEngine.captureMoment('Epischer Wasserfall-Drop!', 'WATERFALL', this.score);
          }
        } else if (f.kind === 'bridge-duck') {
          f.resolved = true;
          if (pose.stance === 'ducking') {
            this.dodged++;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            const pts = 130 + this.combo * 20;
            this.score += pts;
            soundEngine.playDodge();
            this.setStatus('DUCKEN!', 1.2);
            this.addCallout(`SAUBER GEDUCKT! +${pts}`, '#bef264');
            this.checkComboPhoto();
          } else {
            this.handleObstacleHit('BRÜCKE GESTREIFT!');
            if (this.finished) return;
          }
        } else if (f.kind === 'rock' || f.kind === 'driftwood') {
          const hit = dx < f.hitRadius;
          const clearedByJump =
            (f.kind === 'driftwood' && this.raftY > 0.55) ||
            (f.kind === 'rock' && this.raftY > 0.82);

          if (hit && !clearedByJump) {
            f.resolved = true;
            this.handleObstacleHit(f.kind === 'rock' ? 'FELS-TREFFER!' : 'TREIBHOLZ!');
            if (this.finished) return;
          } else if (f.z >= 0.45) {
            // Passed safely!
            f.resolved = true;
            this.dodged++;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            const pts = (clearedByJump && hit ? 140 : 90) + this.combo * 15;
            this.score += pts;
            soundEngine.playDodge();
            if (clearedByJump && hit) {
              this.addCallout(`ÜBERSPRUNGEN! +${pts}`, '#bef264');
            }
            this.checkComboPhoto();
          }
        }
      }

      if (f.z > 16) {
        this.scene.remove(f.group);
        this.features.splice(i, 1);
      }
    }
  }

  private handleObstacleHit(message: string): void {
    if (this.invulnTimer > 0) return;
    this.hits++;
    this.combo = 0;
    this.boostTimer = 0;
    this.hitFlashTimer = 0.48;
    this.invulnTimer = 0.85;
    this.speed = Math.max(12, this.speed * 0.72);
    this.triggerShake(0.38, 0.3);
    this.avatar.triggerHitReaction();
    soundEngine.playRockBump();
    soundEngine.playHit();
    this.addCallout(message, '#fb7185');
    this.emitSparkBurst(this.raftLaneX, 1.15, 0, '#fb7185', 18, 1.15);
    this.emitSplashFountain(this.raftLaneX, 0.15, 0, 0.75);

    if (this.difficulty === 'endless' && this.hits >= ENDLESS_MAX_HITS) {
      this.finishRun();
    }
  }

  private checkComboPhoto(): void {
    if (this.combo >= 6 && !this.snappedCombo) {
      this.snappedCombo = true;
      highlightEngine.captureMoment(
        `${this.combo}x Wildwasser-Combo!`,
        'RIVER PRO',
        this.score
      );
    }
  }

  private updateCollectibles(
    dt: number,
    dz: number,
    pose: ReturnType<typeof poseEngine.getState>
  ): void {
    // World hand positions for direct reach collection
    this.raftGroup.updateMatrixWorld();
    this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);

    const armsExpanded =
      pose.armsSpread ||
      (pose.leftHand.visible && pose.leftHand.y > 0.65) ||
      (pose.rightHand.visible && pose.rightHand.y > 0.65);

    const magnetRadius = armsExpanded ? 2.65 : 1.45;
    const playerCenterY =
      (pose.stance === 'ducking' ? 0.85 : 1.35) + this.raftY;

    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const c = this.collectibles[i];
      c.z += dz;

      const curveX = this.getRiverOffsetX(c.z);
      const targetWorldX = curveX + c.laneX;

      // Magnet pull when arms are spread / raised and collectible is near
      if (!c.collected && c.z > -6.5 && c.z < 1.4) {
        const distToRaft = Math.hypot(c.laneX - this.raftLaneX, c.y - playerCenterY);
        if (armsExpanded && distToRaft < magnetRadius + 0.85) {
          c.magnetized = true;
        }
        if (c.magnetized) {
          c.laneX += (this.raftLaneX - c.laneX) * Math.min(1, dt * 11);
          c.y += (playerCenterY - c.y) * Math.min(1, dt * 11);
        }
      }

      c.mesh.position.set(targetWorldX, c.y - this.waterfallDropY * 0.25, c.z);
      if (c.kind === 'pin') {
        c.mesh.rotation.z += dt * 3.8;
      } else {
        c.mesh.rotation.y += dt * 2.4;
      }

      if (!c.collected && c.z >= -1.25 && c.z <= 1.25) {
        const bodyDist = Math.hypot(c.laneX - this.raftLaneX, c.y - playerCenterY);
        const lhDist = Math.hypot(
          c.mesh.position.x - this.leftHandWorld.x,
          c.mesh.position.y - this.leftHandWorld.y
        );
        const rhDist = Math.hypot(
          c.mesh.position.x - this.rightHandWorld.x,
          c.mesh.position.y - this.rightHandWorld.y
        );
        const collectRadius = c.kind === 'ring' ? magnetRadius + 0.55 : magnetRadius;

        if (Math.min(bodyDist, lhDist, rhDist) < collectRadius) {
          c.collected = true;
          this.coinsCollected += c.kind === 'ring' ? 3 : 1;
          const pts =
            c.kind === 'ring'
              ? 120 + Math.min(120, this.combo * 15)
              : 45 + Math.min(60, this.combo * 10);
          this.score += pts;
          soundEngine.playCoin(this.combo + (c.kind === 'ring' ? 3 : 0));
          this.emitSparkBurst(
            c.mesh.position.x,
            c.mesh.position.y,
            c.z,
            c.kind === 'ring' ? '#22d3ee' : '#facc15',
            c.kind === 'ring' ? 16 : 8,
            c.kind === 'ring' ? 1.2 : 0.9
          );
          if (c.kind === 'ring') {
            this.addCallout(`RING BONUS! +${pts}`, '#22d3ee');
          }
          this.scene.remove(c.mesh);
          this.collectibles.splice(i, 1);
          continue;
        }
      }

      if (c.z > 8) {
        this.scene.remove(c.mesh);
        this.collectibles.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number): void {
    // 1. Water spray pool
    for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
      const p = this.sprayPool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.sprayInstanced.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.life / p.maxLife;
      const scale = Math.max(0.01, p.baseScale * (0.4 + t * 0.9));
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.sprayInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.sprayInstanced.instanceMatrix.needsUpdate = true;

    // 2. Spark & speedline pool
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.sparkInstanced.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.life / p.maxLife;
      const s = Math.max(0.01, p.baseScale * t * 1.25);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(t * 4, t * 5, 0);
      this.dummy.scale.set(s, s, s * p.stretchZ);
      this.dummy.updateMatrix();
      this.sparkInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkInstanced.instanceMatrix.needsUpdate = true;
  }

  private triggerShake(duration: number, intensity: number): void {
    this.shakeTimer = Math.max(this.shakeTimer, duration);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  private updateCamera(dt: number): void {
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const decay = Math.min(1, this.shakeTimer * 4);
      shakeX = (Math.random() - 0.5) * this.shakeIntensity * 2 * decay;
      shakeY = (Math.random() - 0.5) * this.shakeIntensity * 1.6 * decay;
    } else {
      this.shakeIntensity = 0;
    }

    const curvePreviewX = this.getRiverOffsetX(-20) * 0.24;
    const targetCamX = this.raftLaneX * 0.55 + curvePreviewX * 0.35 + shakeX;
    const targetCamY = 3.35 + this.raftY * 0.45 + this.waterfallDropY * 0.22 + shakeY;
    const targetCamZ = 6.2 + (this.boostTimer > 0 ? 0.55 : 0);

    const lerp = Math.min(1, dt * 7.5);
    this.camera.position.x += (targetCamX - this.camera.position.x) * lerp;
    this.camera.position.y += (targetCamY - this.camera.position.y) * lerp;
    this.camera.position.z += (targetCamZ - this.camera.position.z) * lerp;

    // Dynamic FOV kick during Boost, Big Air, or Waterfall Drop
    const targetFov =
      62 +
      (this.boostTimer > 0 ? 8.5 : 0) +
      (this.waterfallPlungeTimer > 0 ? 7.0 : 0) +
      (this.raftAirborne ? 3.5 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5.5);
      this.camera.updateProjectionMatrix();
    }

    this.tmpCamTarget.set(
      this.raftLaneX * 0.28 + curvePreviewX,
      1.15 + this.raftY * 0.2 - this.waterfallDropY * 0.35,
      -17
    );
    this.camera.lookAt(this.tmpCamTarget);
  }

  // ---------------------------------------------------------------------------
  // Finish & HUD Emission
  // ---------------------------------------------------------------------------

  private finishRun(): void {
    if (this.finished) return;
    this.finished = true;

    soundEngine.stopMusic();
    soundEngine.stopWaterAmbience();
    soundEngine.playVictory();
    this.avatar.triggerCelebrate();
    this.emitSparkBurst(this.raftLaneX, 2.2, 0, '#bef264', 24, 1.4);
    this.emitSparkBurst(this.raftLaneX, 2.0, 0, '#22d3ee', 20, 1.3);

    highlightEngine.captureMoment('Zieleinlauf in River Rush!', 'FINISH', this.score, 0);

    const { isNewHighscore, previousHighscore } = saveHighscore(
      'river-rush',
      this.difficulty,
      this.score
    );

    const cfg = DIFFICULTY_TUNING[this.difficulty];
    const result: RunResult = {
      discipline: 'river-rush',
      difficulty: this.difficulty,
      score: this.score,
      coins: this.coinsCollected,
      maxCombo: this.maxCombo,
      dodged: this.dodged,
      hits: this.hits,
      distanceMeters: Math.round(this.distance),
      medal: computeMedalFromThresholds(this.score, cfg.medalThresholds),
      isNewHighscore,
      previousHighscore,
      photos: highlightEngine.getPhotos(),
    };

    this.emitHud();
    this.finishTimeoutId = window.setTimeout(() => {
      if (!this.disposed) {
        this.onFinish(result);
      }
    }, 750);
  }

  private emitHud(): void {
    const cfg = DIFFICULTY_TUNING[this.difficulty];
    const remaining =
      this.difficulty === 'endless'
        ? Math.max(0, ENDLESS_MAX_HITS - this.hits)
        : Math.max(0, Math.ceil(cfg.durationSec - this.elapsedPlay));

    const progress =
      this.difficulty === 'endless'
        ? (this.distance % 500) / 500
        : Math.min(1, this.elapsedPlay / cfg.durationSec);

    this.onHudUpdate({
      discipline: 'river-rush',
      score: this.score,
      coins: this.coinsCollected,
      combo: this.combo,
      maxCombo: this.maxCombo,
      speedKmh: Math.round(this.speed * 2.9),
      progress,
      distanceMeters: Math.round(this.distance),
      timeRemaining: remaining,
      hits: this.hits,
      dodged: this.dodged,
      boostActive: this.boostTimer > 0,
      statusLabel: this.statusLabel,
      countdown: Math.max(0, Math.ceil(this.countdownTimer)),
      callouts: this.callouts.map(({ id, text, color }) => ({ id, text, color })),
      renderFps: this.renderFps,
      paused: this.paused,
    });
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.finishTimeoutId !== null) {
      clearTimeout(this.finishTimeoutId);
      this.finishTimeoutId = null;
    }

    window.removeEventListener('resize', this.handleResize);
    soundEngine.stopMusic();
    soundEngine.stopWaterAmbience();

    this.avatar.dispose();
    this.water.dispose();
    this.sky.dispose();
    this.pipeline.dispose();

    this.cliffInstanced.dispose();
    this.treeTrunkInstanced.dispose();
    this.treeFoliageLowerInstanced.dispose();
    this.treeFoliageUpperInstanced.dispose();
    this.bankBoulderInstanced.dispose();
    this.sprayInstanced.dispose();
    this.sparkInstanced.dispose();

    for (const geo of this.sharedGeos) {
      geo.dispose();
    }
    for (const mat of this.sharedMats) {
      mat.dispose();
    }
    this.sharedGeos = [];
    this.sharedMats = [];

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
