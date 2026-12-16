import * as THREE from 'three';
import {
  saveHighscore,
  type BodyPoint,
  type HudSnapshot,
  type PlayableDisciplineId,
  type PlayerSlot,
  type PoseState,
  type RunResult,
  type TrackDifficulty,
} from '../types/game';
import {
  computeMedalFromThresholds,
  type MiniGameScene,
  type MiniGameSceneOptions,
} from './MiniGameScene';
import { AvatarRig } from './AvatarRig';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import { highlightEngine } from '../photos/HighlightEngine';

type AttackerKind = 'fish' | 'crab' | 'shark' | 'swordfish';
type GlassWall = 'front' | 'left' | 'right';
type LimbKey = 'head' | 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';

interface LeakSlot {
  id: number;
  wall: GlassWall;
  /** 3D position flush on the inner glass surface */
  pos: THREE.Vector3;
  /** Inward normal pointing into the observation cube */
  normal: THREE.Vector3;
  /** Normalized body-space coordinates (-1..1 X, 0..1 Y) */
  bx: number;
  by: number;
  /** Preferred creature types for this height/wall */
  allowCrab: boolean;
}

interface LeakInstance {
  id: number;
  slot: LeakSlot;
  attackerKind: AttackerKind;
  isBoss: boolean;
  group: THREE.Group;
  crackMesh: THREE.Mesh;
  outerRing: THREE.Mesh;
  outerRingMat: THREE.MeshBasicMaterial;
  progressRing: THREE.Mesh;
  progressRingMat: THREE.MeshBasicMaterial;
  plugGlowMesh: THREE.Mesh;
  plugGlowMat: THREE.MeshBasicMaterial;
  plugProgress: number; // 0..1
  isCovered: boolean;
  coveredBy: LimbKey | null;
  age: number;
  sprayTimer: number;
  resolved: boolean;
}

interface SeaAttacker {
  id: number;
  kind: AttackerKind;
  isBoss: boolean;
  group: THREE.Group;
  tailPivot: THREE.Object3D;
  clawLeft?: THREE.Object3D;
  clawRight?: THREE.Object3D;
  state: 'approaching' | 'ramming' | 'lingering' | 'retreating';
  targetSlot: LeakSlot;
  startPos: THREE.Vector3;
  impactPos: THREE.Vector3;
  retreatPos: THREE.Vector3;
  t: number;
  duration: number;
  swimPhase: number;
  leakId: number | null;
}

interface WaterParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  gravity: number;
  isSpark: boolean;
}

interface AmbientBubble {
  x: number;
  y: number;
  z: number;
  speed: number;
  wobblePhase: number;
  scale: number;
}

interface KelpStrand {
  mesh: THREE.Mesh;
  baseRotZ: number;
  phase: number;
  speed: number;
}

interface LeaksDifficultyConfig {
  waveDurations: [number, number, number];
  waveTotalLeaks: [number, number, number];
  waveMaxSimultaneous: [number, number, number];
  spawnIntervalSec: [number, number, number];
  waterRisePerLeak: number;
  plugDurationSec: number;
  snapRadius: number;
  medalThresholds: [number, number, number, number];
}

const LEAKS_TUNING: Record<TrackDifficulty, LeaksDifficultyConfig> = {
  basic: {
    waveDurations: [26, 30, 34],
    waveTotalLeaks: [6, 9, 12],
    waveMaxSimultaneous: [2, 3, 4],
    spawnIntervalSec: [3.2, 2.5, 2.0],
    waterRisePerLeak: 0.022,
    plugDurationSec: 0.52,
    snapRadius: 0.36,
    medalThresholds: [1100, 2200, 3400, 4800],
  },
  intermediate: {
    waveDurations: [26, 30, 35],
    waveTotalLeaks: [7, 11, 14],
    waveMaxSimultaneous: [2, 4, 5],
    spawnIntervalSec: [2.7, 2.1, 1.65],
    waterRisePerLeak: 0.028,
    plugDurationSec: 0.55,
    snapRadius: 0.34,
    medalThresholds: [1500, 2900, 4400, 6200],
  },
  advanced: {
    waveDurations: [25, 29, 34],
    waveTotalLeaks: [8, 12, 16],
    waveMaxSimultaneous: [2, 4, 5],
    spawnIntervalSec: [2.3, 1.75, 1.35],
    waterRisePerLeak: 0.034,
    plugDurationSec: 0.58,
    snapRadius: 0.32,
    medalThresholds: [1900, 3600, 5400, 7600],
  },
  endless: {
    waveDurations: [26, 30, 34],
    waveTotalLeaks: [7, 10, 14],
    waveMaxSimultaneous: [2, 4, 5],
    spawnIntervalSec: [2.6, 2.0, 1.55],
    waterRisePerLeak: 0.029,
    plugDurationSec: 0.55,
    snapRadius: 0.34,
    medalThresholds: [1600, 3200, 5200, 7800],
  },
};

// Glass Cube interior dimensions (Jules-Verne Nautilus Observation Chamber)
const CUBE_HALF_W = 1.72;
const CUBE_HEIGHT = 2.75;
const CUBE_FRONT_Z = -1.38;
const CUBE_BACK_Z = 1.38;

