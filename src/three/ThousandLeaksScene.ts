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

type AttackerKind = 'fish' | 'crab' | 'swordfish' | 'shark';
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
  deflectRing: THREE.Mesh;
  deflectRingMat: THREE.MeshBasicMaterial;
  holdGlowMesh: THREE.Mesh;
  holdGlowMat: THREE.MeshBasicMaterial;
  isHeld: boolean;
  holdGraceTimer: number;
  demoPinned: boolean;
  heldBy: LimbKey | 'torso' | null;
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
  jawPivot?: THREE.Object3D;
  clawLeft?: THREE.Object3D;
  clawRight?: THREE.Object3D;
  telegraphRing?: THREE.Mesh;
  state: 'circling' | 'approaching' | 'ramming' | 'lingering' | 'shocked' | 'retreating';
  targetSlots: LeakSlot[];
  startPos: THREE.Vector3;
  impactPos: THREE.Vector3;
  retreatPos: THREE.Vector3;
  t: number;
  duration: number;
  swimPhase: number;
  circleAngle: number;
  leakIds: number[];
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

interface SchoolFish {
  angle: number;
  radius: number;
  y: number;
  speed: number;
  bobPhase: number;
  scale: number;
  centerZ: number;
}

interface KelpStrand {
  mesh: THREE.Mesh;
  baseRotZ: number;
  phase: number;
  speed: number;
}

interface LeaksDifficultyConfig {
  waveDurations: [number, number, number];
  waveSalvoCounts: [number, number, number];
  waterRisePerLeak: number;
  singleSealSec: number;
  multiSealSec: number;
  snapRadius: number;
  medalThresholds: [number, number, number, number];
}

const LEAKS_TUNING: Record<TrackDifficulty, LeaksDifficultyConfig> = {
  basic: {
    waveDurations: [28, 32, 36],
    waveSalvoCounts: [3, 3, 3],
    waterRisePerLeak: 0.017,
    singleSealSec: 0.62,
    multiSealSec: 0.42,
    snapRadius: 0.38,
    medalThresholds: [1200, 2400, 3800, 5400],
  },
  intermediate: {
    waveDurations: [28, 32, 36],
    waveSalvoCounts: [4, 4, 3],
    waterRisePerLeak: 0.022,
    singleSealSec: 0.65,
    multiSealSec: 0.45,
    snapRadius: 0.36,
    medalThresholds: [1600, 3200, 4800, 6800],
  },
  advanced: {
    waveDurations: [26, 30, 35],
    waveSalvoCounts: [4, 4, 4],
    waterRisePerLeak: 0.028,
    singleSealSec: 0.68,
    multiSealSec: 0.48,
    snapRadius: 0.34,
    medalThresholds: [2100, 4000, 6000, 8400],
  },
  endless: {
    waveDurations: [28, 32, 36],
    waveSalvoCounts: [3, 4, 3],
    waterRisePerLeak: 0.023,
    singleSealSec: 0.65,
    multiSealSec: 0.45,
    snapRadius: 0.36,
    medalThresholds: [1800, 3600, 5600, 8200],
  },
};

// Crystal-clear Jules-Verne Glass Cube interior dimensions
const CUBE_HALF_W = 1.74;
const CUBE_HEIGHT = 2.76;
const CUBE_FRONT_Z = -1.38;
const CUBE_BACK_Z = 1.38;

