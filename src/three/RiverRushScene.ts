import * as THREE from 'three';
import type {
  AvatarPreset,
  HudSnapshot,
  PlayableDisciplineId,
  PlayerMode,
  PlayerSlot,
  PoseState,
  RunResult,
  TrackDifficulty,
  WaterfallPhase,
} from '../types/game';
import { AVATAR_PRESETS, DIFFICULTY_SKY_MOOD, saveHighscore } from '../types/game';
import {
  computeMedalFromThresholds,
  FAIR_DIFFICULTY_TUNING,
  type MiniGameScene,
  type MiniGameSceneOptions,
} from './MiniGameScene';
import { GraphicsPipeline } from './GraphicsPipeline';
import { SkyEnvironment } from './SkyEnvironment';
import {
  ParabolicWaterfallCascade,
  WaterfallCurtain,
  WaterSurface,
} from './WaterShader';
import { createPbrTextureSet, type PbrTextureSet } from './ProceduralTextures';
import { CanyonTerrain } from './TerrainBuilder';
import { FoliageField } from './FoliageAndProps';
import { ActionCameraRig } from './ActionCameraRig';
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
  passed?: boolean;
  /** True 3D parabolic 18m waterfall cascade for waterfall drops */
  parabolicWaterfall?: ParabolicWaterfallCascade;
}

interface SideWaterfallSlot {
  curtain: WaterfallCurtain;
  side: -1 | 1;
  z: number;
}

interface RiverCollectible {
  kind: 'pin' | 'ring';
  mesh: THREE.Object3D;
  laneX: number;
  baseY: number;
  y: number;
  z: number;
  phase: number;
  collected: boolean;
  magnetized: boolean;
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

interface ObstacleFoamSlot {
  x: number;
  z: number;
  radius: number;
}

const RIVER_HALF_WIDTH = 4.25;
const WATERFALL_DROP_HEIGHT = 18.0;
const UPPER_WATER_LENGTH = 260;
const LOWER_WATER_LENGTH = 240;
const SPRAY_POOL_SIZE = 280;
const SPARK_POOL_SIZE = 150;
const ENDLESS_MAX_HITS = 3;

/**
 * River Rush — Wildwasser-Rafting 3D Mini-Game Scene.
 * Features TRUE 2-tier 18m physical waterfall drops (upper river ends at foaming cliff lip ->
 * ParabolicWaterfallCascade + rainbow mist -> visible lower river basin at y=-18 -> seamless reset),
 * dynamic obstacle foam & riverbed caustics, side canyon waterfalls, ActionCameraRig,
 * camera-lens water splash telemetry, and red-screen damage feedback with zero center hit text.
 */
export class RiverRushScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'river-rush';

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private actionCamera: ActionCameraRig;
  private pipeline: GraphicsPipeline;
  private sky: SkyEnvironment;
  private water: WaterSurface;
  private lowerWater: WaterSurface;
  private terrain: CanyonTerrain;
  private foliage: FoliageField;
  private avatar: AvatarRig;
  private avatar2: AvatarRig | null = null;
  private raftGroup: THREE.Group;
  private raftGlowStrip!: THREE.Mesh;

  private difficulty: TrackDifficulty;
  private playerIndex: PlayerSlot;
  private playerMode: PlayerMode;
  private isSplitscreen: boolean;
  private avatarPreset1: AvatarPreset;
  private avatarPreset2: AvatarPreset;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // PBR texture sets (disposed cleanly on exit)
  private raftTextures!: PbrTextureSet;
  private woodTextures!: PbrTextureSet;
  private rockTextures!: PbrTextureSet;

  // Side canyon cliff waterfalls (scrolling along tall gorge walls)
  private sideWaterfalls: SideWaterfallSlot[] = [];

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

  // Pre-allocated obstacle foam slots for WaterSurface.setObstaclePositions (zero GC)
  private readonly obstacleFoamBuffer: ObstacleFoamSlot[] = Array.from({ length: 12 }, () => ({
    x: 0,
    z: 0,
    radius: 0,
  }));
  private readonly activeFoamView: ObstacleFoamSlot[] = [];

