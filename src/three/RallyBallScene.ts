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

const ARENA_HALF_W = 2.65;
const ARENA_HEIGHT = 3.55;
const CORRIDOR_BACK_Z = -24.4;
const PLAYER_Z = 0;
const BALL_RADIUS = 0.24;
const MAX_ACTIVE_BALLS = 6;
const TRAIL_POINTS = 6;
const TOTAL_ROUNDS = 3;
const ENDLESS_LIVES = 5;

interface RallyDifficultyConfig {
  roundDurations: [number, number, number];
  ballBaseSpeed: number;
  ballMaxSpeed: number;
  hitRadiusScale: number;
  medalThresholds: [number, number, number, number];
}

const RALLY_TUNING: Record<TrackDifficulty, RallyDifficultyConfig> = {
  basic: {
    roundDurations: [42, 46, 50],
    ballBaseSpeed: 13.4,
    ballMaxSpeed: 19.5,
    hitRadiusScale: 1.16,
    medalThresholds: [1600, 3200, 5000, 7200],
  },
  intermediate: {
    roundDurations: [36, 40, 44],
    ballBaseSpeed: 15.8,
    ballMaxSpeed: 23.0,
    hitRadiusScale: 1.05,
    medalThresholds: [2200, 4200, 6400, 9000],
  },
  advanced: {
    roundDurations: [32, 35, 38],
    ballBaseSpeed: 18.4,
    ballMaxSpeed: 26.8,
    hitRadiusScale: 0.96,
    medalThresholds: [2800, 5200, 8000, 11200],
  },
  endless: {
    roundDurations: [42, 42, 42],
    ballBaseSpeed: 14.8,
    ballMaxSpeed: 27.5,
    hitRadiusScale: 1.06,
    medalThresholds: [2000, 4400, 7200, 10800],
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
type BlockKind = 'normal' | 'armored' | 'golden' | 'split';

interface StrikePoint {
  key: LimbKey;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  speed: number;
  radius: number;
  flash: number;
  auraGroup: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  discMat: THREE.MeshBasicMaterial;
  baseColor: THREE.Color;
}

interface TargetBlock {
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshBasicMaterial;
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
  destroyed: boolean;
}

interface EnergyBall {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  coreMat: THREE.MeshStandardMaterial;
  auraMesh: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  trailMeshes: THREE.Mesh[];
  trailMats: THREE.MeshBasicMaterial[];
  trailHistory: THREE.Vector3[];
  shadowMesh: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  depthRingGroup: THREE.Group;
  depthOuterRing: THREE.Mesh;
  depthOuterMat: THREE.MeshBasicMaterial;
  depthInnerDot: THREE.Mesh;
  depthInnerMat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  speed: number;
  deflectCooldown: number;
  powerCharged: boolean;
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
  isRing?: boolean;
}

interface BumperSide {
  mats: THREE.MeshStandardMaterial[];
  baseColor: THREE.Color;
  flash: number;
}

// ---------------------------------------------------------------------------
// Procedural Arena Floor Texture
// ---------------------------------------------------------------------------

function createArenaFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Vibrant polished court slate-blue base
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#0f2338');
    grad.addColorStop(0.5, '#132c45');
    grad.addColorStop(1, '#0d1f33');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle court tiles
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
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

    // Center court stripe
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.fillRect(canvas.width / 2 - 4, 0, 8, canvas.height);

    // Side lane borders
    ctx.fillStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.fillRect(22, 0, 8, canvas.height);
    ctx.fillRect(canvas.width - 30, 0, 8, canvas.height);

    // Strike-zone glow band near bottom (player plane z ~ 0)
    const strikeY = canvas.height - 96;
    const strikeGrad = ctx.createLinearGradient(0, strikeY - 26, 0, strikeY + 26);
    strikeGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    strikeGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.45)');
    strikeGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = strikeGrad;
    ctx.fillRect(0, strikeY - 26, canvas.width, 52);

    ctx.fillStyle = 'rgba(125, 211, 252, 0.85)';
    ctx.fillRect(0, strikeY - 3, canvas.width, 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------------------
// RallyBallScene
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
  private trailGeo!: THREE.SphereGeometry;
  private shadowGeo!: THREE.CircleGeometry;
  private depthRingGeo!: THREE.RingGeometry;
  private depthDotGeo!: THREE.CircleGeometry;
  private sparkGeo!: THREE.OctahedronGeometry;
  private shockRingGeo!: THREE.RingGeometry;
  private splitOrbGeo!: THREE.TorusGeometry;
  private goldGemGeo!: THREE.OctahedronGeometry;

  // Reactive arena bumpers
  private bumpers: Record<'left' | 'right' | 'ceiling' | 'floor', BumperSide> = {
    left: { mats: [], baseColor: new THREE.Color('#38bdf8'), flash: 0 },
    right: { mats: [], baseColor: new THREE.Color('#38bdf8'), flash: 0 },
    ceiling: { mats: [], baseColor: new THREE.Color('#fbbf24'), flash: 0 },
    floor: { mats: [], baseColor: new THREE.Color('#38bdf8'), flash: 0 },
  };
  private backPylonMats: THREE.MeshStandardMaterial[] = [];
  private archLedMats: THREE.MeshStandardMaterial[] = [];

  // 5-Point Body Strike System
  private strikePoints: StrikePoint[] = [];
  private avatarX = 0;
  private avatarJumpY = 0;
  private jumpVel = 0;
  private torsoCenter = new THREE.Vector3();
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();

  // Demo Mode local assist controls (WASD / Arrows + Space / Enter)
  private demoKeys = new Set<string>();
  private demoReachY = 1.45;
  private demoSwingTimer = 0;

  // Dynamic Gameplay Pools
  private blocks: TargetBlock[] = [];
  private balls: EnergyBall[] = [];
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

  // Round & Score State
  private roundNumber = 1; // 1, 2, 3 (or 4+ in endless)
  private roundTimeRemaining = 40;
  private roundTotalBlocks = 1;
  private roundDestroyedBlocks = 0;
  private roundTransitionTimer = 0;
  private serveDelayTimer = 0;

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
  private statusLabel = 'RUNDE 1/3';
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
    this.renderer.toneMappingExposure = 1.12;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0c2238');
    this.scene.fog = new THREE.FogExp2('#0e2944', 0.0155);

    const fov = this.isSplitscreen ? 60 : 54;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 120);
    this.camera.position.set(0, 1.98, 4.75);
    this.camera.lookAt(0, 1.55, -18);

    // Use GraphicsPipeline in 1P for crisp selective bloom + crimson hit vignette;
    // in 2P Splitscreen render directly at capped DPR <= 1.25 for locked 60 FPS!
    if (!this.isSplitscreen) {
      this.pipeline = new GraphicsPipeline(this.renderer, this.scene, this.camera, {
        bloomIntensity: 0.56,
        bloomThreshold: 0.88,
        vignetteDarkness: 0.22,
        chromaticAberration: true,
      });
      this.pipeline.setSize(width, height);
    }

    this.initSharedAssets();
    this.buildLighting();
    this.buildArenaWorld();

    // Semi-transparent foreground Hero Avatar (opacity: 0.62) so incoming balls remain 100% readable!
    this.avatar = new AvatarRig(options.avatarPreset, {
      opacity: 0.62,
      mode: 'rail-cart',
      castShadow: false,
    });
    this.applyOptionalPlayerBadge();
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

    this.lastTime = performance.now();
    this.emitHud();
    this.animate(this.lastTime);
  }

  private applyOptionalPlayerBadge(): void {
    const maybeBadge = (
      this.avatar as AvatarRig & { setPlayerBadge?: (slot: PlayerSlot) => void }
    ).setPlayerBadge;
    if (typeof maybeBadge === 'function') {
      maybeBadge.call(this.avatar, this.playerIndex);
    }
  }

  // -------------------------------------------------------------------------
  // Shared Geometries & Materials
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
    this.ballAuraGeo = this.trackGeo(new THREE.SphereGeometry(BALL_RADIUS * 1.48, 16, 12));
    this.trailGeo = this.trackGeo(new THREE.SphereGeometry(BALL_RADIUS * 0.68, 10, 8));
    this.shadowGeo = this.trackGeo(new THREE.CircleGeometry(BALL_RADIUS * 1.45, 20));
    this.depthRingGeo = this.trackGeo(new THREE.RingGeometry(0.26, 0.34, 28));
    this.depthDotGeo = this.trackGeo(new THREE.CircleGeometry(0.06, 14));
    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.09, 0));
    this.shockRingGeo = this.trackGeo(new THREE.RingGeometry(0.18, 0.3, 24));
    this.splitOrbGeo = this.trackGeo(new THREE.TorusGeometry(0.36, 0.032, 8, 22));
    this.goldGemGeo = this.trackGeo(new THREE.OctahedronGeometry(0.24, 0));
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
  // Lighting & 3D Sunlit/Arcade Arena Corridor
  // -------------------------------------------------------------------------

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight('#bae6fd', '#1e3a5f', 1.15);
    this.scene.add(hemi);

    // Warm sunlit overhead directional beam streaming through arena skylights
    const sun = new THREE.DirectionalLight('#fff7ed', 1.75);
    sun.position.set(5.5, 13.5, 4.5);
    if (!this.isSplitscreen) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.near = 1;
      sun.shadow.camera.far = 42;
      sun.shadow.camera.left = -5;
      sun.shadow.camera.right = 5;
      sun.shadow.camera.top = 6;
      sun.shadow.camera.bottom = -28;
    }
    this.scene.add(sun);

    // Vibrant far-wall arcade key light
    const targetLight = new THREE.PointLight('#38bdf8', 2.4, 22, 1.4);
    targetLight.position.set(0, 2.6, -20.5);
    this.scene.add(targetLight);

    // Warm player-zone rim light
    const playerRim = new THREE.PointLight('#fbbf24', 1.35, 14, 1.5);
    playerRim.position.set(0, 2.9, 1.6);
    this.scene.add(playerRim);
  }

  private buildArenaWorld(): void {
    const corridorLength = 28.5;
    const centerZ = -11.4;

    // 1. Polished reflective arena floor
    const floorTex = createArenaFloorTexture();
    this.sharedTextures.push(floorTex);
    const floorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.22,
        metalness: 0.2,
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

    // 2. Translucent frosted side arena walls (bright indoor-outdoor sports hall feel)
    const sideWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#163554',
        emissive: '#0c4a6e',
        emissiveIntensity: 0.25,
        roughness: 0.35,
        metalness: 0.25,
        transparent: true,
        opacity: 0.72,
      })
    );
    const sideWallGeo = this.trackGeo(
      new THREE.PlaneGeometry(corridorLength, ARENA_HEIGHT)
    );

    const leftWall = new THREE.Mesh(sideWallGeo, sideWallMat);
    leftWall.position.set(-ARENA_HALF_W, ARENA_HEIGHT / 2, centerZ);
    leftWall.rotation.y = Math.PI / 2;
    this.scene.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, sideWallMat);
    rightWall.position.set(ARENA_HALF_W, ARENA_HEIGHT / 2, centerZ);
    rightWall.rotation.y = -Math.PI / 2;
    this.scene.add(rightWall);

    // 3. Sunlit skylight ceiling panel (glowing open-sky strip overhead!)
    const skyPanelMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#7dd3fc',
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
      })
    );
    const skyPanel = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(ARENA_HALF_W * 1.65, corridorLength)),
      skyPanelMat
    );
    skyPanel.rotation.x = Math.PI / 2;
    skyPanel.position.set(0, ARENA_HEIGHT + 0.08, centerZ);
    this.scene.add(skyPanel);

    // 4. Reactive Bumper Rails (Left, Right, Ceiling, Floor edges)
    const railGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.08, corridorLength));
    const makeBumperMat = (hex: string) =>
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.3,
        })
      );

    for (const y of [0.95, 2.45]) {
      const lMat = makeBumperMat('#38bdf8');
      this.bumpers.left.mats.push(lMat);
      const lRail = new THREE.Mesh(railGeo, lMat);
      lRail.position.set(-ARENA_HALF_W + 0.04, y, centerZ);
      this.scene.add(lRail);

      const rMat = makeBumperMat('#38bdf8');
      this.bumpers.right.mats.push(rMat);
      const rRail = new THREE.Mesh(railGeo, rMat);
      rRail.position.set(ARENA_HALF_W - 0.04, y, centerZ);
      this.scene.add(rRail);
    }

    for (const x of [-ARENA_HALF_W + 0.48, ARENA_HALF_W - 0.48]) {
      const cMat = makeBumperMat('#fbbf24');
      this.bumpers.ceiling.mats.push(cMat);
      const cRail = new THREE.Mesh(railGeo, cMat);
      cRail.position.set(x, ARENA_HEIGHT - 0.04, centerZ);
      this.scene.add(cRail);

      const fMat = makeBumperMat('#38bdf8');
      this.bumpers.floor.mats.push(fMat);
      const fRail = new THREE.Mesh(railGeo, fMat);
      fRail.position.set(x > 0 ? ARENA_HALF_W - 0.06 : -ARENA_HALF_W + 0.06, 0.04, centerZ);
      this.scene.add(fRail);
    }

    // 5. Glowing Distance-Marker Arches along the corridor
    const archFrameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        roughness: 0.38,
        metalness: 0.62,
      })
    );
    const pillarGeo = this.trackGeo(new THREE.BoxGeometry(0.18, ARENA_HEIGHT, 0.22));
    const beamGeo = this.trackGeo(new THREE.BoxGeometry(ARENA_HALF_W * 2 + 0.2, 0.18, 0.22));
    const ledSideGeo = this.trackGeo(new THREE.BoxGeometry(0.05, ARENA_HEIGHT - 0.3, 0.07));
    const ledTopGeo = this.trackGeo(new THREE.BoxGeometry(ARENA_HALF_W * 2 - 0.2, 0.05, 0.07));

    const archZList = [-2.5, -5.5, -8.5, -11.5, -14.5, -17.5, -20.5, -23.5];
    archZList.forEach((z, idx) => {
      const archGroup = new THREE.Group();
      archGroup.position.set(0, 0, z);

      const leftPillar = new THREE.Mesh(pillarGeo, archFrameMat);
      leftPillar.position.set(-ARENA_HALF_W - 0.04, ARENA_HEIGHT / 2, 0);
      const rightPillar = new THREE.Mesh(pillarGeo, archFrameMat);
      rightPillar.position.set(ARENA_HALF_W + 0.04, ARENA_HEIGHT / 2, 0);
      const topBeam = new THREE.Mesh(beamGeo, archFrameMat);
      topBeam.position.set(0, ARENA_HEIGHT + 0.04, 0);
      archGroup.add(leftPillar, rightPillar, topBeam);

      const ledHex = idx % 2 === 0 ? '#38bdf8' : '#f59e0b';
      const ledMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: ledHex,
          emissive: ledHex,
          emissiveIntensity: 1.1,
          roughness: 0.2,
        })
      );
      this.archLedMats.push(ledMat);

      const lLed = new THREE.Mesh(ledSideGeo, ledMat);
      lLed.position.set(-ARENA_HALF_W + 0.06, ARENA_HEIGHT / 2, 0.09);
      const rLed = new THREE.Mesh(ledSideGeo, ledMat);
      rLed.position.set(ARENA_HALF_W - 0.06, ARENA_HEIGHT / 2, 0.09);
      const tLed = new THREE.Mesh(ledTopGeo, ledMat);
      tLed.position.set(0, ARENA_HEIGHT - 0.05, 0.09);
      archGroup.add(lLed, rLed, tLed);

      this.scene.add(archGroup);
    });

    // 6. Far Back Wall & Neon Target Portal Frame
    const backWallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0b192c',
        emissive: '#0c2744',
        emissiveIntensity: 0.35,
        roughness: 0.42,
        metalness: 0.35,
      })
    );
    const backWall = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(ARENA_HALF_W * 2 + 0.4, ARENA_HEIGHT + 0.4)),
      backWallMat
    );
    backWall.position.set(0, ARENA_HEIGHT / 2, CORRIDOR_BACK_Z - 0.35);
    this.scene.add(backWall);

    const pylonGeo = this.trackGeo(new THREE.BoxGeometry(0.16, ARENA_HEIGHT, 0.16));
    for (const side of [-1, 1]) {
      const pMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#f43f5e',
          emissive: '#f43f5e',
          emissiveIntensity: 1.25,
          roughness: 0.2,
        })
      );
      this.backPylonMats.push(pMat);
      const pylon = new THREE.Mesh(pylonGeo, pMat);
      pylon.position.set(side * (ARENA_HALF_W - 0.12), ARENA_HEIGHT / 2, CORRIDOR_BACK_Z - 0.15);
      this.scene.add(pylon);
    }
  }

  // -------------------------------------------------------------------------
  // 5-Point Body Strike Aura Rings
  // -------------------------------------------------------------------------

  private initStrikePoints(): void {
    const specs: { key: LimbKey; radius: number; color: string; x: number; y: number }[] = [
      { key: 'head', radius: 0.42, color: '#facc15', x: 0, y: 1.75 },
      { key: 'leftHand', radius: 0.56, color: '#38bdf8', x: -0.75, y: 1.35 },
      { key: 'rightHand', radius: 0.56, color: '#38bdf8', x: 0.75, y: 1.35 },
      { key: 'leftFoot', radius: 0.46, color: '#34d399', x: -0.35, y: 0.32 },
      { key: 'rightFoot', radius: 0.46, color: '#34d399', x: 0.35, y: 0.32 },
    ];

    const ringGeo = this.trackGeo(new THREE.TorusGeometry(0.24, 0.026, 10, 24));
    const discGeo = this.trackGeo(new THREE.CircleGeometry(0.22, 20));

    for (const s of specs) {
      const auraGroup = new THREE.Group();
      const ringMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: s.color,
          transparent: true,
          opacity: 0.36,
          depthWrite: false,
        })
      );
      const discMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: s.color,
          transparent: true,
          opacity: 0.1,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const ring = new THREE.Mesh(ringGeo, ringMat);
      const disc = new THREE.Mesh(discGeo, discMat);
      auraGroup.add(ring, disc);
      auraGroup.position.set(s.x, s.y, PLAYER_Z - 0.12);
      this.scene.add(auraGroup);

      this.strikePoints.push({
        key: s.key,
        pos: new THREE.Vector3(s.x, s.y, PLAYER_Z),
        prevPos: new THREE.Vector3(s.x, s.y, PLAYER_Z),
        speed: 0,
        radius: s.radius * this.tuning.hitRadiusScale,
        flash: 0,
        auraGroup,
        ringMat,
        discMat,
        baseColor: new THREE.Color(s.color),
      });
    }
  }

  // -------------------------------------------------------------------------
  // 3 Distinct Target Wall Rounds (+ Endless Cycling)
  // -------------------------------------------------------------------------

  private clearBlocks(): void {
    for (const b of this.blocks) {
      this.scene.remove(b.group);
      b.bodyMat.dispose();
      b.trimMat.dispose();
    }
    this.blocks = [];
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

    const bodyMat = new THREE.MeshStandardMaterial({
      color: isArmored ? '#94a3b8' : isGolden ? '#facc15' : isSplit ? '#e879f9' : colorHex,
      emissive: isArmored
        ? '#38bdf8'
        : isGolden
          ? '#f59e0b'
          : isSplit
            ? '#d946ef'
            : colorHex,
      emissiveIntensity: isSplit ? 1.15 : isGolden ? 0.78 : isArmored ? 0.35 : 0.42,
      roughness: isArmored ? 0.25 : isGolden ? 0.16 : 0.28,
      metalness: isArmored ? 0.78 : isGolden ? 0.72 : 0.18,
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
        : isArmored
          ? '#e2e8f0'
          : '#ffffff';
    const trimMat = new THREE.MeshBasicMaterial({
      color: trimColor,
      transparent: true,
      opacity: isSplit || isGolden ? 0.92 : 0.45,
    });

    const edgesGeo = this.trackGeo(new THREE.EdgesGeometry(bodyGeo));
    const wire = new THREE.LineSegments(edgesGeo, trimMat);
    wire.scale.setScalar(1.015);
    group.add(wire);

    let orbRing: THREE.Mesh | undefined;
    if (isSplit) {
      orbRing = new THREE.Mesh(this.splitOrbGeo, trimMat);
      orbRing.position.z = d * 0.55;
      group.add(orbRing);
    } else if (isGolden) {
      orbRing = new THREE.Mesh(this.goldGemGeo, trimMat);
      orbRing.position.z = d * 0.58;
      group.add(orbRing);
    }

    this.scene.add(group);

    const maxHp = isArmored ? (this.roundNumber >= 3 ? 2 : 2) : 1;
    const points = isGolden ? 350 : isSplit ? 250 : isArmored ? 220 : 110;

    return {
      group,
      bodyMesh,
      bodyMat,
      trimMat,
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
      destroyed: false,
    };
  }

  private setupRound(roundNum: number): void {
    this.clearBlocks();
    this.clearAllBalls();

    this.roundNumber = roundNum;
    const layoutIdx = ((roundNum - 1) % TOTAL_ROUNDS) as 0 | 1 | 2;
    this.roundTimeRemaining = this.tuning.roundDurations[layoutIdx];
    this.roundDestroyedBlocks = 0;
    this.roundTransitionTimer = 0;

    const rowColors = ['#fb7185', '#fb923c', '#facc15', '#34d399', '#38bdf8'];
    const cols = 5;
    const rows = 4;
    const spacingX = 0.98;
    const spacingY = 0.66;
    const startX = -((cols - 1) * spacingX) / 2;
    const startY = 0.78;

    if (layoutIdx === 0) {
      // ROUND 1: Classic vibrant grid + central Split core + 2 golden corner targets
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          let kind: BlockKind = 'normal';
          if (r === 1 && c === 2) kind = 'split';
          else if (r === rows - 1 && (c === 0 || c === cols - 1)) kind = 'golden';

          const block = this.createBlock(
            startX + c * spacingX,
            startY + r * spacingY,
            -23.1,
            0.86,
            0.54,
            0.48,
            kind,
            rowColors[r % rowColors.length]
          );
          this.blocks.push(block);
        }
      }
    } else if (layoutIdx === 1) {
      // ROUND 2: Moving targets + armored flanking blocks + dual Split targets + golden center
      for (let r = 0; r < rows; r++) {
        const isMovingRow = r === 1 || r === 3;
        const moveAmp = isMovingRow ? 0.42 : 0;
        const moveSpd = isMovingRow ? 1.55 : 0;
        const movePhase = r === 1 ? 0 : Math.PI;

        for (let c = 0; c < cols; c++) {
          let kind: BlockKind = 'normal';
          if (r === 2 && (c === 1 || c === 3)) kind = 'split';
          else if ((r === 1 || r === 2) && (c === 0 || c === cols - 1)) kind = 'armored';
          else if (c === 2 && (r === 0 || r === rows - 1)) kind = 'golden';

          const block = this.createBlock(
            startX + c * spacingX,
            startY + r * spacingY,
            -23.2,
            0.84,
            0.52,
            0.5,
            kind,
            rowColors[(r + 1) % rowColors.length],
            moveAmp,
            moveSpd,
            movePhase
          );
          this.blocks.push(block);
        }
      }
    } else {
      // ROUND 3: 3D Fortress Wall — Back golden/multi-split vault + Front armored vanguard!
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          let kind: BlockKind = 'normal';
          if ((r === 2 && (c === 1 || c === 3)) || (r === 1 && c === 2)) {
            kind = 'split';
          } else if (r === rows - 1 && (c === 0 || c === 2 || c === cols - 1)) {
            kind = 'golden';
          } else if (r === 0 && (c === 0 || c === cols - 1)) {
            kind = 'armored';
          }

          const block = this.createBlock(
            startX + c * spacingX,
            startY + r * spacingY,
            -23.6,
            0.84,
            0.52,
            0.48,
            kind,
            rowColors[(r + 2) % rowColors.length]
          );
          this.blocks.push(block);
        }
      }

      // Front 3D vanguard blocks at z = -21.2
      const vanguardXs = [-1.45, 0, 1.45];
      vanguardXs.forEach((vx, idx) => {
        const block = this.createBlock(
          vx,
          1.35 + (idx === 1 ? 0.35 : 0),
          -21.2,
          0.86,
          0.56,
          0.52,
          'armored',
          '#94a3b8',
          0.32,
          1.35,
          idx * 1.4
        );
        this.blocks.push(block);
      });
    }

    this.roundTotalBlocks = Math.max(1, this.blocks.length);
    const roundTitle =
      this.difficulty === 'endless'
        ? `RUNDE ${this.roundNumber} • ${this.endlessLives} LEBEN`
        : `RUNDE ${this.roundNumber}/${TOTAL_ROUNDS}`;
    this.setStatusLabel(roundTitle, 3.0);
    this.serveDelayTimer = 0.65;
  }

  // -------------------------------------------------------------------------
  // Energy Balls, Trails, Floor Shadow & Approaching Depth Ring
  // -------------------------------------------------------------------------

  private getCurrentBallSpeed(): number {
    const roundBoost = (this.roundNumber - 1) * 1.15;
    const comboBoost = Math.min(2.6, this.combo * 0.18);
    return Math.min(
      this.tuning.ballMaxSpeed,
      this.tuning.ballBaseSpeed + roundBoost + comboBoost
    );
  }

  private spawnBall(
    origin: THREE.Vector3,
    velocity: THREE.Vector3,
    colorHex = '#38bdf8',
    powerCharged = false
  ): EnergyBall | null {
    if (this.balls.length >= MAX_ACTIVE_BALLS) return null;

    const group = new THREE.Group();
    group.position.copy(origin);

    const coreMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: colorHex,
      emissiveIntensity: 1.8,
      roughness: 0.12,
      metalness: 0.1,
    });
    const coreMesh = new THREE.Mesh(this.ballCoreGeo, coreMat);
    group.add(coreMesh);

    const auraMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const auraMesh = new THREE.Mesh(this.ballAuraGeo, auraMat);
    group.add(auraMesh);
    this.scene.add(group);

    // Preallocated trail spheres
    const trailMeshes: THREE.Mesh[] = [];
    const trailMats: THREE.MeshBasicMaterial[] = [];
    const trailHistory: THREE.Vector3[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const frac = 1 - (i + 1) / (TRAIL_POINTS + 1);
      const tMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: frac * 0.48,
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

    // Crisp floor shadow disc directly beneath the ball
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#020617',
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(this.shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(origin.x, 0.025, origin.z);
    this.scene.add(shadowMesh);

    // Approaching Depth Ring on the player strike plane (z = -0.06)
    const depthRingGroup = new THREE.Group();
    const depthOuterMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const depthInnerMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const depthOuterRing = new THREE.Mesh(this.depthRingGeo, depthOuterMat);
    const depthInnerDot = new THREE.Mesh(this.depthDotGeo, depthInnerMat);
    depthRingGroup.add(depthOuterRing, depthInnerDot);
    depthRingGroup.position.set(origin.x, origin.y, PLAYER_Z - 0.06);
    this.scene.add(depthRingGroup);

    const ball: EnergyBall = {
      group,
      coreMesh,
      coreMat,
      auraMesh,
      auraMat,
      trailMeshes,
      trailMats,
      trailHistory,
      shadowMesh,
      shadowMat,
      depthRingGroup,
      depthOuterRing,
      depthOuterMat,
      depthInnerDot,
      depthInnerMat,
      pos: origin.clone(),
      vel: velocity.clone(),
      speed: velocity.length(),
      deflectCooldown: 0,
      powerCharged,
      active: true,
    };

    this.balls.push(ball);
    return ball;
  }

  private removeBall(ball: EnergyBall): void {
    this.scene.remove(ball.group);
    ball.coreMat.dispose();
    ball.auraMat.dispose();
    for (let i = 0; i < ball.trailMeshes.length; i++) {
      this.scene.remove(ball.trailMeshes[i]);
      ball.trailMats[i].dispose();
    }
    this.scene.remove(ball.shadowMesh);
    ball.shadowMat.dispose();
    this.scene.remove(ball.depthRingGroup);
    ball.depthOuterMat.dispose();
    ball.depthInnerMat.dispose();
    ball.active = false;
  }

  private clearAllBalls(): void {
    for (const b of this.balls) {
      this.removeBall(b);
    }
    this.balls = [];
  }

  private serveFreshBall(): void {
    const speed = this.getCurrentBallSpeed();
    const startX = (Math.random() - 0.5) * 2.0;
    const startY = 1.55 + (Math.random() - 0.5) * 0.7;
    const startZ = -19.5;

    // Aim cleanly toward the player's reachable strike window
    const targetX = this.avatarX * 0.45 + (Math.random() - 0.5) * 1.65;
    const targetY = 1.05 + Math.random() * 1.15;
    const travelTime = Math.abs(PLAYER_Z - startZ) / speed;

    const vx = (targetX - startX) / travelTime;
    const vy = (targetY - startY + 0.5 * 1.2 * travelTime * travelTime) / travelTime;
    const vel = new THREE.Vector3(vx, vy, speed);
    vel.normalize().multiplyScalar(speed);

    this.spawnBall(new THREE.Vector3(startX, startY, startZ), vel, '#38bdf8', false);
    this.spawnSparks(new THREE.Vector3(startX, startY, startZ), '#38bdf8', 10, true);
  }

  private triggerMultiBallSplit(sourceBall: EnergyBall, impactPos: THREE.Vector3): void {
    const baseSpeed = Math.max(this.getCurrentBallSpeed(), sourceBall.speed);
    const colors = ['#f472b6', '#facc15', '#34d399'];
    const extraCount = Math.min(2, MAX_ACTIVE_BALLS - this.balls.length);

    for (let i = 0; i < extraCount; i++) {
      const side = i === 0 ? -1 : 1;
      const vx = side * (2.6 + Math.random() * 1.2);
      const vy = 1.4 + Math.random() * 1.4;
      const vz = baseSpeed * (0.94 + i * 0.06);
      const vel = new THREE.Vector3(vx, vy, vz).normalize().multiplyScalar(baseSpeed);
      this.spawnBall(
        new THREE.Vector3(impactPos.x + side * 0.28, impactPos.y, impactPos.z + 0.45),
        vel,
        colors[i % colors.length],
        true
      );
    }

    soundEngine.playMultiball();
    this.spawnSparks(impactPos, '#f472b6', 24, true);
    this.spawnSparks(impactPos, '#facc15', 16, false);
    this.setStatusLabel('MULTI-BALL!', 2.6);
    this.addCallout('MULTI-BALL!', '#f472b6');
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
  // Particles & Callouts
  // -------------------------------------------------------------------------

  private spawnSparks(
    origin: THREE.Vector3,
    color: string,
    count = 14,
    includeRing = false
  ): void {
    const mat = this.getSparkMat(color);
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(origin);
      const scale = 0.6 + Math.random() * 0.9;
      mesh.scale.setScalar(scale);
      this.scene.add(mesh);

      const theta = Math.random() * Math.PI * 2;
      const speed = 2.4 + Math.random() * 5.2;
      this.particles.push({
        mesh,
        vx: Math.cos(theta) * speed,
        vy: Math.sin(theta) * speed + 1.5,
        vz: (Math.random() - 0.5) * 4.5,
        rotSpeed: (Math.random() - 0.5) * 10,
        life: 0.42 + Math.random() * 0.28,
        maxLife: 0.65,
      });
    }

    if (includeRing) {
      const ring = new THREE.Mesh(this.shockRingGeo, mat);
      ring.position.copy(origin);
      this.scene.add(ring);
      this.particles.push({
        mesh: ring,
        vx: 0,
        vy: 0,
        vz: 0,
        rotSpeed: 0,
        life: 0.34,
        maxLife: 0.34,
        isRing: true,
      });
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      const frac = p.life / p.maxLife;
      if (p.isRing) {
        const s = 1 + (1 - frac) * 3.8;
        p.mesh.scale.setScalar(s);
      } else {
        p.vy -= 9.5 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.mesh.rotation.x += p.rotSpeed * dt;
        p.mesh.rotation.y += p.rotSpeed * dt;
        p.mesh.scale.setScalar(Math.max(0.05, frac));
      }
    }
  }

  private addCallout(text: string, color: string): void {
    this.callouts.push({ id: this.calloutId++, text, color, ttl: 1.15 });
    if (this.callouts.length > 3) {
      this.callouts.shift();
    }
  }

  private setStatusLabel(label: string, duration = 2.0): void {
    this.statusLabel = label;
    this.statusLabelTimer = duration;
  }

  // -------------------------------------------------------------------------
  // Player Pose & 5-Point Strike Updating
  // -------------------------------------------------------------------------

  private mapBodyPointToArena(
    bp: BodyPoint | undefined,
    fallbackX: number,
    fallbackY: number,
    out: THREE.Vector3
  ): void {
    if (bp && bp.visible) {
      const x = THREE.MathUtils.clamp(bp.x * 2.25, -ARENA_HALF_W + 0.22, ARENA_HALF_W - 0.22);
      const y = THREE.MathUtils.clamp(0.18 + bp.y * 2.75, 0.18, ARENA_HEIGHT - 0.25);
      out.set(x, y, PLAYER_Z);
    } else {
      out.set(fallbackX, fallbackY, PLAYER_Z);
    }
  }

  private updatePlayerAndStrikePoints(dt: number): void {
    const pose = poseEngine.getPlayerPose(this.playerIndex);

    // Demo Mode keyboard reach & swing assist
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
        2.75
      );
    }

    // Horizontal avatar movement
    const targetX =
      pose.demoMode || !pose.detected
        ? THREE.MathUtils.clamp(
            this.avatarX + demoMoveX * dt * 4.4 + (demoMoveX === 0 ? (pose.leanX * 1.95 - this.avatarX) * dt * 5 : 0),
            -1.95,
            1.95
          )
        : THREE.MathUtils.clamp(pose.leanX * 2.05, -1.95, 1.95);

    const xLerp = Math.min(1, dt * 14);
    this.avatarX += (targetX - this.avatarX) * xLerp;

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

    // Update Hero AvatarRig
    this.avatar.setTilt(-pose.leanX * 0.14, this.demoSwingTimer > 0 ? -0.12 : 0);
    this.avatar.updateFromPose(pose, this.avatarX, this.avatarJumpY, dt);
    this.avatar.group.position.z = PLAYER_Z;

    const baseFootY = 0.24 + this.avatarJumpY;
    const duckOffset = pose.stance === 'ducking' ? -0.45 : 0;
    this.torsoCenter.set(this.avatarX, 1.15 + this.avatarJumpY + duckOffset * 0.5, PLAYER_Z);

    // Compute world positions for all 5 BodyPoints
    const useLivePoints = pose.detected && !pose.demoMode;
    const swingReach = this.demoSwingTimer > 0 ? 0.34 : 0;

    // Optional slight smart-height assist for Demo Mode swing so Space/Enter feels crisp
    let nearestBallY = this.demoReachY;
    if (!useLivePoints && this.demoSwingTimer > 0 && this.balls.length > 0) {
      let bestZ = -999;
      for (const b of this.balls) {
        if (b.vel.z > 0 && b.pos.z > bestZ) {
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
            this.mapBodyPointToArena(
              pose.leftFoot,
              this.avatarX - 0.3,
              baseFootY,
              sp.pos
            );
            break;
          case 'rightFoot':
            this.mapBodyPointToArena(
              pose.rightFoot,
              this.avatarX + 0.3,
              baseFootY,
              sp.pos
            );
            break;
        }
      } else {
        // Demo Mode: responsive 5-point silhouette driven by avatarX, demoReachY, and Space/Enter swing
        const handY =
          this.demoSwingTimer > 0
            ? THREE.MathUtils.lerp(this.demoReachY, nearestBallY, 0.55)
            : this.demoReachY;
        const spread = pose.armsSpread || this.demoSwingTimer > 0 ? 0.92 : 0.68;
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

      // Compute smoothed limb speed for active power swings
      const rawSpeed = sp.pos.distanceTo(sp.prevPos) / Math.max(0.001, dt);
      sp.speed += (rawSpeed - sp.speed) * Math.min(1, dt * 16);

      // Update glowing hit-aura ring visuals
      if (sp.flash > 0) {
        sp.flash = Math.max(0, sp.flash - dt * 3.4);
      }
      sp.auraGroup.position.set(sp.pos.x, sp.pos.y, PLAYER_Z - 0.14);
      const pulse = 1 + Math.sin(this.animTime * 4.5 + sp.pos.x) * 0.05;
      const swingBoost = this.demoSwingTimer > 0 && (sp.key === 'leftHand' || sp.key === 'rightHand') ? 0.22 : 0;
      const scale = pulse + sp.flash * 0.68 + swingBoost;
      sp.auraGroup.scale.setScalar(scale);

      sp.ringMat.opacity = 0.28 + sp.flash * 0.72 + swingBoost * 0.4;
      sp.discMat.opacity = 0.07 + sp.flash * 0.42;
      if (sp.flash > 0.25) {
        sp.ringMat.color.set('#ffffff');
      } else {
        sp.ringMat.color.copy(sp.baseColor);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Ball Physics, 5-Point Deflection, Block Collisions & Round Progression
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
    swingPower: number,
    struckLimb: StrikePoint | null
  ): void {
    const power = THREE.MathUtils.clamp(swingPower, 0.15, 1.0);
    const isPowerHit = power >= 0.68;

    // Directional aim from impact offset + subtle smart assist toward nearest remaining target
    const offsetX = ball.pos.x - hitPoint.x;
    const offsetY = ball.pos.y - hitPoint.y;

    let aimVx = offsetX * 5.2 + (ball.pos.x - this.avatarX) * 1.15;
    let aimVy = offsetY * 4.4 + 1.35;

    const nearest = this.findNearestBlock(ball.pos.x, ball.pos.y);
    if (nearest) {
      const targetSpeed = this.getCurrentBallSpeed() * (1 + power * 0.26);
      const travelT = Math.max(0.45, Math.abs(nearest.z - ball.pos.z) / targetSpeed);
      const idealVx = (nearest.x - ball.pos.x) / travelT;
      const idealVy = (nearest.y - ball.pos.y + 0.5 * 1.2 * travelT * travelT) / travelT;
      aimVx = THREE.MathUtils.lerp(aimVx, idealVx, 0.38);
      aimVy = THREE.MathUtils.lerp(aimVy, idealVy, 0.34);
    }

    const launchSpeed = Math.min(
      this.tuning.ballMaxSpeed * 1.18,
      this.getCurrentBallSpeed() * (1.02 + power * 0.26)
    );

    ball.vel.set(
      THREE.MathUtils.clamp(aimVx, -8.5, 8.5),
      THREE.MathUtils.clamp(aimVy, -2.5, 7.2),
      -launchSpeed
    );
    ball.vel.normalize().multiplyScalar(launchSpeed);
    ball.speed = launchSpeed;
    ball.pos.z = Math.min(ball.pos.z, PLAYER_Z - 0.18);
    ball.deflectCooldown = 0.26;
    ball.powerCharged = isPowerHit;

    // Visual & audio punch
    const hitColor = isPowerHit ? '#facc15' : '#38bdf8';
    ball.coreMat.emissive.set(hitColor);
    ball.auraMat.color.set(hitColor);
    for (const tm of ball.trailMats) {
      tm.color.set(hitColor);
    }

    if (struckLimb) {
      struckLimb.flash = 1.0;
    }

    soundEngine.playBallHit(power);
    this.spawnSparks(ball.pos, hitColor, isPowerHit ? 18 : 11, true);

    this.totalDeflections++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    const deflectPts = Math.round((isPowerHit ? 45 : 25) * (1 + Math.min(2, this.combo * 0.1)));
    this.score += deflectPts;

    if (isPowerHit) {
      this.cameraShake = Math.max(this.cameraShake, 0.14);
      this.setStatusLabel('POWER-SCHLAG!', 1.2);
      this.addCallout(`POWER! +${deflectPts}`, '#facc15');
    } else if (this.combo > 0 && this.combo % 5 === 0) {
      this.addCallout(`${this.combo}x COMBO!`, '#38bdf8');
    }
  }

  private handleBlockHit(ball: EnergyBall, block: TargetBlock): void {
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

    // Guide return ball gently into the player's playable zone
    const returnSpeed = this.getCurrentBallSpeed();
    if (ball.vel.z > 0) {
      const travelT = Math.max(0.5, Math.abs(PLAYER_Z - ball.pos.z) / returnSpeed);
      const targetX = THREE.MathUtils.clamp(
        this.avatarX * 0.35 + (Math.random() - 0.5) * 2.4,
        -2.0,
        2.0
      );
      const targetY = 0.95 + Math.random() * 1.4;
      const guidedVx = (targetX - ball.pos.x) / travelT;
      const guidedVy = (targetY - ball.pos.y + 0.5 * 1.2 * travelT * travelT) / travelT;
      ball.vel.x = THREE.MathUtils.lerp(ball.vel.x, guidedVx, 0.55);
      ball.vel.y = THREE.MathUtils.lerp(ball.vel.y, guidedVy, 0.55);
      ball.vel.z = Math.max(returnSpeed * 0.8, ball.vel.z);
      ball.vel.normalize().multiplyScalar(returnSpeed);
    }

    if (block.hp > 0) {
      // Armored block cracked!
      block.bodyMat.color.set('#fb923c');
      block.bodyMat.emissive.set('#f97316');
      block.bodyMat.emissiveIntensity = 0.7;
      this.score += 50;
      soundEngine.playBlockBreak(Math.max(1, this.combo));
      this.spawnSparks(ball.pos, '#fb923c', 10, false);
      return;
    }

    // Block destroyed!
    block.destroyed = true;
    this.scene.remove(block.group);
    block.bodyMat.dispose();
    block.trimMat.dispose();

    this.roundDestroyedBlocks++;
    this.totalBlocksDestroyed++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);

    const comboMul = 1 + Math.min(2.0, this.combo * 0.08);
    const pts = Math.round(block.points * comboMul);
    this.score += pts;

    soundEngine.playBlockBreak(this.combo);
    const sparkColor =
      block.kind === 'golden'
        ? '#facc15'
        : block.kind === 'split'
          ? '#e879f9'
          : block.kind === 'armored'
            ? '#38bdf8'
            : '#fb923c';
    this.spawnSparks(new THREE.Vector3(block.x, block.y, block.z), sparkColor, 16, block.kind !== 'normal');

    if (block.kind === 'golden') {
      soundEngine.playCoin(this.combo);
      this.addCallout(`GOLD! +${pts}`, '#facc15');
    } else if (block.kind === 'split') {
      this.triggerMultiBallSplit(ball, new THREE.Vector3(block.x, block.y, block.z));
    }

    // Check if ALL targets in this round are destroyed!
    if (this.roundDestroyedBlocks >= this.roundTotalBlocks) {
      this.completeCurrentRound(true);
    }
  }

  private completeCurrentRound(clearedAll: boolean): void {
    if (this.roundTransitionTimer > 0 || this.finished) return;

    const remainingSec = Math.max(0, Math.ceil(this.roundTimeRemaining));
    const timeBonus = clearedAll ? remainingSec * 15 : 0;

    if (clearedAll) {
      this.score += timeBonus;
      this.avatar.triggerCelebrate();
      soundEngine.playVictory();
      const label =
        timeBonus > 0
          ? `RUNDE ${this.roundNumber} KLAR! +${timeBonus} BONUS`
          : `RUNDE ${this.roundNumber} KLAR!`;
      this.setStatusLabel(label, 2.4);
      this.addCallout(
        timeBonus > 0 ? `ZEITBONUS +${timeBonus}` : 'RUNDE KLAR!',
        '#34d399'
      );

      if (this.ownsAudio) {
        highlightEngine.captureMoment(
          `Runde ${this.roundNumber} abgeräumt!`,
          'RUNDE KLAR',
          this.score,
          4500,
          'rallyball'
        );
      }
    } else {
      this.setStatusLabel(`ZEIT ABGELAUFEN — RUNDE ${this.roundNumber}`, 2.0);
    }

    this.clearAllBalls();

    if (this.difficulty !== 'endless' && this.roundNumber >= TOTAL_ROUNDS) {
      this.finishRun();
      return;
    }

    this.roundTransitionTimer = 2.1;
  }

  private handleMissedBall(ball: EnergyBall): void {
    this.removeBall(ball);
    this.combo = 0;
    this.missedBalls++;

    // Red screen damage flash — ZERO center hit text!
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

  private updateBlocks(dt: number): void {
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
        b.bodyMat.emissiveIntensity = 0.45 + b.hitFlash * 1.4;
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

      if (ball.deflectCooldown > 0) {
        ball.deflectCooldown = Math.max(0, ball.deflectCooldown - dt);
      }

      let removed = false;

      for (let step = 0; step < substeps; step++) {
        // Gentle arcade gravity so trajectories feel natural and lively
        ball.vel.y -= 1.2 * subDt;

        ball.pos.x += ball.vel.x * subDt;
        ball.pos.y += ball.vel.y * subDt;
        ball.pos.z += ball.vel.z * subDt;

        // Left / Right wall bounces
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

        // Far back wall bounce
        if (ball.pos.z < CORRIDOR_BACK_Z + BALL_RADIUS) {
          ball.pos.z = CORRIDOR_BACK_Z + BALL_RADIUS;
          const speed = this.getCurrentBallSpeed();
          const travelT = Math.max(0.55, Math.abs(PLAYER_Z - ball.pos.z) / speed);
          const aimX = THREE.MathUtils.clamp(
            this.avatarX * 0.3 + (Math.random() - 0.5) * 2.3,
            -1.95,
            1.95
          );
          const aimY = 0.9 + Math.random() * 1.45;
          ball.vel.set(
            (aimX - ball.pos.x) / travelT,
            (aimY - ball.pos.y + 0.5 * 1.2 * travelT * travelT) / travelT,
            speed
          );
          ball.vel.normalize().multiplyScalar(speed);
          this.spawnSparks(ball.pos, '#38bdf8', 8, false);
          soundEngine.playDodge();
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

        if (this.roundTransitionTimer > 0 || this.finished) {
          removed = true;
          break;
        }

        // 5-Point Body & Torso Deflection Check at Player Plane (z in [-0.9, +0.55])
        if (
          ball.vel.z > 0 &&
          ball.deflectCooldown <= 0 &&
          ball.pos.z >= PLAYER_Z - 0.9 &&
          ball.pos.z <= PLAYER_Z + 0.58
        ) {
          let bestLimb: StrikePoint | null = null;
          let bestDist = Infinity;

          for (const sp of this.strikePoints) {
            const dx = ball.pos.x - sp.pos.x;
            const dy = ball.pos.y - sp.pos.y;
            const d2d = Math.hypot(dx, dy);
            const effectiveRadius = sp.radius + BALL_RADIUS;
            if (d2d <= effectiveRadius && d2d < bestDist) {
              bestDist = d2d;
              bestLimb = sp;
            }
          }

          if (bestLimb) {
            const swingPower = Math.max(
              THREE.MathUtils.clamp(bestLimb.speed / 5.5, 0.25, 1.0),
              this.demoSwingTimer > 0 ? 0.88 : 0
            );
            this.handleBallDeflection(ball, bestLimb.pos, swingPower, bestLimb);
          } else {
            // Generous torso deflection fallback so chest hits feel fair and intuitive
            const tdx = ball.pos.x - this.torsoCenter.x;
            const tdy = (ball.pos.y - this.torsoCenter.y) * 0.72;
            const torsoRadius = 0.54 * this.tuning.hitRadiusScale + BALL_RADIUS;
            if (Math.hypot(tdx, tdy) <= torsoRadius) {
              const power = this.demoSwingTimer > 0 ? 0.8 : 0.35;
              this.handleBallDeflection(ball, this.torsoCenter, power, null);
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

      // Update ball mesh, trail, floor shadow, and approaching depth ring
      ball.group.position.copy(ball.pos);
      ball.coreMesh.rotation.x += dt * 7;
      ball.coreMesh.rotation.y += dt * 5;
      const auraPulse = 1 + Math.sin(this.animTime * 14) * 0.08;
      ball.auraMesh.scale.setScalar(auraPulse);

      // Update trail ring buffer
      for (let t = TRAIL_POINTS - 1; t > 0; t--) {
        ball.trailHistory[t].lerp(ball.trailHistory[t - 1], Math.min(1, dt * 36));
      }
      ball.trailHistory[0].copy(ball.pos);
      for (let t = 0; t < TRAIL_POINTS; t++) {
        ball.trailMeshes[t].position.copy(ball.trailHistory[t]);
      }

      // Crisp floor shadow
      ball.shadowMesh.position.set(ball.pos.x, 0.025, ball.pos.z);
      const heightFactor = THREE.MathUtils.clamp(1 - ball.pos.y / ARENA_HEIGHT, 0.25, 1);
      ball.shadowMesh.scale.setScalar(0.55 + heightFactor * 0.75);
      ball.shadowMat.opacity = 0.18 + heightFactor * 0.42;

      // Approaching Depth Ring on player strike plane (makes arrival timing effortless!)
      if (ball.vel.z > 0 && ball.pos.z < PLAYER_Z + 0.15) {
        const distToPlayer = Math.max(0, PLAYER_Z - ball.pos.z);
        const timeToArrive = distToPlayer / Math.max(1, ball.vel.z);

        // Project exact arrival (x, y) on player plane (clamped inside arena)
        const projX = THREE.MathUtils.clamp(
          ball.pos.x + ball.vel.x * timeToArrive,
          -ARENA_HALF_W + 0.2,
          ARENA_HALF_W - 0.2
        );
        const projY = THREE.MathUtils.clamp(
          ball.pos.y + ball.vel.y * timeToArrive - 0.5 * 1.2 * timeToArrive * timeToArrive,
          0.22,
          ARENA_HEIGHT - 0.25
        );

        const closeness = THREE.MathUtils.clamp(1 - distToPlayer / 20, 0, 1);
        ball.depthRingGroup.visible = true;
        ball.depthRingGroup.position.set(projX, projY, PLAYER_Z - 0.06);
        // Outer ring shrinks tightly onto the target dot as the ball arrives!
        const ringScale = THREE.MathUtils.lerp(2.7, 0.85, closeness);
        ball.depthOuterRing.scale.setScalar(ringScale);
        ball.depthOuterMat.opacity = 0.22 + closeness * 0.72;
        ball.depthInnerMat.opacity = 0.25 + closeness * 0.65;

        // Color shift: cyan (far) -> amber (mid) -> hot lime (STRIKE NOW!)
        if (closeness > 0.78) {
          ball.depthOuterMat.color.set('#a3e635');
        } else if (closeness > 0.45) {
          ball.depthOuterMat.color.set('#fbbf24');
        } else {
          ball.depthOuterMat.color.set('#38bdf8');
        }
      } else {
        ball.depthRingGroup.visible = false;
      }
    }

    // Relaunch a clean serve ball if no active balls remain during active play
    if (
      this.balls.length === 0 &&
      this.roundTransitionTimer <= 0 &&
      !this.finished &&
      this.countdownTimer <= 0
    ) {
      if (this.serveDelayTimer <= 0) {
        this.serveDelayTimer = 0.85;
      }
    }
  }

  private updateArenaVisuals(dt: number): void {
    // Decay reactive bumper flashes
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
      const intensity = 0.85 + b.flash * 2.2;
      for (const m of b.mats) {
        m.emissiveIntensity = intensity;
        if (b.flash > 0.4) {
          m.emissive.set('#ffffff');
        } else {
          m.emissive.copy(b.baseColor);
        }
      }
    }

    // Subtle animated energy wave along corridor arches & back pylons
    for (let i = 0; i < this.archLedMats.length; i++) {
      const wave = 0.85 + Math.sin(this.animTime * 3.2 - i * 0.75) * 0.35;
      this.archLedMats[i].emissiveIntensity =
        wave + (this.balls.length > 1 ? 0.45 : 0);
    }

    const pylonPulse = 1.0 + Math.sin(this.animTime * 5) * 0.35;
    for (const pm of this.backPylonMats) {
      pm.emissiveIntensity = pylonPulse + (this.balls.length > 1 ? 0.5 : 0);
    }

    // Smooth subtle camera follow & impact shake
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 1.4);
    }
    const shakeX = (Math.random() - 0.5) * this.cameraShake * 0.36;
    const shakeY = (Math.random() - 0.5) * this.cameraShake * 0.28;
    this.tmpVecA.set(this.avatarX * 0.26 + shakeX, 1.98 + this.avatarJumpY * 0.14 + shakeY, 4.75);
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

    // FPS measurement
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

    this.animTime += dt;

    // Decay red screen hit flash
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 2.4);
    }

    // Decay status label timer
    if (this.statusLabelTimer > 0) {
      this.statusLabelTimer = Math.max(0, this.statusLabelTimer - dt);
      if (this.statusLabelTimer === 0 && !this.finished) {
        if (this.balls.length > 1) {
          this.statusLabel = `MULTI-BALL x${this.balls.length}!`;
        } else {
          this.statusLabel =
            this.difficulty === 'endless'
              ? `RUNDE ${this.roundNumber} • ${this.endlessLives} LEBEN`
              : `RUNDE ${this.roundNumber}/${TOTAL_ROUNDS}`;
        }
      }
    }

    // Decay callouts
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      this.callouts[i].ttl -= dt;
      if (this.callouts[i].ttl <= 0) {
        this.callouts.splice(i, 1);
      }
    }

    // Always update player pose & arena visuals even during countdown
    this.updatePlayerAndStrikePoints(dt);
    this.updateBlocks(dt);
    this.updateParticles(dt);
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
          // Serve delay timer
          if (this.serveDelayTimer > 0) {
            this.serveDelayTimer -= dt;
            if (this.serveDelayTimer <= 0 && this.balls.length === 0) {
              this.serveFreshBall();
            }
          }
          this.updateBalls(dt);
        }
      }
    }

    // Boost edge glow when Multi-Ball is active
    this.pipeline?.setBoostEffect(this.balls.length > 1 ? 0.65 : 0);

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
      if (b.active && b.speed > maxBallSpeed) {
        maxBallSpeed = b.speed;
      }
    }

    const roundFraction = this.roundDestroyedBlocks / Math.max(1, this.roundTotalBlocks);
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

    if (this.ownsAudio) {
      soundEngine.stopMusic();
    }

    this.clearAllBalls();
    this.clearBlocks();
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