const LEAK_SLOTS: LeakSlot[] = [
  // 0: Front upper center (Head / raised hands)
  {
    id: 0,
    wall: 'front',
    pos: new THREE.Vector3(0.0, 2.02, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.0,
    by: 0.84,
    allowCrab: false,
  },
  // 1: Front upper left (Left Hand)
  {
    id: 1,
    wall: 'front',
    pos: new THREE.Vector3(-0.92, 1.86, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: -0.52,
    by: 0.76,
    allowCrab: false,
  },
  // 2: Front upper right (Right Hand)
  {
    id: 2,
    wall: 'front',
    pos: new THREE.Vector3(0.92, 1.86, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.52,
    by: 0.76,
    allowCrab: false,
  },
  // 3: Front mid left (Left Hand / Elbow)
  {
    id: 3,
    wall: 'front',
    pos: new THREE.Vector3(-1.04, 1.32, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: -0.58,
    by: 0.54,
    allowCrab: true,
  },
  // 4: Front mid right (Right Hand / Elbow)
  {
    id: 4,
    wall: 'front',
    pos: new THREE.Vector3(1.04, 1.32, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.58,
    by: 0.54,
    allowCrab: true,
  },
  // 5: Front lower left (Left Foot / Knee)
  {
    id: 5,
    wall: 'front',
    pos: new THREE.Vector3(-0.74, 0.62, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: -0.42,
    by: 0.22,
    allowCrab: true,
  },
  // 6: Front lower right (Right Foot / Knee)
  {
    id: 6,
    wall: 'front',
    pos: new THREE.Vector3(0.74, 0.62, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.42,
    by: 0.22,
    allowCrab: true,
  },
  // 7: Left side glass mid (Left Hand reach)
  {
    id: 7,
    wall: 'left',
    pos: new THREE.Vector3(-CUBE_HALF_W + 0.025, 1.42, -0.58),
    normal: new THREE.Vector3(1, 0, 0),
    bx: -0.82,
    by: 0.58,
    allowCrab: true,
  },
  // 8: Right side glass mid (Right Hand reach)
  {
    id: 8,
    wall: 'right',
    pos: new THREE.Vector3(CUBE_HALF_W - 0.025, 1.42, -0.58),
    normal: new THREE.Vector3(-1, 0, 0),
    bx: 0.82,
    by: 0.58,
    allowCrab: true,
  },
  // 9: Front center mid-torso (Torso / Head duck)
  {
    id: 9,
    wall: 'front',
    pos: new THREE.Vector3(0.0, 1.24, CUBE_FRONT_Z + 0.025),
    normal: new THREE.Vector3(0, 0, 1),
    bx: 0.0,
    by: 0.50,
    allowCrab: true,
  },
];

// Iconic 5-point Twister patterns (Star, Cross, Spread) for Shark Boss & multi-salvos
const TWISTER_PATTERNS_5: number[][] = [
  [1, 2, 9, 5, 6], // Top-Left, Top-Right, Center, Bottom-Left, Bottom-Right!
  [0, 3, 4, 5, 6], // Head, Mid-Left, Mid-Right, Bottom-Left, Bottom-Right!
];

function createTropicalSandCausticsTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Warm sunlit tropical lagoon sand base
    ctx.fillStyle = '#c8b282';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle aqua tint & sand ripples
    const tint = ctx.createLinearGradient(0, 0, 256, 256);
    tint.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
    tint.addColorStop(0.5, 'rgba(34, 211, 238, 0.16)');
    tint.addColorStop(1, 'rgba(14, 165, 233, 0.26)');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, 256, 256);

    // Dancing golden-aqua caustic light cells
    for (let i = 0; i < 46; i++) {
      const x = (i * 71) % 256;
      const y = (i * 119) % 256;
      const r = 18 + (i % 5) * 11;
      const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
      grad.addColorStop(0, 'rgba(254, 249, 195, 0.56)');
      grad.addColorStop(0.45, 'rgba(125, 249, 255, 0.34)');
      grad.addColorStop(1, 'rgba(125, 249, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(255, 253, 224, 0.45)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 14; i++) {
      ctx.beginPath();
      const sy = (i / 14) * 256;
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
  tex.repeat.set(5, 5);
  return tex;
}

function createWaterCausticsTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 40; i++) {
      const x = (i * 67) % 256;
      const y = (i * 109) % 256;
      const r = 20 + (i % 4) * 12;
      const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
      grad.addColorStop(0, 'rgba(224, 249, 255, 0.55)');
      grad.addColorStop(0.55, 'rgba(103, 232, 249, 0.24)');
      grad.addColorStop(1, 'rgba(14, 165, 233, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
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
    ctx.fillStyle = '#243b4d';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#47667d';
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

    for (let y = 16; y < 256; y += 32) {
      for (let x = 16; x < 256; x += 32) {
        ctx.fillStyle = '#142636';
        ctx.fillRect(x - 9, y - 9, 18, 18);
      }
    }
    ctx.fillStyle = '#d9a441';
    for (let y = 0; y <= 256; y += 64) {
      for (let x = 0; x <= 256; x += 64) {
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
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

    const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, 88);
    core.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    core.addColorStop(0.24, 'rgba(186, 248, 255, 0.88)');
    core.addColorStop(0.55, 'rgba(56, 189, 248, 0.30)');
    core.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, 88, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(240, 253, 255, 0.96)';
    ctx.lineCap = 'round';
    const rays = 12;
    for (let i = 0; i < rays; i++) {
      const baseAngle = (i / rays) * Math.PI * 2 + (i % 2) * 0.13;
      ctx.lineWidth = i % 2 === 0 ? 3.5 : 2.1;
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

    ctx.strokeStyle = 'rgba(224, 249, 255, 0.68)';
    ctx.lineWidth = 1.7;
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
  return new THREE.CanvasTexture(canvas);
}

function createGaugeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 6;
    ctx.stroke();

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.strokeStyle = i >= 9 ? '#dc2626' : '#1e293b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(64 + Math.cos(a) * 42, 64 + Math.sin(a) * 42);
      ctx.lineTo(64 + Math.cos(a) * 52, 64 + Math.sin(a) * 52);
      ctx.stroke();
    }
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

function createOceanSkyDomeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Bright sunlit tropical coral lagoon vertical gradient (bright turquoise zenith -> azure -> rich reef blue)
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#aef6ff'); // Sunlit surface shimmer
    grad.addColorStop(0.24, '#38d3f2'); // Bright tropical turquoise
    grad.addColorStop(0.52, '#0ea5d9'); // Vibrant sunlit azure
    grad.addColorStop(0.78, '#0b6fa4'); // Clear lagoon blue
    grad.addColorStop(1.0, '#094b78'); // Reef floor horizon
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 1000 Lecks — Authentic Kinect Adventures! "20,000 Leaks" Twister Multi-Plug
 * & Bright Tropical Coral Lagoon Edition.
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
  private sandCausticsTex!: THREE.CanvasTexture;
  private waterCausticsTex!: THREE.CanvasTexture;
  private floorTex!: THREE.CanvasTexture;
  private crackTex!: THREE.CanvasTexture;
  private gaugeTex!: THREE.CanvasTexture;
  private oceanSkyTex!: THREE.CanvasTexture;

  private sunbeams: THREE.Mesh[] = [];
  private kelpStrands: KelpStrand[] = [];
  private gaugeGlowMats: THREE.MeshStandardMaterial[] = [];
  private treasureGlowLight!: THREE.PointLight;
  private bubbleInstances!: THREE.InstancedMesh;
  private ambientBubbles: AmbientBubble[] = [];
  private schoolFishInstances!: THREE.InstancedMesh;
  private schoolFish: SchoolFish[] = [];
  private readonly dummy = new THREE.Object3D();

  // Rising interior water
  private waterSurface!: THREE.Mesh;
  private waterSurfaceGeo!: THREE.PlaneGeometry;
  private waterVolume!: THREE.Mesh;
  private waterFoamRing!: THREE.Mesh;
  private waterLevel = 0.04; // 0..1

  // Golden central Pressure-Seal Ring (appears when ALL active leaks are held simultaneously!)
  private sealRingGroup!: THREE.Group;
  private sealOuterRing!: THREE.Mesh;
  private sealFillDisc!: THREE.Mesh;
  private sealFillMat!: THREE.MeshBasicMaterial;
  private salvoSealProgress = 0; // 0..1

  // Gameplay entities
  private leaks: LeakInstance[] = [];
  private attackers: SeaAttacker[] = [];
  private particles: WaterParticle[] = [];
  private nextEntityId = 1;

  // Shared particle/leak geometries & materials
  private dropGeo!: THREE.SphereGeometry;
  private sparkGeo!: THREE.OctahedronGeometry;
  private dropMat!: THREE.MeshBasicMaterial;
  private deflectMat!: THREE.MeshBasicMaterial;
  private sparkMatCyan!: THREE.MeshBasicMaterial;
  private sparkMatGold!: THREE.MeshBasicMaterial;
  private sparkMatLime!: THREE.MeshBasicMaterial;
  private crackGeo!: THREE.PlaneGeometry;

  // Wave & Salvo State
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
  private waveTimeRemaining = 28;
  private waveSalvosSpawned = 0;
  private waveTargetSalvos = 3;
  private waveSalvosCleared = 0;
  private waveTransitionTimer = 0;
  private salvoCooldown = 0.9;
  private twisterPhotoTakenThisSalvo = false;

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

  // Demo-mode intuitive mouse & keyboard helpers (click or Space/Enter/1-5 pins a leak!)
  private demoPointerActive = false;
  private demoPointerBx = 0;
  private demoPointerBy = 0.55;

  // Bound listeners
  private handleResizeBound: () => void;
  private handlePointerMoveBound: (e: PointerEvent) => void;
  private handlePointerDownBound: (e: PointerEvent) => void;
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
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Bright Sunlit Tropical Coral Lagoon Scene (crisp clarity, lower fog for coral & creature pop)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b96cc);
    this.scene.fog = new THREE.FogExp2(0x0d749c, 0.0135);

    // Camera
    const fov = this.isSplitscreen ? 60 : 54;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 100);
    this.camera.position.set(0, 1.56, 3.34);
    this.camera.lookAt(0, 1.18, -0.9);

    this.initSharedAssets();
    this.buildLighting();
    this.buildTropicalLagoonWorld();
    this.buildObservationCube();
    this.buildRisingWater();
    this.buildPressureSealIndicator();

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

    // Event listeners
    this.handleResizeBound = () => this.onResize();
    this.handlePointerMoveBound = (e: PointerEvent) => this.onPointerMove(e);
    this.handlePointerDownBound = (e: PointerEvent) => this.onPointerDown(e);
    this.handleKeyDownBound = (e: KeyboardEvent) => this.onKeyDown(e);

    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMoveBound);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDownBound);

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

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.isAudioOwner) {
      soundEngine.stopMusic();
    }

    for (const leak of this.leaks) {
      this.disposeLeakVisuals(leak);
    }
    this.leaks = [];

    for (const attacker of this.attackers) {
      if (attacker.telegraphRing) {
        this.scene.remove(attacker.telegraphRing);
        attacker.telegraphRing.geometry.dispose();
        (attacker.telegraphRing.material as THREE.Material).dispose();
      }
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
    this.sandCausticsTex = this.trackTex(createTropicalSandCausticsTexture());
    this.waterCausticsTex = this.trackTex(createWaterCausticsTexture());
    this.floorTex = this.trackTex(createFloorGrateTexture());
    this.crackTex = this.trackTex(createCrackTexture());
    this.gaugeTex = this.trackTex(createGaugeTexture());
    this.oceanSkyTex = this.trackTex(createOceanSkyDomeTexture());

    this.dropGeo = this.trackGeo(new THREE.SphereGeometry(0.038, 7, 6));
    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.06, 0));
    this.crackGeo = this.trackGeo(new THREE.PlaneGeometry(0.68, 0.68));

    this.dropMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0f9ff,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.deflectMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x86efac,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.sparkMatCyan = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.96 })
    );
    this.sparkMatGold = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.98 })
    );
    this.sparkMatLime = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.96 })
    );
  }

  private buildLighting(): void {
    // Balanced sunlit tropical lagoon hemisphere (crisp light/shadow separation)
    const hemi = new THREE.HemisphereLight(0xbaf6ff, 0x16536b, 1.15);
    this.scene.add(hemi);

    // Strong golden sunlight piercing from ocean surface above
    const sunDown = new THREE.DirectionalLight(0xfffbeb, 2.75);
    sunDown.position.set(5, 16, 4);
    this.scene.add(sunDown);

    // Warm Nautilus brass cabin lamp
    const cabinLight = new THREE.PointLight(0xfde68a, 1.65, 8.5, 1.5);
    cabinLight.position.set(0, 2.48, 0.45);
    this.scene.add(cabinLight);

    // Bright turquoise lagoon bounce from front
    const lagoonBounce = new THREE.PointLight(0x38e8ff, 1.95, 16, 1.3);
    lagoonBounce.position.set(0, 1.7, -3.8);
    this.scene.add(lagoonBounce);
  }

  private buildTropicalLagoonWorld(): void {
    // 1. Bright Tropical Azure-Turquoise Ocean Dome
    const domeGeo = this.trackGeo(new THREE.SphereGeometry(56, 24, 18));
    const domeMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: this.oceanSkyTex,
        side: THREE.BackSide,
      })
    );
    this.scene.add(new THREE.Mesh(domeGeo, domeMat));

    // Bright Sunlit Surface Shimmer overhead
    const surfaceDiscGeo = this.trackGeo(new THREE.CircleGeometry(28, 28));
    const surfaceDiscMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0faff,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const surfaceDisc = new THREE.Mesh(surfaceDiscGeo, surfaceDiscMat);
    surfaceDisc.rotation.x = Math.PI / 2;
    surfaceDisc.position.set(0, 21, -8);
    this.scene.add(surfaceDisc);

    // 2. Dancing Golden-Aqua Sunbeams (God Rays)
    const rayGeo = this.trackGeo(new THREE.CylinderGeometry(0.55, 2.7, 23, 12, 1, true));
    const rayPositions: [number, number, number, number][] = [
      [-7.0, 9.5, -8.5, 0.16],
      [-2.6, 10.0, -7.2, 0.08],
      [1.8, 10.2, -8.0, -0.06],
      [6.4, 9.6, -9.5, -0.15],
      [-4.2, 9.8, -14.0, 0.11],
      [4.8, 9.4, -14.8, -0.12],
      [0.0, 10.5, -12.0, 0.02],
    ];
    for (let i = 0; i < rayPositions.length; i++) {
      const [rx, ry, rz, rotZ] = rayPositions[i];
      const rayMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? 0xfef9c3 : 0x99f6ff,
          transparent: true,
          opacity: 0.13,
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

    // 3. Sunlit Golden Sandy Seabed with Scrolling Caustics
    const seabedGeo = this.trackGeo(new THREE.PlaneGeometry(84, 84, 28, 28));
    seabedGeo.rotateX(-Math.PI / 2);
    const posAttr = seabedGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const dist = Math.hypot(x, z);
      const undulation =
        Math.sin(x * 0.22) * Math.cos(z * 0.18) * 0.62 +
        Math.max(0, (dist - 5.5) * 0.055);
      posAttr.setY(i, -1.35 + undulation);
    }
    seabedGeo.computeVertexNormals();
    const seabedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6d3a3,
        map: this.sandCausticsTex,
        roughness: 0.82,
        metalness: 0.04,
      })
    );
    this.scene.add(new THREE.Mesh(seabedGeo, seabedMat));

    // 4. Vivid Tropical Coral Reefs & Swaying Kelp
    this.buildCoralReefs();

    // 5. Sunken Wooden Galleon & Glowing Treasure Chest
    this.buildSunkenGalleonAndTreasure();

    // 6. Colorful Tropical Background Fish Schools (InstancedMesh)
    this.buildFishSchools();

    // 7. Rising Shimmering Bubbles (InstancedMesh)
    const bubbleCount = this.isSplitscreen ? 85 : 145;
    const bGeo = this.trackGeo(new THREE.SphereGeometry(0.055, 7, 6));
    const bMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0faff,
        transparent: true,
        opacity: 0.65,
      })
    );
    this.bubbleInstances = new THREE.InstancedMesh(bGeo, bMat, bubbleCount);
    for (let i = 0; i < bubbleCount; i++) {
      const angle = (i / bubbleCount) * Math.PI * 2 + Math.random() * 0.5;
      const radius = 3.1 + Math.random() * 14;
      this.ambientBubbles.push({
        x: Math.cos(angle) * radius,
        y: -1.0 + Math.random() * 11,
        z: -2.2 - Math.abs(Math.sin(angle) * radius),
        speed: 0.48 + Math.random() * 0.92,
        wobblePhase: Math.random() * Math.PI * 2,
        scale: 0.45 + Math.random() * 1.15,
      });
    }
    this.scene.add(this.bubbleInstances);
  }

  private buildCoralReefs(): void {
    const rockMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b7a8c,
        roughness: 0.85,
        flatShading: true,
      })
    );
    const coralPalette = [0xf43f5e, 0xfb923c, 0xc084fc, 0x2dd4bf, 0xfacc15, 0xf472b6];
    const coralMats = coralPalette.map((hex) =>
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.28,
          roughness: 0.48,
          flatShading: true,
        })
      )
    );
    const kelpMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x15803d,
        emissiveIntensity: 0.26,
        roughness: 0.62,
        side: THREE.DoubleSide,
      })
    );

    const rockGeo = this.trackGeo(new THREE.DodecahedronGeometry(1.15, 1));
    const branchGeo = this.trackGeo(new THREE.CylinderGeometry(0.065, 0.15, 1.0, 6));
    const anemoneGeo = this.trackGeo(new THREE.SphereGeometry(0.3, 8, 6));
    const kelpGeo = this.trackGeo(new THREE.PlaneGeometry(0.3, 2.6, 1, 5));
    kelpGeo.translate(0, 1.3, 0);

    const reefCoords: [number, number, number, number][] = [
      [-4.6, -1.1, -4.4, 1.2],
      [4.8, -1.1, -4.6, 1.28],
      [-7.4, -0.9, -8.4, 1.65],
      [7.6, -0.9, -9.0, 1.58],
      [-2.8, -1.2, -9.6, 1.15],
      [3.4, -1.2, -10.2, 1.2],
      [-5.9, -1.0, -1.9, 0.98],
      [6.0, -1.0, -2.1, 0.98],
    ];

    reefCoords.forEach(([x, y, z, scale], idx) => {
      const cluster = new THREE.Group();
      cluster.position.set(x, y, z);

      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.scale.set(scale * 1.35, scale * 0.72, scale * 1.1);
      cluster.add(rock);

      for (let b = 0; b < 5; b++) {
        const cMat = coralMats[(idx + b) % coralMats.length];
        const branch = new THREE.Mesh(branchGeo, cMat);
        const a = (b / 5) * Math.PI * 2 + idx * 0.7;
        branch.position.set(Math.cos(a) * 0.48 * scale, 0.54 * scale, Math.sin(a) * 0.48 * scale);
        branch.rotation.z = (b % 2 === 0 ? 1 : -1) * (0.22 + b * 0.07);
        branch.rotation.x = Math.cos(a) * 0.18;
        branch.scale.setScalar(0.78 + (b % 3) * 0.22);
        cluster.add(branch);

        const cap = new THREE.Mesh(anemoneGeo, cMat);
        cap.position.set(
          branch.position.x + Math.sin(-branch.rotation.z) * 0.44,
          branch.position.y + 0.5,
          branch.position.z
        );
        cap.scale.set(1.05, 0.62, 1.05);
        cluster.add(cap);
      }

      for (let k = 0; k < 2; k++) {
        const kelp = new THREE.Mesh(kelpGeo, kelpMat);
        kelp.position.set((k === 0 ? -0.72 : 0.76) * scale, 0.1, (k === 0 ? 0.3 : -0.35) * scale);
        kelp.scale.set(1, 0.85 + ((idx + k) % 3) * 0.34, 1);
        kelp.rotation.y = idx + k * 1.4;
        cluster.add(kelp);
        this.kelpStrands.push({
          mesh: kelp,
          baseRotZ: k === 0 ? 0.06 : -0.06,
          phase: idx * 1.3 + k * 2.1,
          speed: 1.4 + (idx % 3) * 0.3,
        });
      }

      this.scene.add(cluster);
    });
  }

  private buildSunkenGalleonAndTreasure(): void {
    // 1. Sunken Wooden Galleon on left reef horizon
    const wreck = new THREE.Group();
    wreck.position.set(-6.4, -0.5, -16.8);
    wreck.rotation.y = 0.52;
    wreck.rotation.z = -0.14;

    const hullMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c3c24,
        roughness: 0.9,
        flatShading: true,
      })
    );
    const trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb47b34,
        roughness: 0.6,
        metalness: 0.35,
      })
    );

    const hull = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(8.5, 2.3, 2.8)), hullMat);
    hull.position.set(0, 0.85, 0);
    wreck.add(hull);

    const bow = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(1.75, 3.8, 5)), hullMat);
    bow.rotation.z = -Math.PI / 2;
    bow.position.set(5.9, 1.05, 0);
    wreck.add(bow);

    const mast = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.14, 0.22, 8.6, 8)), hullMat);
    mast.position.set(-0.6, 5.1, 0);
    mast.rotation.z = 0.16;
    wreck.add(mast);

    const yard = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 4.8, 6)), hullMat);
    yard.rotation.z = Math.PI / 2 + 0.22;
    yard.position.set(-1.1, 7.1, 0);
    wreck.add(yard);

    const sternDeck = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.6, 1.1, 2.9)), trimMat);
    sternDeck.position.set(-3.1, 2.35, 0);
    wreck.add(sternDeck);

    const portMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.72 })
    );
    const portGeo = this.trackGeo(new THREE.CircleGeometry(0.24, 10));
    for (let i = -2; i <= 2; i++) {
      const p = new THREE.Mesh(portGeo, portMat);
      p.position.set(i * 1.45, 1.15, 1.42);
      wreck.add(p);
    }
    this.scene.add(wreck);

    // 2. Glowing Sunken Treasure Chest on right sandy seabed!
    const chest = new THREE.Group();
    chest.position.set(4.1, -1.05, -7.2);
    chest.rotation.y = -0.58;

    const chestBase = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.25, 0.65, 0.78)), hullMat);
    chestBase.position.y = 0.32;
    chest.add(chestBase);

    const chestBand = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(1.3, 0.14, 0.82)), trimMat);
    chestBand.position.y = 0.56;
    chest.add(chestBand);

    // Open hinged lid
    const lid = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.39, 0.39, 1.25, 10, 1, false, 0, Math.PI)), hullMat);
    lid.rotation.z = Math.PI / 2;
    lid.rotation.x = -0.82;
    lid.position.set(0, 0.74, -0.34);
    chest.add(lid);

    // Radiant golden treasure pile inside!
    const goldMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.95,
        metalness: 0.7,
        roughness: 0.25,
      })
    );
    const goldMound = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.45, 10, 8)), goldMat);
    goldMound.scale.set(1.25, 0.52, 0.78);
    goldMound.position.set(0, 0.62, 0);
    chest.add(goldMound);

    this.treasureGlowLight = new THREE.PointLight(0xfde047, 2.0, 6.5, 1.6);
    this.treasureGlowLight.position.set(4.1, -0.1, -6.9);
    this.scene.add(this.treasureGlowLight);
    this.scene.add(chest);
  }

  private buildFishSchools(): void {
    const count = this.isSplitscreen ? 22 : 36;
    const fishGeo = this.trackGeo(new THREE.ConeGeometry(0.14, 0.44, 6));
    fishGeo.rotateX(Math.PI / 2);
    const fishMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.22,
        roughness: 0.35,
      })
    );
    this.schoolFishInstances = new THREE.InstancedMesh(fishGeo, fishMat, count);
    const schoolColors = [
      new THREE.Color(0xfacc15),
      new THREE.Color(0xfb923c),
      new THREE.Color(0x38bdf8),
      new THREE.Color(0xf472b6),
      new THREE.Color(0x4ade80),
    ];

    for (let i = 0; i < count; i++) {
      const f: SchoolFish = {
        angle: (i / count) * Math.PI * 2,
        radius: 5.2 + (i % 5) * 1.45,
        y: 0.4 + (i % 6) * 0.78,
        speed: (i % 2 === 0 ? 1 : -1) * (0.28 + (i % 4) * 0.08),
        bobPhase: i * 0.9,
        scale: 0.65 + (i % 4) * 0.16,
        centerZ: -8.5 - (i % 3) * 2.5,
      };
      this.schoolFish.push(f);
      this.schoolFishInstances.setColorAt(i, schoolColors[i % schoolColors.length]);
    }
    if (this.schoolFishInstances.instanceColor) {
      this.schoolFishInstances.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.schoolFishInstances);
  }

  private buildObservationCube(): void {
    const cubeGroup = new THREE.Group();

    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6a63e,
        metalness: 0.86,
        roughness: 0.19,
      })
    );
    const darkSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e2c3a,
        metalness: 0.78,
        roughness: 0.3,
      })
    );
    const floorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.floorTex,
        metalness: 0.58,
        roughness: 0.42,
      })
    );
    const glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xbaf6ff,
        transparent: true,
        opacity: 0.11,
        roughness: 0.06,
        metalness: 0.08,
        reflectivity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CUBE_HALF_W * 2 + 0.24, 0.16, CUBE_BACK_Z - CUBE_FRONT_Z + 0.24)),
      floorMat
    );
    floor.position.set(0, -0.08, 0);
    cubeGroup.add(floor);

    const underGlow = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CUBE_HALF_W * 2 + 0.08, 0.04, CUBE_BACK_Z - CUBE_FRONT_Z + 0.08)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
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

      for (const cy of [0.14, CUBE_HEIGHT * 0.5, CUBE_HEIGHT - 0.12]) {
        const collar = new THREE.Mesh(
          this.trackGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.12, 12)),
          darkSteelMat
        );
        collar.position.set(cx, cy, cz);
        cubeGroup.add(collar);
      }
    }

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

    // Instanced Rivets
    const rivetGeo = this.trackGeo(new THREE.SphereGeometry(0.026, 6, 5));
    const rivets = new THREE.InstancedMesh(rivetGeo, darkSteelMat, 36);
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

    // Brass Corner Pressure Gauges
    const gaugeBodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 16));
    const gaugeFaceGeo = this.trackGeo(new THREE.CircleGeometry(0.15, 16));
    const gaugeFaceMat = this.trackMat(new THREE.MeshBasicMaterial({ map: this.gaugeTex }));
    const gaugeCoords: [number, number, number][] = [
      [-CUBE_HALF_W + 0.18, 2.24, CUBE_FRONT_Z + 0.12],
      [CUBE_HALF_W - 0.18, 2.24, CUBE_FRONT_Z + 0.12],
    ];
    for (const [gx, gy, gz] of gaugeCoords) {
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

    // Crystal-Clear Reflective Glass Panels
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
        emissive: 0x0284c7,
        emissiveIntensity: 0.3,
        map: this.waterCausticsTex,
        transparent: true,
        opacity: 0.58,
        roughness: 0.12,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })
    );
    this.waterSurface = new THREE.Mesh(this.waterSurfaceGeo, surfaceMat);
    this.waterSurface.position.set(0, 0.05, 0);
    this.scene.add(this.waterSurface);

    const volMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.22,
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

    const foamMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf0f9ff,
        transparent: true,
        opacity: 0.78,
      })
    );
    this.waterFoamRing = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(innerW, 0.032, 0.035)),
      foamMat
    );
    this.waterFoamRing.position.set(0, 0.05, CUBE_FRONT_Z + 0.05);
    this.scene.add(this.waterFoamRing);
  }

  /**
   * Bright golden central Pressure-Seal Ring that charges rapidly when ALL active
   * leaks in the salvo are held simultaneously -> triggers KA-PLOPP!
   */
  private buildPressureSealIndicator(): void {
    this.sealRingGroup = new THREE.Group();
    this.sealRingGroup.position.set(0, 1.48, CUBE_FRONT_Z + 0.09);
    this.sealRingGroup.visible = false;

    const outerGeo = this.trackGeo(new THREE.RingGeometry(0.42, 0.50, 36));
    const outerMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.sealOuterRing = new THREE.Mesh(outerGeo, outerMat);
    this.sealRingGroup.add(this.sealOuterRing);

    const fillGeo = this.trackGeo(new THREE.CircleGeometry(0.41, 32));
    this.sealFillMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.sealFillDisc = new THREE.Mesh(fillGeo, this.sealFillMat);
    this.sealFillDisc.scale.setScalar(0.01);
    this.sealRingGroup.add(this.sealFillDisc);

    this.scene.add(this.sealRingGroup);
  }

  // --- Characterful Animated 3D Sea Attackers ---

  private buildAttackerMesh(kind: AttackerKind): {
    group: THREE.Group;
    tailPivot: THREE.Object3D;
    jawPivot?: THREE.Object3D;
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
        roughness: 0.32,
      });
      const stripeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 10), bodyMat);
      body.scale.set(0.68, 0.94, 1.48);
      group.add(body);

      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 12), stripeMat);
      stripe.rotation.x = Math.PI / 2;
      stripe.position.z = 0.04;
      group.add(stripe);

      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.28, 4), bodyMat);
      dorsal.position.set(0, 0.28, -0.04);
      dorsal.rotation.x = -0.35;
      group.add(dorsal);

      for (const sx of [-0.15, 0.15]) {
        const eyeWhite = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), stripeMat);
        eyeWhite.position.set(sx, 0.07, 0.28);
        group.add(eyeWhite);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 6), eyeMat);
        eye.position.set(sx * 1.12, 0.07, 0.32);
        group.add(eye);
      }

      tailPivot.position.set(0, 0, -0.38);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.36, 4), bodyMat);
      tail.rotation.x = Math.PI / 2;
      tail.scale.set(0.32, 1, 1);
      tail.position.z = -0.15;
      tailPivot.add(tail);
      group.add(tailPivot);

      return { group, tailPivot };
    }

    if (kind === 'crab') {
      const shellMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0x991b1b,
        emissiveIntensity: 0.24,
        roughness: 0.32,
      });
      const clawMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        emissive: 0x9a3412,
        emissiveIntensity: 0.24,
        roughness: 0.32,
      });
      const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });

      const shell = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 8), shellMat);
      shell.scale.set(1.3, 0.56, 0.94);
      group.add(shell);

      for (const sx of [-0.14, 0.14]) {
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.16, 6), shellMat);
        stalk.position.set(sx, 0.2, 0.24);
        group.add(stalk);
        const eyeW = new THREE.Mesh(new THREE.SphereGeometry(0.058, 8, 6), whiteMat);
        eyeW.position.set(sx, 0.29, 0.25);
        group.add(eyeW);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 6), eyeMat);
        eye.position.set(sx, 0.29, 0.295);
        group.add(eye);
      }

      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.018, 0.36, 6), shellMat);
          leg.position.set(side * 0.4, -0.06, -0.14 + i * 0.14);
          leg.rotation.z = side * 0.98;
          group.add(leg);
        }
      }

      const clawLeft = new THREE.Group();
      clawLeft.position.set(-0.38, 0.06, 0.28);
      const clMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), clawMat);
      clMesh.scale.set(0.85, 0.78, 1.4);
      clawLeft.add(clMesh);
      group.add(clawLeft);

      const clawRight = new THREE.Group();
      clawRight.position.set(0.38, 0.06, 0.28);
      const crMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), clawMat);
      crMesh.scale.set(0.85, 0.78, 1.4);
      clawRight.add(crMesh);
      group.add(clawRight);

      group.add(tailPivot);
      return { group, tailPivot, clawLeft, clawRight };
    }

    if (kind === 'shark') {
      // Giant Shark Boss with animated opening jaw & teeth!
      const topMat = new THREE.MeshStandardMaterial({
        color: 0x476b8c,
        emissive: 0x163452,
        emissiveIntensity: 0.28,
        roughness: 0.3,
        metalness: 0.22,
      });
      const bellyMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 });
      const mouthMat = new THREE.MeshBasicMaterial({ color: 0x7f1d1d });
      const toothMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

      const body = new THREE.Mesh(new THREE.SphereGeometry(0.56, 14, 10), topMat);
      body.scale.set(0.85, 0.88, 2.45);
      group.add(body);

      const belly = new THREE.Mesh(new THREE.SphereGeometry(0.48, 12, 8), bellyMat);
      belly.scale.set(0.78, 0.54, 2.05);
      belly.position.set(0, -0.17, 0.08);
      group.add(belly);

      // Animated lower jaw + white teeth!
      const jawPivot = new THREE.Group();
      jawPivot.position.set(0, -0.18, 0.65);
      const jawMesh = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.14, 0.56), bellyMat);
      jawMesh.position.set(0, -0.04, 0.24);
      jawPivot.add(jawMesh);
      const mouthInside = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.44), mouthMat);
      mouthInside.position.set(0, 0.02, 0.22);
      jawPivot.add(mouthInside);
      for (let t = -2; t <= 2; t++) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.1, 4), toothMat);
        tooth.position.set(t * 0.095, 0.06, 0.46);
        jawPivot.add(tooth);
      }
      group.add(jawPivot);

      // Tall Dorsal Fin
      const dorsal = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.78, 4), topMat);
      dorsal.scale.set(0.32, 1, 1.15);
      dorsal.position.set(0, 0.66, -0.14);
      dorsal.rotation.x = -0.32;
      group.add(dorsal);

      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.78, 4), topMat);
        fin.rotation.z = side * 1.25;
        fin.rotation.y = -side * 0.35;
        fin.scale.set(0.3, 1, 0.9);
        fin.position.set(side * 0.56, -0.12, 0.16);
        group.add(fin);
      }

      for (const sx of [-0.3, 0.3]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), eyeMat);
        eye.position.set(sx, 0.12, 0.88);
        group.add(eye);
      }

      tailPivot.position.set(0, 0, -1.22);
      const tailTop = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.88, 4), topMat);
      tailTop.scale.set(0.26, 1, 1);
      tailTop.position.set(0, 0.22, -0.3);
      tailTop.rotation.x = -0.55;
      tailPivot.add(tailTop);
      const tailBot = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.58, 4), topMat);
      tailBot.scale.set(0.26, 1, 1);
      tailBot.position.set(0, -0.18, -0.24);
      tailBot.rotation.x = Math.PI + 0.55;
      tailPivot.add(tailBot);
      group.add(tailPivot);

      return { group, tailPivot, jawPivot };
    }

    // Swordfish Torpedo Attacker
    const swordMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      emissive: 0x0369a1,
      emissiveIntensity: 0.34,
      metalness: 0.45,
      roughness: 0.24,
    });
    const billMat = new THREE.MeshStandardMaterial({
      color: 0xf0f9ff,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.38,
      metalness: 0.6,
      roughness: 0.18,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    const body = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 10), swordMat);
    body.scale.set(0.72, 0.85, 2.55);
    group.add(body);

    const bill = new THREE.Mesh(new THREE.ConeGeometry(0.055, 1.25, 8), billMat);
    bill.rotation.x = Math.PI / 2;
    bill.position.set(0, 0.02, 1.38);
    group.add(bill);

    const sail = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.78, 4), billMat);
    sail.scale.set(0.2, 1, 1.4);
    sail.position.set(0, 0.48, 0.05);
    sail.rotation.x = -0.4;
    group.add(sail);

    for (const sx of [-0.19, 0.19]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), eyeMat);
      eye.position.set(sx, 0.08, 0.6);
      group.add(eye);
    }

    tailPivot.position.set(0, 0, -0.86);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.68, 4), swordMat);
    tail.rotation.x = Math.PI / 2;
    tail.scale.set(0.24, 1, 1);
    tail.position.z = -0.28;
    tailPivot.add(tail);
    group.add(tailPivot);

    return { group, tailPivot };
  }

  // --- Wave & Synchronized Salvo Spawning ---

  private setupWave(waveNum: number, showBanner: boolean): void {
    this.wave = waveNum;
    const waveIdx = Math.min(2, waveNum - 1);
    const endlessExtra = this.difficulty === 'endless' && waveNum > 3 ? 1 : 0;

    this.waveTimeRemaining = this.config.waveDurations[waveIdx];
    this.waveTargetSalvos = this.config.waveSalvoCounts[waveIdx] + endlessExtra;
    this.waveSalvosSpawned = 0;
    this.waveSalvosCleared = 0;
    this.salvoCooldown = showBanner ? 1.8 : 0.75;
    this.salvoSealProgress = 0;
    this.twisterPhotoTakenThisSalvo = false;

    if (showBanner) {
      this.waveTransitionTimer = 2.0;
      this.waterLevel = Math.max(0.04, this.waterLevel - 0.30);
      const label =
        waveNum === 2
          ? 'WELLE 2 — SCHWERTFISCHE & KRABBEN!'
          : waveNum === 3
            ? 'WELLE 3 — HAI-BOSS TWISTER!'
            : `ENDLOS-WELLE ${waveNum}!`;
      this.pushCallout(label, waveNum >= 3 ? '#f43f5e' : '#38bdf8');
    }
  }

  private spawnNextSalvo(): void {
    this.waveSalvosSpawned++;
    this.salvoSealProgress = 0;
    this.twisterPhotoTakenThisSalvo = false;

    // Determine salvo size & attacker composition by wave!
    if (this.wave === 1) {
      // Wave 1: 1-2 leaks (Crabs & Reef Fish)
      const count = this.waveSalvosSpawned === 1 ? 1 : 2;
      const chosen = this.pickDistinctSlots(count, false);
      chosen.forEach((slot, i) => {
        const kind: AttackerKind = slot.allowCrab && (i % 2 === 1 || Math.random() < 0.48) ? 'crab' : 'fish';
        this.spawnSingleAttacker(kind, [slot], false, i * 0.25);
      });
      return;
    }

    if (this.wave === 2) {
      // Wave 2: 2-4 simultaneous leaks (Swordfish, Crabs, and a 3-leak Shark Boss finale!)
      const isSharkFinale = this.waveSalvosSpawned === this.waveTargetSalvos;
      if (isSharkFinale) {
        const slots = this.pickDistinctSlots(3, true);
        this.spawnSharkBossSalvo(slots);
      } else {
        const count = this.waveSalvosSpawned === 1 ? 2 : 3;
        const chosen = this.pickDistinctSlots(count, false);
        chosen.forEach((slot, i) => {
          const kind: AttackerKind =
            i === 0 ? 'swordfish' : slot.allowCrab && Math.random() < 0.55 ? 'crab' : 'swordfish';
          this.spawnSingleAttacker(kind, [slot], false, i * 0.22);
        });
      }
      return;
    }

    // Wave 3+: Giant Shark Boss tearing open 4-5 simultaneous Twister leaks + Swordfish!
    const isBigShark = this.waveSalvosSpawned % 2 === 1 || this.waveSalvosSpawned === this.waveTargetSalvos;
    if (isBigShark) {
      const want5 = this.waveSalvosSpawned >= 2 || this.difficulty !== 'basic';
      if (want5) {
        const pattern = TWISTER_PATTERNS_5[this.waveSalvosSpawned % TWISTER_PATTERNS_5.length];
        const slots = pattern.map((id) => LEAK_SLOTS[id]);
        this.spawnSharkBossSalvo(slots);
      } else {
        const slots = this.pickDistinctSlots(4, true);
        this.spawnSharkBossSalvo(slots);
      }
    } else {
      const chosen = this.pickDistinctSlots(3, false);
      chosen.forEach((slot, i) => {
        this.spawnSingleAttacker(i < 2 ? 'swordfish' : 'crab', [slot], false, i * 0.2);
      });
    }
  }

  private pickDistinctSlots(count: number, frontOnly: boolean): LeakSlot[] {
    const pool = frontOnly
      ? LEAK_SLOTS.filter((s) => s.wall === 'front')
      : [...LEAK_SLOTS];
    // Shuffle copy
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, Math.min(count, shuffled.length));
  }

  private spawnSingleAttacker(
    kind: AttackerKind,
    slots: LeakSlot[],
    isBoss: boolean,
    delayOffset = 0
  ): void {
    const primarySlot = slots[0];
    const built = this.buildAttackerMesh(kind);
    const impactOffset = kind === 'swordfish' ? 0.95 : 0.44;
    const impactPos = primarySlot.pos.clone().addScaledVector(primarySlot.normal, -impactOffset);

    let startPos: THREE.Vector3;
    if (kind === 'crab') {
      // Crab scuttles sideways along the outside glass!
      const sideDir = primarySlot.bx <= 0 ? -1 : 1;
      startPos = impactPos.clone();
      startPos.x += sideDir * 3.8;
      startPos.y = Math.max(-0.5, impactPos.y - 0.45);
      startPos.z -= 0.6;
    } else {
      startPos = impactPos.clone().addScaledVector(primarySlot.normal, -(kind === 'swordfish' ? 11.5 : 8.5));
      startPos.x += (Math.random() - 0.5) * 4.2;
      startPos.y = Math.max(-0.3, Math.min(4.0, impactPos.y + (Math.random() - 0.5) * 2.0));
    }

    const retreatPos = startPos.clone();
    retreatPos.x += (Math.random() > 0.5 ? 1 : -1) * 6.0;
    retreatPos.y += 1.6;
    retreatPos.z -= 5.0;

    built.group.position.copy(startPos);
    built.group.lookAt(impactPos);
    this.scene.add(built.group);

    // Swordfish telegraph ring on glass before torpedo strike!
    let telegraphRing: THREE.Mesh | undefined;
    if (kind === 'swordfish') {
      const tGeo = new THREE.RingGeometry(0.18, 0.28, 22);
      const tMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      telegraphRing = new THREE.Mesh(tGeo, tMat);
      telegraphRing.position.copy(primarySlot.pos);
      telegraphRing.lookAt(primarySlot.pos.clone().add(primarySlot.normal));
      this.scene.add(telegraphRing);
    }

    this.attackers.push({
      id: this.nextEntityId++,
      kind,
      isBoss,
      group: built.group,
      tailPivot: built.tailPivot,
      jawPivot: built.jawPivot,
      clawLeft: built.clawLeft,
      clawRight: built.clawRight,
      telegraphRing,
      state: kind === 'swordfish' ? 'circling' : 'approaching',
      targetSlots: slots,
      startPos,
      impactPos,
      retreatPos,
      t: -delayOffset,
      duration: kind === 'swordfish' ? 0.95 : kind === 'crab' ? 1.35 : 1.15,
      swimPhase: Math.random() * Math.PI * 2,
      circleAngle: Math.random() * Math.PI * 2,
      leakIds: [],
    });
  }

  private spawnSharkBossSalvo(slots: LeakSlot[]): void {
    const built = this.buildAttackerMesh('shark');
    const impactPos = new THREE.Vector3(0, 1.32, CUBE_FRONT_Z - 1.15);
    const startPos = new THREE.Vector3(-6.2, 1.85, -10.2);
    const retreatPos = new THREE.Vector3(6.8, 3.2, -16.5);

    built.group.position.copy(startPos);
    this.scene.add(built.group);

    if (this.isAudioOwner) {
      soundEngine.playSharkTension();
    }
    this.pushCallout('ACHTUNG — RIESEN-HAI!', '#fb7185');

    this.attackers.push({
      id: this.nextEntityId++,
      kind: 'shark',
      isBoss: true,
      group: built.group,
      tailPivot: built.tailPivot,
      jawPivot: built.jawPivot,
      state: 'circling',
      targetSlots: slots,
      startPos,
      impactPos,
      retreatPos,
      t: 0,
      duration: 1.55, // Majestic circling telegraph before head-on jaw ram!
      swimPhase: 0,
      circleAngle: -Math.PI * 0.65,
      leakIds: [],
    });
  }

  private createLeakAtSlot(slot: LeakSlot, kind: AttackerKind, isBoss: boolean): LeakInstance {
    // Avoid duplicating a leak on the exact same slot
    const existing = this.leaks.find((l) => !l.resolved && l.slot.id === slot.id);
    if (existing) return existing;

    const group = new THREE.Group();
    group.position.copy(slot.pos);
    group.lookAt(slot.pos.clone().add(slot.normal));

    const crackMat = new THREE.MeshBasicMaterial({
      map: this.crackTex,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    const crackMesh = new THREE.Mesh(this.crackGeo, crackMat);
    if (isBoss) crackMesh.scale.setScalar(1.18);
    group.add(crackMesh);

    // Outer target ring (cyan/rose -> vivid emerald green when HELD!)
    const outerRingGeo = new THREE.RingGeometry(0.26, 0.34, 28);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: isBoss ? 0xf43f5e : 0x38bdf8,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.z = 0.024;
    group.add(outerRing);

    // Water-deflection splash ring (appears & pulses vividly when body covers the leak!)
    const deflectRingGeo = new THREE.RingGeometry(0.32, 0.45, 24);
    const deflectRingMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const deflectRing = new THREE.Mesh(deflectRingGeo, deflectRingMat);
    deflectRing.position.z = 0.032;
    group.add(deflectRing);

    // Vivid emerald held seal core
    const holdGlowMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holdGlowMesh = new THREE.Mesh(new THREE.CircleGeometry(0.24, 20), holdGlowMat);
    holdGlowMesh.position.z = 0.028;
    group.add(holdGlowMesh);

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
      deflectRing,
      deflectRingMat,
      holdGlowMesh,
      holdGlowMat,
      isHeld: false,
      holdGraceTimer: 0,
      demoPinned: false,
      heldBy: null,
      age: 0,
      sprayTimer: 0,
      resolved: false,
    };

    this.leaks.push(leak);
    return leak;
  }

  private disposeLeakVisuals(leak: LeakInstance): void {
    this.scene.remove(leak.group);
    leak.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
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
    mode: 'jet' | 'deflect' | 'spark',
    isGold = false
  ): void {
    const cap = this.isSplitscreen ? 95 : 155;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= cap) break;
      const isSpark = mode === 'spark';
      const mat = isSpark
        ? isGold
          ? this.sparkMatGold
          : i % 2 === 0
            ? this.sparkMatLime
            : this.sparkMatCyan
        : mode === 'deflect'
          ? this.deflectMat
          : this.dropMat;

      const mesh = new THREE.Mesh(isSpark ? this.sparkGeo : this.dropGeo, mat);
      mesh.position.copy(origin);
      this.scene.add(mesh);

      if (mode === 'deflect') {
        // Water deflects radially sideways off the player's limb along the glass!
        const ang = Math.random() * Math.PI * 2;
        const speed = 1.6 + Math.random() * 1.4;
        const isFront = Math.abs(normal.z) > 0.5;
        this.particles.push({
          mesh,
          vx: isFront ? Math.cos(ang) * speed : normal.x * 0.4,
          vy: Math.sin(ang) * speed + 0.4,
          vz: isFront ? normal.z * 0.45 : Math.cos(ang) * speed,
          life: 0,
          maxLife: 0.28 + Math.random() * 0.14,
          gravity: 3.6,
          isSpark: false,
        });
      } else {
        const speed = isSpark ? 2.0 + Math.random() * 2.6 : 2.3 + Math.random() * 2.5;
        const spread = isSpark ? 1.5 : 0.48;
        this.particles.push({
          mesh,
          vx: normal.x * speed + (Math.random() - 0.5) * spread * speed,
          vy: normal.y * speed + (Math.random() - 0.25) * spread * speed,
          vz: normal.z * speed + (Math.random() - 0.5) * spread * speed,
          life: 0,
          maxLife: isSpark ? 0.52 + Math.random() * 0.26 : 0.40 + Math.random() * 0.24,
          gravity: isSpark ? 2.4 : 5.4,
          isSpark,
        });
      }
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

  private extractBodyPoints(pose: PoseState): {
    limbs: Record<LimbKey, BodyPoint>;
    torso: BodyPoint;
  } {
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

    const torso: BodyPoint = {
      x: THREE.MathUtils.clamp((head.x + (leftFoot.x + rightFoot.x) * 0.5) * 0.5, -0.9, 0.9),
      y: THREE.MathUtils.clamp(0.52 - duck * 0.24 + jump * 0.16, 0.18, 0.78),
      visible: true,
    };

    if (pose.demoMode && this.demoPointerActive) {
      if (this.demoPointerBx < -0.08) {
        leftHand.x = this.demoPointerBx;
        leftHand.y = this.demoPointerBy;
        leftHand.visible = true;
      } else {
        rightHand.x = this.demoPointerBx;
        rightHand.y = this.demoPointerBy;
        rightHand.visible = true;
      }
    }

    return {
      limbs: { head, leftHand, rightHand, leftFoot, rightFoot },
      torso,
    };
  }

  private pinNextDemoLeak(indexOverride: number | null): void {
    const active = this.leaks.filter((l) => !l.resolved);
    if (active.length === 0) return;

    let target: LeakInstance | undefined;
    if (indexOverride !== null && active[indexOverride]) {
      target = active[indexOverride];
    } else {
      // Closest unpinned leak to pointer, or first unpinned leak
      const unpinned = active.filter((l) => !l.demoPinned);
      const candidates = unpinned.length > 0 ? unpinned : active;
      let bestDist = Infinity;
      for (const l of candidates) {
        const d = Math.hypot(l.slot.bx - this.demoPointerBx, l.slot.by - this.demoPointerBy);
        if (d < bestDist) {
          bestDist = d;
          target = l;
        }
      }
    }

    if (target) {
      target.demoPinned = true;
      target.isHeld = true;
      target.holdGraceTimer = 0.4;
      if (this.isAudioOwner) {
        soundEngine.playLeakPlug();
      }
      this.spawnBurst(target.slot.pos, target.slot.normal, 8, 'deflect');
    }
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
    if (this.paused || this.finished) return;
    this.onPointerMove(e);
    const pose = this.readPlayerPose();
    if (pose.demoMode) {
      this.pinNextDemoLeak(null);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.paused || this.finished) return;
    const pose = this.readPlayerPose();
    if (!pose.demoMode) return;

    if (this.playerIndex === 0) {
      if (e.code === 'Space') {
        this.pinNextDemoLeak(null);
      } else if (e.code >= 'Digit1' && e.code <= 'Digit5') {
        this.pinNextDemoLeak(Number(e.code.charAt(5)) - 1);
      }
    } else {
      if (e.code === 'Enter' || e.code === 'ShiftRight') {
        this.pinNextDemoLeak(null);
      } else if (e.code >= 'Numpad1' && e.code <= 'Numpad5') {
        this.pinNextDemoLeak(Number(e.code.charAt(6)) - 1);
      }
    }
  }

  private onResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
  }

  // --- Main Loop ---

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

    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 1.6);
    }
    if (this.callouts.length > 0) {
      for (const c of this.callouts) c.ttl -= dt;
      this.callouts = this.callouts.filter((c) => c.ttl > 0);
    }

    // Read pose & animate Hero Avatar inside the glass cube
    const pose = this.readPlayerPose();
    const targetAvatarX = THREE.MathUtils.clamp((pose.leanX || 0) * 0.68, -0.82, 0.82);
    this.avatarX += (targetAvatarX - this.avatarX) * Math.min(1, dt * 10);
    this.avatar.updateFromPose(pose, this.avatarX, (pose.jumpHeight || 0) * 0.42, dt);

    const bodyPoints = this.extractBodyPoints(pose);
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
        this.pushCallout('ALLE LECKS GLEICHZEITIG ZUHALTEN!', '#38bdf8');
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
      this.waveTimeRemaining = Math.max(0, this.waveTimeRemaining - dt);

      const activeLeaks = this.leaks.filter((l) => !l.resolved).length;
      const activeIncoming = this.attackers.filter(
        (a) => a.state === 'circling' || a.state === 'approaching' || a.state === 'ramming'
      ).length;

      // Spawn next synchronized salvo once current salvo is cleared!
      if (activeLeaks === 0 && activeIncoming === 0 && this.waveSalvosSpawned < this.waveTargetSalvos) {
        this.salvoCooldown -= dt;
        if (this.salvoCooldown <= 0) {
          this.spawnNextSalvo();
          this.salvoCooldown = 1.15;
        }
      }
    }

    this.updateAttackers(dt);
    this.updateLeaksAndTwisterSeal(dt, bodyPoints);
    this.updateWaterLevel(dt);
    this.updateParticles(dt);
    this.updateCamera(dt);

    // Check Wave Completion
    const remainingLeaks = this.leaks.filter((l) => !l.resolved).length;
    const remainingIncoming = this.attackers.filter(
      (a) => a.state === 'circling' || a.state === 'approaching' || a.state === 'ramming'
    ).length;
    const allSalvosDone =
      this.waveSalvosSpawned >= this.waveTargetSalvos &&
      remainingLeaks === 0 &&
      remainingIncoming === 0;

    if (this.waveTransitionTimer <= 0 && (allSalvosDone || this.waveTimeRemaining <= 0)) {
      if (allSalvosDone) {
        const waveBonus = 300 * this.wave;
        this.score += waveBonus;
        this.pushCallout(`WELLE ${this.wave} PERFEKT! +${waveBonus}`, '#4ade80');
      }

      if (this.waveTimeRemaining <= 0 && remainingLeaks > 0) {
        for (const l of this.leaks) {
          this.disposeLeakVisuals(l);
        }
        this.leaks = [];
        this.salvoSealProgress = 0;
        this.sealRingGroup.visible = false;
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

  private updateEnvironment(dt: number): void {
    // Dancing caustics on golden sand & interior water
    this.sandCausticsTex.offset.x = (this.elapsed * 0.04) % 1;
    this.sandCausticsTex.offset.y = (this.elapsed * 0.028) % 1;
    this.waterCausticsTex.offset.x = (this.elapsed * 0.055) % 1;
    this.waterCausticsTex.offset.y = (this.elapsed * 0.038) % 1;

    // Shimmering sunbeams
    for (let i = 0; i < this.sunbeams.length; i++) {
      const ray = this.sunbeams[i];
      const mat = ray.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.10 + Math.sin(this.elapsed * 1.1 + i * 1.4) * 0.045;
    }

    // Swaying kelp
    for (const k of this.kelpStrands) {
      k.mesh.rotation.z = k.baseRotZ + Math.sin(this.elapsed * k.speed + k.phase) * 0.16;
    }

    // Treasure chest golden pulse
    this.treasureGlowLight.intensity = 1.85 + Math.sin(this.elapsed * 3.2) * 0.45;

    // Colorful background tropical fish schools
    for (let i = 0; i < this.schoolFish.length; i++) {
      const f = this.schoolFish[i];
      f.angle += f.speed * dt;
      const fx = Math.cos(f.angle) * f.radius;
      const fz = f.centerZ + Math.sin(f.angle) * (f.radius * 0.45);
      const fy = f.y + Math.sin(this.elapsed * 2.2 + f.bobPhase) * 0.18;

      this.dummy.position.set(fx, fy, fz);
      const nextAngle = f.angle + Math.sign(f.speed) * 0.1;
      const nx = Math.cos(nextAngle) * f.radius;
      const nz = f.centerZ + Math.sin(nextAngle) * (f.radius * 0.45);
      this.dummy.lookAt(nx, fy, nz);
      this.dummy.scale.setScalar(f.scale);
      this.dummy.updateMatrix();
      this.schoolFishInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.schoolFishInstances.instanceMatrix.needsUpdate = true;

    // Rising ambient bubbles
    for (let i = 0; i < this.ambientBubbles.length; i++) {
      const b = this.ambientBubbles[i];
      b.y += b.speed * dt;
      if (b.y > 10.8) b.y = -1.1;
      const wx = b.x + Math.sin(this.elapsed * 1.8 + b.wobblePhase) * 0.22;
      this.dummy.position.set(wx, b.y, b.z);
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.bubbleInstances.setMatrixAt(i, this.dummy.matrix);
    }
    this.bubbleInstances.instanceMatrix.needsUpdate = true;

    // Pressure gauge lamps
    const isDanger = this.waterLevel > 0.68;
    const isWarn = this.waterLevel > 0.42;
    const dangerPulse = 0.75 + Math.sin(this.elapsed * 10) * 0.55;
    for (const mat of this.gaugeGlowMats) {
      if (isDanger) {
        mat.color.setHex(0xf43f5e);
        mat.emissive.setHex(0xe11d48);
        mat.emissiveIntensity = dangerPulse * 1.45;
      } else if (isWarn) {
        mat.color.setHex(0xfbbf24);
        mat.emissive.setHex(0xd97706);
        mat.emissiveIntensity = 1.05;
      } else {
        mat.color.setHex(0x34d399);
        mat.emissive.setHex(0x10b981);
        mat.emissiveIntensity = 0.9;
      }
    }
  }

  private updateAttackers(dt: number): void {
    const alive: SeaAttacker[] = [];

    for (const a of this.attackers) {
      a.swimPhase += dt * (a.isBoss ? 8.5 : 11.5);
      a.tailPivot.rotation.y = Math.sin(a.swimPhase) * (a.isBoss ? 0.38 : 0.48);

      if (a.clawLeft && a.clawRight) {
        const snap = Math.sin(a.swimPhase * 1.1) * 0.35;
        a.clawLeft.rotation.y = snap;
        a.clawRight.rotation.y = -snap;
      }

      if (a.state === 'circling') {
        a.t += dt;
        if (a.kind === 'shark') {
          // Giant Shark circles majestically behind the glass before turning head-on!
          a.circleAngle += dt * 1.35;
          const cx = Math.cos(a.circleAngle) * 5.8;
          const cz = -9.2 + Math.sin(a.circleAngle) * 2.8;
          const cy = 1.7 + Math.sin(a.t * 2.2) * 0.35;
          a.group.position.set(cx, cy, cz);
          const nx = Math.cos(a.circleAngle + 0.18) * 5.8;
          const nz = -9.2 + Math.sin(a.circleAngle + 0.18) * 2.8;
          a.group.lookAt(nx, cy, nz);

          if (a.t >= a.duration) {
            a.state = 'approaching';
            a.startPos.copy(a.group.position);
            a.t = 0;
            a.duration = 0.85; // Fast terrifying lunge!
          }
        } else {
          // Swordfish brief hover & telegraph glint before torpedo dart!
          const pulse = 0.8 + Math.sin(this.elapsed * 18) * 0.25;
          if (a.telegraphRing) {
            a.telegraphRing.scale.setScalar(pulse);
          }
          a.group.position.x = a.startPos.x + Math.sin(a.t * 5) * 0.35;
          a.group.lookAt(a.impactPos);
          if (a.t >= 0.72) {
            a.state = 'approaching';
            a.startPos.copy(a.group.position);
            a.t = 0;
            a.duration = 0.58; // Torpedo dash!
          }
        }
        alive.push(a);
      } else if (a.state === 'approaching') {
        if (a.t < 0) {
          a.t += dt;
          alive.push(a);
          continue;
        }
        a.t += dt / a.duration;
        const ease = 1 - Math.pow(1 - Math.min(1, a.t), 2.3);
        a.group.position.lerpVectors(a.startPos, a.impactPos, ease);

        if (a.kind === 'crab') {
          // Crab scuttles sideways facing the glass
          a.group.position.y += Math.abs(Math.sin(a.t * Math.PI * 6)) * 0.1;
          a.group.lookAt(a.targetSlots[0].pos);
        } else {
          a.group.lookAt(a.impactPos);
        }

        // Giant Shark opens its jaws wide as it charges!
        if (a.jawPivot) {
          a.jawPivot.rotation.x = Math.min(0.65, ease * 0.72);
        }

        if (a.t >= 1) {
          if (a.telegraphRing) {
            this.scene.remove(a.telegraphRing);
            a.telegraphRing.geometry.dispose();
            (a.telegraphRing.material as THREE.Material).dispose();
            a.telegraphRing = undefined;
          }

          a.state = 'ramming';
          a.t = 0;

          // Tear open ALL target slots for this attacker (Shark Boss tears 3–5 at once!)
          for (const slot of a.targetSlots) {
            const leak = this.createLeakAtSlot(slot, a.kind, a.isBoss);
            a.leakIds.push(leak.id);
            this.spawnBurst(slot.pos, slot.normal, a.isBoss ? 12 : 8, 'jet');
          }

          this.cameraShake = Math.max(this.cameraShake, a.isBoss ? 0.34 : 0.14);
          this.lensSplashNonce++;
          this.lensSplashIntensity = a.isBoss ? 0.88 : 0.44;
          if (this.isAudioOwner) {
            soundEngine.playGlassCrack();
            soundEngine.playWaterSpray();
          }
          if (a.isBoss) {
            this.pushCallout(
              `HAI-RAMMSTOS! ${a.targetSlots.length} LECKS!`,
              '#fb7185'
            );
          }
        }
        alive.push(a);
      } else if (a.state === 'ramming') {
        a.t += dt * 2.5;
        const n = a.targetSlots[0].normal;
        a.group.position
          .copy(a.impactPos)
          .addScaledVector(n, -Math.sin(Math.min(1, a.t) * Math.PI) * (a.isBoss ? 0.85 : 0.45));
        if (a.jawPivot) {
          a.jawPivot.rotation.x = Math.max(0.08, (1 - a.t) * 0.65);
        }
        if (a.t >= 1) {
          a.state = 'lingering';
          a.t = 0;
        }
        alive.push(a);
      } else if (a.state === 'lingering') {
        a.t += dt;
        const stillOpen = a.leakIds.some((id) =>
          this.leaks.some((l) => l.id === id && !l.resolved)
        );
        a.group.position.x = a.impactPos.x + Math.sin(a.t * 2.1) * (a.isBoss ? 0.8 : 0.35);
        a.group.position.y = a.impactPos.y + Math.cos(a.t * 1.7) * 0.22;
        a.group.lookAt(a.targetSlots[0].pos);

        if (!stillOpen || a.t > 9.0) {
          a.state = 'retreating';
          a.t = 0;
          a.startPos.copy(a.group.position);
        }
        alive.push(a);
      } else if (a.state === 'shocked') {
        // Comedic shocked tumble backward when player triggers KA-PLOPP!
        a.t += dt * 0.95;
        a.group.position.lerpVectors(a.startPos, a.retreatPos, Math.min(1, a.t));
        a.group.rotation.x += dt * 9.5;
        a.group.rotation.z += dt * 7.2;
        if (a.t >= 1) {
          this.disposeObjectTree(a.group);
          this.scene.remove(a.group);
        } else {
          alive.push(a);
        }
      } else {
        a.t += dt * 0.78;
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

  private updateLeaksAndTwisterSeal(
    dt: number,
    body: { limbs: Record<LimbKey, BodyPoint>; torso: BodyPoint }
  ): void {
    const activeLeaks = this.leaks.filter((l) => !l.resolved);
    if (activeLeaks.length === 0) {
      this.salvoSealProgress = 0;
      this.sealRingGroup.visible = false;
      return;
    }

    const limbKeys: LimbKey[] = ['head', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'];
    // Also synthesize mid-elbow & mid-knee points so 4-5 leak Twister holds feel super fair!
    const extraPoints: BodyPoint[] = [
      body.torso,
      {
        x: (body.limbs.leftHand.x + body.torso.x) * 0.5,
        y: (body.limbs.leftHand.y + body.torso.y) * 0.5,
        visible: true,
      },
      {
        x: (body.limbs.rightHand.x + body.torso.x) * 0.5,
        y: (body.limbs.rightHand.y + body.torso.y) * 0.5,
        visible: true,
      },
      {
        x: (body.limbs.leftFoot.x + body.torso.x) * 0.5,
        y: (body.limbs.leftFoot.y + body.torso.y) * 0.5,
        visible: true,
      },
      {
        x: (body.limbs.rightFoot.x + body.torso.x) * 0.5,
        y: (body.limbs.rightFoot.y + body.torso.y) * 0.5,
        visible: true,
      },
    ];

    let heldCount = 0;

    for (const leak of activeLeaks) {
      leak.age += dt;
      const snapLimit = leak.isHeld
        ? this.config.snapRadius * 1.2
        : this.config.snapRadius;

      let coveredNow = leak.demoPinned;
      let coveringLimb: LimbKey | 'torso' | null = leak.demoPinned ? 'rightHand' : null;

      if (!coveredNow) {
        for (const key of limbKeys) {
          const pt = body.limbs[key];
          if (!pt.visible) continue;
          if (Math.hypot(pt.x - leak.slot.bx, pt.y - leak.slot.by) <= snapLimit) {
            coveredNow = true;
            coveringLimb = key;
            break;
          }
        }
      }

      if (!coveredNow) {
        for (const pt of extraPoints) {
          if (Math.hypot(pt.x - leak.slot.bx, pt.y - leak.slot.by) <= snapLimit * 0.88) {
            coveredNow = true;
            coveringLimb = 'torso';
            break;
          }
        }
      }

      // Brief 0.22s grace timer so webcam micro-jitter doesn't break a multi-leak Twister hold
      if (coveredNow) {
        if (!leak.isHeld && this.isAudioOwner) {
          soundEngine.playLeakPlug();
        }
        leak.isHeld = true;
        leak.holdGraceTimer = 0.22;
        leak.heldBy = coveringLimb;
      } else if (leak.holdGraceTimer > 0) {
        leak.holdGraceTimer = Math.max(0, leak.holdGraceTimer - dt);
        leak.isHeld = leak.holdGraceTimer > 0;
      } else {
        leak.isHeld = false;
        leak.heldBy = null;
      }

      if (leak.isHeld) {
        heldCount++;
        // Vivid emerald green "GEHALTEN!" state + water-deflection splash ring!
        leak.outerRingMat.color.setHex(0x22c55e);
        leak.holdGlowMat.opacity = 0.42 + Math.sin(this.elapsed * 14 + leak.id) * 0.14;
        leak.deflectRingMat.opacity = 0.78;
        const deflectPulse = 1.0 + Math.sin(this.elapsed * 18 + leak.id) * 0.16;
        leak.deflectRing.scale.setScalar(deflectPulse);
        leak.outerRing.scale.setScalar(1.14);

        // Deflected splash droplets spraying sideways instead of inward!
        leak.sprayTimer -= dt;
        if (leak.sprayTimer <= 0) {
          leak.sprayTimer = 0.085;
          this.spawnBurst(leak.slot.pos, leak.slot.normal, 2, 'deflect');
        }
      } else {
        leak.outerRingMat.color.setHex(leak.isBoss ? 0xf43f5e : 0x38bdf8);
        leak.holdGlowMat.opacity = 0;
        leak.deflectRingMat.opacity = 0;
        const pulse = 1 + Math.sin(this.elapsed * 8 + leak.id) * 0.09;
        leak.outerRing.scale.setScalar(pulse);

        // Full pressurized inward water jet!
        leak.sprayTimer -= dt;
        if (leak.sprayTimer <= 0) {
          leak.sprayTimer = leak.isBoss ? 0.032 : 0.048;
          this.spawnBurst(leak.slot.pos, leak.slot.normal, leak.isBoss ? 3 : 2, 'jet');
        }
      }
    }

    // Automatic Twister Highlight Photo right when holding 3+ leaks simultaneously!
    if (heldCount >= 3 && !this.twisterPhotoTakenThisSalvo && this.isAudioOwner) {
      this.twisterPhotoTakenThisSalvo = true;
      highlightEngine.captureMoment(
        `${heldCount} Lecks gleichzeitig zugehalten!`,
        'TWISTER-PROFI',
        this.score,
        5500,
        '20000-leaks'
      );
    }

    // Simultaneous All-Held Pressure Seal ("KA-PLOPP!")
    const allHeld = heldCount === activeLeaks.length;
    if (allHeld) {
      const sealDur =
        activeLeaks.length === 1 ? this.config.singleSealSec : this.config.multiSealSec;
      this.salvoSealProgress = Math.min(1, this.salvoSealProgress + dt / sealDur);

      // Show charging golden central Pressure-Seal Ring
      this.sealRingGroup.visible = true;
      this.sealOuterRing.rotation.z += dt * 6.0;
      const scalePulse = 0.92 + this.salvoSealProgress * 0.35;
      this.sealOuterRing.scale.setScalar(scalePulse);
      this.sealFillDisc.scale.setScalar(Math.max(0.02, this.salvoSealProgress));
      this.sealFillMat.opacity = 0.28 + this.salvoSealProgress * 0.55;

      if (this.salvoSealProgress >= 1) {
        this.triggerSalvoKaPlopp(activeLeaks);
      }
    } else {
      this.salvoSealProgress = Math.max(0, this.salvoSealProgress - dt * 1.6);
      if (this.salvoSealProgress <= 0.01) {
        this.sealRingGroup.visible = false;
      } else {
        this.sealFillDisc.scale.setScalar(Math.max(0.02, this.salvoSealProgress));
      }
    }
  }

  private triggerSalvoKaPlopp(sealedLeaks: LeakInstance[]): void {
    const count = sealedLeaks.length;
    const hasBoss = sealedLeaks.some((l) => l.isBoss);

    this.combo += count;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.totalPlugged += count;
    this.waveSalvosCleared++;
    this.coins += hasBoss ? count * 2 : count;

    const basePerLeak = hasBoss ? 220 : 150;
    const twisterMult = count >= 4 ? 1.75 : count >= 2 ? 1.35 : 1.0;
    const comboMult = Math.min(3.5, 1 + Math.floor(this.combo / 4) * 0.35);
    const awarded = Math.round(basePerLeak * count * twisterMult * comboMult);
    this.score += awarded;

    // Dramatic water drain rush!
    this.waterLevel = Math.max(0.03, this.waterLevel - (0.14 + count * 0.06));
    this.salvoSealProgress = 0;
    this.sealRingGroup.visible = false;

    if (this.isAudioOwner) {
      soundEngine.playPressureSeal();
    }
    this.avatar.triggerCelebrate();

    // Seal all leaks in a huge golden sparkle burst!
    const sealedIds = new Set<number>();
    for (const leak of sealedLeaks) {
      leak.resolved = true;
      sealedIds.add(leak.id);
      this.spawnBurst(leak.slot.pos, leak.slot.normal, 14, 'spark', true);
      this.disposeLeakVisuals(leak);
    }
    this.leaks = this.leaks.filter((l) => !l.resolved);

    // Knock outside sea creatures backward in comedic shocked tumble!
    for (const a of this.attackers) {
      if (
        (a.state === 'lingering' || a.state === 'ramming') &&
        a.leakIds.some((id) => sealedIds.has(id))
      ) {
        a.state = 'shocked';
        a.t = 0;
        a.startPos.copy(a.group.position);
      }
    }

    if (count >= 3) {
      this.pushCallout(`KA-PLOPP! ${count}x TWISTER! +${awarded}`, '#facc15');
    } else if (count === 2) {
      this.pushCallout(`KA-PLOPP! DOPPEL-DICHT! +${awarded}`, '#4ade80');
    } else {
      this.pushCallout(`KA-PLOPP! +${awarded}`, '#38bdf8');
    }
  }

  private updateWaterLevel(dt: number): void {
    let openUnheld = 0;
    for (const l of this.leaks) {
      if (!l.resolved && !l.isHeld) {
        openUnheld += l.isBoss ? 1.25 : 1.0;
      }
    }

    if (openUnheld > 0) {
      this.waterLevel = Math.min(
        1.0,
        this.waterLevel + openUnheld * this.config.waterRisePerLeak * dt
      );
    } else {
      this.waterLevel = Math.max(0.03, this.waterLevel - 0.075 * dt);
    }

    // Critical flood surge -> red damage vignette (ZERO center hit text!)
    if (this.waterLevel >= 0.96) {
      this.hits++;
      this.combo = 0;
      this.hitNonce++;
      this.hitFlash = 0.92;
      this.lensSplashNonce++;
      this.lensSplashIntensity = 0.88;
      this.cameraShake = 0.28;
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
      this.waterLevel = 0.56;
    }

    const waterY = 0.04 + this.waterLevel * 2.05;
    this.waterSurface.position.y = waterY;
    this.waterFoamRing.position.y = waterY;
    this.waterVolume.scale.y = Math.max(0.02, waterY);
    this.waterVolume.position.y = waterY * 0.5;

    const pos = this.waterSurfaceGeo.attributes.position as THREE.BufferAttribute;
    const amp = 0.016 + openUnheld * 0.012;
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
        p.mesh.rotation.x += dt * 6.5;
        p.mesh.rotation.y += dt * 8.5;
      }
      alive.push(p);
    }
    this.particles = alive;
  }

  private updateCamera(dt: number): void {
    const swayX = Math.sin(this.elapsed * 0.65) * 0.055;
    const swayY = Math.cos(this.elapsed * 0.9) * 0.032;

    let shakeX = 0;
    let shakeY = 0;
    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 1.15);
      shakeX = (Math.random() - 0.5) * this.cameraShake * 0.36;
      shakeY = (Math.random() - 0.5) * this.cameraShake * 0.36;
    }

    this.camera.position.set(swayX + shakeX, 1.56 + swayY + shakeY, 3.34);
    this.camera.lookAt(0, 1.18, -0.9);
  }

  private pushCallout(text: string, color: string): void {
    this.callouts.push({
      id: this.calloutCounter++,
      text,
      color,
      ttl: 1.55,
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
    const activeLeaks = this.leaks.filter((l) => !l.resolved);
    const heldLeaks = activeLeaks.filter((l) => l.isHeld).length;
    const openUnheld = activeLeaks.length - heldLeaks;
    const waterPct = Math.round(this.waterLevel * 100);

    let statusLabel = `WELLE ${this.wave}${this.difficulty === 'endless' ? '' : '/3'} • WASSER ${waterPct}%`;
    if (this.waveTransitionTimer > 0) {
      statusLabel =
        this.wave === 3 ? 'BOSS-WELLE: RIESEN-HAI!' : `WELLE ${this.wave} STARTET!`;
    } else if (activeLeaks.length > 0 && heldLeaks === activeLeaks.length) {
      statusLabel = `GEHALTEN! DRUCK-SIEGEL ${Math.round(this.salvoSealProgress * 100)}%`;
    } else if (activeLeaks.length > 1 && heldLeaks > 0) {
      statusLabel = `TWISTER: ${heldLeaks}/${activeLeaks.length} GEHALTEN!`;
    } else if (waterPct >= 70) {
      statusLabel = `ALARM! WASSERSTAND ${waterPct}%`;
    }

    const totalWaves = 3;
    const progress =
      this.difficulty === 'endless'
        ? Math.min(1, this.waveSalvosCleared / Math.max(1, this.waveTargetSalvos))
        : Math.min(
            1,
            (this.wave - 1 + Math.min(1, this.waveSalvosCleared / Math.max(1, this.waveTargetSalvos))) /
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
      boostActive: heldLeaks === activeLeaks.length && activeLeaks.length > 0,
      hitFlash: this.hitFlash,
      hitNonce: this.hitNonce,
      lensSplashNonce: this.lensSplashNonce,
      lensSplashIntensity: this.lensSplashIntensity,
      lensSprayRate: Math.min(0.85, openUnheld * 0.16),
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
        `Korallen-Lagune gerettet! (${this.totalPlugged} Lecks dicht)`,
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