  // Shared geometries & materials
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];

  private pinGeo!: THREE.OctahedronGeometry;
  private pinRingGeo!: THREE.TorusGeometry;
  private pinMat!: THREE.MeshStandardMaterial;
  private pinRingMat!: THREE.MeshStandardMaterial;
  private pennantGeo!: THREE.ConeGeometry;
  private pennantMats: THREE.MeshStandardMaterial[] = [];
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
  private waterfallTotemGeo!: THREE.CylinderGeometry;
  private waterfallTotemMat!: THREE.MeshStandardMaterial;

  // Scratch math objects (reused every frame to avoid GC)
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private readonly leftHandWorld = new THREE.Vector3();
  private readonly rightHandWorld = new THREE.Vector3();
  private readonly p2LeftHandWorld = new THREE.Vector3();
  private readonly p2RightHandWorld = new THREE.Vector3();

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
  private hitNonce = 0;
  private dodged = 0;
  private distance = 0;
  private elapsedPlay = 0;
  private speed = 13;
  private boostTimer = 0;
  private hitFlashTimer = 0;
  private invulnTimer = 0;
  private statusLabel: string | undefined;
  private statusLabelTimer = 0;
  private nextSpawnZ = -34;
  private nextWaterfallDist = 145;
  private waveCount = 0;
  private calloutId = 1;
  private callouts: { id: number; text: string; color: string; expiresAt: number }[] = [];

  // Camera lens water splash & waterfall state
  private lensSplashNonce = 0;
  private lensSplashIntensity = 0;
  private lensSprayRate = 0.08;
  private waterfallPhase: WaterfallPhase = 'none';
  private inWaterfallDrop = false;
  private waterfallSplashTimer = 0;
  private activeWaterfall: RiverFeature | null = null;
  private lookDownPitch = 0;

  // Raft physics
  private raftLaneX = 0;
  private raftVx = 0;
  private raftY = 0;
  private raftZ = 0;
  private raftVy = 0;
  private raftAirborne = false;
  private raftAirTime = 0;
  private raftRoll = 0;
  private raftPitch = 0;
  private wasJumping = false;
  private wasJumpingP2 = false;
  private p1JumpAt = -999;
  private p2JumpAt = -999;
  private coopSyncTimer = 0;
  private coopConflictTimer = 0;
  private yawConflict = 0;
  private coopRollBias = 0;
  private bowSprayAccum = 0;
  private boostTrailAccum = 0;
  private verticalWindAccum = 0;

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
    this.playerIndex = options.playerIndex ?? 0;
    this.playerMode = options.playerMode ?? 1;
    this.isSplitscreen = Boolean(options.isSplitscreen);
    this.avatarPreset1 = options.avatarPreset;
    this.avatarPreset2 = options.avatarPreset2 ?? AVATAR_PRESETS[1];
    this.onHudUpdate = options.onHudUpdate;
    this.onFinish = options.onFinish;
    this.speed = FAIR_DIFFICULTY_TUNING[this.difficulty].baseSpeed;

    highlightEngine.reset();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    if (this.isSplitscreen) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    }
    this.renderer.setSize(width, height);
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const baseFov = this.isSplitscreen ? 66 : this.playerMode === 2 ? 64 : 62;
    this.camera = new THREE.PerspectiveCamera(baseFov, width / height, 0.15, 320);
    this.actionCamera = new ActionCameraRig(this.camera, {
      baseFov,
      boostFovDelta: 9.0,
      followOffset: new THREE.Vector3(0, 3.45, this.playerMode === 2 ? 7.05 : 6.65),
      lookOffset: new THREE.Vector3(0, 1.32, -18),
      springStiffness: 9.5,
      bankFactor: 0.075,
      handheldAmp: 0.048,
    });

    // Tropical alpine sky with difficulty-based mood, sun shafts & distant mountain ridges
    this.sky = new SkyEnvironment(this.renderer, this.scene, {
      theme: 'river-tropical',
      mood: DIFFICULTY_SKY_MOOD[this.difficulty],
      enableClouds: true,
      enablePmrem: true,
      enableSunShafts: true,
    });

    // Post-processing pipeline
    this.pipeline = new GraphicsPipeline(this.renderer, this.scene, this.camera, {
      bloomIntensity: 0.46,
      bloomThreshold: 0.86,
      vignetteDarkness: 0.28,
      chromaticAberration: true,
    });
    this.pipeline.setSize(width, height);

    // Upper river WaterSurface (with caustics, riverbed depth, V-wake & obstacle foam)
    this.water = new WaterSurface({
      width: 56,
      length: UPPER_WATER_LENGTH,
      widthSegments: 32,
      lengthSegments: 100,
      variant: 'rapids',
      flowSpeed: 16,
      sunDirection: this.sky.sunDirection,
    });
    this.water.mesh.position.set(0, -0.05, -104);
    this.scene.add(this.water.mesh);

    // Lower river basin WaterSurface (visibly waiting 18m below during 2-tier waterfall drops!)
    this.lowerWater = new WaterSurface({
      width: 66,
      length: LOWER_WATER_LENGTH,
      widthSegments: 24,
      lengthSegments: 64,
      variant: 'rapids',
      flowSpeed: 18,
      sunDirection: this.sky.sunDirection,
    });
    this.lowerWater.mesh.position.set(0, -WATERFALL_DROP_HEIGHT - 0.05, -160);
    this.lowerWater.mesh.visible = false;
    this.scene.add(this.lowerWater.mesh);

    // Shared PBR assets & distant horizon peaks
    this.initSharedAssets();
    this.buildDistantPeaks();

    // Sculpted continuous tropical-gorge canyon terrain + instanced foliage & wildlife
    this.terrain = new CanyonTerrain({
      biome: 'tropical-gorge',
      length: 140,
      width: 124,
      corridorHalfWidth: 7.4,
      seed: 4242,
    });
    this.scene.add(this.terrain.group);

    this.foliage = new FoliageField({
      theme: 'tropical-river',
      length: 220,
      corridorHalfWidth: 7.4,
      getHeightAt: (x: number, z: number) => this.terrain.getHeightAt(x, z),
    });
    this.scene.add(this.foliage.group);

    // Cascading side canyon waterfalls pouring down the tall gorge walls
    this.buildSideWaterfalls();

    // Pooled spray & spark particles
    this.buildParticlePools();

    // Expedition PBR Raft + Hero 3D Avatar(s) inside (2P Coop mounts BOTH P1 & P2 in ONE raft!)
    this.raftGroup = this.buildRaft();
    this.scene.add(this.raftGroup);

    this.avatar = new AvatarRig(options.avatarPreset, 0.82);
    this.avatar.setMode('raft');
    if (this.playerMode === 2 || this.isSplitscreen) {
      this.avatar.setPlayerBadge?.(this.playerIndex);
    }
    this.raftGroup.add(this.avatar.group);

    if (this.playerMode === 2) {
      this.avatar2 = new AvatarRig(this.avatarPreset2, 0.82);
      this.avatar2.setMode('raft');
      this.avatar2.setPlayerBadge?.(1);
      this.raftGroup.add(this.avatar2.group);
    }

    // Pre-populate initial river waves
    const interval = FAIR_DIFFICULTY_TUNING[this.difficulty].spawnIntervalZ;
    for (let i = 0; i < 6; i++) {
      this.spawnRiverWave(this.nextSpawnZ);
      this.nextSpawnZ -= interval;
    }

    window.addEventListener('resize', this.handleResize);
    this.lastTime = performance.now();
    this.emitHud();
    this.loop(this.lastTime);
  }

  // ---------------------------------------------------------------------------
  // River Spline & Curve Helpers
  // ---------------------------------------------------------------------------

  private getRiverCenterX(s: number): number {
    return Math.sin(s * 0.0155) * 4.4 + Math.sin(s * 0.036 + 1.2) * 1.55;
  }

  private getRiverSlopeX(s: number): number {
    return (
      Math.cos(s * 0.0155) * 4.4 * 0.0155 +
      Math.cos(s * 0.036 + 1.2) * 1.55 * 0.036
    );
  }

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
    this.raftTextures = createPbrTextureSet('raft-rubber', 2, 2);
    this.woodTextures = createPbrTextureSet('wood-plank', 2, 1);
    this.rockTextures = createPbrTextureSet('alpine-rock', 2, 2);

    // Iconic Kinect Adventures Golden Adventure Pin (bright star core + high-contrast dark-bronze outer rim)
    this.pinGeo = this.trackGeo(new THREE.OctahedronGeometry(0.31, 0));
    this.pinGeo.scale(1.0, 1.16, 0.48);
    this.pinRingGeo = this.trackGeo(new THREE.TorusGeometry(0.43, 0.07, 8, 20));
    this.pinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#f59e0b',
        emissiveIntensity: 1.65,
        metalness: 0.78,
        roughness: 0.14,
      })
    );
    this.pinRingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#5c2d0c',
        emissive: '#b45309',
        emissiveIntensity: 0.45,
        metalness: 0.88,
        roughness: 0.22,
      })
    );

    // Colorful Kinect Adventures expedition pennants
    this.pennantGeo = this.trackGeo(new THREE.ConeGeometry(0.3, 0.82, 3));
    const pennantColors = ['#ffc82c', '#22b155', '#1aa7ec', '#f05a28'];
    for (const hex of pennantColors) {
      this.pennantMats.push(
        this.trackMat(
          new THREE.MeshStandardMaterial({
            color: hex,
            emissive: hex,
            emissiveIntensity: 0.25,
            roughness: 0.48,
          })
        )
      );
    }

    this.ringGeo = this.trackGeo(new THREE.TorusGeometry(0.88, 0.11, 10, 24));
    this.ringMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 1.2,
        metalness: 0.4,
        roughness: 0.2,
      })
    );

    this.riverRockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.0, 1));
    this.riverRockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#4b5563',
        map: this.rockTextures.map,
        bumpMap: this.rockTextures.bumpMap,
        bumpScale: 0.38,
        roughnessMap: this.rockTextures.roughnessMap,
        roughness: 0.76,
        metalness: 0.1,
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
        color: '#5e3b20',
        map: this.woodTextures.map,
        bumpMap: this.woodTextures.bumpMap,
        bumpScale: 0.26,
        roughnessMap: this.woodTextures.roughnessMap,
        roughness: 0.86,
      })
    );

    this.bridgeBeamGeo = this.trackGeo(new THREE.BoxGeometry(10.8, 0.58, 0.72));
    this.bridgeBeamMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#6b3818',
        map: this.woodTextures.map,
        bumpMap: this.woodTextures.bumpMap,
        bumpScale: 0.24,
        roughness: 0.8,
      })
    );
    this.bridgeStripeGeo = this.trackGeo(new THREE.BoxGeometry(10.6, 0.22, 0.8));
    this.bridgeStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dc2626',
        emissive: '#ef4444',
        emissiveIntensity: 1.05,
        roughness: 0.3,
      })
    );
    this.bridgePostGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 3.6, 8));
    this.bridgePostMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#451a03',
        map: this.woodTextures.map,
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
        opacity: 0.92,
      })
    );

    this.rampDeckGeo = this.trackGeo(new THREE.BoxGeometry(2.8, 0.22, 4.4));
    this.rampDeckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#9a4308',
        map: this.woodTextures.map,
        bumpMap: this.woodTextures.bumpMap,
        bumpScale: 0.24,
        roughness: 0.7,
      })
    );
    this.rampStripeGeo = this.trackGeo(new THREE.BoxGeometry(2.4, 0.06, 0.48));
    this.rampStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#bef264',
        emissive: '#65a30d',
        emissiveIntensity: 0.95,
        roughness: 0.3,
      })
    );

    this.waterfallTotemGeo = this.trackGeo(new THREE.CylinderGeometry(0.3, 0.38, 3.8, 8));
    this.waterfallTotemMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#b45309',
        emissiveIntensity: 0.45,
        roughness: 0.55,
      })
    );
  }

  private buildSideWaterfalls(): void {
    const specs: { side: -1 | 1; z: number }[] = [
      { side: -1, z: -48 },
      { side: 1, z: -118 },
      { side: -1, z: -186 },
    ];
    for (const s of specs) {
      const curtain = new WaterfallCurtain({
        width: 2.9,
        height: 19,
        flowSpeed: 10.5,
      });
      curtain.mesh.rotation.y = s.side * -Math.PI * 0.42;
      curtain.mesh.position.set(s.side * 12.2, 8.8, s.z);
      this.scene.add(curtain.mesh);
      this.sideWaterfalls.push({ curtain, side: s.side, z: s.z });
    }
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

  private buildParticlePools(): void {
    const sprayGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.16, 0));
    const sprayMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
      })
    );
    this.sprayInstanced = new THREE.InstancedMesh(sprayGeo, sprayMat, SPRAY_POOL_SIZE);
    this.sprayInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
      this.sprayPool.push({
        active: false,
        x: 0,
        y: -80,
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
      this.dummy.position.set(0, -80, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.sprayInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.scene.add(this.sprayInstanced);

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
        y: -80,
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
      this.dummy.position.set(0, -80, 0);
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
    const hullGroup = new THREE.Group();
    if (this.playerMode === 2) {
      // Wider 2-Player Coop Expedition Raft (keeps avatars inside at unstretched 1:1 scale!)
      hullGroup.scale.set(1.24, 1.0, 1.06);
    }
    group.add(hullGroup);

    const hullMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        map: this.raftTextures.map,
        bumpMap: this.raftTextures.bumpMap,
        bumpScale: 0.08,
        roughnessMap: this.raftTextures.roughnessMap,
        roughness: 0.42,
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
        bumpMap: this.raftTextures.bumpMap,
        bumpScale: 0.06,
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

    const sideTubeGeo = this.trackGeo(new THREE.CapsuleGeometry(0.32, 2.0, 8, 16));
    const leftPontoon = new THREE.Mesh(sideTubeGeo, hullMat);
    leftPontoon.rotation.x = Math.PI / 2;
    leftPontoon.position.set(-0.92, 0.28, 0);
    leftPontoon.castShadow = true;

    const rightPontoon = new THREE.Mesh(sideTubeGeo, hullMat);
    rightPontoon.rotation.x = Math.PI / 2;
    rightPontoon.position.set(0.92, 0.28, 0);
    rightPontoon.castShadow = true;

    const endTubeGeo = this.trackGeo(new THREE.CapsuleGeometry(0.31, 1.32, 8, 16));
    const bowTube = new THREE.Mesh(endTubeGeo, hullMat);
    bowTube.rotation.z = Math.PI / 2;
    bowTube.position.set(0, 0.34, -1.22);
    bowTube.castShadow = true;

    const sternTube = new THREE.Mesh(endTubeGeo, hullMat);
    sternTube.rotation.z = Math.PI / 2;
    sternTube.position.set(0, 0.3, 1.22);
    sternTube.castShadow = true;

    const stripeGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.14, 1.95));
    const leftStripe = new THREE.Mesh(stripeGeo, accentBlueMat);
    leftStripe.position.set(-1.22, 0.32, 0);
    const rightStripe = new THREE.Mesh(stripeGeo, accentBlueMat);
    rightStripe.position.set(1.22, 0.32, 0);

    const deckGeo = this.trackGeo(new THREE.BoxGeometry(1.66, 0.16, 2.26));
    const deck = new THREE.Mesh(deckGeo, floorMat);
    deck.position.set(0, 0.14, 0);
    deck.receiveShadow = true;

    const thwartGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 1.56, 12));
    const frontThwart = new THREE.Mesh(thwartGeo, accentBlueMat);
    frontThwart.rotation.z = Math.PI / 2;
    frontThwart.position.set(0, 0.3, -0.58);

    const rearThwart = new THREE.Mesh(thwartGeo, accentBlueMat);
    rearThwart.rotation.z = Math.PI / 2;
    rearThwart.position.set(0, 0.3, 0.62);

    const ropeGeo = this.trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.85, 6));
    const leftRope = new THREE.Mesh(ropeGeo, ropeMat);
    leftRope.rotation.x = Math.PI / 2;
    leftRope.position.set(-1.16, 0.52, 0);
    const rightRope = new THREE.Mesh(ropeGeo, ropeMat);
    rightRope.rotation.x = Math.PI / 2;
    rightRope.position.set(1.16, 0.52, 0);

    const shaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 1.7, 6));
    const bladeGeo = this.trackGeo(new THREE.BoxGeometry(0.04, 0.2, 0.44));
    for (const side of [-1, 1] as const) {
      const shaft = new THREE.Mesh(shaftGeo, paddleShaftMat);
      shaft.rotation.x = Math.PI / 2;
      shaft.position.set(side * 1.18, 0.44, -0.05);
      const blade = new THREE.Mesh(bladeGeo, accentLimeMat);
      blade.position.set(side * 1.18, 0.44, -0.96);
      hullGroup.add(shaft, blade);
    }

    const glowGeo = this.trackGeo(new THREE.BoxGeometry(1.05, 0.09, 0.14));
    const glowMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#06b6d4',
        emissiveIntensity: 0.7,
        roughness: 0.2,
      })
    );
    this.raftGlowStrip = new THREE.Mesh(glowGeo, glowMat);
    this.raftGlowStrip.position.set(0, 0.56, -1.45);

    hullGroup.add(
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
        emissiveIntensity: 0.65,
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
        emissiveIntensity: 0.9,
        roughness: 0.2,
      })
    );
    const topTrim = new THREE.Mesh(trimGeo, trimMat);
    topTrim.position.set(0, 6.38, 0);
    const botTrim = new THREE.Mesh(trimGeo, trimMat);
    botTrim.position.set(0, 5.02, 0);

    arch.add(leftPillar, rightPillar, banner, topTrim, botTrim);

    for (let i = 0; i < 10; i++) {
      const pennant = new THREE.Mesh(
        this.pennantGeo,
        this.pennantMats[i % this.pennantMats.length]
      );
      pennant.rotation.x = Math.PI;
      pennant.position.set(-4.3 + i * 0.95, 4.5, 0);
      arch.add(pennant);
    }

    return arch;
  }

  // ---------------------------------------------------------------------------
  // Spawning Features, Obstacles, Collectibles & Particles
  // ---------------------------------------------------------------------------

  private spawnRiverWave(zPos: number): void {
    // Don't clutter the landing zone right behind an active 18m waterfall drop
    if (this.activeWaterfall && zPos < this.activeWaterfall.z && zPos > this.activeWaterfall.z - 34) {
      return;
    }

    this.waveCount++;
    const spawnDist = this.distance - zPos;

    if (!this.activeWaterfall && spawnDist >= this.nextWaterfallDist) {
      this.nextWaterfallDist = spawnDist + (this.difficulty === 'endless' ? 190 : 165);
      this.spawnWaterfallDrop(zPos);
      return;
    }

    if (this.waveCount === 1) {
      this.spawnBoostCurrent(zPos);
      return;
    }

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
    const count = this.difficulty === 'basic' ? 1 : Math.random() < 0.5 ? 2 : 1;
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
        hitRadius: 0.92 * scale + 0.5,
        resolved: false,
      });
    };

    addRock(primaryLane, 0, 1.02 + Math.random() * 0.26);

    if (count === 2) {
      const secondLane = primaryLane > 0 ? primaryLane - 4.0 : primaryLane + 4.0;
      const clampedSecond = THREE.MathUtils.clamp(secondLane, -3.5, 3.5);
      addRock(clampedSecond, -2.8, 0.9 + Math.random() * 0.2);
    }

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
      hitRadius: 1.9,
      resolved: false,
    });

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

    const leftFlag = new THREE.Mesh(this.pennantGeo, this.pennantMats[3]);
    leftFlag.rotation.z = -Math.PI / 2;
    leftFlag.position.set(-4.65, 3.0, 0);
    const rightFlag = new THREE.Mesh(this.pennantGeo, this.pennantMats[0]);
    rightFlag.rotation.z = Math.PI / 2;
    rightFlag.position.set(4.65, 3.0, 0);

    group.add(beam, stripe, leftPost, rightPost, leftFlag, rightFlag);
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
      hitRadius: 1.85,
      resolved: false,
    });

    this.spawnPinLine(laneX, 1.15, zPos + 3.5, zPos - 5.5, 4);
  }

  private spawnJumpRamp(zPos: number): void {
    const laneX = (Math.random() - 0.5) * 4.2;
    const group = new THREE.Group();

    const deck = new THREE.Mesh(this.rampDeckGeo, this.rampDeckMat);
    deck.rotation.x = 0.25;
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
      hitRadius: 1.9,
      resolved: false,
    });

    this.spawnPin(laneX, 2.2, zPos - 4.5);
    this.spawnRing(laneX, 3.35, zPos - 9.0);
    this.spawnPin(laneX, 2.5, zPos - 13.5);
  }

  private spawnWaterfallDrop(zPos: number): void {
    const group = new THREE.Group();

    // True 3D parabolic 18m waterfall cascade with foaming lip, mist plume & subtle side rainbow!
    const parabolicWaterfall = new ParabolicWaterfallCascade({
      width: 17.5,
      dropHeight: WATERFALL_DROP_HEIGHT,
      forwardReach: 7.5,
      flowSpeed: 14.0,
    });
    group.add(parabolicWaterfall.group);

    // Warning totems + colorful expedition pennants at the cliff edge (ZERO dark boxes!)
    const leftTotem = new THREE.Mesh(this.waterfallTotemGeo, this.waterfallTotemMat);
    leftTotem.position.set(-5.6, 1.7, 0.5);
    const rightTotem = new THREE.Mesh(this.waterfallTotemGeo, this.waterfallTotemMat);
    rightTotem.position.set(5.6, 1.7, 0.5);

    const leftFlag = new THREE.Mesh(this.pennantGeo, this.pennantMats[0]);
    leftFlag.rotation.z = -Math.PI / 2;
    leftFlag.position.set(-5.1, 3.3, 0.5);
    const rightFlag = new THREE.Mesh(this.pennantGeo, this.pennantMats[2]);
    rightFlag.rotation.z = Math.PI / 2;
    rightFlag.position.set(5.1, 3.3, 0.5);

    group.add(leftTotem, rightTotem, leftFlag, rightFlag);
    group.position.set(this.getRiverOffsetX(zPos), 0, zPos);
    this.scene.add(group);

    const wfFeature: RiverFeature = {
      kind: 'waterfall',
      group,
      laneX: 0,
      z: zPos,
      hitRadius: 6.5,
      resolved: false,
      parabolicWaterfall,
    };
    this.features.push(wfFeature);
    this.activeWaterfall = wfFeature;

    // Bonus Golden Adventure Pins & Ring arcing along the 18m waterfall plunge parabola!
    this.spawnPin(0, 1.8, zPos - 3.5);
    this.spawnRing(0, -2.5, zPos - 8.5);
    this.spawnPin(-1.4, -7.8, zPos - 13.0);
    this.spawnPin(1.4, -7.8, zPos - 13.0);
  }

  private spawnPin(laneX: number, y: number, z: number): void {
    const pinGroup = new THREE.Group();
    const core = new THREE.Mesh(this.pinGeo, this.pinMat);
    const halo = new THREE.Mesh(this.pinRingGeo, this.pinRingMat);
    pinGroup.add(core, halo);
    pinGroup.position.set(this.getRiverOffsetX(z) + laneX, y, z);
    this.scene.add(pinGroup);
    this.collectibles.push({
      kind: 'pin',
      mesh: pinGroup,
      laneX,
      baseY: y,
      y,
      z,
      phase: z * 0.25 + laneX,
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
      baseY: y,
      y,
      z,
      phase: z * 0.2 + laneX,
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
    const count = Math.round(20 + intensity * 28);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const radial = (1.8 + Math.random() * 4.4) * intensity;
      this.emitSpray(
        x + Math.cos(angle) * 0.65,
        y + 0.2,
        z + Math.sin(angle) * 0.65,
        Math.cos(angle) * radial,
        (4.2 + Math.random() * 5.8) * intensity,
        Math.sin(angle) * radial + 2.5,
        0.95 + Math.random() * 1.25 * intensity,
        0.6 + Math.random() * 0.45,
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

  private emitVerticalWindStreak(): void {
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    const p = this.sparkPool[idx];
    const side = Math.random() < 0.5 ? -1 : 1;
    p.active = true;
    p.x = this.raftLaneX + side * (2.2 + Math.random() * 4.0);
    p.y = this.raftY - 6.5 - Math.random() * 4.5;
    p.z = this.raftZ - 2.0 - Math.random() * 8.0;
    p.vx = 0;
    p.vy = 26.0 + Math.random() * 14.0; // Rushes bottom-to-top during the 18m plunge!
    p.vz = this.speed * 0.25;
    p.life = 0.42;
    p.maxLife = 0.42;
    p.baseScale = 0.52;
    p.gravity = 0;
    p.stretchZ = 1.0;
    this.tmpColor.set('#e0f2fe');
    this.sparkInstanced.setColorAt(idx, this.tmpColor);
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
    p.y = this.raftY + 0.7 + Math.random() * 3.4;
    p.z = -18 - Math.random() * 14;
    p.vx = 0;
    p.vy = 0;
    p.vz = this.speed * 1.55;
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

  private triggerLensSplash(intensity: number): void {
    this.lensSplashNonce++;
    this.lensSplashIntensity = Math.max(0.15, Math.min(1.0, intensity));
    this.emitHud();
  }

  private addCallout(text: string, color = '#22d3ee'): void {
    const id = this.calloutId++;
    this.callouts.push({ id, text, color, expiresAt: performance.now() + 1250 });
    if (this.callouts.length > 2) this.callouts.shift();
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

    this.renderFrames++;
    if (now - this.fpsCheckAt >= 1000) {
      this.renderFps = Math.round((this.renderFrames * 1000) / (now - this.fpsCheckAt));
      this.renderFrames = 0;
      this.fpsCheckAt = now;
    }

    const pose = poseEngine.getPlayerPose(this.playerIndex);
    const pose2 = this.playerMode === 2 ? poseEngine.getPlayerPose(1) : null;

    // Pause gesture detection
    if (!this.paused && !this.finished && this.countdownTimer <= 0) {
      if (pose.pauseGestureActive || Boolean(pose2?.pauseGestureActive)) {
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

    // Update sky, upper/lower water shaders, obstacle foam & V-wake
    const waterFlow = this.paused ? 0 : this.countdownTimer > 0 ? 6 : this.speed;
    const skyFlow = this.paused ? 2 : this.countdownTimer > 0 ? 5 : this.speed;
    const foamBoost =
      (this.boostTimer > 0 ? 0.55 : 0) +
      (this.waterfallPhase !== 'none' ? 0.85 : 0) +
      Math.min(0.4, (this.speed - 11.5) * 0.025);
    this.sky.update(dt, skyFlow);
    this.water.update(dt, waterFlow, Math.min(1.5, 0.58 + foamBoost));
    this.water.setWakeOrigin(
      this.raftLaneX,
      0,
      this.raftAirborne || this.paused ? 0 : Math.min(1.5, waterFlow / 15)
    );
    this.water.mesh.position.x = this.getRiverOffsetX(-55) * 0.3;

    // Position 2-tier upper & lower water surfaces + stepped terrain/foliage cleanly around active 18m waterfall!
    if (this.activeWaterfall && this.activeWaterfall.z > -150) {
      const wfZ = this.activeWaterfall.z;
      // Stepped 18m canyon terrain & foliage drop cleanly at wfZ -> ZERO opaque floor blocking the abyss!
      this.terrain.setWaterfallStep(wfZ, WATERFALL_DROP_HEIGHT);
      this.foliage.setWaterfallStep(wfZ, WATERFALL_DROP_HEIGHT);
      // Upper river terminates cleanly at wfZ!
      this.water.mesh.position.z = wfZ + UPPER_WATER_LENGTH * 0.5;
      // Lower river basin visibly waits 18m below extending ahead of the cliff lip!
      this.lowerWater.mesh.visible = true;
      this.lowerWater.mesh.position.set(
        this.water.mesh.position.x,
        -WATERFALL_DROP_HEIGHT - 0.05,
        wfZ - 4.0 - LOWER_WATER_LENGTH * 0.5
      );
      this.lowerWater.update(dt, waterFlow * 1.15, 1.15);
    } else {
      this.terrain.setWaterfallStep(null);
      this.foliage.setWaterfallStep(null);
      this.water.mesh.position.z = -104;
      this.lowerWater.mesh.visible = false;
    }

    // Update side canyon waterfalls
    for (let i = 0; i < this.sideWaterfalls.length; i++) {
      this.sideWaterfalls[i].curtain.update(dt, this.paused ? 0 : 10.5);
    }

    // Keep hero avatar(s) responsive inside raft + wind-driven scarf
    const windNorm = this.paused
      ? 0.15
      : Math.min(
          1.5,
          this.speed / 16 +
            (this.boostTimer > 0 ? 0.4 : 0) +
            (this.raftAirborne ? 0.35 : 0)
        );
    if (this.playerMode === 2 && this.avatar2 && pose2) {
      this.avatar.updateFromPose(pose, -0.46 + pose.leanX * 0.08, 0.08, dt);
      this.avatar.setTilt(this.raftRoll * 0.45, this.raftPitch * 0.35);
      this.avatar.setWindSpeed(windNorm);

      this.avatar2.updateFromPose(pose2, 0.46 + pose2.leanX * 0.08, 0.08, dt);
      this.avatar2.setTilt(this.raftRoll * 0.45, this.raftPitch * 0.35);
      this.avatar2.setWindSpeed(windNorm);
    } else {
      this.avatar.updateFromPose(pose, pose.leanX * 0.12, 0.08, dt);
      this.avatar.setTilt(this.raftRoll * 0.45, this.raftPitch * 0.35);
      this.avatar.setWindSpeed(windNorm);
    }

    // Update post-processing boost effect
    const boostEffect =
      this.boostTimer > 0
        ? Math.min(1, 0.55 + (this.speed - 14) * 0.025)
        : this.inWaterfallDrop
          ? 0.85
          : 0;
    this.pipeline.setBoostEffect(boostEffect);

    // Action-movie camera rig (spring lag, handheld shake, banking, FOV pump & abyss tilt!)
    const curvePreviewX = this.getRiverOffsetX(-20) * 0.24;
    const camLean =
      this.playerMode === 2 && pose2 ? (pose.leanX + pose2.leanX) * 0.5 : pose.leanX;
    this.actionCamera.update(dt, {
      targetX: this.raftLaneX * 0.58 + curvePreviewX * 0.35,
      targetY: this.raftY,
      targetZ: this.raftZ,
      leanX: camLean,
      speedNorm: this.paused ? 0 : this.speed / 16,
      boostIntensity: boostEffect,
      airborneY: this.raftAirborne && !this.inWaterfallDrop ? Math.max(0, this.raftY) : 0,
      lookDownPitch: this.lookDownPitch,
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
    const pose2: PoseState | null = this.playerMode === 2 ? poseEngine.getPlayerPose(1) : null;

    // Countdown before launch
    if (this.countdownTimer > 0) {
      const pe = poseEngine as typeof poseEngine & {
        captureStandingBaseline?: (slot?: PlayerSlot) => boolean;
      };
      if (pose.detected && pose.stance === 'standing') {
        pe.captureStandingBaseline?.(this.playerIndex);
      }
      if (this.playerMode === 2 && pose2?.detected && pose2.stance === 'standing') {
        pe.captureStandingBaseline?.(1);
      }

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
      const t = now * 0.001;
      this.raftGroup.position.set(0, Math.sin(t * 4.2) * 0.07, 0);
      this.raftGroup.rotation.set(Math.cos(t * 3.1) * 0.03, 0, Math.sin(t * 2.5) * 0.04);
      this.foliage.update(dt, 0);
      return;
    }

    this.elapsedPlay += dt;

    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.coopSyncTimer > 0) this.coopSyncTimer = Math.max(0, this.coopSyncTimer - dt);
    if (this.coopConflictTimer > 0) this.coopConflictTimer = Math.max(0, this.coopConflictTimer - dt);
    if (this.waterfallSplashTimer > 0) {
      this.waterfallSplashTimer = Math.max(0, this.waterfallSplashTimer - dt);
      if (this.waterfallSplashTimer === 0 && !this.inWaterfallDrop) {
        this.waterfallPhase = 'none';
      }
    }
    if (this.statusLabelTimer > 0) {
      this.statusLabelTimer -= dt;
      if (this.statusLabelTimer <= 0) this.statusLabel = undefined;
    }

    // Forgiving 2P Coop Synchronization Boat Physics
    let effectiveLean = pose.leanX;
    let coopSpeedDelta = 0;
    let targetYawConflict = 0;
    let targetCoopRollBias = 0;

    if (this.playerMode === 2 && pose2) {
      const leanProd = pose.leanX * pose2.leanX;
      if (leanProd > 0.04) {
        // Synchrones Lehnen: full crisp steering + speed bonus + SYNC!
        effectiveLean = THREE.MathUtils.clamp((pose.leanX + pose2.leanX) * 0.72, -1, 1);
        coopSpeedDelta = 1.8;
        this.coopSyncTimer = 0.45;
        if (!this.inWaterfallDrop && this.statusLabelTimer <= 0.15) {
          this.setStatus('SYNC!', 0.55);
        }
      } else if (leanProd >= -0.35) {
        // Single player leaning / mild mismatch: NO penalty, NO speed drag, forgiving combined steering!
        effectiveLean = THREE.MathUtils.clamp((pose.leanX + pose2.leanX) * 0.7, -1, 1);
        targetCoopRollBias = (pose.leanX + pose2.leanX) * 0.1;
      } else {
        // Strong counter-lean (< -0.35): gentle wobble without blocking steering or heavy drag
        effectiveLean = THREE.MathUtils.clamp((pose.leanX + pose2.leanX) * 0.55, -1, 1);
        targetYawConflict = (pose.leanX - pose2.leanX) * 0.15 + Math.sin(now * 0.015) * 0.05;
        targetCoopRollBias = (pose.leanX - pose2.leanX) * 0.1;
        this.coopConflictTimer = 0.4;
        if (!this.inWaterfallDrop) {
          this.setStatus('ZUSAMMEN LEHNEN!', 0.65);
        }
      }
    }

    this.yawConflict += (targetYawConflict - this.yawConflict) * Math.min(1, dt * 8);
    this.coopRollBias += (targetCoopRollBias - this.coopRollBias) * Math.min(1, dt * 8);

    // Fair body-tracking speed progression
    const progressRatio =
      this.difficulty === 'endless'
        ? Math.min(1, this.elapsedPlay / 140)
        : Math.min(1, this.elapsedPlay / cfg.durationSec);

    const targetSpeed = Math.max(
      7.5,
      cfg.baseSpeed +
        (cfg.maxSpeed - cfg.baseSpeed) * progressRatio +
        Math.min(4.0, this.combo * 0.35) +
        coopSpeedDelta +
        (this.boostTimer > 0 ? 7.5 : 0) +
        (this.inWaterfallDrop ? 5.5 : 0)
    );

    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 3.6);
    const dz = this.speed * dt;
    this.distance += dz;

    // Continuous lens spray rate driven by rapids intensity & waterfall phase
    this.lensSprayRate =
      this.waterfallPhase === 'drop'
        ? 0.78
        : this.waterfallPhase === 'splash'
          ? 0.55
          : this.boostTimer > 0
            ? 0.32
            : 0.08;

    const ambienceIntensity =
      this.waterfallPhase === 'approach' || this.waterfallPhase === 'drop'
        ? 1.0
        : this.raftAirborne
          ? 0.25
          : Math.min(
              1.0,
              0.35 +
                ((this.speed - cfg.baseSpeed) / Math.max(1, cfg.maxSpeed - cfg.baseSpeed)) *
                  0.45 +
                (this.boostTimer > 0 ? 0.2 : 0)
            );
    soundEngine.updateWaterAmbience(ambienceIntensity);

    // Raft lateral steering
    const curveSlope = this.getRiverSlopeX(this.distance);
    const targetLaneX = THREE.MathUtils.clamp(
      effectiveLean * (RIVER_HALF_WIDTH - 0.35),
      -3.9,
      3.9
    );
    const prevLaneX = this.raftLaneX;
    this.raftLaneX += (targetLaneX - this.raftLaneX) * Math.min(1, dt * 8.5);
    this.raftLaneX = THREE.MathUtils.clamp(this.raftLaneX, -3.95, 3.95);
    this.raftVx = (this.raftLaneX - prevLaneX) / dt;

    // Jump trigger on rising edge (supports physical jump OR Hands-Up-Jump for P1 & P2!)
    const p1Jumping = pose.stance === 'jumping' || Boolean(pose.handsRaisedJump);
    const p1Edge = p1Jumping && !this.wasJumping;
    this.wasJumping = p1Jumping;

    if (this.playerMode === 2 && pose2) {
      const p2Jumping = pose2.stance === 'jumping' || Boolean(pose2.handsRaisedJump);
      const p2Edge = p2Jumping && !this.wasJumpingP2;
      this.wasJumpingP2 = p2Jumping;

      const tSec = now * 0.001;
      if (p1Edge) this.p1JumpAt = tSec;
      if (p2Edge) this.p2JumpAt = tSec;

      if ((p1Edge || p2Edge) && Math.abs(this.p1JumpAt - this.p2JumpAt) <= 0.7 && !this.inWaterfallDrop) {
        // SYNCHRONIZED MEGA-COOP-SPRUNG (generous 0.70s partner window, even mid-air!)
        this.p1JumpAt = -999;
        this.p2JumpAt = -999;
        this.raftAirborne = true;
        this.raftAirTime = 0;
        this.raftVy = Math.max(this.raftVy, 13.4);
        this.boostTimer = Math.max(this.boostTimer, 1.4);
        this.score += 150;
        soundEngine.playJump();
        soundEngine.playRapidBoost();
        this.setStatus('MEGA-COOP-SPRUNG!', 1.6);
        this.addCallout('MEGA-COOP-SPRUNG! +150', '#bef264');
        this.emitSplashFountain(this.raftLaneX, 0.15, 0.25, 0.95);
        this.emitSparkBurst(this.raftLaneX, 1.2, 0, '#bef264', 18, 1.2);
      } else if ((p1Edge || p2Edge) && !this.raftAirborne) {
        // Single-player jump in 2P Coop: full-height solo hop (upgrades to 13.4 if partner joins within 0.70s!)
        this.raftAirborne = true;
        this.raftAirTime = 0;
        this.raftVy = 9.4;
        this.raftRoll += p1Edge ? 0.12 : -0.12;
        soundEngine.playJump();
        soundEngine.playSplash(0.42);
        this.emitSplashFountain(this.raftLaneX, 0.1, 0.3, 0.55);
      }
    } else if (p1Edge && !this.raftAirborne) {
      this.raftAirborne = true;
      this.raftAirTime = 0;
      this.raftVy = 9.4; // Clean jump arc over driftwood & river rocks!
      soundEngine.playJump();
      soundEngine.playSplash(0.5);
      this.emitSplashFountain(this.raftLaneX, 0.1, 0.3, 0.65);
    }

    // Waterfall approach detection & abyss camera pitch
    let targetLookDown = 0;
    if (this.inWaterfallDrop) {
      targetLookDown = 0.85;
    } else if (this.activeWaterfall && !this.activeWaterfall.resolved) {
      const distToLip = -this.activeWaterfall.z;
      if (distToLip > 0 && distToLip < 42) {
        if (this.waterfallPhase !== 'approach') {
          this.waterfallPhase = 'approach';
          this.setStatus('WASSERFALL VORAUS!', 1.8);
        }
        targetLookDown = THREE.MathUtils.clamp((42 - distToLip) / 42, 0, 1) * 0.58;
      }
    }
    this.lookDownPitch += (targetLookDown - this.lookDownPitch) * Math.min(1, dt * 5.0);

    // Vertical raft physics (wave bobbing vs normal jump vs TRUE 18m waterfall plunge!)
    const waveBob =
      Math.sin(now * 0.0052 + this.distance * 0.25) * 0.09 +
      Math.cos(now * 0.0085) * 0.045;

    if (this.inWaterfallDrop) {
      this.raftAirTime += dt;
      // 4-Phase plunge: lip hang-time (0..0.35s) pushes raft cleanly IN FRONT of cascade (-Z), then steep 18m drop!
      const targetRaftZ = this.raftAirTime < 0.35 ? -2.1 : -2.6;
      this.raftZ += (targetRaftZ - this.raftZ) * Math.min(1, dt * 6.5);
      // Floaty hang-time at lip, then exhilarating acceleration down 18m
      const grav = this.raftAirTime < 0.35 ? 11.5 : 19.5;
      this.raftVy -= grav * dt;
      this.raftY += this.raftVy * dt;

      // Vertical wind & spray speedlines rushing bottom-to-top during the drop!
      if (this.raftAirTime >= 0.25) {
        this.verticalWindAccum += dt * 42;
        while (this.verticalWindAccum >= 1) {
          this.verticalWindAccum -= 1;
          this.emitVerticalWindStreak();
        }
      }

      if (this.raftY <= -WATERFALL_DROP_HEIGHT + waveBob) {
        // SPLASHDOWN AT THE LOWER BASIN (y = -18m) -> ATOMIC +18M RE-CENTERING!
        this.completeWaterfallSplashdown(waveBob);
      }
    } else if (this.raftAirborne) {
      this.raftZ += (0 - this.raftZ) * Math.min(1, dt * 8);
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
          if (impactStrength > 0.72) {
            this.actionCamera.addLandingThud(impactStrength * 0.75);
            this.triggerLensSplash(0.62);
          }
        }
        this.raftAirTime = 0;
      }
    } else {
      this.raftY = waveBob;
      this.raftZ += (0 - this.raftZ) * Math.min(1, dt * 8);
    }

    // Raft banking (roll), pitch & 2P yaw torque conflict
    const targetRoll = THREE.MathUtils.clamp(
      -this.raftVx * 0.055 + curveSlope * 0.65 - this.coopRollBias,
      -0.46,
      0.46
    );
    const targetPitch = this.inWaterfallDrop
      ? THREE.MathUtils.clamp(this.raftVy * 0.055, -0.58, 0.42)
      : this.raftAirborne
        ? THREE.MathUtils.clamp(this.raftVy * 0.048, -0.42, 0.46)
        : Math.cos(now * 0.0052 + this.distance * 0.25) * 0.06 +
          (this.boostTimer > 0 ? 0.09 : 0);

    this.raftRoll += (targetRoll - this.raftRoll) * Math.min(1, dt * 10);
    this.raftPitch += (targetPitch - this.raftPitch) * Math.min(1, dt * 10);

    this.raftGroup.position.set(this.raftLaneX, this.raftY, this.raftZ);
    this.raftGroup.rotation.set(
      this.raftPitch,
      -this.raftVx * 0.025 + this.yawConflict,
      this.raftRoll
    );

    const glowMat = this.raftGlowStrip.material as THREE.MeshStandardMaterial;
    if (this.coopConflictTimer > 0) {
      glowMat.emissive.set('#f43f5e');
      glowMat.emissiveIntensity = 1.4;
    } else if (this.coopSyncTimer > 0) {
      glowMat.emissive.set('#84cc16');
      glowMat.emissiveIntensity = 1.6;
    } else {
      glowMat.emissive.set('#06b6d4');
      glowMat.emissiveIntensity = this.boostTimer > 0 ? 1.8 : 0.55;
    }

    // Continuous bow spray while on water
    if (!this.raftAirborne) {
      this.bowSprayAccum += dt * (this.speed * 1.9);
      while (this.bowSprayAccum >= 1) {
        this.bowSprayAccum -= 1;
        for (const side of [-1, 1] as const) {
          this.emitSpray(
            this.raftLaneX + side * (0.95 + Math.random() * 0.25),
            0.12,
            -1.05 + Math.random() * 0.3,
            side * (1.5 + Math.random() * 2.2) - this.raftVx * 0.2,
            1.4 + Math.random() * 2.0,
            this.speed * 0.32 + Math.random() * 2.0,
            0.55 + Math.random() * 0.55,
            0.42 + Math.random() * 0.2,
            10.5
          );
        }
      }
    }

    // Speedlines during Rapid Boost or Waterfall Drop
    if (this.boostTimer > 0 || this.inWaterfallDrop || this.speed > 23) {
      this.boostTrailAccum += dt * (this.boostTimer > 0 || this.inWaterfallDrop ? 34 : 16);
      while (this.boostTrailAccum >= 1) {
        this.boostTrailAccum -= 1;
        this.emitSpeedline();
      }
    }

    // Scroll sculpted terrain, foliage/wildlife & side canyon waterfalls (terrain Y stays at 0 — GPU step handles 18m drop!)
    this.terrain.updateScroll(dz);
    const terrainOffsetX = this.getRiverOffsetX(-45) * 0.22;
    this.terrain.group.position.x = terrainOffsetX;
    this.terrain.group.position.y = 0;
    this.foliage.update(dt, dz);
    this.foliage.group.position.x = terrainOffsetX;
    this.foliage.group.position.y = 0;

    for (let i = 0; i < this.sideWaterfalls.length; i++) {
      const sw = this.sideWaterfalls[i];
      sw.z += dz;
      if (sw.z > 20) sw.z -= 210;
      const wfStepY =
        this.activeWaterfall && sw.z < this.activeWaterfall.z - 5 ? -WATERFALL_DROP_HEIGHT : 0;
      sw.curtain.mesh.position.set(
        terrainOffsetX + sw.side * 12.2,
        8.8 + wfStepY,
        sw.z
      );
    }

    // Spawn Finish Arch for finite courses as player nears the end
    if (this.difficulty !== 'endless' && !this.finishArchSpawned && !this.inWaterfallDrop) {
      const remainingSec = cfg.durationSec - this.elapsedPlay;
      if (remainingSec <= 5.5) {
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

    // Spawn new river waves ahead
    this.nextSpawnZ += dz;
    while (this.nextSpawnZ > -148 && !this.finishArchSpawned) {
      this.nextSpawnZ -= cfg.spawnIntervalZ;
      this.spawnRiverWave(this.nextSpawnZ);
    }

    this.updateFeatures(dt, dz, pose, pose2);
    this.updateCollectibles(dt, dz, pose, pose2);
    this.updateParticles(dt);

    this.callouts = this.callouts.filter((c) => c.expiresAt > now);

    if (this.difficulty !== 'endless' && this.elapsedPlay >= cfg.durationSec + 1.0) {
      this.finishRun();
    }
  }

  /**
   * Executes the massive lower-basin splashdown at y = -18m and seamlessly resets
   * the vertical reference frame back to y = 0 so multiple 18m waterfalls work cleanly!
   */
  private completeWaterfallSplashdown(waveBob: number): void {
    this.inWaterfallDrop = false;
    this.raftAirborne = false;
    this.raftAirTime = 0;
    this.raftVy = 0;
    this.waterfallPhase = 'splash';
    this.waterfallSplashTimer = 1.25;
    this.lookDownPitch = 0;

    // Atomically shift vertical reference frame (+18m) so lower basin becomes y = 0 with ZERO visual pop!
    const deltaY = WATERFALL_DROP_HEIGHT;
    this.raftY = waveBob;
    this.raftZ = 0;
    this.actionCamera.shiftVerticalFrame(deltaY);
    this.terrain.setWaterfallStep(null);
    this.foliage.setWaterfallStep(null);
    this.terrain.group.position.y = 0;
    this.foliage.group.position.y = 0;

    // Shift any active lower-tier collectibles & particles by +18m so nothing pops or vanishes
    for (let i = 0; i < this.collectibles.length; i++) {
      const c = this.collectibles[i];
      if (c.baseY < -4) {
        c.baseY += deltaY;
        c.y += deltaY;
      }
    }
    for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
      if (this.sprayPool[i].active) this.sprayPool[i].y += deltaY;
    }
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      if (this.sparkPool[i].active) this.sparkPool[i].y += deltaY;
    }

    // Remove the passed waterfall feature & restore full upper river at y = 0 (never reappears ahead!)
    if (this.activeWaterfall) {
      const idx = this.features.indexOf(this.activeWaterfall);
      if (idx !== -1) {
        this.scene.remove(this.activeWaterfall.group);
        this.activeWaterfall.parabolicWaterfall?.dispose();
        this.features.splice(idx, 1);
      }
      this.activeWaterfall = null;
    }
    this.water.mesh.position.z = -104;
    this.lowerWater.mesh.visible = false;

    // Visceral splashdown impact!
    soundEngine.playSplash(1.0);
    this.actionCamera.addLandingThud(1.25);
    this.triggerLensSplash(1.0);
    this.emitSplashFountain(this.raftLaneX, 0.2, 0.2, 1.85);
    this.emitSparkBurst(this.raftLaneX, 1.4, 0, '#67e8f9', 24, 1.4);
    this.setStatus('SPLASH BOOST!', 1.8);
  }

  private updateFeatures(
    dt: number,
    dz: number,
    pose: PoseState,
    pose2: PoseState | null
  ): void {
    this.activeFoamView.length = 0;

    for (let i = this.features.length - 1; i >= 0; i--) {
      const f = this.features[i];
      f.z += dz;
      const curveX = this.getRiverOffsetX(f.z);
      const featureY =
        f.kind !== 'waterfall' && this.activeWaterfall && f.z < this.activeWaterfall.z - 4
          ? -WATERFALL_DROP_HEIGHT
          : 0;
      f.group.position.set(curveX + f.laneX, featureY, f.z);

      // Collect nearby rocks/driftwood for WaterSurface shader obstacle foam (zero allocations)
      if (
        (f.kind === 'rock' || f.kind === 'driftwood') &&
        f.z > -85 &&
        f.z < 12 &&
        this.activeFoamView.length < this.obstacleFoamBuffer.length
      ) {
        const slot = this.obstacleFoamBuffer[this.activeFoamView.length];
        slot.x = curveX + f.laneX;
        slot.z = f.z;
        slot.radius = f.kind === 'driftwood' ? 1.8 : Math.max(1.1, f.hitRadius * 0.9);
        this.activeFoamView.push(slot);
      }

      // Animate 3D parabolic waterfall cascade + rising mist plumes
      if (f.kind === 'waterfall') {
        f.parabolicWaterfall?.update(dt, Math.max(10, this.speed * 0.95));
        if (f.z > -55 && f.z < 16 && Math.random() < dt * 32) {
          this.emitSpray(
            curveX + (Math.random() - 0.5) * 14,
            -WATERFALL_DROP_HEIGHT + 0.5 + Math.random() * 2.4,
            f.z - 6.8 + (Math.random() - 0.5) * 3.0,
            (Math.random() - 0.5) * 3.2,
            3.5 + Math.random() * 4.5,
            2.2,
            2.0 + Math.random() * 1.4,
            0.9,
            2.8
          );
        }
      }

      if (!f.resolved && f.z >= -1.25 && f.z <= 1.25) {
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
            const anyJump =
              pose.stance === 'jumping' ||
              Boolean(pose.handsRaisedJump) ||
              pose2?.stance === 'jumping' ||
              Boolean(pose2?.handsRaisedJump);
            this.raftVy = anyJump ? 13.0 : 11.2;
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
          // LAUNCH OVER THE 18M WATERFALL CLIFF LIP!
          f.resolved = true;
          this.inWaterfallDrop = true;
          this.raftAirborne = true;
          this.raftAirTime = 0;
          this.waterfallPhase = 'drop';
          const jumpBonus =
            pose.stance === 'jumping' ||
            Boolean(pose.handsRaisedJump) ||
            pose2?.stance === 'jumping' ||
            Boolean(pose2?.handsRaisedJump);
          this.raftVy = jumpBonus ? 7.2 : 4.2;
          this.boostTimer = Math.max(this.boostTimer, 2.4);
          this.combo++;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          const pts = (jumpBonus ? 350 : 240) + this.combo * 25;
          this.score += pts;
          soundEngine.playWaterfallDrop();
          this.setStatus('18M WASSERFALL!', 2.2);
          this.addCallout(
            jumpBonus ? `MEGA WASSERFALL! +${pts}` : `WASSERFALL-DROP! +${pts}`,
            '#38bdf8'
          );
          this.emitSplashFountain(this.raftLaneX, 0.2, -0.4, 1.3);
          this.triggerLensSplash(0.5);

          if (!this.snappedWaterfall) {
            this.snappedWaterfall = true;
            highlightEngine.captureMoment('Epischer 18m Wasserfall-Drop!', 'WATERFALL', this.score);
          }
        } else if (f.kind === 'bridge-duck') {
          f.resolved = true;
          const bothDucked =
            this.playerMode === 2 && pose2
              ? pose.stance === 'ducking' && pose2.stance === 'ducking'
              : pose.stance === 'ducking';
          if (bothDucked) {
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
            this.handleObstacleHit();
            if (this.finished) return;
          }
        } else if (f.kind === 'rock' || f.kind === 'driftwood') {
          const hit = dx < f.hitRadius;
          const clearedByJump =
            (f.kind === 'driftwood' && this.raftY > 0.32) ||
            (f.kind === 'rock' && this.raftY > 0.48);

          if (hit && clearedByJump) {
            f.passed = true;
          }

          if (hit && !clearedByJump && !f.passed && f.z >= 0.35) {
            f.resolved = true;
            this.handleObstacleHit();
            if (this.finished) return;
          } else if (f.z >= 0.45 || (f.passed && f.z >= 0.2)) {
            f.resolved = true;
            this.dodged++;
            this.combo++;
            this.maxCombo = Math.max(this.maxCombo, this.combo);
            const pts = (f.passed ? 140 : 90) + this.combo * 15;
            this.score += pts;
            soundEngine.playDodge();
            if (f.passed) {
              this.addCallout(`ÜBERSPRUNGEN! +${pts}`, '#bef264');
            } else if (dx < f.hitRadius + 1.15) {
              // Close carve spray on lens!
              this.triggerLensSplash(0.28);
            }
            this.checkComboPhoto();
          }
        }
      }

      if (f.z > 22 && f !== this.activeWaterfall) {
        this.scene.remove(f.group);
        f.parabolicWaterfall?.dispose();
        this.features.splice(i, 1);
      }
    }

    // Feed nearby rock/driftwood positions to WaterSurface shader for dynamic obstacle foam
    this.water.setObstaclePositions(this.activeFoamView);
  }

  /**
   * Obstacle hit feedback: crisp red screen vignette/pulse (pipeline + HUD hitFlash/hitNonce),
   * avatar hit stagger, ActionCameraRig impact kick, lens splash, impact particles & audio — ZERO hit text!
   */
  private handleObstacleHit(): void {
    if (this.invulnTimer > 0) return;
    this.hits++;
    this.hitNonce++;
    this.combo = 0;
    this.boostTimer = 0;
    this.hitFlashTimer = 0.48;
    this.invulnTimer = 0.85;
    this.speed = Math.max(9.5, this.speed * 0.74);

    this.pipeline.triggerHitFlash(0.95);
    this.actionCamera.addImpactKick(1.0);
    this.avatar.triggerHitReaction();
    this.avatar2?.triggerHitReaction();
    soundEngine.playRockBump();
    soundEngine.playHit();
    this.emitSparkBurst(this.raftLaneX, this.raftY + 1.15, 0, '#fb7185', 18, 1.15);
    this.emitSplashFountain(this.raftLaneX, this.raftY + 0.15, 0, 0.8);
    this.triggerLensSplash(0.45);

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
    pose: PoseState,
    pose2: PoseState | null
  ): void {
    this.raftGroup.updateMatrixWorld();
    this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);
    if (this.avatar2) {
      this.avatar2.getHandWorldPositions(this.p2LeftHandWorld, this.p2RightHandWorld);
    }

    const armsExpanded =
      pose.armsSpread ||
      (pose.leftHand.visible && pose.leftHand.y > 0.65) ||
      (pose.rightHand.visible && pose.rightHand.y > 0.65) ||
      Boolean(pose2?.armsSpread) ||
      Boolean(pose2?.leftHand.visible && pose2.leftHand.y > 0.65) ||
      Boolean(pose2?.rightHand.visible && pose2.rightHand.y > 0.65);

    const magnetRadius = armsExpanded ? 2.8 : this.playerMode === 2 ? 1.75 : 1.45;
    const playerCenterY =
      (pose.stance === 'ducking' ? 0.85 : 1.35) + this.raftY;

    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const c = this.collectibles[i];
      c.z += dz;

      const curveX = this.getRiverOffsetX(c.z);
      const targetWorldX = curveX + c.laneX;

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

      const bobY = c.magnetized
        ? c.y
        : c.baseY + Math.sin(this.elapsedPlay * 4.0 + c.phase) * 0.14;
      c.mesh.position.set(targetWorldX, bobY, c.z);
      if (c.kind === 'pin') {
        c.mesh.rotation.y += dt * 3.4;
      } else {
        c.mesh.rotation.y += dt * 2.4;
      }

      if (!c.collected && c.z >= -1.35 && c.z <= 1.35) {
        const bodyDist = Math.hypot(c.laneX - this.raftLaneX, bobY - playerCenterY);
        const lhDist = Math.hypot(
          c.mesh.position.x - this.leftHandWorld.x,
          c.mesh.position.y - this.leftHandWorld.y
        );
        const rhDist = Math.hypot(
          c.mesh.position.x - this.rightHandWorld.x,
          c.mesh.position.y - this.rightHandWorld.y
        );
        let minDist = Math.min(bodyDist, lhDist, rhDist);
        if (this.avatar2) {
          const p2Lh = Math.hypot(
            c.mesh.position.x - this.p2LeftHandWorld.x,
            c.mesh.position.y - this.p2LeftHandWorld.y
          );
          const p2Rh = Math.hypot(
            c.mesh.position.x - this.p2RightHandWorld.x,
            c.mesh.position.y - this.p2RightHandWorld.y
          );
          minDist = Math.min(minDist, p2Lh, p2Rh);
        }
        const collectRadius = c.kind === 'ring' ? magnetRadius + 0.7 : magnetRadius;

        if (minDist < collectRadius) {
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
    for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
      const p = this.sprayPool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -80, 0);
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

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -80, 0);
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
    this.avatar2?.triggerCelebrate();
    this.emitSparkBurst(this.raftLaneX, this.raftY + 2.2, 0, '#bef264', 24, 1.4);
    this.emitSparkBurst(this.raftLaneX, this.raftY + 2.0, 0, '#22d3ee', 20, 1.3);

    highlightEngine.captureMoment('Zieleinlauf in River Rush!', 'FINISH', this.score, 0);

    const { isNewHighscore, previousHighscore } = saveHighscore(
      'river-rush',
      this.difficulty,
      this.score
    );

    const cfg = FAIR_DIFFICULTY_TUNING[this.difficulty];
    const medal = computeMedalFromThresholds(this.score, cfg.medalThresholds);
    const result: RunResult = {
      discipline: 'river-rush',
      difficulty: this.difficulty,
      score: this.score,
      coins: this.coinsCollected,
      maxCombo: this.maxCombo,
      dodged: this.dodged,
      hits: this.hits,
      distanceMeters: Math.round(this.distance),
      medal,
      isNewHighscore,
      previousHighscore,
      photos: highlightEngine.getPhotos(),
      playerMode: this.playerMode,
      ...(this.playerMode === 2
        ? {
            teamScore: this.score,
            player2Avatar: this.avatarPreset2,
            coopResult: {
              playerMode: 2 as PlayerMode,
              teamScore: this.score,
              player1Score: this.score,
              player2Score: this.score,
              player1Avatar: this.avatarPreset1,
              player2Avatar: this.avatarPreset2,
              winner: 'coop' as const,
            },
          }
        : {}),
    };

    this.emitHud();
    this.finishTimeoutId = window.setTimeout(() => {
      if (!this.disposed) {
        this.onFinish(result);
      }
    }, 750);
  }

  private emitHud(): void {
    const cfg = FAIR_DIFFICULTY_TUNING[this.difficulty];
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
      speedKmh: Math.round(this.speed * 3.4),
      progress,
      distanceMeters: Math.round(this.distance),
      timeRemaining: remaining,
      hits: this.hits,
      dodged: this.dodged,
      boostActive: this.boostTimer > 0,
      hitFlash: Math.min(1, this.hitFlashTimer / 0.48),
      hitNonce: this.hitNonce,
      lensSplashNonce: this.lensSplashNonce,
      lensSplashIntensity: this.lensSplashIntensity,
      lensSprayRate: this.lensSprayRate,
      waterfallPhase: this.waterfallPhase,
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

    for (const f of this.features) {
      f.parabolicWaterfall?.dispose();
    }
    this.features.length = 0;
    this.activeWaterfall = null;

    for (const sw of this.sideWaterfalls) {
      sw.curtain.dispose();
    }
    this.sideWaterfalls.length = 0;

    this.terrain.dispose();
    this.foliage.dispose();
    this.raftTextures.dispose();
    this.woodTextures.dispose();
    this.rockTextures.dispose();

    this.avatar.dispose();
    this.avatar2?.dispose();
    this.avatar2 = null;
    this.water.dispose();
    this.lowerWater.dispose();
    this.sky.dispose();
    this.pipeline.dispose();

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