const LEAK_SLOTS: LeakSlot[] = [
  // Front upper center (Head / raised hands)
  {
    id: 0,
    wall: 'front',
    pos: new THREE.Vector3(0.0, 2.04, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.0,
    by: 0.85,
    allowCrab: false,
  },
  // Front upper left
  {
    id: 1,
    wall: 'front',
    pos: new THREE.Vector3(-0.92, 1.88, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: -0.52,
    by: 0.78,
    allowCrab: false,
  },
  // Front upper right
  {
    id: 2,
    wall: 'front',
    pos: new THREE.Vector3(0.92, 1.88, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.52,
    by: 0.78,
    allowCrab: false,
  },
  // Front mid left
  {
    id: 3,
    wall: 'front',
    pos: new THREE.Vector3(-1.08, 1.34, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: -0.62,
    by: 0.54,
    allowCrab: true,
  },
  // Front mid right
  {
    id: 4,
    wall: 'front',
    pos: new THREE.Vector3(1.08, 1.34, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.62,
    by: 0.54,
    allowCrab: true,
  },
  // Front lower left (foot / duck hand)
  {
    id: 5,
    wall: 'front',
    pos: new THREE.Vector3(-0.78, 0.62, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: -0.44,
    by: 0.22,
    allowCrab: true,
  },
  // Front lower right (foot / duck hand)
  {
    id: 6,
    wall: 'front',
    pos: new THREE.Vector3(0.78, 0.62, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.44,
    by: 0.22,
    allowCrab: true,
  },
  // Left glass wall mid
  {
    id: 7,
    wall: 'left',
    pos: new THREE.Vector3(-CUBE_HALF_W + 0.02, 1.44, -0.58),
    normal: new THREE.Vector3(1, 0, 0),
    bx: -0.84,
    by: 0.58,
    allowCrab: true,
  },
  // Right glass wall mid
  {
    id: 8,
    wall: 'right',
    pos: new THREE.Vector3(CUBE_HALF_W - 0.02, 1.44, -0.58),
    normal: new THREE.Vector3(-1, 0, 0),
    bx: 0.84,
    by: 0.58,
    allowCrab: true,
  },
  // Front center low
  {
    id: 9,
    wall: 'front',
    pos: new THREE.Vector3(0.0, 0.82, CUBE_FRONT_Z + 0.02),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.0,
    by: 0.30,
    allowCrab: true,
  },
];

function createCausticsTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#063754';
    ctx.fillRect(0, 0, 256, 256);

    // Layered luminous caustic cells
    for (let i = 0; i < 42; i++) {
      const x = ((i * 67) % 256);
      const y = ((i * 113) % 256);
      const r = 18 + (i % 5) * 10;
      const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
      grad.addColorStop(0, 'rgba(125, 249, 255, 0.38)');
      grad.addColorStop(0.55, 'rgba(56, 189, 248, 0.14)');
      grad.addColorStop(1, 'rgba(6, 55, 84, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp bright caustic web lines
    ctx.strokeStyle = 'rgba(186, 248, 255, 0.34)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 16; i++) {
      ctx.beginPath();
      const sy = (i / 16) * 256;
      ctx.moveTo(0, sy);
      for (let x = 0; x <= 256; x += 32) {
        ctx.lineTo(x, sy + Math.sin(x * 0.05 + i) * 14);
      }
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function createFloorGrateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#182430';
    ctx.fillRect(0, 0, 256, 256);

    // Metallic grate bars
    ctx.strokeStyle = '#334659';
    ctx.lineWidth = 6;
    for (let i = 0; i <= 256; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }

    // Diamond grip studs + brass rivets at intersections
    for (let y = 16; y < 256; y += 32) {
      for (let x = 16; x < 256; x += 32) {
        ctx.fillStyle = '#0c1824';
        ctx.fillRect(x - 9, y - 9, 18, 18);
      }
    }
    ctx.fillStyle = '#b8863b';
    for (let y = 0; y <= 256; y += 64) {
      for (let x = 0; x <= 256; x += 64) {
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function createCrackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    const cx = 128;
    const cy = 128;

    // Glowing impact core
    const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, 85);
    core.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    core.addColorStop(0.22, 'rgba(125, 249, 255, 0.85)');
    core.addColorStop(0.55, 'rgba(56, 189, 248, 0.28)');
    core.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, 85, 0, Math.PI * 2);
    ctx.fill();

    // Jagged radial spiderweb fracture lines
    ctx.strokeStyle = 'rgba(232, 252, 255, 0.95)';
    ctx.lineCap = 'round';
    const rays = 11;
    for (let i = 0; i < rays; i++) {
      const baseAngle = (i / rays) * Math.PI * 2 + (i % 2) * 0.14;
      ctx.lineWidth = i % 2 === 0 ? 3.2 : 2.0;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      let r = 0;
      let a = baseAngle;
      for (let seg = 0; seg < 4; seg++) {
        r += 24 + ((i * 13 + seg * 7) % 14);
        a += (seg % 2 === 0 ? 1 : -1) * 0.11;
        ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      ctx.stroke();
    }

    // Concentric fracture rings
    ctx.strokeStyle = 'rgba(186, 248, 255, 0.62)';
    ctx.lineWidth = 1.6;
    for (const rad of [28, 56, 86]) {
      ctx.beginPath();
      for (let k = 0; k <= 16; k++) {
        const ang = (k / 16) * Math.PI * 2;
        const jitter = ((k * 17) % 7) - 3;
        const px = cx + Math.cos(ang) * (rad + jitter);
        const py = cy + Math.sin(ang) * (rad + jitter);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function createGaugeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Tick marks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.strokeStyle = i >= 9 ? '#dc2626' : '#1e293b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(64 + Math.cos(a) * 42, 64 + Math.sin(a) * 42);
      ctx.lineTo(64 + Math.cos(a) * 52, 64 + Math.sin(a) * 52);
      ctx.stroke();
    }
    // Needle
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(96, 38);
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(64, 64, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

/**
 * 1000 Lecks — Jules-Verne Underwater Observation Glass Cube Mini-Game.
 * Plug pressurized leaks with Head, Hands & Feet across 3 escalating waves
 * (Fish, Crabs, and Shark/Swordfish Bosses) before the chamber floods!
 */
export class ThousandLeaksScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = '20000-leaks';

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private avatarAnchor: THREE.Group;
  private avatar: AvatarRig;
  private avatarX = 0;

  private difficulty: TrackDifficulty;
  private config: LeaksDifficultyConfig;
  private playerIndex: PlayerSlot;
  private isSplitscreen: boolean;
  private isAudioOwner: boolean;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // Tracked disposables
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private sharedTextures: THREE.Texture[] = [];

  // Environment references
  private causticsTex!: THREE.CanvasTexture;
  private floorTex!: THREE.CanvasTexture;
  private crackTex!: THREE.CanvasTexture;
  private gaugeTex!: THREE.CanvasTexture;
  private sunbeams: THREE.Mesh[] = [];
  private kelpStrands: KelpStrand[] = [];
  private gaugeGlowMats: THREE.MeshStandardMaterial[] = [];
  private bubbleInstances!: THREE.InstancedMesh;
  private ambientBubbles: AmbientBubble[] = [];
  private readonly dummy = new THREE.Object3D();

  // Rising interior water
  private waterSurface!: THREE.Mesh;
  private waterSurfaceGeo!: THREE.PlaneGeometry;
  private waterVolume!: THREE.Mesh;
  private waterFoamRing!: THREE.Mesh;
  private waterLevel = 0.04; // 0..1

  // Projected 5-point limb markers on glass plane for crisp player feedback
  private limbMarkers = new Map<LimbKey, THREE.Mesh>();

  // Gameplay entities
  private leaks: LeakInstance[] = [];
  private attackers: SeaAttacker[] = [];
  private particles: WaterParticle[] = [];
  private nextEntityId = 1;

  // Shared particle/leak geometries & materials
  private dropGeo!: THREE.SphereGeometry;
  private sparkGeo!: THREE.OctahedronGeometry;
  private dropMat!: THREE.MeshBasicMaterial;
  private sparkMatCyan!: THREE.MeshBasicMaterial;
  private sparkMatGold!: THREE.MeshBasicMaterial;
  private sparkMatLime!: THREE.MeshBasicMaterial;
  private crackGeo!: THREE.PlaneGeometry;

  // Wave & Run State
  private rafId = 0;
  private resizeObserver: ResizeObserver | null = null;
  private disposed = false;
  private paused = false;
  private finished = false;
  private lastTime = 0;
  private elapsed = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private renderFps = 60;

  private countdown = 3;
  private countdownTimer = 3.0;
  private lastCountdownInt = 4;

  private wave = 1; // 1, 2, 3 (or higher in endless)
  private waveTimeRemaining = 26;
  private waveLeaksSpawned = 0;
  private waveLeaksPlugged = 0;
  private waveTargetLeaks = 6;
  private waveTransitionTimer = 0;
  private spawnCooldown = 1.1;

  private score = 0;
  private coins = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private totalPlugged = 0;
  private endlessLives = 3;

  private hitFlash = 0;
  private hitNonce = 0;
  private lensSplashNonce = 0;
  private lensSplashIntensity = 0;
  private cameraShake = 0;
  private hudThrottle = 0;

  private callouts: { id: number; text: string; color: string; ttl: number }[] = [];
  private calloutCounter = 1;

  // Demo-mode intuitive mouse & keyboard helpers
  private demoPointerActive = false;
  private demoPointerBx = 0;
  private demoPointerBy = 0.55;
  private demoMouseDown = false;
  private demoSnapLeakIndex: number | null = null;
  private demoSnapTimer = 0;

  // Bound listeners for clean disposal
  private handleResizeBound: () => void;
  private handlePointerMoveBound: (e: PointerEvent) => void;
  private handlePointerDownBound: (e: PointerEvent) => void;
  private handlePointerUpBound: () => void;
  private handleKeyDownBound: (e: KeyboardEvent) => void;

  constructor(options: MiniGameSceneOptions) {
    this.container = options.container;
    this.difficulty = options.difficulty;
    this.config = LEAKS_TUNING[options.difficulty];
    this.playerIndex = options.playerIndex ?? 0;
    this.isSplitscreen = Boolean(options.isSplitscreen);
    this.isAudioOwner = !this.isSplitscreen || this.playerIndex === 0;
    this.onHudUpdate = options.onHudUpdate;
    this.onFinish = options.onFinish;

    if (this.isAudioOwner) {
      highlightEngine.reset('20000-leaks');
    }

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    const maxDpr = this.isSplitscreen ? 1.25 : 1.75;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Scene & Deep-Sea Atmosphere
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x052c49);
    this.scene.fog = new THREE.FogExp2(0x063556, 0.028);

    // Camera
    const fov = this.isSplitscreen ? 60 : 54;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 90);
    this.camera.position.set(0, 1.56, 3.32);
    this.camera.lookAt(0, 1.18, -0.9);

    // Shared textures & particle assets
    this.initSharedAssets();

    // Lighting
    this.buildLighting();

    // World: Ocean, Sunbeams, Coral Reef, Sunken Shipwreck, Bubbles
    this.buildUnderwaterWorld();

    // Jules-Verne Brass & Glass Observation Cube + Rising Water
    this.buildObservationCube();
    this.buildRisingWater();
    this.buildLimbMarkers();

    // Player Avatar standing inside the observation chamber
    this.avatarAnchor = new THREE.Group();
    this.avatarAnchor.position.set(0, -0.18, 0.16);
    this.avatar = new AvatarRig(options.avatarPreset, {
      mode: 'rail-cart',
      castShadow: false,
    });
    this.avatar.setWindSpeed(0.28);
    if (this.isSplitscreen) {
      this.avatar.setPlayerBadge(this.playerIndex);
    }
    this.avatarAnchor.add(this.avatar.group);
    this.scene.add(this.avatarAnchor);

    // Initialize Wave 1
    this.setupWave(1, false);

    // Events
    this.handleResizeBound = () => this.onResize();
    this.handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
    this.handlePointerUpBound = () => {
      this.demoMouseDown = false;
    };
    this.handleKeyDownBound = (e: KeyboardEvent) => this.onKeyDown(e);

    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMoveBound);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDownBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.onResize());
      this.resizeObserver.observe(this.container);
    }

    this.lastTime = performance.now();
    this.emitHud();
    this.loop(this.lastTime);
  }

  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!paused) {
      this.lastTime = performance.now();
    }
    this.emitHud();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    cancelAnimationFrame(this.rafId);

    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMoveBound);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDownBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.isAudioOwner) {
      soundEngine.stopMusic();
    }

    // Remove active leaks, attackers, particles
    for (const leak of this.leaks) {
      this.disposeLeakVisuals(leak);
    }
    this.leaks = [];

    for (const attacker of this.attackers) {
      this.disposeObjectTree(attacker.group);
      this.scene.remove(attacker.group);
    }
    this.attackers = [];

    for (const p of this.particles) {
      this.scene.remove(p.mesh);
    }
    this.particles = [];

    this.avatar.dispose();
    this.avatarAnchor.remove(this.avatar.group);
    this.scene.remove(this.avatarAnchor);

    // Dispose all scene meshes/geometries/materials
    this.disposeObjectTree(this.scene);

    for (const g of this.sharedGeos) g.dispose();
    for (const m of this.sharedMats) m.dispose();
    for (const t of this.sharedTextures) t.dispose();
    this.sharedGeos = [];
    this.sharedMats = [];
    this.sharedTextures = [];

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.sharedTextures.push(tex);
    return tex;
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        if (obj.geometry) geos.add(obj.geometry);
        const mList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mList) {
          if (m) mats.add(m);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }

  private initSharedAssets(): void {
    this.causticsTex = this.trackTex(createCausticsTexture());
    this.floorTex = this.trackTex(createFloorGrateTexture());
    this.crackTex = this.trackTex(createCrackTexture());
    this.gaugeTex = this.trackTex(createGaugeTexture());

    this.dropGeo = this.trackGeo(new THREE.SphereGeometry(0.036, 7, 6));
    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.055, 0));
    this.crackGeo = this.trackGeo(new THREE.PlaneGeometry(0.68, 0.68));

    this.dropMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xa5f3fc,
        transparent: true,
        opacity: 0.88,
      })
    );
    this.sparkMatCyan = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 })
    );
    this.sparkMatGold = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95 })
    );
    this.sparkMatLime = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0x84cc16, transparent: true, opacity: 0.95 })
    );
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight(0x7dd3fc, 0x0a2540, 1.35);
    this.scene.add(hemi);

    const sunDown = new THREE.DirectionalLight(0xbae6fd, 1.9);
    sunDown.position.set(4, 14, 5);
    this.scene.add(sunDown);

    // Warm Nautilus interior brass lamp glow
    const cabinLight = new THREE.PointLight(0xfbbf24, 1.45, 7.5, 1.6);
    cabinLight.position.set(0, 2.45, 0.4);
    this.scene.add(cabinLight);

    // Turquoise ocean bounce from front
    const oceanRim = new THREE.PointLight(0x22d3ee, 1.7, 14, 1.4);
    oceanRim.position.set(0, 1.6, -3.5);
    this.scene.add(oceanRim);
  }

  private buildUnderwaterWorld(): void {
    // 1. Ocean Sky Dome with luminous turquoise zenith fading to abyssal navy
    const domeGeo = this.trackGeo(new THREE.SphereGeometry(52, 24, 16));
    const domeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x074166,
        side: THREE.BackSide,
      })
    );
    const dome = new THREE.Mesh(domeGeo, domeMat);
    this.scene.add(dome);

    // Bright surface disc high above
    const surfaceDiscGeo = this.trackGeo(new THREE.CircleGeometry(24, 24));
    const surfaceDiscMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x67e8f9,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const surfaceDisc = new THREE.Mesh(surfaceDiscGeo, surfaceDiscMat);
    surfaceDisc.rotation.x = Math.PI / 2;
    surfaceDisc.position.set(0, 22, -8);
    this.scene.add(surfaceDisc);

    // 2. Descending Animated Sunbeams (God Rays)
    const rayGeo = this.trackGeo(new THREE.CylinderGeometry(0.45, 2.4, 22, 12, 1, true));
    const rayPositions: [number, number, number, number][] = [
      [-6.5, 9.5, -9.0, 0.14],
      [-2.4, 10.0, -7.5, 0.08],
      [1.8, 10.2, -8.5, -0.06],
      [6.2, 9.6, -10.0, -0.15],
      [-4.2, 9.8, -14.5, 0.1],
      [4.5, 9.4, -15.5, -0.12],
    ];
    for (const [rx, ry, rz, rotZ] of rayPositions) {
      const rayMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x7dd3fc,
          transparent: true,
          opacity: 0.09,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const ray = new THREE.Mesh(rayGeo, rayMat);
      ray.position.set(rx, ry, rz);
      ray.rotation.z = rotZ;
      this.scene.add(ray);
      this.sunbeams.push(ray);
    }

    // 3. Sandy Seabed with scrolling light caustics
    const seabedGeo = this.trackGeo(new THREE.PlaneGeometry(76, 76, 28, 28));
    seabedGeo.rotateX(-Math.PI / 2);
    const posAttr = seabedGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const dist = Math.hypot(x, z);
      const undulation =
        Math.sin(x * 0.22) * Math.cos(z * 0.18) * 0.65 +
        Math.max(0, (dist - 5) * 0.06);
      posAttr.setY(i, -1.35 + undulation);
    }
    seabedGeo.computeVertexNormals();
    const seabedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2b7a94,
        map: this.causticsTex,
        roughness: 0.88,
        metalness: 0.05,
      })
    );
    const seabed = new THREE.Mesh(seabedGeo, seabedMat);
    this.scene.add(seabed);

    // 4. Colorful Coral Reef Clusters & Swaying Kelp
    this.buildCoralReefs();

    // 5. Moody Sunken Shipwreck Silhouette in the distance
    this.buildSunkenShipwreck();

    // 6. Floating Plankton & Rising Bubbles (InstancedMesh)
    const bubbleCount = this.isSplitscreen ? 85 : 140;
    const bGeo = this.trackGeo(new THREE.SphereGeometry(0.055, 7, 6));
    const bMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0.55,
      })
    );
    this.bubbleInstances = new THREE.InstancedMesh(bGeo, bMat, bubbleCount);
    for (let i = 0; i < bubbleCount; i++) {
      const angle = (i / bubbleCount) * Math.PI * 2 + Math.random() * 0.5;
      const radius = 3.2 + Math.random() * 14;
      const b: AmbientBubble = {
        x: Math.cos(angle) * radius,
        y: -1.0 + Math.random() * 11,
        z: -2.2 - Math.abs(Math.sin(angle) * radius),
        speed: 0.45 + Math.random() * 0.9,
        wobblePhase: Math.random() * Math.PI * 2,
        scale: 0.45 + Math.random() * 1.15,
      };
      this.ambientBubbles.push(b);
    }
    this.scene.add(this.bubbleInstances);
  }

  private buildCoralReefs(): void {
    const rockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e4d63,
        roughness: 0.9,
        flatShading: true,
      })
    );
    const coralPalette = [0xf43f5e, 0xf97316, 0xa855f7, 0x14b8a6, 0xfacc15];
    const coralMats = coralPalette.map((hex) =>
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.22,
          roughness: 0.55,
          flatShading: true,
        })
      )
    );
    const kelpMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x065f46,
        emissiveIntensity: 0.25,
        roughness: 0.7,
        side: THREE.DoubleSide,
      })
    );

    const rockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.1, 1));
    const branchGeo = this.trackGeo(new THREE.CylinderGeometry(0.06, 0.14, 0.95, 6));
    const anemoneGeo = this.trackGeo(new THREE.SphereGeometry(0.28, 8, 6));
    const kelpGeo = this.trackGeo(new THREE.PlaneGeometry(0.28, 2.4, 1, 5));
    kelpGeo.translate(0, 1.2, 0);

    const reefCoords: [number, number, number, number][] = [
      [-4.8, -1.1, -4.6, 1.15],
      [5.0, -1.1, -4.8, 1.25],
      [-7.2, -0.9, -8.5, 1.6],
      [7.4, -0.9, -9.2, 1.55],
      [-2.8, -1.2, -9.8, 1.1],
      [3.2, -1.2, -10.5, 1.2],
      [-6.0, -1.0, -2.0, 0.95],
      [6.1, -1.0, -2.2, 0.95],
    ];

    reefCoords.forEach(([x, y, z, scale], idx) => {
      const cluster = new THREE.Group();
      cluster.position.set(x, y, z);

      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.scale.set(scale * 1.35, scale * 0.72, scale * 1.1);
      cluster.add(rock);

      // 3-4 vibrant coral branches per mound
      for (let b = 0; b < 4; b++) {
        const cMat = coralMats[(idx + b) % coralMats.length];
        const branch = new THREE.Mesh(branchGeo, cMat);
        const a = (b / 4) * Math.PI * 2 + idx * 0.7;
        branch.position.set(Math.cos(a) * 0.45 * scale, 0.52 * scale, Math.sin(a) * 0.45 * scale);
        branch.rotation.z = (b % 2 === 0 ? 1 : -1) * (0.22 + (b * 0.08));
        branch.rotation.x = Math.cos(a) * 0.18;
        branch.scale.setScalar(0.75 + (b % 3) * 0.22);
        cluster.add(branch);

        const cap = new THREE.Mesh(anemoneGeo, cMat);
        cap.position.set(
          branch.position.x + Math.sin(-branch.rotation.z) * 0.42,
          branch.position.y + 0.48,
          branch.position.z
        );
        cap.scale.set(1.0, 0.6, 1.0);
        cluster.add(cap);
      }

      // Swaying kelp strand
      for (let k = 0; k < 2; k++) {
        const kelp = new THREE.Mesh(kelpGeo, kelpMat);
        kelp.position.set((k === 0 ? -0.7 : 0.75) * scale, 0.1, (k === 0 ? 0.3 : -0.35) * scale);
        kelp.scale.set(1, 0.8 + ((idx + k) % 3) * 0.32, 1);
        kelp.rotation.y = idx + k * 1.4;
        cluster.add(kelp);
        this.kelpStrands.push({
          mesh: kelp,
          baseRotZ: (k === 0 ? 0.06 : -0.06),
          phase: idx * 1.3 + k * 2.1,
          speed: 1.4 + (idx % 3) * 0.3,
        });
      }

      this.scene.add(cluster);
    });
  }

  private buildSunkenShipwreck(): void {
    const wreck = new THREE.Group();
    wreck.position.set(-5.8, -0.5, -18.5);
    wreck.rotation.y = 0.48;
    wreck.rotation.z = -0.14;

    const hullMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0b2538,
        roughness: 0.95,
        flatShading: true,
      })
    );

    // Broken hull body
    const hull = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(8.5, 2.2, 2.8)), hullMat);
    hull.position.set(0, 0.8, 0);
    wreck.add(hull);

    // Tapered bow
    const bow = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(1.75, 3.8, 5)), hullMat);
    bow.rotation.z = -Math.PI / 2;
    bow.position.set(5.9, 1.0, 0);
    wreck.add(bow);

    // Tilted main mast & yardarm
    const mast = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.14, 0.22, 8.8, 8)), hullMat);
    mast.position.set(-0.6, 5.2, 0);
    mast.rotation.z = 0.16;
    wreck.add(mast);

    const yard = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 4.6, 6)), hullMat);
    yard.rotation.z = Math.PI / 2 + 0.22;
    yard.position.set(-1.1, 7.2, 0);
    wreck.add(yard);

    // Broken stern mast
    const mast2 = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.11, 0.16, 4.8, 7)), hullMat);
    mast2.position.set(-3.1, 3.4, 0);
    mast2.rotation.z = -0.24;
    wreck.add(mast2);

    // Subtle glowing porthole lanterns on the wreck
    const portMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 })
    );
    const portGeo = this.trackGeo(new THREE.CircleGeometry(0.24, 10));
    for (let i = -2; i <= 2; i++) {
      const p = new THREE.Mesh(portGeo, portMat);
      p.position.set(i * 1.45, 1.15, 1.42);
      wreck.add(p);
    }

    this.scene.add(wreck);
  }

  private buildObservationCube(): void {
    const cubeGroup = new THREE.Group();

    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc58d3b,
        metalness: 0.78,
        roughness: 0.32,
      })
    );
    const darkSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x263547,
        metalness: 0.72,
        roughness: 0.42,
      })
    );
    const floorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.floorTex,
        metalness: 0.65,
        roughness: 0.45,
      })
    );
    const glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x99e8ff,
        transparent: true,
        opacity: 0.15,
        roughness: 0.08,
        metalness: 0.1,
        reflectivity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

    // Floor grate platform
    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CUBE_HALF_W * 2 + 0.24, 0.16, CUBE_BACK_Z - CUBE_FRONT_Z + 0.24)),
      floorMat
    );
    floor.position.set(0, -0.08, 0);
    cubeGroup.add(floor);

    // Glowing aqua under-floor trim
    const underGlow = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CUBE_HALF_W * 2 + 0.08, 0.04, CUBE_BACK_Z - CUBE_FRONT_Z + 0.08)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x22d3ee,
          transparent: true,
          opacity: 0.35,
        })
      )
    );
    underGlow.position.set(0, -0.18, 0);
    cubeGroup.add(underGlow);

    // 4 Riveted Brass Corner Pillars
    const pillarGeo = this.trackGeo(new THREE.CylinderGeometry(0.11, 0.125, CUBE_HEIGHT + 0.18, 12));
    const cornerCoords: [number, number][] = [
      [-CUBE_HALF_W, CUBE_FRONT_Z],
      [CUBE_HALF_W, CUBE_FRONT_Z],
      [-CUBE_HALF_W, CUBE_BACK_Z],
      [CUBE_HALF_W, CUBE_BACK_Z],
    ];
    for (const [cx, cz] of cornerCoords) {
      const pillar = new THREE.Mesh(pillarGeo, brassMat);
      pillar.position.set(cx, CUBE_HEIGHT * 0.5, cz);
      cubeGroup.add(pillar);

      // Decorative steel collars on each pillar
      for (const cy of [0.14, CUBE_HEIGHT * 0.5, CUBE_HEIGHT - 0.12]) {
        const collar = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.12, 12)),
          darkSteelMat
        );
        collar.position.set(cx, cy, cz);
        cubeGroup.add(collar);
      }
    }

    // Horizontal Brass Frame Beams (top & bottom)
    const widthSpan = CUBE_HALF_W * 2;
    const depthSpan = CUBE_BACK_Z - CUBE_FRONT_Z;
    const hBeamXGeo = this.trackGeo(new THREE.BoxGeometry(widthSpan + 0.12, 0.15, 0.15));
    const hBeamZGeo = this.trackGeo(new THREE.BoxGeometry(0.15, 0.15, depthSpan + 0.12));

    for (const y of [0.04, CUBE_HEIGHT]) {
      for (const z of [CUBE_FRONT_Z, CUBE_BACK_Z]) {
        const b = new THREE.Mesh(hBeamXGeo, brassMat);
        b.position.set(0, y, z);
        cubeGroup.add(b);
      }
      for (const x of [-CUBE_HALF_W, CUBE_HALF_W]) {
        const b = new THREE.Mesh(hBeamZGeo, brassMat);
        b.position.set(x, y, 0);
        cubeGroup.add(b);
      }
    }

    // Instanced Brass Rivets along front top & bottom beams
    const rivetGeo = this.trackGeo(new THREE.SphereGeometry(0.026, 6, 5));
    const rivetCount = 36;
    const rivets = new THREE.InstancedMesh(rivetGeo, darkSteelMat, rivetCount);
    let rIdx = 0;
    for (let i = 0; i < 12; i++) {
      const rx = -CUBE_HALF_W + 0.22 + (i / 11) * (widthSpan - 0.44);
      this.dummy.position.set(rx, CUBE_HEIGHT, CUBE_FRONT_Z + 0.08);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      rivets.setMatrixAt(rIdx++, this.dummy.matrix);

      this.dummy.position.set(rx, 0.04, CUBE_FRONT_Z + 0.08);
      this.dummy.updateMatrix();
      rivets.setMatrixAt(rIdx++, this.dummy.matrix);
    }
    for (let i = 0; i < 6; i++) {
      const ry = 0.35 + (i / 5) * (CUBE_HEIGHT - 0.7);
      this.dummy.position.set(-CUBE_HALF_W + 0.09, ry, CUBE_FRONT_Z + 0.07);
      this.dummy.updateMatrix();
      rivets.setMatrixAt(rIdx++, this.dummy.matrix);

      this.dummy.position.set(CUBE_HALF_W - 0.09, ry, CUBE_FRONT_Z + 0.07);
      this.dummy.updateMatrix();
      rivets.setMatrixAt(rIdx++, this.dummy.matrix);
    }
    rivets.instanceMatrix.needsUpdate = true;
    cubeGroup.add(rivets);

    // Glowing Brass Corner Pressure Gauges on front pillars
    const gaugeBodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 16));
    const gaugeFaceGeo = this.trackGeo(new THREE.CircleGeometry(0.15, 16));
    const gaugeFaceMat = this.trackMat(
      new THREE.MeshBasicMaterial({ map: this.gaugeTex })
    );
    const gaugeSideCoords: [number, number, number][] = [
      [-CUBE_HALF_W + 0.18, 2.24, CUBE_FRONT_Z + 0.12],
      [CUBE_HALF_W - 0.18, 2.24, CUBE_FRONT_Z + 0.12],
    ];
    for (const [gx, gy, gz] of gaugeSideCoords) {
      const gGroup = new THREE.Group();
      gGroup.position.set(gx, gy, gz);
      gGroup.rotation.y = gx < 0 ? 0.32 : -0.32;

      const body = new THREE.Mesh(gaugeBodyGeo, brassMat);
      body.rotation.x = Math.PI / 2;
      gGroup.add(body);

      const face = new THREE.Mesh(gaugeFaceGeo, gaugeFaceMat);
      face.position.z = 0.045;
      gGroup.add(face);

      const glowMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x34d399,
          emissive: 0x10b981,
          emissiveIntensity: 0.9,
          roughness: 0.3,
        })
      );
      this.gaugeGlowMats.push(glowMat);
      const statusLamp = new THREE.Mesh(
        this.trackGeo(new THREE.SphereGeometry(0.055, 10, 8)),
        glowMat
      );
      statusLamp.position.set(0, -0.24, 0.02);
      gGroup.add(statusLamp);

      cubeGroup.add(gGroup);
    }

    // Translucent Reflective Glass Panels (Front, Left, Right, Ceiling)
    const frontGlass = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(widthSpan - 0.06, CUBE_HEIGHT - 0.08)),
      glassMat
    );
    frontGlass.position.set(0, CUBE_HEIGHT * 0.5, CUBE_FRONT_Z);
    cubeGroup.add(frontGlass);

    const sideGlassGeo = this.trackGeo(new THREE.PlaneGeometry(depthSpan - 0.06, CUBE_HEIGHT - 0.08));
    const leftGlass = new THREE.Mesh(sideGlassGeo, glassMat);
    leftGlass.position.set(-CUBE_HALF_W, CUBE_HEIGHT * 0.5, 0);
    leftGlass.rotation.y = Math.PI / 2;
    cubeGroup.add(leftGlass);

    const rightGlass = new THREE.Mesh(sideGlassGeo, glassMat);
    rightGlass.position.set(CUBE_HALF_W, CUBE_HEIGHT * 0.5, 0);
    rightGlass.rotation.y = -Math.PI / 2;
    cubeGroup.add(rightGlass);

    const topGlass = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(widthSpan - 0.06, depthSpan - 0.06)),
      glassMat
    );
    topGlass.position.set(0, CUBE_HEIGHT, 0);
    topGlass.rotation.x = Math.PI / 2;
    cubeGroup.add(topGlass);

    this.scene.add(cubeGroup);
  }

  private buildRisingWater(): void {
    const innerW = CUBE_HALF_W * 2 - 0.08;
    const innerD = CUBE_BACK_Z - CUBE_FRONT_Z - 0.08;

    this.waterSurfaceGeo = this.trackGeo(new THREE.PlaneGeometry(innerW, innerD, 14, 14));
    this.waterSurfaceGeo.rotateX(-Math.PI / 2);

    const surfaceMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        emissive: 0x0369a1,
        emissiveIntensity: 0.35,
        map: this.causticsTex,
        transparent: true,
        opacity: 0.62,
        roughness: 0.14,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })
    );
    this.waterSurface = new THREE.Mesh(this.waterSurfaceGeo, surfaceMat);
    this.waterSurface.position.set(0, 0.05, 0);
    this.scene.add(this.waterSurface);

    // Translucent submerged water volume box below the surface
    const volMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x0284c7,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      })
    );
    this.waterVolume = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(innerW - 0.02, 1.0, innerD - 0.02)),
      volMat
    );
    this.waterVolume.position.set(0, 0.02, 0);
    this.waterVolume.scale.y = 0.04;
    this.scene.add(this.waterVolume);

    // Bright foam line along the front glass waterline
    const foamMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.72,
      })
    );
    this.waterFoamRing = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(innerW, 0.032, 0.035)),
      foamMat
    );
    this.waterFoamRing.position.set(0, 0.05, CUBE_FRONT_Z + 0.05);
    this.scene.add(this.waterFoamRing);
  }

  private buildLimbMarkers(): void {
    const keys: LimbKey[] = ['head', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'];
    const colors: Record<LimbKey, number> = {
      head: 0xfacc15,
      leftHand: 0x38bdf8,
      rightHand: 0x22d3ee,
      leftFoot: 0xa3e635,
      rightFoot: 0x4ade80,
    };
    const ringGeo = this.trackGeo(new THREE.RingGeometry(0.085, 0.125, 20));
    for (const key of keys) {
      const mat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: colors[key],
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.position.set(0, 1.0, CUBE_FRONT_Z + 0.06);
      this.scene.add(mesh);
      this.limbMarkers.set(key, mesh);
    }
  }

  // --- Procedural 3D Sea Attackers (Fish, Crab, Shark Boss, Swordfish Boss) ---

  private buildAttackerMesh(kind: AttackerKind): {
    group: THREE.Group;
    tailPivot: THREE.Object3D;
    clawLeft?: THREE.Object3D;
    clawRight?: THREE.Object3D;
  } {
    const group = new THREE.Group();
    const tailPivot = new THREE.Group();

    if (kind === 'fish') {
      const palette = [0xf97316, 0x38bdf8, 0xfacc15, 0xf43f5e];
      const mainHex = palette[this.nextEntityId % palette.length];
      const bodyMat = new THREE.MeshStandardMaterial({
        color: mainHex,
        emissive: mainHex,
        emissiveIntensity: 0.25,
        roughness: 0.35,
      });
      const stripeMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.4,
      });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), bodyMat);
      body.scale.set(0.65, 0.92, 1.45);
      group.add(body);

      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.09, 12), stripeMat);
      stripe.rotation.x = Math.PI / 2;
      stripe.position.z = 0.04;
      group.add(stripe);

      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.26, 4), bodyMat);
      dorsal.position.set(0, 0.27, -0.04);
      dorsal.rotation.x = -0.35;
      group.add(dorsal);

      for (const sx of [-0.14, 0.14]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), eyeMat);
        eye.position.set(sx, 0.06, 0.28);
        group.add(eye);
      }

      tailPivot.position.set(0, 0, -0.36);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.34, 4), bodyMat);
      tail.rotation.x = Math.PI / 2;
      tail.scale.set(0.32, 1, 1);
      tail.position.z = -0.14;
      tailPivot.add(tail);
      group.add(tailPivot);

      return { group, tailPivot };
    }

    if (kind === 'crab') {
      const shellMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0x991b1b,
        emissiveIntensity: 0.28,
        roughness: 0.35,
      });
      const clawMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0x9a3412,
        emissiveIntensity: 0.25,
        roughness: 0.35,
      });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });

      const shell = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), shellMat);
      shell.scale.set(1.25, 0.55, 0.92);
      group.add(shell);

      // Stalked eyes
      for (const sx of [-0.12, 0.12]) {
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 6), shellMat);
        stalk.position.set(sx, 0.18, 0.22);
        group.add(stalk);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), eyeMat);
        eye.position.set(sx, 0.26, 0.23);
        group.add(eye);
      }

      // 6 legs
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.32, 6), shellMat);
          leg.position.set(side * 0.36, -0.06, -0.12 + i * 0.12);
          leg.rotation.z = side * 0.95;
          group.add(leg);
        }
      }

      const clawLeft = new THREE.Group();
      clawLeft.position.set(-0.34, 0.04, 0.26);
      const clMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), clawMat);
      clMesh.scale.set(0.85, 0.75, 1.35);
      clawLeft.add(clMesh);
      group.add(clawLeft);

      const clawRight = new THREE.Group();
      clawRight.position.set(0.34, 0.04, 0.26);
      const crMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), clawMat);
      crMesh.scale.set(0.85, 0.75, 1.35);
      clawRight.add(crMesh);
      group.add(clawRight);

      group.add(tailPivot);
      return { group, tailPivot, clawLeft, clawRight };
    }

    if (kind === 'shark') {
      const topMat = new THREE.MeshStandardMaterial({
        color: 0x3b5978,
        emissive: 0x0f2744,
        emissiveIntensity: 0.3,
        roughness: 0.32,
        metalness: 0.2,
      });
      const bellyMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.45,
      });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.46, 14, 10), topMat);
      body.scale.set(0.82, 0.85, 2.35);
      group.add(body);

      const belly = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 8), bellyMat);
      belly.scale.set(0.76, 0.52, 2.0);
      belly.position.set(0, -0.14, 0.06);
      group.add(belly);

      // Iconic Shark Dorsal Fin
      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.62, 4), topMat);
      dorsal.scale.set(0.32, 1, 1.1);
      dorsal.position.set(0, 0.52, -0.12);
      dorsal.rotation.x = -0.32;
      group.add(dorsal);

      // Pectoral fins
      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.62, 4), topMat);
        fin.rotation.z = side * 1.25;
        fin.rotation.y = -side * 0.35;
        fin.scale.set(0.3, 1, 0.9);
        fin.position.set(side * 0.45, -0.1, 0.14);
        group.add(fin);
      }

      // Glowing amber eyes
      for (const sx of [-0.24, 0.24]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), eyeMat);
        eye.position.set(sx, 0.08, 0.72);
        group.add(eye);
      }

      // Sweeping tail fin
      tailPivot.position.set(0, 0, -0.98);
      const tailTop = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.72, 4), topMat);
      tailTop.scale.set(0.26, 1, 1);
      tailTop.position.set(0, 0.18, -0.25);
      tailTop.rotation.x = -0.55;
      tailPivot.add(tailTop);
      const tailBot = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.48, 4), topMat);
      tailBot.scale.set(0.26, 1, 1);
      tailBot.position.set(0, -0.14, -0.2);
      tailBot.rotation.x = Math.PI + 0.55;
      tailPivot.add(tailBot);
      group.add(tailPivot);

      return { group, tailPivot };
    }

    // Swordfish Boss
    const swordMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      emissive: 0x075985,
      emissiveIntensity: 0.38,
      metalness: 0.45,
      roughness: 0.25,
    });
    const billMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.35,
      metalness: 0.6,
      roughness: 0.2,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    const body = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 10), swordMat);
    body.scale.set(0.72, 0.85, 2.5);
    group.add(body);

    // Long gleaming sword bill
    const bill = new THREE.Mesh(new THREE.ConeGeometry(0.055, 1.15, 8), billMat);
    bill.rotation.x = Math.PI / 2;
    bill.position.set(0, 0.02, 1.32);
    group.add(bill);

    // Tall sail dorsal fin
    const sail = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.72, 4), billMat);
    sail.scale.set(0.2, 1, 1.4);
    sail.position.set(0, 0.46, 0.05);
    sail.rotation.x = -0.4;
    group.add(sail);

    for (const sx of [-0.18, 0.18]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), eyeMat);
      eye.position.set(sx, 0.08, 0.58);
      group.add(eye);
    }

    tailPivot.position.set(0, 0, -0.82);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.65, 4), swordMat);
    tail.rotation.x = Math.PI / 2;
    tail.scale.set(0.24, 1, 1);
    tail.position.z = -0.26;
    tailPivot.add(tail);
    group.add(tailPivot);

    return { group, tailPivot };
  }

  // --- Wave Management & Spawning ---

  private setupWave(waveNum: number, showBanner: boolean): void {
    this.wave = waveNum;
    const waveIdx = Math.min(2, waveNum - 1);
    const endlessExtra = this.difficulty === 'endless' && waveNum > 3 ? waveNum - 3 : 0;

    this.waveTimeRemaining = this.config.waveDurations[waveIdx];
    this.waveTargetLeaks = this.config.waveTotalLeaks[waveIdx] + endlessExtra * 2;
    this.waveLeaksSpawned = 0;
    this.waveLeaksPlugged = 0;
    this.spawnCooldown = showBanner ? 1.8 : 0.9;

    if (showBanner) {
      this.waveTransitionTimer = 2.1;
      // Bilge pump relief between waves
      this.waterLevel = Math.max(0.04, this.waterLevel - 0.28);
      const label =
        waveNum === 2
          ? 'WELLE 2 — SCHWARM-ALARM!'
          : waveNum === 3
            ? 'WELLE 3 — HAIE & SCHWERTFISCHE!'
            : `ENDLOS-WELLE ${waveNum}!`;
      this.pushCallout(label, waveNum >= 3 ? '#f43f5e' : '#38bdf8');
    }
  }

  private getWaveMaxSimultaneous(): number {
    const waveIdx = Math.min(2, this.wave - 1);
    return this.config.waveMaxSimultaneous[waveIdx];
  }

  private getWaveSpawnInterval(): number {
    const waveIdx = Math.min(2, this.wave - 1);
    const endlessFactor =
      this.difficulty === 'endless' && this.wave > 3
        ? Math.max(0.68, 1 - (this.wave - 3) * 0.08)
        : 1;
    return this.config.spawnIntervalSec[waveIdx] * endlessFactor;
  }

  private spawnAttackerForNextLeak(): void {
    // Pick an unoccupied slot (neither active leak nor incoming attacker)
    const occupiedIds = new Set<number>();
    for (const l of this.leaks) {
      if (!l.resolved) occupiedIds.add(l.slot.id);
    }
    for (const a of this.attackers) {
      if (a.state === 'approaching' || a.state === 'ramming') {
        occupiedIds.add(a.targetSlot.id);
      }
    }

    const freeSlots = LEAK_SLOTS.filter((s) => !occupiedIds.has(s.id));
    if (freeSlots.length === 0) return;

    const slot = freeSlots[Math.floor(Math.random() * freeSlots.length)];

    // Choose sea attacker based on current wave
    let kind: AttackerKind;
    if (this.wave >= 3) {
      const roll = Math.random();
      if (roll < 0.34) kind = 'shark';
      else if (roll < 0.66) kind = 'swordfish';
      else if (roll < 0.84 && slot.allowCrab) kind = 'crab';
      else kind = 'fish';
    } else if (this.wave === 2) {
      kind = slot.allowCrab && Math.random() < 0.45 ? 'crab' : 'fish';
    } else {
      kind = slot.allowCrab && Math.random() < 0.35 ? 'crab' : 'fish';
    }

    const isBoss = kind === 'shark' || kind === 'swordfish';
    const built = this.buildAttackerMesh(kind);

    // Impact point just outside the glass surface
    const impactOffset = isBoss ? 0.85 : 0.42;
    const impactPos = slot.pos.clone().addScaledVector(slot.normal, -impactOffset);

    // Start point further out in the ocean
    const startPos = impactPos
      .clone()
      .addScaledVector(slot.normal, -(isBoss ? 11.5 : 8.5));
    startPos.x += (Math.random() - 0.5) * 4.5;
    startPos.y = Math.max(-0.4, Math.min(4.2, impactPos.y + (Math.random() - 0.5) * 2.2));

    const retreatPos = startPos.clone();
    retreatPos.x += (Math.random() > 0.5 ? 1 : -1) * 5.5;
    retreatPos.y += 1.4;

    built.group.position.copy(startPos);
    built.group.lookAt(impactPos);
    this.scene.add(built.group);

    const approachDuration = isBoss ? 1.45 : 1.25;
    const attacker: SeaAttacker = {
      id: this.nextEntityId++,
      kind,
      isBoss,
      group: built.group,
      tailPivot: built.tailPivot,
      clawLeft: built.clawLeft,
      clawRight: built.clawRight,
      state: 'approaching',
      targetSlot: slot,
      startPos,
      impactPos,
      retreatPos,
      t: 0,
      duration: approachDuration,
      swimPhase: Math.random() * Math.PI * 2,
      leakId: null,
    };

    this.attackers.push(attacker);
    this.waveLeaksSpawned++;
  }

  private createLeakAtSlot(slot: LeakSlot, kind: AttackerKind, isBoss: boolean): LeakInstance {
    const group = new THREE.Group();
    group.position.copy(slot.pos);

    // Orient local +Z along the inward glass normal
    const targetLook = slot.pos.clone().add(slot.normal);
    group.lookAt(targetLook);

    const crackMat = new THREE.MeshBasicMaterial({
      map: this.crackTex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const crackMesh = new THREE.Mesh(this.crackGeo, crackMat);
    if (isBoss) crackMesh.scale.setScalar(1.22);
    group.add(crackMesh);

    // Outer target ring
    const outerRingGeo = new THREE.RingGeometry(0.27, 0.34, 28);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: isBoss ? 0xf43f5e : 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.z = 0.025;
    group.add(outerRing);

    // Inner radial plug progress ring (scales/rotates smoothly as player holds)
    const progressRingGeo = new THREE.RingGeometry(0.14, 0.25, 24);
    const progressRingMat = new THREE.MeshBasicMaterial({
      color: 0x84cc16,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const progressRing = new THREE.Mesh(progressRingGeo, progressRingMat);
    progressRing.position.z = 0.032;
    progressRing.scale.setScalar(0.01);
    group.add(progressRing);

    // Center plug seal disc
    const plugGlowMat = new THREE.MeshBasicMaterial({
      color: 0xbef264,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const plugGlowMesh = new THREE.Mesh(new THREE.CircleGeometry(0.16, 18), plugGlowMat);
    plugGlowMesh.position.z = 0.036;
    group.add(plugGlowMesh);

    this.scene.add(group);

    const leak: LeakInstance = {
      id: this.nextEntityId++,
      slot,
      attackerKind: kind,
      isBoss,
      group,
      crackMesh,
      outerRing,
      outerRingMat,
      progressRing,
      progressRingMat,
      plugGlowMesh,
      plugGlowMat,
      plugProgress: 0,
      isCovered: false,
      coveredBy: null,
      age: 0,
      sprayTimer: 0,
      resolved: false,
    };

    this.leaks.push(leak);

    // Impact audio + micro camera shake + glass shatter particles
    this.cameraShake = Math.max(this.cameraShake, isBoss ? 0.22 : 0.12);
    this.lensSplashNonce++;
    this.lensSplashIntensity = isBoss ? 0.72 : 0.42;
    if (this.isAudioOwner) {
      soundEngine.playGlassCrack();
      soundEngine.playWaterSpray();
    }
    this.spawnBurst(slot.pos, slot.normal, isBoss ? 14 : 9, false);

    if (isBoss) {
      this.pushCallout(
        kind === 'shark' ? 'HAI-ANGRIFF!' : 'SCHWERTFISCH-LECK!',
        '#fb7185'
      );
    }

    return leak;
  }

  private disposeLeakVisuals(leak: LeakInstance): void {
    this.scene.remove(leak.group);
    leak.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        // Do not dispose shared crackGeo
        if (obj.geometry !== this.crackGeo) {
          obj.geometry.dispose();
        }
        const mList = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mList) m.dispose();
      }
    });
  }

  private spawnBurst(
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    isSpark: boolean,
    isGold = false
  ): void {
    const cap = this.isSplitscreen ? 85 : 140;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= cap) break;
      const mat = isSpark
        ? isGold
          ? this.sparkMatGold
          : i % 2 === 0
            ? this.sparkMatLime
            : this.sparkMatCyan
        : this.dropMat;
      const mesh = new THREE.Mesh(isSpark ? this.sparkGeo : this.dropGeo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);

      const speed = isSpark ? 1.8 + Math.random() * 2.4 : 2.1 + Math.random() * 2.6;
      const spread = isSpark ? 1.4 : 0.55;
      this.particles.push({
        mesh,
        vx: normal.x * speed + (Math.random() - 0.5) * spread * speed,
        vy: normal.y * speed + (Math.random() - 0.25) * spread * speed,
        vz: normal.z * speed + (Math.random() - 0.5) * spread * speed,
        life: 0,
        maxLife: isSpark ? 0.48 + Math.random() * 0.24 : 0.42 + Math.random() * 0.28,
        gravity: isSpark ? 2.6 : 5.4,
        isSpark,
      });
    }
  }

  // --- Body Tracking & Demo Mode Input ---

  private readPlayerPose(): PoseState {
    const engine = poseEngine as typeof poseEngine & {
      getPlayerPose?: (slot: PlayerSlot) => PoseState;
    };
    if (typeof engine.getPlayerPose === 'function') {
      return engine.getPlayerPose(this.playerIndex);
    }
    return poseEngine.getState();
  }

  private extractFiveBodyPoints(pose: PoseState): Record<LimbKey, BodyPoint> {
    const lean = pose.leanX || 0;
    const duck = pose.duckAmount || 0;
    const jump = pose.jumpHeight || 0;

    const head: BodyPoint = pose.head ?? {
      x: THREE.MathUtils.clamp(lean * 0.55, -0.95, 0.95),
      y: THREE.MathUtils.clamp(0.84 - duck * 0.36 + jump * 0.16, 0.15, 0.96),
      visible: true,
    };

    const leftHand: BodyPoint = pose.leftHand?.visible
      ? { ...pose.leftHand }
      : {
          x: THREE.MathUtils.clamp(lean * 0.55 - 0.48, -0.98, 0.98),
          y: THREE.MathUtils.clamp(0.56 - duck * 0.24 + jump * 0.18, 0.1, 0.96),
          visible: true,
        };

    const rightHand: BodyPoint = pose.rightHand?.visible
      ? { ...pose.rightHand }
      : {
          x: THREE.MathUtils.clamp(lean * 0.55 + 0.48, -0.98, 0.98),
          y: THREE.MathUtils.clamp(0.56 - duck * 0.24 + jump * 0.18, 0.1, 0.96),
          visible: true,
        };

    const leftFoot: BodyPoint = pose.leftFoot ?? {
      x: THREE.MathUtils.clamp(lean * 0.45 - 0.32, -0.92, 0.92),
      y: THREE.MathUtils.clamp(0.18 + jump * 0.26, 0.08, 0.85),
      visible: true,
    };

    const rightFoot: BodyPoint = pose.rightFoot ?? {
      x: THREE.MathUtils.clamp(lean * 0.45 + 0.32, -0.92, 0.92),
      y: THREE.MathUtils.clamp(0.18 + jump * 0.26, 0.08, 0.85),
      visible: true,
    };

    // Super-intuitive Demo Mode overrides (Mouse cursor + Space/Enter/1-5 snap)
    if (pose.demoMode) {
      if (this.demoPointerActive) {
        if (this.demoPointerBx < -0.1) {
          leftHand.x = this.demoPointerBx;
          leftHand.y = this.demoPointerBy;
          leftHand.visible = true;
        } else {
          rightHand.x = this.demoPointerBx;
          rightHand.y = this.demoPointerBy;
          rightHand.visible = true;
        }
      }

      // If user clicked/held or pressed Space/Enter/1-5, smoothly snap the closest limb to target leak
      if (this.demoSnapTimer > 0 || this.demoMouseDown) {
        const activeLeaks = this.leaks.filter((l) => !l.resolved);
        if (activeLeaks.length > 0) {
          let targetLeak: LeakInstance | null = null;
          if (
            this.demoSnapLeakIndex !== null &&
            activeLeaks[this.demoSnapLeakIndex]
          ) {
            targetLeak = activeLeaks[this.demoSnapLeakIndex];
          } else {
            // Closest to pointer or oldest active leak
            let bestDist = Infinity;
            for (const l of activeLeaks) {
              const d = Math.hypot(
                l.slot.bx - this.demoPointerBx,
                l.slot.by - this.demoPointerBy
              );
              if (d < bestDist) {
                bestDist = d;
                targetLeak = l;
              }
            }
          }
          if (targetLeak) {
            const { bx, by } = targetLeak.slot;
            if (by > 0.78 && Math.abs(bx) < 0.22) {
              head.x = bx;
              head.y = by;
            } else if (by < 0.34) {
              if (bx < 0) {
                leftFoot.x = bx;
                leftFoot.y = by;
              } else {
                rightFoot.x = bx;
                rightFoot.y = by;
              }
            } else if (bx < 0) {
              leftHand.x = bx;
              leftHand.y = by;
            } else {
              rightHand.x = bx;
              rightHand.y = by;
            }
          }
        }
      }
    }

    return { head, leftHand, rightHand, leftFoot, rightFoot };
  }

  private onPointerMove(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - (e.clientY - rect.top) / rect.height;
    this.demoPointerActive = true;
    this.demoPointerBx = THREE.MathUtils.clamp(nx * 1.05, -0.96, 0.96);
    this.demoPointerBy = THREE.MathUtils.clamp(ny * 1.05, 0.08, 0.95);
  }

  private onPointerDown(e: PointerEvent): void {
    this.onPointerMove(e);
    this.demoMouseDown = true;
    this.demoSnapLeakIndex = null;
    this.demoSnapTimer = 0.68;
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.paused || this.finished) return;
    const pose = this.readPlayerPose();
    if (!pose.demoMode) return;

    // P1: Space or 1-5; P2: Enter/ShiftRight or Numpad1-5
    if (this.playerIndex === 0) {
      if (e.code === 'Space') {
        this.demoSnapLeakIndex = null;
        this.demoSnapTimer = 0.72;
      } else if (e.code >= 'Digit1' && e.code <= 'Digit5') {
        this.demoSnapLeakIndex = Number(e.code.charAt(5)) - 1;
        this.demoSnapTimer = 0.72;
      }
    } else {
      if (e.code === 'Enter' || e.code === 'ShiftRight') {
        this.demoSnapLeakIndex = null;
        this.demoSnapTimer = 0.72;
      } else if (e.code >= 'Numpad1' && e.code <= 'Numpad5') {
        this.demoSnapLeakIndex = Number(e.code.charAt(6)) - 1;
        this.demoSnapTimer = 0.72;
      }
    }
  }

  private onResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  // --- Main Animation & Gameplay Loop ---

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    this.fpsAccum += rawDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.45) {
      this.renderFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (!this.paused) {
      this.update(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number): void {
    this.elapsed += dt;
    if (this.demoSnapTimer > 0) {
      this.demoSnapTimer = Math.max(0, this.demoSnapTimer - dt);
    }

    // Decay HUD hitFlash & callouts
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 1.6);
    }
    if (this.callouts.length > 0) {
      for (const c of this.callouts) c.ttl -= dt;
      this.callouts = this.callouts.filter((c) => c.ttl > 0);
    }

    // Read player pose & update AvatarRig
    const pose = this.readPlayerPose();
    const targetAvatarX = THREE.MathUtils.clamp((pose.leanX || 0) * 0.65, -0.78, 0.78);
    this.avatarX += (targetAvatarX - this.avatarX) * Math.min(1, dt * 10);
    this.avatar.updateFromPose(pose, this.avatarX, (pose.jumpHeight || 0) * 0.42, dt);

    // Update 5-point projected limb markers on glass
    const points = this.extractFiveBodyPoints(pose);
    this.updateLimbMarkers(points);

    // Animate ocean world (caustics, sunbeams, kelp, rising bubbles, interior water)
    this.updateEnvironment(dt);

    // Countdown Phase
    if (this.countdown > 0) {
      this.countdownTimer -= dt;
      const ceilVal = Math.max(0, Math.ceil(this.countdownTimer));
      if (ceilVal !== this.lastCountdownInt && ceilVal > 0) {
        this.lastCountdownInt = ceilVal;
        if (this.isAudioOwner) soundEngine.playCountdown(false);
      }
      if (this.countdownTimer <= 0) {
        this.countdown = 0;
        if (this.isAudioOwner) {
          soundEngine.playCountdown(true);
          soundEngine.startUnderwaterMusic();
        }
        this.pushCallout('WELLE 1 — DICHTE DIE LECKS!', '#38bdf8');
      } else {
        this.countdown = ceilVal;
      }
      this.updateCamera(dt);
      this.throttledHud(dt);
      return;
    }

    if (this.finished) {
      this.updateParticles(dt);
      this.updateCamera(dt);
      return;
    }

    // Wave transition pause
    if (this.waveTransitionTimer > 0) {
      this.waveTransitionTimer = Math.max(0, this.waveTransitionTimer - dt);
    } else {
      // Active wave gameplay
      this.waveTimeRemaining = Math.max(0, this.waveTimeRemaining - dt);

      const activeCount =
        this.leaks.filter((l) => !l.resolved).length +
        this.attackers.filter((a) => a.state === 'approaching' || a.state === 'ramming').length;

      this.spawnCooldown -= dt;
      if (
        this.spawnCooldown <= 0 &&
        this.waveLeaksSpawned < this.waveTargetLeaks &&
        activeCount < this.getWaveMaxSimultaneous()
      ) {
        this.spawnAttackerForNextLeak();
        this.spawnCooldown = this.getWaveSpawnInterval();
      }
    }

    // Update Sea Attackers
    this.updateAttackers(dt);

    // Update Active Leaks & 5-Point Plugging
    this.updateLeaks(dt, points);

    // Update Interior Water Level
    this.updateWaterLevel(dt);

    // Update Particles & Camera
    this.updateParticles(dt);
    this.updateCamera(dt);

    // Check Wave Completion (all wave leaks plugged OR wave timer expired)
    const remainingActive = this.leaks.filter((l) => !l.resolved).length;
    const remainingIncoming = this.attackers.filter(
      (a) => a.state === 'approaching' || a.state === 'ramming'
    ).length;
    const allWaveLeaksDone =
      this.waveLeaksSpawned >= this.waveTargetLeaks &&
      remainingActive === 0 &&
      remainingIncoming === 0;

    if (this.waveTransitionTimer <= 0 && (allWaveLeaksDone || this.waveTimeRemaining <= 0)) {
      if (allWaveLeaksDone) {
        const waveBonus = 250 * this.wave;
        this.score += waveBonus;
        this.pushCallout(`WELLE ${this.wave} GESCHAFFT! +${waveBonus}`, '#84cc16');
      }

      // Clear lingering wave leaks cleanly on timer expiry
      if (this.waveTimeRemaining <= 0 && remainingActive > 0) {
        for (const l of this.leaks) {
          this.disposeLeakVisuals(l);
        }
        this.leaks = [];
      }

      if (this.difficulty === 'endless') {
        this.setupWave(this.wave + 1, true);
      } else if (this.wave < 3) {
        this.setupWave(this.wave + 1, true);
      } else {
        this.finishRun();
      }
    }

    this.throttledHud(dt);
  }

  private updateLimbMarkers(points: Record<LimbKey, BodyPoint>): void {
    (Object.keys(points) as LimbKey[]).forEach((key) => {
      const marker = this.limbMarkers.get(key);
      if (!marker) return;
      const pt = points[key];
      marker.visible = pt.visible;
      if (!pt.visible) return;

      // Map normalized body point (-1..1, 0..1) onto the front/side observation glass
      const absX = Math.abs(pt.x);
      if (absX > 0.78) {
        const side = pt.x < 0 ? -1 : 1;
        marker.position.set(
          side * (CUBE_HALF_W - 0.05),
          THREE.MathUtils.clamp(0.28 + pt.y * 2.15, 0.25, 2.45),
          -0.58
        );
        marker.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      } else {
        marker.position.set(
          THREE.MathUtils.clamp(pt.x * 1.68, -CUBE_HALF_W + 0.14, CUBE_HALF_W - 0.14),
          THREE.MathUtils.clamp(0.24 + pt.y * 2.18, 0.24, 2.45),
          CUBE_FRONT_Z + 0.055
        );
        marker.rotation.y = 0;
      }
      const pulse = 0.92 + Math.sin(this.elapsed * 5 + marker.position.x * 2) * 0.08;
      marker.scale.setScalar(pulse);
    });
  }

  private updateEnvironment(dt: number): void {
    // Scroll caustics texture
    this.causticsTex.offset.x = (this.elapsed * 0.045) % 1;
    this.causticsTex.offset.y = (this.elapsed * 0.032) % 1;

    // Gentle sunbeam sway
    for (let i = 0; i < this.sunbeams.length; i++) {
      const ray = this.sunbeams[i];
      const mat = ray.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.07 + Math.sin(this.elapsed * 0.9 + i * 1.4) * 0.03;
    }

    // Sway kelp fronds
    for (const k of this.kelpStrands) {
      k.mesh.rotation.z = k.baseRotZ + Math.sin(this.elapsed * k.speed + k.phase) * 0.14;
    }

    // Rising ambient ocean bubbles
    for (let i = 0; i < this.ambientBubbles.length; i++) {
      const b = this.ambientBubbles[i];
      b.y += b.speed * dt;
      if (b.y > 10.5) b.y = -1.1;
      const wx = b.x + Math.sin(this.elapsed * 1.8 + b.wobblePhase) * 0.22;
      this.dummy.position.set(wx, b.y, b.z);
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.bubbleInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.bubbleInstances.instanceMatrix.needsUpdate = true;

    // Pressure gauge warning lamps
    const isDanger = this.waterLevel > 0.68;
    const isWarn = this.waterLevel > 0.42;
    const dangerPulse = 0.75 + Math.sin(this.elapsed * 10) * 0.55;
    for (const mat of this.gaugeGlowMats) {
      if (isDanger) {
        mat.color.setHex(0xf43f5e);
        mat.emissive.setHex(0xe11d48);
        mat.emissiveIntensity = dangerPulse * 1.4;
      } else if (isWarn) {
        mat.color.setHex(0xfbbf24);
        mat.emissive.setHex(0xd97706);
        mat.emissiveIntensity = 1.0;
      } else {
        mat.color.setHex(0x34d399);
        mat.emissive.setHex(0x10b981);
        mat.emissiveIntensity = 0.85;
      }
    }
  }

  private updateAttackers(dt: number): void {
    const alive: SeaAttacker[] = [];

    for (const a of this.attackers) {
      a.swimPhase += dt * (a.isBoss ? 8.5 : 11.0);
      a.tailPivot.rotation.y = Math.sin(a.swimPhase) * (a.isBoss ? 0.36 : 0.46);
      if (a.clawLeft && a.clawRight) {
        const snap = Math.sin(a.swimPhase * 0.9) * 0.28;
        a.clawLeft.rotation.y = snap;
        a.clawRight.rotation.y = -snap;
      }

      if (a.state === 'approaching') {
        a.t += dt / a.duration;
        const ease = 1 - Math.pow(1 - Math.min(1, a.t), 2.2);
        a.group.position.lerpVectors(a.startPos, a.impactPos, ease);
        // Subtle lateral weave during swim
        a.group.position.x += Math.sin(a.t * Math.PI * 2) * (1 - ease) * 0.6;
        a.group.lookAt(a.impactPos);

        if (a.t >= 1) {
          a.state = 'ramming';
          a.t = 0;
          const leak = this.createLeakAtSlot(a.targetSlot, a.kind, a.isBoss);
          a.leakId = leak.id;
        }
        alive.push(a);
      } else if (a.state === 'ramming') {
        a.t += dt * 2.6;
        // Recoil slightly from glass impact
        a.group.position.copy(a.impactPos).addScaledVector(a.targetSlot.normal, -Math.sin(Math.min(1, a.t) * Math.PI) * 0.55);
        if (a.t >= 1) {
          a.state = a.isBoss ? 'lingering' : 'retreating';
          a.t = 0;
        }
        alive.push(a);
      } else if (a.state === 'lingering') {
        a.t += dt;
        // Boss prowls menacingly outside its leak until plugged or timeout
        const leakStillOpen = this.leaks.some((l) => l.id === a.leakId && !l.resolved);
        a.group.position.x = a.impactPos.x + Math.sin(a.t * 1.9) * 0.55;
        a.group.position.y = a.impactPos.y + Math.cos(a.t * 1.5) * 0.24;
        a.group.lookAt(a.targetSlot.pos);

        if (!leakStillOpen || a.t > 5.0) {
          a.state = 'retreating';
          a.t = 0;
          a.startPos.copy(a.group.position);
        }
        alive.push(a);
      } else {
        // Retreating back into the deep
        a.t += dt * 0.72;
        a.group.position.lerpVectors(a.startPos, a.retreatPos, Math.min(1, a.t));
        a.group.lookAt(a.retreatPos);
        if (a.t >= 1) {
          this.disposeObjectTree(a.group);
          this.scene.remove(a.group);
        } else {
          alive.push(a);
        }
      }
    }

    this.attackers = alive;
  }

  private updateLeaks(dt: number, points: Record<LimbKey, BodyPoint>): void {
    const limbKeys: LimbKey[] = ['head', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'];
    const remaining: LeakInstance[] = [];

    for (const leak of this.leaks) {
      if (leak.resolved) continue;
      leak.age += dt;

      // Check if ANY of the 5 body points aligns with this leak
      let bestLimb: LimbKey | null = null;
      let bestDist = Infinity;
      const snapLimit = leak.isCovered
        ? this.config.snapRadius * 1.18 // gentle magnet hysteresis once locked
        : this.config.snapRadius;

      for (const key of limbKeys) {
        const pt = points[key];
        if (!pt.visible) continue;
        const d = Math.hypot(pt.x - leak.slot.bx, pt.y - leak.slot.by);
        if (d <= snapLimit && d < bestDist) {
          bestDist = d;
          bestLimb = key;
        }
      }

      leak.isCovered = bestLimb !== null;
      leak.coveredBy = bestLimb;

      if (leak.isCovered) {
        leak.plugProgress = Math.min(1, leak.plugProgress + dt / this.config.plugDurationSec);
        leak.outerRingMat.color.setHex(0x84cc16);
        leak.plugGlowMat.opacity = 0.25 + leak.plugProgress * 0.55;
      } else {
        leak.plugProgress = Math.max(0, leak.plugProgress - dt * 0.55);
        leak.outerRingMat.color.setHex(leak.isBoss ? 0xf43f5e : 0x38bdf8);
        leak.plugGlowMat.opacity = leak.plugProgress * 0.25;
      }

      // Animate target & progress rings
      const pulse = 1 + Math.sin(this.elapsed * 8 + leak.id) * 0.08;
      leak.outerRing.scale.setScalar(leak.isCovered ? 1.12 : pulse);
      leak.progressRing.scale.setScalar(Math.max(0.01, leak.plugProgress * 1.08));
      leak.progressRing.rotation.z += dt * (leak.isCovered ? 4.5 : 1.0);

      // Pressurized 3D Water Jet shooting inward when uncovered (muffled when covered!)
      leak.sprayTimer -= dt;
      const sprayInterval = leak.isCovered ? 0.14 : leak.isBoss ? 0.032 : 0.048;
      if (leak.sprayTimer <= 0) {
        leak.sprayTimer = sprayInterval;
        this.spawnBurst(
          leak.slot.pos,
          leak.slot.normal,
          leak.isCovered ? 1 : leak.isBoss ? 3 : 2,
          false
        );
      }

      // Plugged completely!
      if (leak.plugProgress >= 1) {
        leak.resolved = true;
        this.onLeakPlugged(leak);
        this.disposeLeakVisuals(leak);
      } else {
        remaining.push(leak);
      }
    }

    this.leaks = remaining;
  }

  private onLeakPlugged(leak: LeakInstance): void {
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.totalPlugged++;
    this.waveLeaksPlugged++;
    this.coins += leak.isBoss ? 3 : 1;

    const basePts = leak.isBoss ? 350 : 150;
    const multiplier = Math.min(4, 1 + Math.floor(this.combo / 3) * 0.5);
    const awarded = Math.round(basePts * multiplier);
    this.score += awarded;

    // Drain water level cleanly!
    this.waterLevel = Math.max(0.03, this.waterLevel - (leak.isBoss ? 0.17 : 0.11));

    if (this.isAudioOwner) {
      soundEngine.playLeakPlug();
    }

    this.spawnBurst(leak.slot.pos, leak.slot.normal, leak.isBoss ? 18 : 12, true, leak.isBoss);

    if (leak.isBoss || this.combo % 4 === 0) {
      this.avatar.triggerCelebrate();
    }

    if (leak.isBoss) {
      this.pushCallout(`BOSS GESTOPPT! +${awarded}`, '#facc15');
      if (this.isAudioOwner) {
        highlightEngine.captureMoment(
          leak.attackerKind === 'shark'
            ? 'Hai-Leck abgedichtet!'
            : 'Schwertfisch-Leck gestoppt!',
          'TIEFSEE-HELD',
          this.score,
          6500,
          '20000-leaks'
        );
      }
    } else if (this.combo >= 3 && this.combo % 3 === 0) {
      this.pushCallout(`${this.combo}x KOMBO! +${awarded}`, '#84cc16');
      if (this.isAudioOwner) {
        highlightEngine.captureMoment(
          `${this.combo}x Leck-Kombo in der Glaskammer!`,
          `${this.combo}x KOMBO`,
          this.score,
          7500,
          '20000-leaks'
        );
      }
    } else {
      this.pushCallout(`DICHT! +${awarded}`, '#38bdf8');
    }
  }

  private updateWaterLevel(dt: number): void {
    let openUnplugged = 0;
    for (const l of this.leaks) {
      if (!l.resolved && !l.isCovered) {
        openUnplugged += l.isBoss ? 1.45 : 1.0;
      }
    }

    if (openUnplugged > 0) {
      this.waterLevel = Math.min(
        1.0,
        this.waterLevel + openUnplugged * this.config.waterRisePerLeak * dt
      );
    } else {
      // Bilge pump gently drains when all leaks are covered or closed
      this.waterLevel = Math.max(0.03, this.waterLevel - 0.055 * dt);
    }

    // Critical flood surge check (red hit flash, ZERO center hit text)
    if (this.waterLevel >= 0.96) {
      this.hits++;
      this.combo = 0;
      this.hitNonce++;
      this.hitFlash = 0.9;
      this.lensSplashNonce++;
      this.lensSplashIntensity = 0.85;
      this.cameraShake = 0.25;
      this.avatar.triggerHitReaction();
      if (this.isAudioOwner) {
        soundEngine.playHit();
      }

      if (this.difficulty === 'endless') {
        this.endlessLives--;
        if (this.endlessLives <= 0) {
          this.finishRun();
          return;
        }
      }
      // Emergency bilge purge drops water back to 0.58 so player can recover
      this.waterLevel = 0.58;
    }

    // Update 3D shimmering water plane & submerged volume
    const waterY = 0.04 + this.waterLevel * 2.05;
    this.waterSurface.position.y = waterY;
    this.waterFoamRing.position.y = waterY;
    this.waterVolume.scale.y = Math.max(0.02, waterY);
    this.waterVolume.position.y = waterY * 0.5;

    // Gentle wave ripples on the interior water plane
    const pos = this.waterSurfaceGeo.attributes.position as THREE.BufferAttribute;
    const amp = 0.016 + openUnplugged * 0.012;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const wave =
        Math.sin(vx * 3.1 + this.elapsed * 4.2) * amp +
        Math.cos(vz * 2.8 - this.elapsed * 3.6) * amp;
      pos.setY(i, wave);
    }
    pos.needsUpdate = true;
  }

  private updateParticles(dt: number): void {
    const alive: WaterParticle[] = [];
    for (const p of this.particles) {
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      const ratio = 1 - p.life / p.maxLife;
      p.mesh.scale.setScalar(Math.max(0.05, ratio));
      if (p.isSpark) {
        p.mesh.rotation.x += dt * 6;
        p.mesh.rotation.y += dt * 8;
      }
      alive.push(p);
    }
    this.particles = alive;
  }

  private updateCamera(dt: number): void {
    const swayX = Math.sin(this.elapsed * 0.65) * 0.06;
    const swayY = Math.cos(this.elapsed * 0.9) * 0.035;

    let shakeX = 0;
    let shakeY = 0;
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 1.15);
      shakeX = (Math.random() - 0.5) * this.cameraShake * 0.35;
      shakeY = (Math.random() - 0.5) * this.cameraShake * 0.35;
    }

    this.camera.position.set(swayX + shakeX, 1.56 + swayY + shakeY, 3.32);
    this.camera.lookAt(0, 1.18, -0.9);
  }

  private pushCallout(text: string, color: string): void {
    this.callouts.push({
      id: this.calloutCounter++,
      text,
      color,
      ttl: 1.45,
    });
    if (this.callouts.length > 3) {
      this.callouts.shift();
    }
  }

  private throttledHud(dt: number): void {
    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.065) {
      this.hudThrottle = 0;
      this.emitHud();
    }
  }

  private emitHud(): void {
    const openLeaks = this.leaks.filter((l) => !l.resolved).length;
    const waterPct = Math.round(this.waterLevel * 100);

    let statusLabel = `WELLE ${this.wave}${this.difficulty === 'endless' ? '' : '/3'} • WASSER ${waterPct}%`;
    if (this.waveTransitionTimer > 0) {
      statusLabel =
        this.wave === 3 ? 'BOSS-WELLE: HAIE & SCHWERTFISCHE!' : `WELLE ${this.wave} STARTET!`;
    } else if (waterPct >= 70) {
      statusLabel = `ALARM! WASSERSTAND ${waterPct}%`;
    }

    const totalWaves = 3;
    const progress =
      this.difficulty === 'endless'
        ? Math.min(1, this.waveLeaksPlugged / Math.max(1, this.waveTargetLeaks))
        : Math.min(
            1,
            ((this.wave - 1) +
              Math.min(1, this.waveLeaksPlugged / Math.max(1, this.waveTargetLeaks))) /
              totalWaves
          );

    this.onHudUpdate({
      discipline: '20000-leaks',
      score: this.score,
      coins: this.coins,
      combo: this.combo,
      maxCombo: this.maxCombo,
      speedKmh: waterPct,
      progress,
      distanceMeters: this.totalPlugged,
      timeRemaining:
        this.difficulty === 'endless' ? this.endlessLives : Math.ceil(this.waveTimeRemaining),
      hits: this.hits,
      dodged: this.totalPlugged,
      boostActive: this.combo >= 3,
      hitFlash: this.hitFlash,
      hitNonce: this.hitNonce,
      lensSplashNonce: this.lensSplashNonce,
      lensSplashIntensity: this.lensSplashIntensity,
      lensSprayRate: Math.min(0.85, openLeaks * 0.16),
      statusLabel,
      countdown: this.countdown,
      callouts: this.callouts.map(({ id, text, color }) => ({ id, text, color })),
      renderFps: this.renderFps,
      paused: this.paused,
    });
  }

  private finishRun(): void {
    if (this.finished) return;
    this.finished = true;

    if (this.isAudioOwner) {
      soundEngine.stopMusic();
      soundEngine.playVictory();
      highlightEngine.captureMoment(
        `Tiefsee-Mission gemeistert! (${this.totalPlugged} Lecks dicht)`,
        '1000 LECKS',
        this.score,
        0,
        '20000-leaks'
      );
    }

    const medal = computeMedalFromThresholds(this.score, this.config.medalThresholds);
    const { isNewHighscore, previousHighscore } = saveHighscore(
      '20000-leaks',
      this.difficulty,
      this.score
    );

    const result: RunResult = {
      discipline: '20000-leaks',
      difficulty: this.difficulty,
      score: this.score,
      coins: this.coins,
      maxCombo: this.maxCombo,
      dodged: this.totalPlugged,
      hits: this.hits,
      distanceMeters: this.totalPlugged,
      medal,
      isNewHighscore,
      previousHighscore,
      photos: highlightEngine.getPhotos(),
    };

    this.emitHud();
    this.onFinish(result);
  }
}
