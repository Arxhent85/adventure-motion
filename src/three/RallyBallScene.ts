import * as THREE from 'three';
import {
  saveHighscore,
  type BodyPoint,
  type HudSnapshot,
  type MedalTier,
  type PlayableDisciplineId,
  type PlayerSlot,
  type RunResult,
  type TrackDifficulty,
} from '../types/game';
import {
  computeMedalFromThresholds,
  type MiniGameScene,
  type MiniGameSceneOptions,
} from './MiniGameScene';
import { AvatarRig } from './AvatarRig';
import { GraphicsPipeline } from './GraphicsPipeline';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import { highlightEngine } from '../photos/HighlightEngine';

// ---------------------------------------------------------------------------
// Arena Constants & Difficulty Tuning
// ---------------------------------------------------------------------------

const ARENA_HALF_W = 2.75;
const ARENA_HEIGHT = 3.65;
const CORRIDOR_BACK_Z = -24.4;
const PLAYER_Z = 0;
const BALL_RADIUS = 0.24;
const MAX_ACTIVE_BALLS = 6;
const TRAIL_POINTS = 6;
const TOTAL_ROUNDS = 3;
const ENDLESS_LIVES = 5;
const DEBRIS_POOL_SIZE = 64;
const SHOCK_POOL_SIZE = 12;

interface RallyDifficultyConfig {
  roundDurations: [number, number, number];
  ballBaseSpeed: number;
  ballMaxSpeed: number;
  hitRadiusScale: number;
  medalThresholds: [number, number, number, number];
}

const RALLY_TUNING: Record<TrackDifficulty, RallyDifficultyConfig> = {
  basic: {
    roundDurations: [44, 48, 52],
    ballBaseSpeed: 13.4,
    ballMaxSpeed: 19.6,
    hitRadiusScale: 1.18,
    medalThresholds: [1800, 3600, 5600, 7800],
  },
  intermediate: {
    roundDurations: [38, 42, 46],
    ballBaseSpeed: 15.8,
    ballMaxSpeed: 23.2,
    hitRadiusScale: 1.06,
    medalThresholds: [2400, 4600, 7000, 9800],
  },
  advanced: {
    roundDurations: [34, 38, 42],
    ballBaseSpeed: 18.4,
    ballMaxSpeed: 26.8,
    hitRadiusScale: 0.98,
    medalThresholds: [3000, 5600, 8600, 12000],
  },
  endless: {
    roundDurations: [44, 44, 44],
    ballBaseSpeed: 14.8,
    ballMaxSpeed: 27.6,
    hitRadiusScale: 1.08,
    medalThresholds: [2200, 4800, 7800, 11500],
  },
};

export function computeRallyMedal(
  score: number,
  difficulty: TrackDifficulty
): MedalTier {
  return computeMedalFromThresholds(
    score,
    RALLY_TUNING[difficulty].medalThresholds
  );
}

// ---------------------------------------------------------------------------
// Internal Types
// ---------------------------------------------------------------------------

type LimbKey = 'head' | 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
type BlockKind = 'normal' | 'armored' | 'golden' | 'split' | 'barrel' | 'door';

interface StrikePoint {
  key: LimbKey;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  speed: number;
  radius: number;
}

interface DepthArch {
  z: number;
  ledMat: THREE.MeshStandardMaterial;
  floorStripMat: THREE.MeshStandardMaterial;
  glow: number;
}

interface PeekabooShutter {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  baseX: number;
  x: number;
  y: number;
  z: number;
  halfW: number;
  halfH: number;
  halfD: number;
  slideDir: 1 | -1;
  slideSpan: number;
  phase: number;
  speed: number;
  hitFlash: number;
}

interface TargetBlock {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshBasicMaterial;
  orbRing?: THREE.Mesh;
  kind: BlockKind;
  x: number;
  y: number;
  z: number;
  baseX: number;
  baseY: number;
  halfW: number;
  halfH: number;
  halfD: number;
  hp: number;
  maxHp: number;
  points: number;
  moveAmpX: number;
  moveSpeed: number;
  movePhase: number;
  hitFlash: number;
  debrisColor: string;
  destroyed: boolean;
}

interface EnergyBall {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  coreMat: THREE.MeshStandardMaterial;
  auraMesh: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  flameMesh: THREE.Mesh;
  flameMat: THREE.MeshBasicMaterial;
  trailMeshes: THREE.Mesh[];
  trailMats: THREE.MeshBasicMaterial[];
  trailHistory: THREE.Vector3[];
  shadowMesh: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  speed: number;
  deflectCooldown: number;
  pierceRemaining: number;
  isPowerBall: boolean;
  isServeBall: boolean;
  serveElapsed: number;
  active: boolean;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  life: number;
  maxLife: number;
  active: boolean;
}

interface ContactShockwave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
  active: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rotSpeed: number;
  life: number;
  maxLife: number;
}

interface BumperSide {
  mats: THREE.MeshStandardMaterial[];
  baseColor: THREE.Color;
  flash: number;
}

// ---------------------------------------------------------------------------
// Procedural Sunlit Adventure Textures (Sandstone Masonry & Sunlit Court Floor)
// ---------------------------------------------------------------------------

function createSandstoneWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Warm sunlit limestone/sandstone base
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, '#f3d5a5');
    grad.addColorStop(0.55, '#e7be82');
    grad.addColorStop(1, '#d3a063');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Chiseled stone block courses
    const rows = 8;
    const rowH = 512 / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r % 2) * 64;
      for (let x = -64; x < 576; x += 128) {
        const shade = ((r * 7 + x) % 3) * 6 - 6;
        ctx.fillStyle = `rgb(${232 + shade}, ${191 + shade}, ${134 + shade})`;
        ctx.fillRect(x + offset + 3, y + 3, 122, rowH - 6);

        // Warm sunlit bevel highlight on top-left of each stone
        ctx.fillStyle = 'rgba(255, 248, 225, 0.38)';
        ctx.fillRect(x + offset + 3, y + 3, 122, 6);
        // Dark lower-right stone bevel shadow for chiseled depth
        ctx.fillStyle = 'rgba(92, 54, 22, 0.28)';
        ctx.fillRect(x + offset + 3, y + rowH - 6, 122, 3);
      }
      // Deep mortar groove
      ctx.fillStyle = 'rgba(96, 56, 22, 0.56)';
      ctx.fillRect(0, y, 512, 4);
    }

    // Subtle stone grain speckles
    for (let i = 0; i < 600; i++) {
      const sx = (i * 97) % 512;
      const sy = (i * 53) % 512;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,250,235,0.16)' : 'rgba(120,76,34,0.12)';
      ctx.fillRect(sx, sy, 3, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1.2);
  tex.anisotropy = 4;
  return tex;
}

function createSunlitCourtFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Warm sunlit terracotta/sandstone sport court
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#c68b53');
    grad.addColorStop(0.5, '#d9a166');
    grad.addColorStop(1, '#c48950');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle inlaid tile grid
    ctx.strokeStyle = 'rgba(120, 72, 32, 0.16)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= canvas.width; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    // Sunlit warm cream center lane & painted side court borders
    ctx.fillStyle = 'rgba(255, 251, 235, 0.55)';
    ctx.fillRect(canvas.width / 2 - 4, 0, 8, canvas.height);

    ctx.fillStyle = 'rgba(255, 247, 224, 0.72)';
    ctx.fillRect(18, 0, 10, canvas.height);
    ctx.fillRect(canvas.width - 28, 0, 10, canvas.height);

    // Subtle turquoise inlaid court stripes
    ctx.fillStyle = 'rgba(14, 165, 233, 0.35)';
    ctx.fillRect(34, 0, 5, canvas.height);
    ctx.fillRect(canvas.width - 39, 0, 5, canvas.height);

    // Crisp player strike-zone court line near bottom (z ~ 0)
    const strikeY = canvas.height - 96;
    const strikeGrad = ctx.createLinearGradient(0, strikeY - 22, 0, strikeY + 22);
    strikeGrad.addColorStop(0, 'rgba(255, 251, 235, 0)');
    strikeGrad.addColorStop(0.5, 'rgba(255, 251, 235, 0.55)');
    strikeGrad.addColorStop(1, 'rgba(255, 251, 235, 0)');
    ctx.fillStyle = strikeGrad;
    ctx.fillRect(0, strikeY - 22, canvas.width, 44);

    ctx.fillStyle = 'rgba(254, 240, 138, 0.92)';
    ctx.fillRect(0, strikeY - 3, canvas.width, 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------------------
// RallyBallScene — Authentic Kinect Adventures! AAA Overhaul
// ---------------------------------------------------------------------------

export class RallyBallScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'rallyball';

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pipeline: GraphicsPipeline | null = null;
  private avatar: AvatarRig;

  private difficulty: TrackDifficulty;
  private tuning: RallyDifficultyConfig;
  private playerIndex: PlayerSlot;
  private isSplitscreen: boolean;
  private ownsAudio: boolean;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // Tracked disposables
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private sharedTextures: THREE.Texture[] = [];
  private sparkMats = new Map<string, THREE.MeshBasicMaterial>();

  // Shared gameplay geometries
  private ballCoreGeo!: THREE.SphereGeometry;
  private ballAuraGeo!: THREE.SphereGeometry;
  private ballFlameGeo!: THREE.IcosahedronGeometry;
  private trailGeo!: THREE.SphereGeometry;
  private shadowGeo!: THREE.CircleGeometry;
  private sparkGeo!: THREE.OctahedronGeometry;
  private shockRingGeo!: THREE.RingGeometry;
  private debrisGeo!: THREE.BoxGeometry;
  private splitOrbGeo!: THREE.TorusGeometry;
  private goldGemGeo!: THREE.OctahedronGeometry;
  private barrelGeo!: THREE.CylinderGeometry;
  private barrelBandGeo!: THREE.CylinderGeometry;

  // Sequential Depth Arches & Reactive Bumpers
  private depthArches: DepthArch[] = [];
  private bannerMeshes: { mesh: THREE.Mesh; phase: number }[] = [];
  private bumpers: Record<'left' | 'right' | 'ceiling' | 'floor', BumperSide> = {
    left: { mats: [], baseColor: new THREE.Color('#f59e0b'), flash: 0 },
    right: { mats: [], baseColor: new THREE.Color('#f59e0b'), flash: 0 },
    ceiling: { mats: [], baseColor: new THREE.Color('#fbbf24'), flash: 0 },
    floor: { mats: [], baseColor: new THREE.Color('#38bdf8'), flash: 0 },
  };

  // 5-Point Body Strike Tracking (ZERO persistent rings/circles!)
  private strikePoints: StrikePoint[] = [];
  private avatarX = 0;
  private avatarJumpY = 0;
  private jumpVel = 0;
  private torsoCenter = new THREE.Vector3();
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();

  // Demo Mode local assist controls (WASD / Arrows + Space / Enter / Click)
  private demoKeys = new Set<string>();
  private demoReachY = 1.42;
  private demoSwingTimer = 0;

  // Dynamic Gameplay Pools
  private blocks: TargetBlock[] = [];
  private shutters: PeekabooShutter[] = [];
  private balls: EnergyBall[] = [];
  private debrisPool: DebrisChunk[] = [];
  private shockPool: ContactShockwave[] = [];
  private particles: SparkParticle[] = [];

  // Runtime State
  private rafId: number | null = null;
  private finishTimeoutId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private finished = false;
  private disposed = false;

  private countdownTimer = 3.2;
  private lastCountdownInt = 4;
  private animTime = 0;
  private hitStopTimer = 0;

  // Round, Serve & Rattling Time Bonus State
  private roundNumber = 1;
  private roundTimeRemaining = 42;
  private roundTotalBlocks = 1;
  private roundDestroyedBlocks = 0;
  private roundTransitionTimer = 0;
  private serveSpawnTimer = 0;

  private bonusRattleActive = false;
  private bonusSecondsLeft = 0;
  private bonusAccumulated = 0;
  private bonusTickAccum = 0;

  private score = 0;
  private totalBlocksDestroyed = 0;
  private totalDeflections = 0;
  private combo = 0;
  private maxCombo = 0;
  private missedBalls = 0;
  private endlessLives = ENDLESS_LIVES;

  private hitNonce = 0;
  private hitFlash = 0;
  private cameraShake = 0;
  private statusLabel = 'RUNDE 1/3 • AUFSCHLAG!';
  private statusLabelTimer = 0;

  // Callouts (ONLY positive feedback — ZERO center hit text!)
  private calloutId = 1;
  private callouts: { id: number; text: string; color: string; ttl: number }[] = [];

  // FPS & HUD throttle
  private hudAccum = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private renderFps = 60;

  constructor(options: MiniGameSceneOptions) {
    this.container = options.container;
    this.difficulty = options.difficulty;
    this.tuning = RALLY_TUNING[options.difficulty];
    this.playerIndex = options.playerIndex ?? 0;
    this.isSplitscreen = Boolean(options.isSplitscreen);
    this.ownsAudio = !this.isSplitscreen || this.playerIndex === 0;
    this.onHudUpdate = options.onHudUpdate;
    this.onFinish = options.onFinish;

    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSplitscreen,
      powerPreference: 'high-performance',
      alpha: false,
    });
    const maxDpr = this.isSplitscreen ? 1.25 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !this.isSplitscreen;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // Bright, sunlit Mediterranean/adventure sky backdrop!
    this.scene.background = new THREE.Color('#6ec6f5');
    this.scene.fog = new THREE.FogExp2('#bfe2f7', 0.0082);

    const fov = this.isSplitscreen ? 60 : 54;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 130);
    this.camera.position.set(0, 1.98, 4.75);
    this.camera.lookAt(0, 1.55, -18);

    // Selective bloom in 1P; direct fast renderer in 2P splitscreen (DPR <= 1.25)
    if (!this.isSplitscreen) {
      this.pipeline = new GraphicsPipeline(this.renderer, this.scene, this.camera, {
        bloomIntensity: 0.44,
        bloomThreshold: 0.94,
        vignetteDarkness: 0.18,
        chromaticAberration: true,
      });
      this.pipeline.setSize(width, height);
    }

    this.initSharedAssets();
    this.buildLighting();
    this.buildSunlitAdventureArena();
    this.initPools();

    // Sleek Fresnel glass/hologram Hero Adventurer (zero permanent body rings!)
    this.avatar = new AvatarRig(options.avatarPreset, {
      opacity: 0.68,
      mode: 'rail-cart',
      castShadow: false,
    });
    this.avatar.setPlayerBadge(this.playerIndex);
    this.avatar.setHologramMode(true);
    this.avatar.group.position.set(0, 0.02, PLAYER_Z);
    this.scene.add(this.avatar.group);

    this.initStrikePoints();

    if (this.ownsAudio) {
      highlightEngine.reset('rallyball');
    }

    this.setupRound(1);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);

    this.lastTime = performance.now();
    this.emitHud();
    this.animate(this.lastTime);
  }

  // -------------------------------------------------------------------------
  // Shared Geometries & Pools (Zero Per-Frame Allocations)
  // -------------------------------------------------------------------------

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private initSharedAssets(): void {
    this.ballCoreGeo = this.trackGeo(new THREE.SphereGeometry(BALL_RADIUS, 20, 16));
    this.ballAuraGeo = this.trackGeo(new THREE.SphereGeometry(BALL_RADIUS * 1.42, 16, 12));
    this.ballFlameGeo = this.trackGeo(new THREE.IcosahedronGeometry(BALL_RADIUS * 1.62, 1));
    this.trailGeo = this.trackGeo(new THREE.SphereGeometry(BALL_RADIUS * 0.65, 10, 8));
    this.shadowGeo = this.trackGeo(new THREE.CircleGeometry(BALL_RADIUS * 1.5, 20));
    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.085, 0));
    this.shockRingGeo = this.trackGeo(new THREE.RingGeometry(0.16, 0.29, 28));
    this.debrisGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.16, 0.18));
    this.splitOrbGeo = this.trackGeo(new THREE.TorusGeometry(0.36, 0.036, 8, 22));
    this.goldGemGeo = this.trackGeo(new THREE.OctahedronGeometry(0.25, 0));
    this.barrelGeo = this.trackGeo(new THREE.CylinderGeometry(0.33, 0.35, 0.56, 16));
    this.barrelBandGeo = this.trackGeo(new THREE.CylinderGeometry(0.355, 0.36, 0.09, 16));
  }

  private initPools(): void {
    // 3D tumbling debris chunk pool
    for (let i = 0; i < DEBRIS_POOL_SIZE; i++) {
      const mat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#d97706',
          roughness: 0.55,
          metalness: 0.12,
        })
      );
      const mesh = new THREE.Mesh(this.debrisGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.debrisPool.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        life: 0,
        maxLife: 0.9,
        active: false,
      });
    }

    // Crisp 0.25s contact shockwave rings (ONLY shown on exact ball impact!)
    for (let i = 0; i < SHOCK_POOL_SIZE; i++) {
      const mat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const mesh = new THREE.Mesh(this.shockRingGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.shockPool.push({
        mesh,
        mat,
        life: 0,
        maxLife: 0.25,
        maxScale: 2.8,
        active: false,
      });
    }
  }

  private getSparkMat(color: string): THREE.MeshBasicMaterial {
    let mat = this.sparkMats.get(color);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.sparkMats.set(color, mat);
      this.sharedMats.push(mat);
    }
    return mat;
  }

  // -------------------------------------------------------------------------
  // Bright Sunlit Adventure Sport Arena (Sandstone, Timber, Banners, Sun-Shafts)
  // -------------------------------------------------------------------------

  private buildLighting(): void {
    // Crisp Mediterranean daylight hemisphere (lower flat fill for strong sun/shadow contrast)
    const hemi = new THREE.HemisphereLight('#d0efff', '#8f592c', 0.68);
    this.scene.add(hemi);

    // Strong warm golden sunlight streaming from above & right
    const sun = new THREE.DirectionalLight('#fffbeb', 2.35);
    sun.position.set(7.5, 16.0, 5.0);
    if (!this.isSplitscreen) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.near = 1;
      sun.shadow.camera.far = 45;
      sun.shadow.camera.left = -6;
      sun.shadow.camera.right = 6;
      sun.shadow.camera.top = 7;
      sun.shadow.camera.bottom = -28;
    }
    this.scene.add(sun);

    // Warm sunlit bounce fill near target wall so wooden crates & gold gleam
    const targetFill = new THREE.PointLight('#fde68a', 1.6, 20, 1.4);
    targetFill.position.set(0, 3.1, -20.0);
    this.scene.add(targetFill);

    // Crisp rim fill behind player
    const playerFill = new THREE.PointLight('#bae6fd', 0.9, 14, 1.5);
    playerFill.position.set(0, 2.8, 2.5);
    this.scene.add(playerFill);
  }

  private buildSunlitAdventureArena(): void {
    const corridorLength = 29.0;
    const centerZ = -11.4;

    // 1. Bright Sunlit Sport Court Floor
    const floorTex = createSunlitCourtFloorTexture();
    this.sharedTextures.push(floorTex);
    const floorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.34,
        metalness: 0.08,
      })
    );
    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(ARENA_HALF_W * 2, corridorLength)),
      floorMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, centerZ);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // 2. Warm Chiseled Sandstone Side Walls (open-air courtyard walls!)
    const wallTex = createSandstoneWallTexture();
    this.sharedTextures.push(wallTex);
    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: wallTex,
        roughness: 0.72,
        metalness: 0.04,
      })
    );
    const sideWallGeo = this.trackGeo(
      new THREE.PlaneGeometry(corridorLength, ARENA_HEIGHT)
    );

    const leftWall = new THREE.Mesh(sideWallGeo, wallMat);
    leftWall.position.set(-ARENA_HALF_W, ARENA_HEIGHT / 2, centerZ);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.receiveShadow = true;
    this.scene.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, wallMat);
    rightWall.position.set(ARENA_HALF_W, ARENA_HEIGHT / 2, centerZ);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.receiveShadow = true;
    this.scene.add(rightWall);

    // Sandstone parapet top ledges along both walls
    const parapetMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e5bc82',
        roughness: 0.65,
      })
    );
    const parapetGeo = this.trackGeo(new THREE.BoxGeometry(0.45, 0.24, corridorLength));
    for (const side of [-1, 1]) {
      const parapet = new THREE.Mesh(parapetGeo, parapetMat);
      parapet.position.set(side * (ARENA_HALF_W + 0.16), ARENA_HEIGHT + 0.08, centerZ);
      this.scene.add(parapet);
    }

    // 3. Carved Heavy Timber Crossbeams & Sequential Depth Corridor Arches
    const timberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#4e2b15',
        roughness: 0.74,
        metalness: 0.08,
      })
    );
    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e59a1a',
        roughness: 0.24,
        metalness: 0.78,
      })
    );
    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1f2937',
        roughness: 0.38,
        metalness: 0.82,
      })
    );
    const torchFlameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: '#f97316',
        emissiveIntensity: 1.9,
        roughness: 0.2,
      })
    );
    const sconceCupGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.06, 0.26, 8));
    const flameGeo = this.trackGeo(new THREE.OctahedronGeometry(0.11, 0));
    flameGeo.scale(0.85, 1.55, 0.85);

    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.24, ARENA_HEIGHT, 0.26));
    const beamGeo = this.trackGeo(new THREE.BoxGeometry(ARENA_HALF_W * 2 + 0.5, 0.24, 0.26));
    const ledSideGeo = this.trackGeo(new THREE.BoxGeometry(0.06, ARENA_HEIGHT - 0.3, 0.09));
    const floorStripGeo = this.trackGeo(
      new THREE.PlaneGeometry(ARENA_HALF_W * 2 - 0.18, 0.16)
    );

    // 10 sequential depth arches (z = -1.5 to -24.0) that light up at the ball's exact Z-depth!
    const archZList = [-1.5, -4.0, -6.5, -9.0, -11.5, -14.0, -16.5, -19.0, -21.5, -24.0];
    archZList.forEach((z) => {
      const archGroup = new THREE.Group();
      archGroup.position.set(0, 0, z);

      // Timber side columns + overhead carved crossbeam (open blue sky visible between beams!)
      const lCol = new THREE.Mesh(pillarGeo, timberMat);
      lCol.position.set(-ARENA_HALF_W - 0.04, ARENA_HEIGHT / 2, 0);
      const rCol = new THREE.Mesh(pillarGeo, timberMat);
      rCol.position.set(ARENA_HALF_W + 0.04, ARENA_HEIGHT / 2, 0);
      const beam = new THREE.Mesh(beamGeo, timberMat);
      beam.position.set(0, ARENA_HEIGHT + 0.12, 0);
      beam.castShadow = !this.isSplitscreen;
      archGroup.add(lCol, rCol, beam);

      // Brass corner brackets
      const bracketGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.32, 0.3));
      for (const side of [-1, 1]) {
        const bracket = new THREE.Mesh(bracketGeo, brassMat);
        bracket.position.set(side * (ARENA_HALF_W - 0.02), ARENA_HEIGHT - 0.08, 0);
        archGroup.add(bracket);
      }

      // Glowing expedition wall torch sconces on alternating corridor arches for rich temple depth
      if (Math.abs(Math.round(z)) % 5 === 1) {
        for (const side of [-1, 1]) {
          const cup = new THREE.Mesh(sconceCupGeo, ironMat);
          cup.position.set(side * (ARENA_HALF_W - 0.2), 2.35, 0.16);
          cup.rotation.z = side * 0.24;
          const flame = new THREE.Mesh(flameGeo, torchFlameMat);
          flame.position.set(side * (ARENA_HALF_W - 0.24), 2.58, 0.16);
          archGroup.add(cup, flame);
        }
      }

      // Sequential glowing depth-indicator strips on walls & floor!
      const ledMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#38bdf8',
          emissiveIntensity: 0.22,
          roughness: 0.25,
        })
      );
      const lStrip = new THREE.Mesh(ledSideGeo, ledMat);
      lStrip.position.set(-ARENA_HALF_W + 0.06, ARENA_HEIGHT / 2, 0.11);
      const rStrip = new THREE.Mesh(ledSideGeo, ledMat);
      rStrip.position.set(ARENA_HALF_W - 0.06, ARENA_HEIGHT / 2, 0.11);
      archGroup.add(lStrip, rStrip);

      const floorStripMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fffbeb',
          emissive: '#38bdf8',
          emissiveIntensity: 0.18,
          roughness: 0.2,
          transparent: true,
          opacity: 0.5,
        })
      );
      const fStrip = new THREE.Mesh(floorStripGeo, floorStripMat);
      fStrip.rotation.x = -Math.PI / 2;
      fStrip.position.set(0, 0.015, 0);
      archGroup.add(fStrip);

      this.scene.add(archGroup);
      this.depthArches.push({ z, ledMat, floorStripMat, glow: 0 });
    });

    // 4. Warm Diagonal Sun-Shafts streaming down through the open timber rafters!
    const shaftGeo = this.trackGeo(new THREE.PlaneGeometry(1.9, 6.2));
    const shaftMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#fef9c3',
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    for (const sz of [-5.2, -11.8, -18.5]) {
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      shaft.position.set(0.35, 2.3, sz);
      shaft.rotation.set(0, 0.28, -0.34);
      this.scene.add(shaft);
    }

    // 5. Draped Expedition Ropes & Colorful Hanging Adventure Banners
    const ropeMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#c29b61', roughness: 0.88 })
    );
    const ropeGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.025, corridorLength, 6));
    for (const side of [-1, 1]) {
      const rope = new THREE.Mesh(ropeGeo, ropeMat);
      rope.rotation.x = Math.PI / 2;
      rope.position.set(side * (ARENA_HALF_W - 0.06), ARENA_HEIGHT - 0.35, centerZ);
      this.scene.add(rope);
    }

    const bannerColors = ['#ef4444', '#0ea5e9', '#f59e0b', '#10b981', '#ec4899'];
    const bannerGeo = this.trackGeo(new THREE.ConeGeometry(0.24, 0.56, 3));
    for (let i = 0; i < 8; i++) {
      const bz = -2.8 - i * 2.65;
      for (const side of [-1, 1]) {
        const bMat = this.trackMat(
          new THREE.MeshStandardMaterial({
            color: bannerColors[(i + (side > 0 ? 2 : 0)) % bannerColors.length],
            roughness: 0.65,
            side: THREE.DoubleSide,
          })
        );
        const banner = new THREE.Mesh(bannerGeo, bMat);
        banner.rotation.x = Math.PI;
        banner.position.set(side * (ARENA_HALF_W - 0.1), ARENA_HEIGHT - 0.66, bz);
        this.scene.add(banner);
        this.bannerMeshes.push({ mesh: banner, phase: i * 0.9 + side });
      }
    }

    // 6. Reactive Wall & Court Bumper Rails (flash gold/white on ball bounce)
    const railGeo = this.trackGeo(new THREE.BoxGeometry(0.07, 0.07, corridorLength));
    const makeBumperMat = (hex: string) =>
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.35,
          roughness: 0.25,
          metalness: 0.45,
        })
      );

    for (const y of [1.05, 2.55]) {
      const lMat = makeBumperMat('#f59e0b');
      this.bumpers.left.mats.push(lMat);
      const lRail = new THREE.Mesh(railGeo, lMat);
      lRail.position.set(-ARENA_HALF_W + 0.035, y, centerZ);
      this.scene.add(lRail);

      const rMat = makeBumperMat('#f59e0b');
      this.bumpers.right.mats.push(rMat);
      const rRail = new THREE.Mesh(railGeo, rMat);
      rRail.position.set(ARENA_HALF_W - 0.035, y, centerZ);
      this.scene.add(rRail);
    }

    for (const x of [-ARENA_HALF_W + 0.38, ARENA_HALF_W - 0.38]) {
      const cMat = makeBumperMat('#fbbf24');
      this.bumpers.ceiling.mats.push(cMat);
      const cRail = new THREE.Mesh(railGeo, cMat);
      cRail.position.set(x, ARENA_HEIGHT - 0.03, centerZ);
      this.scene.add(cRail);

      const fMat = makeBumperMat('#38bdf8');
      this.bumpers.floor.mats.push(fMat);
      const fRail = new THREE.Mesh(railGeo, fMat);
      fRail.position.set(
        x > 0 ? ARENA_HALF_W - 0.05 : -ARENA_HALF_W + 0.05,
        0.04,
        centerZ
      );
      this.scene.add(fRail);
    }

    // 7. Sunlit Back Temple Wall & Carved Target Archway
    const backWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#b8834c',
        roughness: 0.78,
        metalness: 0.05,
      })
    );
    const backWall = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(ARENA_HALF_W * 2 + 0.6, ARENA_HEIGHT + 0.5)),
      backWallMat
    );
    backWall.position.set(0, ARENA_HEIGHT / 2, CORRIDOR_BACK_Z - 0.35);
    backWall.receiveShadow = true;
    this.scene.add(backWall);

    // Ornate wooden/gold backboard frame
    const frameH = this.trackGeo(new THREE.BoxGeometry(ARENA_HALF_W * 2, 0.22, 0.24));
    const topFrame = new THREE.Mesh(frameH, timberMat);
    topFrame.position.set(0, ARENA_HEIGHT - 0.1, CORRIDOR_BACK_Z - 0.2);
    const botFrame = new THREE.Mesh(frameH, timberMat);
    botFrame.position.set(0, 0.12, CORRIDOR_BACK_Z - 0.2);
    this.scene.add(topFrame, botFrame);
  }

  // -------------------------------------------------------------------------
  // 5-Point Body Strike Tracking (ZERO permanent body circles!)
  // -------------------------------------------------------------------------

  private initStrikePoints(): void {
    const specs: { key: LimbKey; radius: number; x: number; y: number }[] = [
      { key: 'head', radius: 0.44, x: 0, y: 1.75 },
      { key: 'leftHand', radius: 0.58, x: -0.75, y: 1.35 },
      { key: 'rightHand', radius: 0.58, x: 0.75, y: 1.35 },
      { key: 'leftFoot', radius: 0.48, x: -0.35, y: 0.32 },
      { key: 'rightFoot', radius: 0.48, x: 0.35, y: 0.32 },
    ];

    for (const s of specs) {
      this.strikePoints.push({
        key: s.key,
        pos: new THREE.Vector3(s.x, s.y, PLAYER_Z),
        prevPos: new THREE.Vector3(s.x, s.y, PLAYER_Z),
        speed: 0,
        radius: s.radius * this.tuning.hitRadiusScale,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 3 Iconic Original-Inspired Rounds (Breakout-Wall, Peekaboo, Secret Doors)
  // -------------------------------------------------------------------------

  private clearBlocksAndShutters(): void {
    for (const b of this.blocks) {
      this.scene.remove(b.group);
      b.bodyMat.dispose();
      b.accentMat.dispose();
    }
    this.blocks = [];

    for (const sh of this.shutters) {
      this.scene.remove(sh.group);
      sh.bodyMat.dispose();
    }
    this.shutters = [];
  }

  private createBlock(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    kind: BlockKind,
    colorHex: string,
    moveAmpX = 0,
    moveSpeed = 0,
    movePhase = 0
  ): TargetBlock {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const isArmored = kind === 'armored';
    const isGolden = kind === 'golden';
    const isSplit = kind === 'split';
    const isBarrel = kind === 'barrel';
    const isDoor = kind === 'door';

    let bodyMat: THREE.MeshStandardMaterial;
    let accentMat: THREE.MeshBasicMaterial;
    let orbRing: THREE.Mesh | undefined;
    let debrisColor = colorHex;

    if (isBarrel) {
      // Iconic red-and-gold exploding TNT/powder barrel!
      bodyMat = new THREE.MeshStandardMaterial({
        color: '#dc2626',
        emissive: '#ef4444',
        emissiveIntensity: 0.45,
        roughness: 0.36,
        metalness: 0.22,
      });
      accentMat = new THREE.MeshBasicMaterial({
        color: '#facc15',
      });
      debrisColor = '#ef4444';

      const barrelMesh = new THREE.Mesh(this.barrelGeo, bodyMat);
      barrelMesh.castShadow = !this.isSplitscreen;
      barrelMesh.receiveShadow = true;
      group.add(barrelMesh);

      const bandTop = new THREE.Mesh(this.barrelBandGeo, accentMat);
      bandTop.position.y = 0.16;
      const bandBot = new THREE.Mesh(this.barrelBandGeo, accentMat);
      bandBot.position.y = -0.16;
      group.add(bandTop, bandBot);
    } else {
      bodyMat = new THREE.MeshStandardMaterial({
        color: isDoor
          ? '#78350f'
          : isArmored
            ? '#94a3b8'
            : isGolden
              ? '#facc15'
              : isSplit
                ? '#e879f9'
                : colorHex,
        emissive: isDoor
          ? '#b45309'
          : isArmored
            ? '#38bdf8'
            : isGolden
              ? '#f59e0b'
              : isSplit
                ? '#d946ef'
                : colorHex,
        emissiveIntensity: isSplit
          ? 1.05
          : isGolden
            ? 0.68
            : isArmored
              ? 0.28
              : isDoor
                ? 0.18
                : 0.24,
        roughness: isArmored ? 0.26 : isGolden ? 0.18 : isDoor ? 0.65 : 0.38,
        metalness: isArmored ? 0.72 : isGolden ? 0.68 : isDoor ? 0.18 : 0.12,
      });

      const bodyGeo = this.trackGeo(new THREE.BoxGeometry(w, h, d));
      const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
      bodyMesh.castShadow = !this.isSplitscreen;
      bodyMesh.receiveShadow = true;
      group.add(bodyMesh);

      const trimColor = isSplit
        ? '#67e8f9'
        : isGolden
          ? '#fef08a'
          : isDoor
            ? '#fbbf24'
            : isArmored
              ? '#e2e8f0'
              : '#fffbeb';
      accentMat = new THREE.MeshBasicMaterial({
        color: trimColor,
        transparent: true,
        opacity: isSplit || isGolden || isDoor ? 0.92 : 0.42,
      });

      const edgesGeo = this.trackGeo(new THREE.EdgesGeometry(bodyGeo));
      const wire = new THREE.LineSegments(edgesGeo, accentMat);
      wire.scale.setScalar(1.015);
      group.add(wire);

      if (isSplit) {
        orbRing = new THREE.Mesh(this.splitOrbGeo, accentMat);
        orbRing.position.z = d * 0.56;
        group.add(orbRing);
        debrisColor = '#e879f9';
      } else if (isGolden) {
        orbRing = new THREE.Mesh(this.goldGemGeo, accentMat);
        orbRing.position.z = d * 0.58;
        group.add(orbRing);
        debrisColor = '#facc15';
      } else if (isDoor) {
        debrisColor = '#92400e';
      } else if (isArmored) {
        debrisColor = '#cbd5e1';
      }
    }

    this.scene.add(group);

    const maxHp = isArmored ? 2 : 1;
    const points = isGolden
      ? 360
      : isSplit
        ? 260
        : isBarrel
          ? 240
          : isArmored
            ? 220
            : isDoor
              ? 180
              : 120;

    return {
      group,
      bodyMat,
      accentMat,
      orbRing,
      kind,
      x,
      y,
      z,
      baseX: x,
      baseY: y,
      halfW: w * 0.5,
      halfH: h * 0.5,
      halfD: d * 0.5,
      hp: maxHp,
      maxHp,
      points,
      moveAmpX,
      moveSpeed,
      movePhase,
      hitFlash: 0,
      debrisColor,
      destroyed: false,
    };
  }

  private createPeekabooShutter(
    baseX: number,
    y: number,
    z: number,
    w: number,
    h: number,
    slideDir: 1 | -1,
    slideSpan: number,
    phase: number,
    speed: number
  ): PeekabooShutter {
    const group = new THREE.Group();
    group.position.set(baseX, y, z);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#5c3419',
      emissive: '#78350f',
      emissiveIntensity: 0.12,
      roughness: 0.68,
      metalness: 0.22,
    });
    const geo = this.trackGeo(new THREE.BoxGeometry(w, h, 0.26));
    const mesh = new THREE.Mesh(geo, bodyMat);
    mesh.castShadow = !this.isSplitscreen;
    group.add(mesh);

    // Brass rim trim
    const trimGeo = this.trackGeo(new THREE.EdgesGeometry(geo));
    const trimMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.85 })
    );
    const wire = new THREE.LineSegments(trimGeo, trimMat);
    wire.scale.setScalar(1.015);
    group.add(wire);

    this.scene.add(group);
    return {
      group,
      bodyMat,
      baseX,
      x: baseX,
      y,
      z,
      halfW: w * 0.5,
      halfH: h * 0.5,
      halfD: 0.13,
      slideDir,
      slideSpan,
      phase,
      speed,
      hitFlash: 0,
    };
  }

  private setupRound(roundNum: number): void {
    this.clearBlocksAndShutters();
    this.clearAllBalls();

    this.roundNumber = roundNum;
    const layoutIdx = ((roundNum - 1) % TOTAL_ROUNDS) as 0 | 1 | 2;
    this.roundTimeRemaining = this.tuning.roundDurations[layoutIdx];
    this.roundDestroyedBlocks = 0;
    this.roundTransitionTimer = 0;
    this.bonusRattleActive = false;
    this.bonusSecondsLeft = 0;
    this.bonusAccumulated = 0;

    // Warm vibrant adventure crate/target palette
    const rowColors = ['#f97316', '#ef4444', '#10b981', '#0ea5e9', '#eab308'];
    const cols = 5;
    const rows = 4;
    const spacingX = 1.02;
    const spacingY = 0.68;
    const startX = -((cols - 1) * spacingX) / 2;
    const startY = 0.78;

    if (layoutIdx === 0) {
      // ROUND 1 ("Breakout-Wall"): Colorful crates + central Split core + 2 TNT barrels + 2 golden corners
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          let kind: BlockKind = 'normal';
          if (r === 1 && c === 2) kind = 'split';
          else if (r === 2 && (c === 1 || c === 3)) kind = 'barrel';
          else if (r === rows - 1 && (c === 0 || c === cols - 1)) kind = 'golden';

          this.blocks.push(
            this.createBlock(
              startX + c * spacingX,
              startY + r * spacingY,
              -23.1,
              0.88,
              0.55,
              0.5,
              kind,
              rowColors[r % rowColors.length]
            )
          );
        }
      }
    } else if (layoutIdx === 1) {
      // ROUND 2 ("Peekaboo"): Animated sliding timber-stone shutters guarding golden targets + 2 Split + 2 Barrels!
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          let kind: BlockKind = 'normal';
          if (r === 2 && (c === 1 || c === 3)) kind = 'split';
          else if (r === 1 && (c === 1 || c === 3)) kind = 'barrel';
          else if (c === 2 && (r === 1 || r === 2 || r === 3)) kind = 'golden';
          else if ((r === 0 || r === 3) && (c === 0 || c === cols - 1)) kind = 'armored';

          this.blocks.push(
            this.createBlock(
              startX + c * spacingX,
              startY + r * spacingY,
              -23.3,
              0.86,
              0.54,
              0.5,
              kind,
              rowColors[(r + 1) % rowColors.length]
            )
          );
        }
      }

      // Twin animated Peekaboo shutters sliding open & closed in front of the golden vault!
      this.shutters.push(
        this.createPeekabooShutter(-0.62, 2.1, -21.8, 1.15, 1.35, -1, 1.05, 0, 1.55),
        this.createPeekabooShutter(0.62, 2.1, -21.8, 1.15, 1.35, 1, 1.05, 0, 1.55)
      );
    } else {
      // ROUND 3 ("Secret Doors"): Smash front timber doors to reveal hidden Bonus Vault & Mega-Multi-Ball!
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          let kind: BlockKind = 'normal';
          if ((r === 2 && (c === 1 || c === 3)) || (r === 1 && c === 2)) {
            kind = 'split';
          } else if (r === rows - 1 && (c === 0 || c === 2 || c === cols - 1)) {
            kind = 'golden';
          } else if (r === 1 && (c === 0 || c === cols - 1)) {
            kind = 'barrel';
          } else if (r === 0 && (c === 1 || c === 3)) {
            kind = 'golden';
          }

          this.blocks.push(
            this.createBlock(
              startX + c * spacingX,
              startY + r * spacingY,
              -23.6,
              0.86,
              0.54,
              0.48,
              kind,
              rowColors[(r + 2) % rowColors.length]
            )
          );
        }
      }

      // Front Secret Doors (z = -21.0) guarding the hidden Bonus Vault!
      const doorXs = [-1.42, 0, 1.42];
      doorXs.forEach((dx) => {
        this.blocks.push(
          this.createBlock(dx, 1.62, -21.0, 1.16, 1.25, 0.36, 'door', '#78350f')
        );
      });
    }

    this.roundTotalBlocks = Math.max(1, this.blocks.length);
    const roundNames = ['BREAKOUT-WALL', 'PEEKABOO', 'SECRET DOORS'];
    const title =
      this.difficulty === 'endless'
        ? `RUNDE ${this.roundNumber} • ${this.endlessLives} LEBEN`
        : `RUNDE ${this.roundNumber}/${TOTAL_ROUNDS} • ${roundNames[layoutIdx]}`;
    this.setStatusLabel(title, 2.2);
    this.serveSpawnTimer = 0.35;
  }

  // -------------------------------------------------------------------------
  // Interactive Serve, Flaming Power-Ball & Multi-Ball Spawning
  // -------------------------------------------------------------------------

  private getCurrentBallSpeed(): number {
    const roundBoost = (this.roundNumber - 1) * 1.1;
    const comboBoost = Math.min(2.6, this.combo * 0.16);
    return Math.min(
      this.tuning.ballMaxSpeed,
      this.tuning.ballBaseSpeed + roundBoost + comboBoost
    );
  }

  private spawnBall(
    origin: THREE.Vector3,
    velocity: THREE.Vector3,
    colorHex = '#38bdf8',
    isPowerBall = false,
    isServeBall = false
  ): EnergyBall | null {
    if (this.balls.length >= MAX_ACTIVE_BALLS) return null;

    const group = new THREE.Group();
    group.position.copy(origin);

    const coreMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: isPowerBall ? '#f97316' : colorHex,
      emissiveIntensity: isPowerBall ? 2.2 : 1.5,
      roughness: 0.14,
      metalness: 0.12,
    });
    const coreMesh = new THREE.Mesh(this.ballCoreGeo, coreMat);
    group.add(coreMesh);

    const auraMat = new THREE.MeshBasicMaterial({
      color: isPowerBall ? '#fbbf24' : colorHex,
      transparent: true,
      opacity: isPowerBall ? 0.5 : 0.32,
      depthWrite: false,
    });
    const auraMesh = new THREE.Mesh(this.ballAuraGeo, auraMat);
    group.add(auraMesh);

    // Flaming outer shell shown ONLY on Power-Smash balls!
    const flameMat = new THREE.MeshBasicMaterial({
      color: '#f97316',
      transparent: true,
      opacity: 0.42,
      wireframe: true,
      depthWrite: false,
    });
    const flameMesh = new THREE.Mesh(this.ballFlameGeo, flameMat);
    flameMesh.visible = isPowerBall;
    group.add(flameMesh);

    this.scene.add(group);

    // Preallocated trail spheres
    const trailMeshes: THREE.Mesh[] = [];
    const trailMats: THREE.MeshBasicMaterial[] = [];
    const trailHistory: THREE.Vector3[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const frac = 1 - (i + 1) / (TRAIL_POINTS + 1);
      const tMat = new THREE.MeshBasicMaterial({
        color: isPowerBall ? '#f97316' : colorHex,
        transparent: true,
        opacity: frac * 0.46,
        depthWrite: false,
      });
      const tMesh = new THREE.Mesh(this.trailGeo, tMat);
      tMesh.scale.setScalar(0.35 + frac * 0.65);
      tMesh.position.copy(origin);
      this.scene.add(tMesh);
      trailMeshes.push(tMesh);
      trailMats.push(tMat);
      trailHistory.push(origin.clone());
    }

    // Crisp dark/cyan floor shadow beneath each ball
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#1e1b18',
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(this.shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(origin.x, 0.025, origin.z);
    this.scene.add(shadowMesh);

    const ball: EnergyBall = {
      group,
      coreMesh,
      coreMat,
      auraMesh,
      auraMat,
      flameMesh,
      flameMat,
      trailMeshes,
      trailMats,
      trailHistory,
      shadowMesh,
      shadowMat,
      pos: origin.clone(),
      vel: velocity.clone(),
      speed: velocity.length(),
      deflectCooldown: 0,
      pierceRemaining: isPowerBall ? 2 : 0,
      isPowerBall,
      isServeBall,
      serveElapsed: 0,
      active: true,
    };

    this.balls.push(ball);
    return ball;
  }

  private removeBall(ball: EnergyBall): void {
    this.scene.remove(ball.group);
    ball.coreMat.dispose();
    ball.auraMat.dispose();
    ball.flameMat.dispose();
    for (let i = 0; i < ball.trailMeshes.length; i++) {
      this.scene.remove(ball.trailMeshes[i]);
      ball.trailMats[i].dispose();
    }
    this.scene.remove(ball.shadowMesh);
    ball.shadowMat.dispose();
    ball.active = false;
  }

  private clearAllBalls(): void {
    for (const b of this.balls) {
      this.removeBall(b);
    }
    this.balls = [];
  }

  private spawnInteractiveServeBall(): void {
    const serveX = THREE.MathUtils.clamp(this.avatarX * 0.45, -1.1, 1.1);
    const servePos = new THREE.Vector3(serveX, 1.4, PLAYER_Z - 1.05);
    this.spawnBall(servePos, new THREE.Vector3(0, 0, 0), '#38bdf8', false, true);
    this.setStatusLabel('AUFSCHLAG!', 2.4);
  }

  private launchServeBall(ball: EnergyBall, power: number, hitOrigin: THREE.Vector3): void {
    ball.isServeBall = false;
    const isPower = power >= 0.68;
    const speed = this.getCurrentBallSpeed() * (isPower ? 1.16 : 1.04);

    // Aim cleanly toward the nearest remaining block
    const nearest = this.findNearestBlock(ball.pos.x, ball.pos.y);
    let vx = (ball.pos.x - hitOrigin.x) * 3.2;
    let vy = 1.65;
    if (nearest) {
      const travelT = Math.max(0.5, Math.abs(nearest.z - ball.pos.z) / speed);
      vx = THREE.MathUtils.lerp(vx, (nearest.x - ball.pos.x) / travelT, 0.65);
      vy = (nearest.y - ball.pos.y + 0.5 * 1.15 * travelT * travelT) / travelT;
    }

    ball.vel.set(
      THREE.MathUtils.clamp(vx, -6.5, 6.5),
      THREE.MathUtils.clamp(vy, -1.0, 6.2),
      -speed
    );
    ball.vel.normalize().multiplyScalar(speed);
    ball.speed = speed;
    ball.deflectCooldown = 0.3;
    this.setBallPowerVisual(ball, isPower);

    this.spawnContactShockwave(ball.pos, isPower ? '#f97316' : '#38bdf8', isPower ? 3.2 : 2.3);
    this.spawnSparks(ball.pos, isPower ? '#fbbf24' : '#38bdf8', isPower ? 18 : 12);

    if (isPower) {
      this.hitStopTimer = 0.035;
      this.cameraShake = Math.max(this.cameraShake, 0.16);
      soundEngine.playPowerSmash();
      this.setStatusLabel('POWER-AUFSCHLAG!', 1.3);
      this.addCallout('POWER-SMASH!', '#f97316');
    } else {
      soundEngine.playBallHit(power);
      this.setStatusLabel(`RUNDE ${this.roundNumber}/${TOTAL_ROUNDS}`, 1.2);
    }
  }

  private setBallPowerVisual(ball: EnergyBall, isPower: boolean): void {
    ball.isPowerBall = isPower;
    ball.pierceRemaining = isPower ? 2 : 0;
    ball.flameMesh.visible = isPower;
    const col = isPower ? '#f97316' : '#38bdf8';
    ball.coreMat.emissive.set(col);
    ball.coreMat.emissiveIntensity = isPower ? 2.2 : 1.5;
    ball.auraMat.color.set(isPower ? '#fbbf24' : col);
    ball.auraMat.opacity = isPower ? 0.52 : 0.32;
    for (const tm of ball.trailMats) {
      tm.color.set(col);
    }
  }

  private triggerMultiBallSplit(sourceBall: EnergyBall, impactPos: THREE.Vector3): void {
    const baseSpeed = Math.max(this.getCurrentBallSpeed(), sourceBall.speed);
    const colors = ['#ec4899', '#facc15', '#10b981'];
    const extraCount = Math.min(2, MAX_ACTIVE_BALLS - this.balls.length);

    for (let i = 0; i < extraCount; i++) {
      const side = i === 0 ? -1 : 1;
      const vx = side * (2.6 + Math.random() * 1.2);
      const vy = 1.45 + Math.random() * 1.35;
      const vz = baseSpeed * (0.94 + i * 0.06);
      const vel = new THREE.Vector3(vx, vy, vz).normalize().multiplyScalar(baseSpeed);
      this.spawnBall(
        new THREE.Vector3(impactPos.x + side * 0.28, impactPos.y, impactPos.z + 0.45),
        vel,
        colors[i % colors.length],
        false,
        false
      );
    }

    soundEngine.playMultiball();
    this.spawnContactShockwave(impactPos, '#e879f9', 3.8);
    this.spawnSparks(impactPos, '#f472b6', 22);
    this.spawnSparks(impactPos, '#facc15', 14);
    this.setStatusLabel(`MULTI-BALL x${this.balls.length}!`, 2.6);
    this.addCallout('MULTI-BALL!', '#e879f9');
    this.cameraShake = Math.max(this.cameraShake, 0.22);

    if (this.ownsAudio) {
      highlightEngine.captureMoment(
        'Multi-Ball Chaos in der Arena!',
        'MULTI-BALL',
        this.score,
        6500,
        'rallyball'
      );
    }
  }

  // -------------------------------------------------------------------------
  // Pooled 3D Debris, Contact Shockwaves (0.25s) & Sparks
  // -------------------------------------------------------------------------

  private spawnDebrisBurst(origin: THREE.Vector3, colorHex: string, count = 6): void {
    let spawned = 0;
    for (let i = 0; i < this.debrisPool.length && spawned < count; i++) {
      const chunk = this.debrisPool[i];
      if (chunk.active) continue;
      chunk.active = true;
      chunk.life = 0.72 + Math.random() * 0.35;
      chunk.maxLife = chunk.life;
      chunk.mat.color.set(colorHex);
      chunk.mesh.visible = true;
      chunk.mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.42,
        origin.y + (Math.random() - 0.5) * 0.32,
        origin.z + (Math.random() - 0.5) * 0.28
      );
      chunk.mesh.scale.set(
        0.65 + Math.random() * 0.7,
        0.55 + Math.random() * 0.65,
        0.65 + Math.random() * 0.7
      );
      chunk.vx = (Math.random() - 0.5) * 6.8;
      chunk.vy = 2.2 + Math.random() * 4.4;
      chunk.vz = 2.0 + Math.random() * 5.2;
      chunk.rx = (Math.random() - 0.5) * 14;
      chunk.ry = (Math.random() - 0.5) * 14;
      chunk.rz = (Math.random() - 0.5) * 14;
      spawned++;
    }
  }

  private spawnContactShockwave(
    origin: THREE.Vector3,
    colorHex: string,
    maxScale = 2.6
  ): void {
    for (let i = 0; i < this.shockPool.length; i++) {
      const sw = this.shockPool[i];
      if (sw.active) continue;
      sw.active = true;
      sw.life = 0.25;
      sw.maxLife = 0.25;
      sw.maxScale = maxScale;
      sw.mat.color.set(colorHex);
      sw.mat.opacity = 0.92;
      sw.mesh.position.copy(origin);
      sw.mesh.scale.setScalar(0.5);
      sw.mesh.visible = true;
      return;
    }
  }

  private spawnSparks(origin: THREE.Vector3, color: string, count = 12): void {
    const mat = this.getSparkMat(color);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(origin);
      mesh.scale.setScalar(0.6 + Math.random() * 0.85);
      this.scene.add(mesh);

      const theta = Math.random() * Math.PI * 2;
      const speed = 2.6 + Math.random() * 5.4;
      this.particles.push({
        mesh,
        vx: Math.cos(theta) * speed,
        vy: Math.sin(theta) * speed + 1.6,
        vz: (Math.random() - 0.5) * 4.8,
        rotSpeed: (Math.random() - 0.5) * 11,
        life: 0.36 + Math.random() * 0.26,
        maxLife: 0.6,
      });
    }
  }

  private updateEffects(dt: number): void {
    // Pooled 3D tumbling debris chunks (with court floor bounce!)
    for (let i = 0; i < this.debrisPool.length; i++) {
      const c = this.debrisPool[i];
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        c.mesh.visible = false;
        continue;
      }
      c.vy -= 14.5 * dt;
      c.mesh.position.x += c.vx * dt;
      c.mesh.position.y += c.vy * dt;
      c.mesh.position.z += c.vz * dt;
      if (c.mesh.position.y < 0.08) {
        c.mesh.position.y = 0.08;
        c.vy = Math.abs(c.vy) * 0.42;
        c.vx *= 0.82;
        c.vz *= 0.82;
      }
      c.mesh.rotation.x += c.rx * dt;
      c.mesh.rotation.y += c.ry * dt;
      c.mesh.rotation.z += c.rz * dt;
      const frac = c.life / c.maxLife;
      if (frac < 0.35) {
        c.mesh.scale.multiplyScalar(Math.max(0.7, frac / 0.35));
      }
    }

    // Short-lived 0.25s contact shockwave rings
    for (let i = 0; i < this.shockPool.length; i++) {
      const sw = this.shockPool[i];
      if (!sw.active) continue;
      sw.life -= dt;
      if (sw.life <= 0) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const progress = 1 - sw.life / sw.maxLife;
      const s = THREE.MathUtils.lerp(0.6, sw.maxScale, progress);
      sw.mesh.scale.setScalar(s);
      sw.mat.opacity = (1 - progress) * 0.92;
    }

    // Sparks
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      const frac = p.life / p.maxLife;
      p.vy -= 9.5 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.rotSpeed * dt;
      p.mesh.rotation.y += p.rotSpeed * dt;
      p.mesh.scale.setScalar(Math.max(0.05, frac));
    }
  }

  private addCallout(text: string, color: string): void {
    this.callouts.push({ id: this.calloutId++, text, color, ttl: 1.1 });
    if (this.callouts.length > 3) {
      this.callouts.shift();
    }
  }

  private setStatusLabel(label: string, duration = 2.0): void {
    this.statusLabel = label;
    this.statusLabelTimer = duration;
  }

  // -------------------------------------------------------------------------
  // Player Pose & 5-Point Strike Positions (Clean, Zero Body Clutter)
  // -------------------------------------------------------------------------

  private mapBodyPointToArena(
    bp: BodyPoint | undefined,
    fallbackX: number,
    fallbackY: number,
    out: THREE.Vector3
  ): void {
    if (bp && bp.visible) {
      const x = THREE.MathUtils.clamp(bp.x * 2.35, -ARENA_HALF_W + 0.2, ARENA_HALF_W - 0.2);
      const y = THREE.MathUtils.clamp(0.18 + bp.y * 2.8, 0.18, ARENA_HEIGHT - 0.25);
      out.set(x, y, PLAYER_Z);
    } else {
      out.set(fallbackX, fallbackY, PLAYER_Z);
    }
  }

  private updatePlayerAndStrikePoints(dt: number): void {
    const pose = poseEngine.getPlayerPose(this.playerIndex);

    if (this.demoSwingTimer > 0) {
      this.demoSwingTimer = Math.max(0, this.demoSwingTimer - dt);
    }

    const isP2 = this.playerIndex === 1;
    let demoMoveX = 0;
    let demoMoveY = 0;
    if (pose.demoMode || !pose.detected) {
      const leftPressed = isP2
        ? this.demoKeys.has('ArrowLeft')
        : this.demoKeys.has('KeyA') || this.demoKeys.has('ArrowLeft');
      const rightPressed = isP2
        ? this.demoKeys.has('ArrowRight')
        : this.demoKeys.has('KeyD') || this.demoKeys.has('ArrowRight');
      const upPressed = isP2
        ? this.demoKeys.has('ArrowUp')
        : this.demoKeys.has('KeyW') || this.demoKeys.has('ArrowUp');
      const downPressed = isP2
        ? this.demoKeys.has('ArrowDown')
        : this.demoKeys.has('KeyS') || this.demoKeys.has('ArrowDown');

      if (leftPressed) demoMoveX -= 1;
      if (rightPressed) demoMoveX += 1;
      if (upPressed) demoMoveY += 1;
      if (downPressed) demoMoveY -= 1;

      this.demoReachY = THREE.MathUtils.clamp(
        this.demoReachY + demoMoveY * dt * 2.4,
        0.55,
        2.8
      );
    }

    const targetX =
      pose.demoMode || !pose.detected
        ? THREE.MathUtils.clamp(
            this.avatarX +
              demoMoveX * dt * 4.5 +
              (demoMoveX === 0 ? (pose.leanX * 2.0 - this.avatarX) * dt * 5 : 0),
            -2.05,
            2.05
          )
        : THREE.MathUtils.clamp(pose.leanX * 2.1, -2.05, 2.05);

    this.avatarX += (targetX - this.avatarX) * Math.min(1, dt * 14);

    // Jump physics (supports physical jump + handsRaisedJump)
    const wantsJump = pose.stance === 'jumping' || Boolean(pose.handsRaisedJump);
    if (wantsJump && this.avatarJumpY <= 0.02 && this.jumpVel <= 0) {
      this.jumpVel = 5.4;
    }
    this.jumpVel -= 15.5 * dt;
    this.avatarJumpY += this.jumpVel * dt;
    if (this.avatarJumpY < 0) {
      this.avatarJumpY = 0;
      this.jumpVel = 0;
    }

    this.avatar.setTilt(-pose.leanX * 0.14, this.demoSwingTimer > 0 ? -0.14 : 0);
    this.avatar.updateFromPose(pose, this.avatarX, this.avatarJumpY, dt);
    this.avatar.group.position.z = PLAYER_Z;

    const baseFootY = 0.24 + this.avatarJumpY;
    const duckOffset = pose.stance === 'ducking' ? -0.45 : 0;
    this.torsoCenter.set(this.avatarX, 1.15 + this.avatarJumpY + duckOffset * 0.5, PLAYER_Z);

    const useLivePoints = pose.detected && !pose.demoMode;
    const swingReach = this.demoSwingTimer > 0 ? 0.36 : 0;

    // Slight vertical assist during Demo swing so Space/Enter intercepts cleanly
    let nearestBallY = this.demoReachY;
    if (!useLivePoints && this.demoSwingTimer > 0 && this.balls.length > 0) {
      let bestZ = -999;
      for (const b of this.balls) {
        if ((b.vel.z > 0 || b.isServeBall) && b.pos.z > bestZ) {
          bestZ = b.pos.z;
          nearestBallY = THREE.MathUtils.clamp(b.pos.y, 0.45, 2.85);
        }
      }
    }

    for (const sp of this.strikePoints) {
      sp.prevPos.copy(sp.pos);

      if (useLivePoints) {
        switch (sp.key) {
          case 'head':
            this.mapBodyPointToArena(
              pose.head,
              this.avatarX,
              1.78 + this.avatarJumpY + duckOffset,
              sp.pos
            );
            break;
          case 'leftHand':
            this.mapBodyPointToArena(
              pose.leftHand,
              this.avatarX - 0.65,
              1.38 + this.avatarJumpY + duckOffset * 0.5,
              sp.pos
            );
            break;
          case 'rightHand':
            this.mapBodyPointToArena(
              pose.rightHand,
              this.avatarX + 0.65,
              1.38 + this.avatarJumpY + duckOffset * 0.5,
              sp.pos
            );
            break;
          case 'leftFoot':
            this.mapBodyPointToArena(pose.leftFoot, this.avatarX - 0.3, baseFootY, sp.pos);
            break;
          case 'rightFoot':
            this.mapBodyPointToArena(pose.rightFoot, this.avatarX + 0.3, baseFootY, sp.pos);
            break;
        }
      } else {
        const handY =
          this.demoSwingTimer > 0
            ? THREE.MathUtils.lerp(this.demoReachY, nearestBallY, 0.58)
            : this.demoReachY;
        const spread = pose.armsSpread || this.demoSwingTimer > 0 ? 0.94 : 0.7;
        switch (sp.key) {
          case 'head':
            sp.pos.set(this.avatarX, 1.78 + this.avatarJumpY + duckOffset, PLAYER_Z);
            break;
          case 'leftHand':
            sp.pos.set(this.avatarX - spread - swingReach * 0.35, handY, PLAYER_Z);
            break;
          case 'rightHand':
            sp.pos.set(this.avatarX + spread + swingReach * 0.35, handY, PLAYER_Z);
            break;
          case 'leftFoot':
            sp.pos.set(this.avatarX - 0.32, baseFootY, PLAYER_Z);
            break;
          case 'rightFoot':
            sp.pos.set(this.avatarX + 0.32, baseFootY, PLAYER_Z);
            break;
        }
      }

      const rawSpeed = sp.pos.distanceTo(sp.prevPos) / Math.max(0.001, dt);
      sp.speed += (rawSpeed - sp.speed) * Math.min(1, dt * 16);
    }
  }

  // -------------------------------------------------------------------------
  // Ball Physics, Power-Smash + Hit-Stop, TNT Chain Reactions & Peekaboo Shutters
  // -------------------------------------------------------------------------

  private findNearestBlock(fromX: number, fromY: number): TargetBlock | null {
    let best: TargetBlock | null = null;
    let bestDistSq = Infinity;
    for (const b of this.blocks) {
      if (b.destroyed) continue;
      const dx = b.x - fromX;
      const dy = b.y - fromY;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = b;
      }
    }
    return best;
  }

  private handleBallDeflection(
    ball: EnergyBall,
    hitPoint: THREE.Vector3,
    swingPower: number
  ): void {
    const power = THREE.MathUtils.clamp(swingPower, 0.15, 1.0);
    const isPowerSmash = power >= 0.65;

    const offsetX = ball.pos.x - hitPoint.x;
    const offsetY = ball.pos.y - hitPoint.y;

    let aimVx = offsetX * 5.2 + (ball.pos.x - this.avatarX) * 1.15;
    let aimVy = offsetY * 4.4 + 1.35;

    const nearest = this.findNearestBlock(ball.pos.x, ball.pos.y);
    if (nearest) {
      const targetSpeed = this.getCurrentBallSpeed() * (1 + power * 0.28);
      const travelT = Math.max(0.45, Math.abs(nearest.z - ball.pos.z) / targetSpeed);
      const idealVx = (nearest.x - ball.pos.x) / travelT;
      const idealVy = (nearest.y - ball.pos.y + 0.5 * 1.15 * travelT * travelT) / travelT;
      aimVx = THREE.MathUtils.lerp(aimVx, idealVx, 0.42);
      aimVy = THREE.MathUtils.lerp(aimVy, idealVy, 0.36);
    }

    const launchSpeed = Math.min(
      this.tuning.ballMaxSpeed * 1.2,
      this.getCurrentBallSpeed() * (1.03 + power * 0.26)
    );

    ball.vel.set(
      THREE.MathUtils.clamp(aimVx, -8.5, 8.5),
      THREE.MathUtils.clamp(aimVy, -2.4, 7.2),
      -launchSpeed
    );
    ball.vel.normalize().multiplyScalar(launchSpeed);
    ball.speed = launchSpeed;
    ball.pos.z = Math.min(ball.pos.z, PLAYER_Z - 0.18);
    ball.deflectCooldown = 0.26;
    this.setBallPowerVisual(ball, isPowerSmash);

    // Short-lived 0.25s 3D shockwave ring + spark burst ONLY at exact limb contact point!
    const hitColor = isPowerSmash ? '#f97316' : '#38bdf8';
    this.spawnContactShockwave(ball.pos, hitColor, isPowerSmash ? 3.2 : 2.2);
    this.spawnSparks(ball.pos, isPowerSmash ? '#fbbf24' : '#38bdf8', isPowerSmash ? 20 : 12);

    this.totalDeflections++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    const deflectPts = Math.round(
      (isPowerSmash ? 50 : 25) * (1 + Math.min(2, this.combo * 0.1))
    );
    this.score += deflectPts;

    if (isPowerSmash) {
      // 35ms visceral hit-stop + Power-Smash SFX + micro-shake!
      this.hitStopTimer = 0.035;
      this.cameraShake = Math.max(this.cameraShake, 0.18);
      soundEngine.playPowerSmash();
      this.setStatusLabel('POWER-SMASH!', 1.35);
      this.addCallout(`POWER-SMASH! +${deflectPts}`, '#f97316');
    } else {
      soundEngine.playBallHit(power);
      if (this.combo > 0 && this.combo % 5 === 0) {
        this.addCallout(`${this.combo}x COMBO!`, '#38bdf8');
      }
    }
  }

  private destroyBlock(
    block: TargetBlock,
    sourceBall: EnergyBall | null,
    fromExplosion = false
  ): void {
    if (block.destroyed) return;
    block.destroyed = true;
    this.scene.remove(block.group);
    block.bodyMat.dispose();
    block.accentMat.dispose();

    const pos = new THREE.Vector3(block.x, block.y, block.z);

    this.roundDestroyedBlocks++;
    this.totalBlocksDestroyed++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    const comboMul = 1 + Math.min(2.0, this.combo * 0.08);
    const pts = Math.round(block.points * comboMul);
    this.score += pts;

    // Tumbling 3D wood/stone/gold debris chunks!
    this.spawnDebrisBurst(pos, block.debrisColor, block.kind === 'barrel' ? 10 : 6);
    this.spawnSparks(pos, block.debrisColor, block.kind === 'barrel' ? 22 : 12);

    if (block.kind === 'barrel') {
      // EXPLODING TNT BARREL CHAIN REACTION!
      soundEngine.playBarrelExplode();
      this.spawnContactShockwave(pos, '#f97316', 5.2);
      this.spawnSparks(pos, '#facc15', 24);
      this.cameraShake = Math.max(this.cameraShake, 0.34);
      this.setStatusLabel('FASS-EXPLOSION!', 1.8);
      this.addCallout(`BOOM! +${pts}`, '#ef4444');

      // Detonate neighboring blocks within 2.05m radius!
      const blastRadiusSq = 2.05 * 2.05;
      for (const other of this.blocks) {
        if (other.destroyed || other === block) continue;
        const dx = other.x - block.x;
        const dy = other.y - block.y;
        const dz = other.z - block.z;
        if (dx * dx + dy * dy + dz * dz <= blastRadiusSq) {
          this.destroyBlock(other, sourceBall, true);
        }
      }
    } else {
      if (!fromExplosion) {
        soundEngine.playBlockBreak(this.combo);
      }
      if (block.kind === 'golden') {
        soundEngine.playCoin(this.combo);
        this.spawnContactShockwave(pos, '#facc15', 3.0);
        this.addCallout(`GOLD! +${pts}`, '#facc15');
      } else if (block.kind === 'door') {
        this.spawnContactShockwave(pos, '#fbbf24', 3.2);
        this.addCallout('GEHEIMTÜR OFFEN!', '#fbbf24');
      } else if (block.kind === 'split' && sourceBall) {
        this.triggerMultiBallSplit(sourceBall, pos);
      }
    }

    if (this.roundDestroyedBlocks >= this.roundTotalBlocks) {
      this.completeCurrentRound(true);
    }
  }

  private handleBlockHit(ball: EnergyBall, block: TargetBlock): void {
    // Flaming Power-Ball pierces through up to 2 blocks in a row!
    const willPierce = ball.isPowerBall && ball.pierceRemaining > 0;
    if (willPierce) {
      ball.pierceRemaining--;
      if (ball.pierceRemaining <= 0) {
        this.setBallPowerVisual(ball, false);
      }
      block.hp = 0;
      this.destroyBlock(block, ball, false);
      return;
    }

    block.hp--;
    block.hitFlash = 1.0;

    // Bounce ball along dominant collision face
    const dx = (ball.pos.x - block.x) / Math.max(0.01, block.halfW);
    const dy = (ball.pos.y - block.y) / Math.max(0.01, block.halfH);
    const dz = (ball.pos.z - block.z) / Math.max(0.01, block.halfD);

    if (Math.abs(dz) >= Math.abs(dx) && Math.abs(dz) >= Math.abs(dy)) {
      ball.vel.z = Math.abs(ball.vel.z);
    } else if (Math.abs(dx) > Math.abs(dy)) {
      ball.vel.x = Math.sign(dx || 1) * Math.max(2.0, Math.abs(ball.vel.x));
    } else {
      ball.vel.y = Math.sign(dy || 1) * Math.max(2.0, Math.abs(ball.vel.y));
    }

    // Guide return ball gently into the player's reachable strike window
    const returnSpeed = this.getCurrentBallSpeed();
    if (ball.vel.z > 0) {
      const travelT = Math.max(0.5, Math.abs(PLAYER_Z - ball.pos.z) / returnSpeed);
      const targetX = THREE.MathUtils.clamp(
        this.avatarX * 0.35 + (Math.random() - 0.5) * 2.4,
        -2.05,
        2.05
      );
      const targetY = 0.95 + Math.random() * 1.45;
      const guidedVx = (targetX - ball.pos.x) / travelT;
      const guidedVy = (targetY - ball.pos.y + 0.5 * 1.15 * travelT * travelT) / travelT;
      ball.vel.x = THREE.MathUtils.lerp(ball.vel.x, guidedVx, 0.55);
      ball.vel.y = THREE.MathUtils.lerp(ball.vel.y, guidedVy, 0.55);
      ball.vel.z = Math.max(returnSpeed * 0.8, ball.vel.z);
      ball.vel.normalize().multiplyScalar(returnSpeed);
    }

    if (block.hp > 0) {
      // Armored block cracked!
      block.bodyMat.color.set('#fb923c');
      block.bodyMat.emissive.set('#f97316');
      block.bodyMat.emissiveIntensity = 0.65;
      this.score += 50;
      soundEngine.playBlockBreak(Math.max(1, this.combo));
      this.spawnSparks(ball.pos, '#fb923c', 10);
      return;
    }

    this.destroyBlock(block, ball, false);
  }

  private completeCurrentRound(clearedAll: boolean): void {
    if (this.roundTransitionTimer > 0 || this.bonusRattleActive || this.finished) return;

    this.clearAllBalls();

    const remainingSec = Math.max(0, Math.ceil(this.roundTimeRemaining));
    if (clearedAll) {
      this.avatar.triggerCelebrate();
      soundEngine.playVictory();
      if (this.ownsAudio) {
        highlightEngine.captureMoment(
          `Runde ${this.roundNumber} abgeräumt!`,
          'RUNDE KLAR',
          this.score,
          4500,
          'rallyball'
        );
      }

      if (remainingSec > 0) {
        // Audible & Visible Rattling Time Bonus!
        this.bonusRattleActive = true;
        this.bonusSecondsLeft = remainingSec;
        this.bonusAccumulated = 0;
        this.bonusTickAccum = 0;
        this.setStatusLabel(`ZEITBONUS +0`, 4.0);
        return;
      }

      this.setStatusLabel(`RUNDE ${this.roundNumber} KLAR!`, 2.0);
    } else {
      this.setStatusLabel(`ZEIT ABGELAUFEN — RUNDE ${this.roundNumber}`, 2.0);
    }

    if (this.difficulty !== 'endless' && this.roundNumber >= TOTAL_ROUNDS) {
      this.finishRun();
      return;
    }

    this.roundTransitionTimer = 1.9;
  }

  private updateBonusRattle(dt: number): void {
    if (!this.bonusRattleActive) return;

    // Fast, exhilarating arcade bonus rattle (~14 ticks/sec)
    this.bonusTickAccum += dt;
    const tickInterval = 0.07;
    while (this.bonusTickAccum >= tickInterval && this.bonusSecondsLeft > 0) {
      this.bonusTickAccum -= tickInterval;
      this.bonusSecondsLeft--;
      this.roundTimeRemaining = this.bonusSecondsLeft;
      this.bonusAccumulated += 15;
      this.score += 15;
      if (this.ownsAudio) {
        soundEngine.playTimeBonusTick();
      }
      this.setStatusLabel(`ZEITBONUS +${this.bonusAccumulated}`, 1.8);
    }

    if (this.bonusSecondsLeft <= 0) {
      this.bonusRattleActive = false;
      this.addCallout(`ZEITBONUS +${this.bonusAccumulated}!`, '#34d399');
      if (this.difficulty !== 'endless' && this.roundNumber >= TOTAL_ROUNDS) {
        this.finishRun();
      } else {
        this.roundTransitionTimer = 1.35;
      }
    }
  }

  private handleMissedBall(ball: EnergyBall): void {
    this.removeBall(ball);
    this.combo = 0;
    this.missedBalls++;

    // Red screen damage vignette — ZERO center hit text!
    this.hitNonce++;
    this.hitFlash = 0.9;
    this.pipeline?.triggerHitFlash(0.9);
    this.cameraShake = Math.max(this.cameraShake, 0.28);
    this.avatar.triggerHitReaction();
    soundEngine.playHit();

    if (this.difficulty === 'endless') {
      this.endlessLives = Math.max(0, this.endlessLives - 1);
      this.setStatusLabel(
        `RUNDE ${this.roundNumber} • ${this.endlessLives} LEBEN`,
        2.0
      );
      if (this.endlessLives <= 0) {
        this.finishRun();
        return;
      }
    }
  }

  private updateBlocksAndShutters(dt: number): void {
    for (const b of this.blocks) {
      if (b.destroyed) continue;

      if (b.moveAmpX > 0) {
        b.x = b.baseX + Math.sin(this.animTime * b.moveSpeed + b.movePhase) * b.moveAmpX;
        b.group.position.x = b.x;
      }

      if (b.orbRing) {
        b.orbRing.rotation.z += dt * (b.kind === 'split' ? 2.8 : 1.9);
        b.orbRing.rotation.y += dt * 1.4;
      }

      if (b.hitFlash > 0) {
        b.hitFlash = Math.max(0, b.hitFlash - dt * 4.5);
        b.bodyMat.emissiveIntensity = 0.35 + b.hitFlash * 1.3;
      }
    }

    // Round 2 Peekaboo shutters sliding smoothly open & closed!
    for (const sh of this.shutters) {
      const openFactor = (Math.sin(this.animTime * sh.speed + sh.phase) + 1) * 0.5;
      sh.x = sh.baseX + sh.slideDir * openFactor * sh.slideSpan;
      sh.group.position.x = sh.x;
      if (sh.hitFlash > 0) {
        sh.hitFlash = Math.max(0, sh.hitFlash - dt * 4.0);
        sh.bodyMat.emissiveIntensity = 0.12 + sh.hitFlash * 1.1;
      }
    }
  }

  private updateBalls(dt: number): void {
    const substeps = dt > 0.012 ? 2 : 1;
    const subDt = dt / substeps;

    for (let bi = this.balls.length - 1; bi >= 0; bi--) {
      const ball = this.balls[bi];
      if (!ball.active) {
        this.balls.splice(bi, 1);
        continue;
      }

      // Interactive Serve state: floats invitingly in front of player until struck!
      if (ball.isServeBall) {
        ball.serveElapsed += dt;
        const hoverX = THREE.MathUtils.clamp(this.avatarX * 0.55, -1.35, 1.35);
        ball.pos.x += (hoverX - ball.pos.x) * Math.min(1, dt * 6);
        ball.pos.y = 1.38 + Math.sin(this.animTime * 5.2) * 0.11;
        ball.pos.z = PLAYER_Z - 1.05;
        ball.group.position.copy(ball.pos);
        ball.coreMesh.rotation.y += dt * 3.5;
        ball.shadowMesh.position.set(ball.pos.x, 0.025, ball.pos.z);

        for (let t = 0; t < TRAIL_POINTS; t++) {
          ball.trailHistory[t].copy(ball.pos);
          ball.trailMeshes[t].position.copy(ball.pos);
        }

        // Check if player strikes the serve ball with a limb, presses Space/Enter, or auto-serve timer fires
        let struck = this.demoSwingTimer > 0;
        let strikePower = this.demoSwingTimer > 0 ? 0.85 : 0.6;
        let strikeOrigin = this.torsoCenter;

        if (!struck) {
          for (const sp of this.strikePoints) {
            const dist2d = Math.hypot(sp.pos.x - ball.pos.x, sp.pos.y - ball.pos.y);
            if (dist2d <= sp.radius + BALL_RADIUS + 0.12 && sp.speed > 1.35) {
              struck = true;
              strikePower = THREE.MathUtils.clamp(sp.speed / 4.8, 0.4, 1.0);
              strikeOrigin = sp.pos;
              break;
            }
          }
        }

        if (struck || ball.serveElapsed >= 2.2) {
          this.launchServeBall(ball, struck ? strikePower : 0.52, strikeOrigin);
        }
        continue;
      }

      if (ball.deflectCooldown > 0) {
        ball.deflectCooldown = Math.max(0, ball.deflectCooldown - dt);
      }

      let removed = false;

      for (let step = 0; step < substeps; step++) {
        ball.vel.y -= 1.15 * subDt;

        ball.pos.x += ball.vel.x * subDt;
        ball.pos.y += ball.vel.y * subDt;
        ball.pos.z += ball.vel.z * subDt;

        // Side wall bounces
        if (ball.pos.x < -ARENA_HALF_W + BALL_RADIUS) {
          ball.pos.x = -ARENA_HALF_W + BALL_RADIUS;
          ball.vel.x = Math.abs(ball.vel.x);
          this.bumpers.left.flash = 1.0;
          soundEngine.playDodge();
        } else if (ball.pos.x > ARENA_HALF_W - BALL_RADIUS) {
          ball.pos.x = ARENA_HALF_W - BALL_RADIUS;
          ball.vel.x = -Math.abs(ball.vel.x);
          this.bumpers.right.flash = 1.0;
          soundEngine.playDodge();
        }

        // Ceiling / Floor bounces
        if (ball.pos.y > ARENA_HEIGHT - BALL_RADIUS) {
          ball.pos.y = ARENA_HEIGHT - BALL_RADIUS;
          ball.vel.y = -Math.abs(ball.vel.y);
          this.bumpers.ceiling.flash = 1.0;
          soundEngine.playDodge();
        } else if (ball.pos.y < BALL_RADIUS) {
          ball.pos.y = BALL_RADIUS;
          ball.vel.y = Math.max(2.3, Math.abs(ball.vel.y) * 0.92);
          this.bumpers.floor.flash = 1.0;
          soundEngine.playDodge();
        }

        // Back wall bounce
        if (ball.pos.z < CORRIDOR_BACK_Z + BALL_RADIUS) {
          ball.pos.z = CORRIDOR_BACK_Z + BALL_RADIUS;
          this.setBallPowerVisual(ball, false);
          const speed = this.getCurrentBallSpeed();
          const travelT = Math.max(0.55, Math.abs(PLAYER_Z - ball.pos.z) / speed);
          const aimX = THREE.MathUtils.clamp(
            this.avatarX * 0.3 + (Math.random() - 0.5) * 2.35,
            -2.0,
            2.0
          );
          const aimY = 0.9 + Math.random() * 1.45;
          ball.vel.set(
            (aimX - ball.pos.x) / travelT,
            (aimY - ball.pos.y + 0.5 * 1.15 * travelT * travelT) / travelT,
            speed
          );
          ball.vel.normalize().multiplyScalar(speed);
          this.spawnSparks(ball.pos, '#fde68a', 8);
          soundEngine.playDodge();
        }

        // Round 2 Peekaboo Shutter bounce check (blocks ball when closed!)
        for (const sh of this.shutters) {
          const cx = THREE.MathUtils.clamp(ball.pos.x, sh.x - sh.halfW, sh.x + sh.halfW);
          const cy = THREE.MathUtils.clamp(ball.pos.y, sh.y - sh.halfH, sh.y + sh.halfH);
          const cz = THREE.MathUtils.clamp(ball.pos.z, sh.z - sh.halfD, sh.z + sh.halfD);
          const dx = ball.pos.x - cx;
          const dy = ball.pos.y - cy;
          const dz = ball.pos.z - cz;
          if (dx * dx + dy * dy + dz * dz <= BALL_RADIUS * BALL_RADIUS) {
            sh.hitFlash = 1.0;
            ball.vel.z = Math.abs(ball.vel.z);
            ball.pos.z = sh.z + sh.halfD + BALL_RADIUS + 0.04;
            this.spawnSparks(ball.pos, '#f59e0b', 10);
            soundEngine.playBallHit(0.45);
            break;
          }
        }

        // Target Block AABB vs Sphere collision
        for (let k = 0; k < this.blocks.length; k++) {
          const b = this.blocks[k];
          if (b.destroyed) continue;

          const cx = THREE.MathUtils.clamp(ball.pos.x, b.x - b.halfW, b.x + b.halfW);
          const cy = THREE.MathUtils.clamp(ball.pos.y, b.y - b.halfH, b.y + b.halfH);
          const cz = THREE.MathUtils.clamp(ball.pos.z, b.z - b.halfD, b.z + b.halfD);

          const dx = ball.pos.x - cx;
          const dy = ball.pos.y - cy;
          const dz = ball.pos.z - cz;
          if (dx * dx + dy * dy + dz * dz <= BALL_RADIUS * BALL_RADIUS) {
            this.handleBlockHit(ball, b);
            break;
          }
        }

        if (this.bonusRattleActive || this.roundTransitionTimer > 0 || this.finished) {
          removed = true;
          break;
        }

        // 5-Point Body & Torso Deflection Check at Player Plane
        if (
          ball.vel.z > 0 &&
          ball.deflectCooldown <= 0 &&
          ball.pos.z >= PLAYER_Z - 0.9 &&
          ball.pos.z <= PLAYER_Z + 0.6
        ) {
          let bestLimb: StrikePoint | null = null;
          let bestDist = Infinity;

          for (const sp of this.strikePoints) {
            const dx = ball.pos.x - sp.pos.x;
            const dy = ball.pos.y - sp.pos.y;
            const d2d = Math.hypot(dx, dy);
            if (d2d <= sp.radius + BALL_RADIUS && d2d < bestDist) {
              bestDist = d2d;
              bestLimb = sp;
            }
          }

          if (bestLimb) {
            const swingPower = Math.max(
              THREE.MathUtils.clamp(bestLimb.speed / 5.2, 0.28, 1.0),
              this.demoSwingTimer > 0 ? 0.9 : 0
            );
            this.handleBallDeflection(ball, bestLimb.pos, swingPower);
          } else {
            const tdx = ball.pos.x - this.torsoCenter.x;
            const tdy = (ball.pos.y - this.torsoCenter.y) * 0.72;
            const torsoRadius = 0.56 * this.tuning.hitRadiusScale + BALL_RADIUS;
            if (Math.hypot(tdx, tdy) <= torsoRadius) {
              const power = this.demoSwingTimer > 0 ? 0.85 : 0.38;
              this.handleBallDeflection(ball, this.torsoCenter, power);
            }
          }
        }

        // Missed ball past player plane
        if (ball.pos.z > PLAYER_Z + 1.35) {
          this.handleMissedBall(ball);
          this.balls.splice(bi, 1);
          removed = true;
          break;
        }
      }

      if (removed || !ball.active) continue;

      // Update ball visuals & trail
      ball.group.position.copy(ball.pos);
      ball.coreMesh.rotation.x += dt * 7;
      ball.coreMesh.rotation.y += dt * 5;
      ball.auraMesh.scale.setScalar(1 + Math.sin(this.animTime * 14) * 0.08);
      if (ball.isPowerBall) {
        ball.flameMesh.rotation.x -= dt * 11;
        ball.flameMesh.rotation.z += dt * 9;
      }

      for (let t = TRAIL_POINTS - 1; t > 0; t--) {
        ball.trailHistory[t].lerp(ball.trailHistory[t - 1], Math.min(1, dt * 36));
      }
      ball.trailHistory[0].copy(ball.pos);
      for (let t = 0; t < TRAIL_POINTS; t++) {
        ball.trailMeshes[t].position.copy(ball.trailHistory[t]);
      }

      // Crisp floor shadow directly beneath the ball
      ball.shadowMesh.position.set(ball.pos.x, 0.025, ball.pos.z);
      const heightFactor = THREE.MathUtils.clamp(1 - ball.pos.y / ARENA_HEIGHT, 0.25, 1);
      ball.shadowMesh.scale.setScalar(0.55 + heightFactor * 0.78);
      ball.shadowMat.opacity = 0.2 + heightFactor * 0.42;
    }

    // Spawn an Interactive Serve ball cleanly if no balls remain
    if (
      this.balls.length === 0 &&
      !this.bonusRattleActive &&
      this.roundTransitionTimer <= 0 &&
      !this.finished &&
      this.countdownTimer <= 0
    ) {
      if (this.serveSpawnTimer <= 0) {
        this.serveSpawnTimer = 0.65;
      }
    }
  }

  private updateArenaVisuals(dt: number): void {
    // 1. Sequential Depth Corridor Lighting — arches & floor strips light up at each ball's exact Z-depth!
    for (const arch of this.depthArches) {
      let targetGlow = 0;
      let isIncoming = false;
      for (const ball of this.balls) {
        if (!ball.active || ball.isServeBall) continue;
        const dz = Math.abs(ball.pos.z - arch.z);
        if (dz < 2.2) {
          const proximity = 1 - dz / 2.2;
          if (proximity > targetGlow) {
            targetGlow = proximity;
            isIncoming = ball.vel.z > 0;
          }
        }
      }
      arch.glow += (targetGlow - arch.glow) * Math.min(1, dt * 18);

      // Warm golden/lime alert when ball approaches player plane, cyan when flying forward!
      if (isIncoming && arch.z > -7.5) {
        arch.ledMat.emissive.set('#84cc16');
        arch.floorStripMat.emissive.set('#84cc16');
      } else if (isIncoming) {
        arch.ledMat.emissive.set('#f59e0b');
        arch.floorStripMat.emissive.set('#f59e0b');
      } else {
        arch.ledMat.emissive.set('#38bdf8');
        arch.floorStripMat.emissive.set('#38bdf8');
      }
      arch.ledMat.emissiveIntensity = 0.16 + arch.glow * 2.1;
      arch.floorStripMat.emissiveIntensity = 0.12 + arch.glow * 1.9;
      arch.floorStripMat.opacity = 0.25 + arch.glow * 0.68;
    }

    // 2. Gentle breeze on hanging adventure banners
    for (const b of this.bannerMeshes) {
      b.mesh.rotation.z = Math.sin(this.animTime * 2.4 + b.phase) * 0.14;
    }

    // 3. Reactive wall & court bumper rails
    const sides: ('left' | 'right' | 'ceiling' | 'floor')[] = [
      'left',
      'right',
      'ceiling',
      'floor',
    ];
    for (const s of sides) {
      const b = this.bumpers[s];
      if (b.flash > 0) {
        b.flash = Math.max(0, b.flash - dt * 3.8);
      }
      const intensity = 0.3 + b.flash * 2.2;
      for (const m of b.mats) {
        m.emissiveIntensity = intensity;
        if (b.flash > 0.35) {
          m.emissive.set('#ffffff');
        } else {
          m.emissive.copy(b.baseColor);
        }
      }
    }

    // 4. Smooth camera follow & impact shake
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 1.5);
    }
    const shakeX = (Math.random() - 0.5) * this.cameraShake * 0.36;
    const shakeY = (Math.random() - 0.5) * this.cameraShake * 0.28;
    this.tmpVecA.set(
      this.avatarX * 0.24 + shakeX,
      1.98 + this.avatarJumpY * 0.14 + shakeY,
      4.75
    );
    this.camera.position.lerp(this.tmpVecA, Math.min(1, dt * 8));
    this.tmpVecB.set(this.avatarX * 0.14, 1.52, -18);
    this.camera.lookAt(this.tmpVecB);
  }

  // -------------------------------------------------------------------------
  // Main Loop & Lifecycle
  // -------------------------------------------------------------------------

  private animate = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    this.fpsFrames++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.5) {
      this.renderFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    if (this.paused) {
      this.renderFrame(dt);
      return;
    }

    // 35ms Power-Smash Hit-Stop freezes physics briefly for punchy arcade impact!
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this.renderFrame(dt);
      return;
    }

    this.animTime += dt;

    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 2.4);
    }

    if (this.statusLabelTimer > 0) {
      this.statusLabelTimer = Math.max(0, this.statusLabelTimer - dt);
      if (this.statusLabelTimer === 0 && !this.finished && !this.bonusRattleActive) {
        if (this.balls.some((b) => b.isServeBall)) {
          this.statusLabel = 'AUFSCHLAG!';
        } else if (this.balls.length > 1) {
          this.statusLabel = `MULTI-BALL x${this.balls.length}!`;
        } else {
          this.statusLabel =
            this.difficulty === 'endless'
              ? `RUNDE ${this.roundNumber} • ${this.endlessLives} LEBEN`
              : `RUNDE ${this.roundNumber}/${TOTAL_ROUNDS}`;
        }
      }
    }

    for (let i = this.callouts.length - 1; i >= 0; i--) {
      this.callouts[i].ttl -= dt;
      if (this.callouts[i].ttl <= 0) {
        this.callouts.splice(i, 1);
      }
    }

    this.updatePlayerAndStrikePoints(dt);
    this.updateBlocksAndShutters(dt);
    this.updateEffects(dt);
    this.updateArenaVisuals(dt);

    if (!this.finished) {
      if (this.countdownTimer > 0) {
        this.countdownTimer -= dt;
        const cInt = Math.ceil(this.countdownTimer);
        if (cInt < this.lastCountdownInt && cInt >= 0) {
          this.lastCountdownInt = cInt;
          if (this.ownsAudio) {
            soundEngine.playCountdown(cInt === 0);
            if (cInt === 0) {
              soundEngine.startArenaMusic();
            }
          }
        }
      } else if (this.bonusRattleActive) {
        this.updateBonusRattle(dt);
      } else if (this.roundTransitionTimer > 0) {
        this.roundTransitionTimer -= dt;
        if (this.roundTransitionTimer <= 0) {
          this.setupRound(this.roundNumber + 1);
        }
      } else {
        // Active round timer
        this.roundTimeRemaining = Math.max(0, this.roundTimeRemaining - dt);
        if (this.roundTimeRemaining <= 0) {
          this.completeCurrentRound(false);
        } else {
          if (this.serveSpawnTimer > 0) {
            this.serveSpawnTimer -= dt;
            if (this.serveSpawnTimer <= 0 && this.balls.length === 0) {
              this.spawnInteractiveServeBall();
            }
          }
          this.updateBalls(dt);
        }
      }
    }

    this.pipeline?.setBoostEffect(this.balls.length > 1 ? 0.6 : 0);
    this.renderFrame(dt);

    this.hudAccum += dt;
    if (this.hudAccum >= 0.08) {
      this.hudAccum = 0;
      this.emitHud();
    }
  };

  private renderFrame(dt: number): void {
    if (this.pipeline) {
      this.pipeline.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private emitHud(): void {
    let maxBallSpeed = 0;
    for (const b of this.balls) {
      if (b.active && !b.isServeBall && b.speed > maxBallSpeed) {
        maxBallSpeed = b.speed;
      }
    }

    const roundFraction =
      this.roundDestroyedBlocks / Math.max(1, this.roundTotalBlocks);
    const progress =
      this.difficulty === 'endless'
        ? roundFraction
        : THREE.MathUtils.clamp(
            (this.roundNumber - 1 + roundFraction) / TOTAL_ROUNDS,
            0,
            1
          );

    this.onHudUpdate({
      discipline: 'rallyball',
      score: this.score,
      coins: this.totalBlocksDestroyed,
      combo: this.combo,
      maxCombo: this.maxCombo,
      speedKmh: Math.round(maxBallSpeed * 3.6),
      progress,
      distanceMeters: this.totalDeflections,
      timeRemaining: Math.ceil(this.roundTimeRemaining),
      hits: this.missedBalls,
      dodged: this.totalDeflections,
      boostActive: this.balls.length > 1,
      hitFlash: this.hitFlash,
      hitNonce: this.hitNonce,
      statusLabel: this.statusLabel,
      countdown: Math.max(0, Math.ceil(this.countdownTimer)),
      callouts: this.callouts.map(({ id, text, color }) => ({ id, text, color })),
      renderFps: this.renderFps,
      paused: this.paused,
    });
  }

  private finishRun(): void {
    if (this.finished) return;
    this.finished = true;

    if (this.ownsAudio) {
      soundEngine.stopMusic();
      soundEngine.playVictory();
    }

    const medal = computeRallyMedal(this.score, this.difficulty);
    const { isNewHighscore, previousHighscore } = saveHighscore(
      'rallyball',
      this.difficulty,
      this.score
    );

    this.emitHud();

    this.finishTimeoutId = window.setTimeout(() => {
      if (this.disposed) return;
      this.onFinish({
        discipline: 'rallyball',
        difficulty: this.difficulty,
        score: this.score,
        coins: this.totalBlocksDestroyed,
        maxCombo: this.maxCombo,
        dodged: this.totalDeflections,
        hits: this.missedBalls,
        distanceMeters: this.totalDeflections,
        medal,
        isNewHighscore,
        previousHighscore,
        photos: highlightEngine.getPhotos(),
      });
    }, 900);
  }

  // -------------------------------------------------------------------------
  // Event Handlers & Public MiniGameScene Interface
  // -------------------------------------------------------------------------

  private handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.pipeline) {
      this.pipeline.setSize(width, height);
    } else {
      this.renderer.setSize(width, height);
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.demoKeys.add(e.code);
    const isP2 = this.playerIndex === 1;
    const isSwingKey = isP2
      ? e.code === 'Enter' || e.code === 'ShiftRight'
      : e.code === 'Space' || e.code === 'Enter';
    if (isSwingKey) {
      this.demoSwingTimer = 0.28;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.demoKeys.delete(e.code);
  };

  private handlePointerDown = (): void => {
    this.demoSwingTimer = 0.28;
  };

  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (this.ownsAudio) {
      if (paused) {
        soundEngine.stopMusic();
      } else if (!this.finished && this.countdownTimer <= 0) {
        soundEngine.startArenaMusic();
      }
    }
    this.emitHud();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public dispose(): void {
    if (this.disposed) return;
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
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);

    if (this.ownsAudio) {
      soundEngine.stopMusic();
    }

    this.clearAllBalls();
    this.clearBlocksAndShutters();

    for (const c of this.debrisPool) {
      this.scene.remove(c.mesh);
    }
    this.debrisPool = [];

    for (const sw of this.shockPool) {
      this.scene.remove(sw.mesh);
    }
    this.shockPool = [];

    for (const p of this.particles) {
      this.scene.remove(p.mesh);
    }
    this.particles = [];

    this.avatar.dispose();
    this.pipeline?.dispose();
    this.pipeline = null;

    for (const g of this.sharedGeos) g.dispose();
    for (const m of this.sharedMats) m.dispose();
    for (const t of this.sharedTextures) t.dispose();
    this.sharedGeos = [];
    this.sharedMats = [];
    this.sharedTextures = [];
    this.sparkMats.clear();

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
