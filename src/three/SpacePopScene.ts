import * as THREE from 'three';
import {
  saveHighscore,
  type HudSnapshot,
  type MedalTier,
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

type BubbleKind = 'normal' | 'speed' | 'golden' | 'mega' | 'mini-gold';
type FormationKind = 'chain' | 'stairs' | 'ring' | 'mega';

interface SpacePopDifficultyConfig {
  durationSec: number;
  formationIntervalSec: number;
  maxBubbles: number;
  baseDriftSpeed: number;
  megaChance: number;
  medalThresholds: [number, number, number, number];
}

const SPACE_POP_TUNING: Record<TrackDifficulty, SpacePopDifficultyConfig> = {
  basic: {
    durationSec: 60,
    formationIntervalSec: 4.3,
    maxBubbles: 10,
    baseDriftSpeed: 0.95,
    megaChance: 0.22,
    medalThresholds: [1200, 2400, 4000, 5800],
  },
  intermediate: {
    durationSec: 75,
    formationIntervalSec: 3.6,
    maxBubbles: 12,
    baseDriftSpeed: 1.22,
    megaChance: 0.25,
    medalThresholds: [1800, 3500, 5500, 7800],
  },
  advanced: {
    durationSec: 90,
    formationIntervalSec: 3.0,
    maxBubbles: 14,
    baseDriftSpeed: 1.48,
    megaChance: 0.28,
    medalThresholds: [2400, 4600, 7200, 10000],
  },
  endless: {
    durationSec: 9999,
    formationIntervalSec: 3.8,
    maxBubbles: 13,
    baseDriftSpeed: 1.15,
    megaChance: 0.26,
    medalThresholds: [1600, 3200, 5400, 8200],
  },
};

export function computeSpacePopMedal(score: number, diff: TrackDifficulty): MedalTier {
  return computeMedalFromThresholds(score, SPACE_POP_TUNING[diff].medalThresholds);
}

// Chamber play-volume constants (meters)
const CHAMBER_HALF_X = 4.25;
const CHAMBER_HEIGHT = 5.0;
const CHAMBER_Z_BACK = -6.0;
const CHAMBER_Z_FRONT = 1.8;

const PLAY_MIN_X = -3.35;
const PLAY_MAX_X = 3.35;
const PLAY_MIN_Y = 0.22;
const PLAY_MAX_Y = 3.35;
const PLAY_MIN_Z = -4.55;
const PLAY_MAX_Z = 1.05;

const ENDLESS_MAX_ESCAPES = 5;

interface PortalVent {
  index: number;
  position: THREE.Vector3;
  normal: THREE.Vector3;
  tubeStart: THREE.Vector3;
  coreMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  pulse: number;
}

interface QueuedTubeBubble {
  portalIndex: number;
  kind: BubbleKind;
  formationId: number;
  chainStep: number;
  delay: number;
  travelTime: number;
  elapsed: number;
  previewMesh: THREE.Mesh;
  previewMat: THREE.MeshBasicMaterial;
  targetPos: THREE.Vector3;
  driftSpeed: number;
  ringCenter?: THREE.Vector3;
  ringAngle?: number;
  ringRadius?: number;
  ringVel?: THREE.Vector3;
}

interface FormationTracker {
  id: number;
  kind: FormationKind;
  total: number;
  popped: number;
  resolved: number;
}

interface BubbleEntity {
  id: number;
  kind: BubbleKind;
  formationId: number;
  chainStep: number;
  group: THREE.Group;
  sphereMat: THREE.ShaderMaterial;
  haloMesh?: THREE.Mesh;
  floorRing: THREE.Mesh;
  floorRingMat: THREE.MeshBasicMaterial;
  tetherLine: THREE.Line;
  tetherGeo: THREE.BufferGeometry;
  tetherMat: THREE.LineBasicMaterial;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  radius: number;
  age: number;
  maxAge: number;
  wobblePhase: number;
  wobbleAmp: number;
  points: number;
  // Optional orbital ring motion
  ringCenter?: THREE.Vector3;
  ringAngle?: number;
  ringRadius?: number;
  ringVel?: THREE.Vector3;
}

interface PopParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  isRing: boolean;
  ringExpandRate: number;
}

type PoseEngineWithMulti = typeof poseEngine & {
  getPlayerPose?: (slot: PlayerSlot) => PoseState;
};

type AvatarRigWithFlight = AvatarRig & {
  setZeroGravity?: (enabled: boolean) => void;
  setFlightVelocity?: (vx: number, vy: number, vz: number) => void;
  setPlayerBadge?: (slot: PlayerSlot) => void;
};

// Custom GLSL Iridescent Soap Bubble Shader (luminous thin-film Fresnel rainbow + in-reach glow)
const BUBBLE_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uWobble;
varying vec3 vNormalWorld;
varying vec3 vViewDirWorld;
varying vec3 vLocalPos;

void main() {
  vLocalPos = position;
  float w1 = sin(uTime * 3.4 + position.y * 4.5 + position.x * 3.0);
  float w2 = cos(uTime * 2.7 + position.z * 4.2 - position.x * 2.4);
  vec3 displaced = position + normal * (w1 * 0.032 + w2 * 0.022) * uWobble;

  vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  vViewDirWorld = normalize(cameraPosition - worldPos.xyz);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const BUBBLE_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uTintA;
uniform vec3 uTintB;
uniform float uGoldMix;
uniform float uDepthProximity;
varying vec3 vNormalWorld;
varying vec3 vViewDirWorld;
varying vec3 vLocalPos;

vec3 iridescence(float phase) {
  return 0.54 + 0.46 * cos(6.28318 * (phase + vec3(0.0, 0.33, 0.67)));
}

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDirWorld);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.05);

  float swirl = sin(vLocalPos.y * 5.0 + uTime * 2.0 + vLocalPos.x * 3.5) * 0.25
              + cos(vLocalPos.z * 4.5 - uTime * 1.5) * 0.2;
  vec3 rainbow = iridescence(fresnel * 1.5 + swirl + uTime * 0.18);
  vec3 baseTint = mix(uTintA, uTintB, fresnel);
  vec3 filmColor = mix(baseTint, rainbow, 0.64);

  if (uGoldMix > 0.01) {
    vec3 goldGlow = vec3(1.0, 0.88, 0.32);
    filmColor = mix(filmColor, goldGlow + rainbow * 0.38, uGoldMix);
  }

  // Bright studio-lab dual specular highlights
  vec3 L1 = normalize(vec3(0.45, 0.9, 0.55));
  vec3 L2 = normalize(vec3(-0.6, 0.55, -0.4));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float spec1 = pow(max(dot(N, H1), 0.0), 56.0);
  float spec2 = pow(max(dot(N, H2), 0.0), 28.0);

  // Vivid cyan-white "in reach!" Fresnel rim when player's Z depth matches bubble Z
  vec3 inReachGlow = vec3(0.45, 1.0, 1.0) * fresnel * uDepthProximity * 1.15;

  // High-contrast iridescent soap film that pops vividly against bright titanium-white lab walls
  vec3 col = filmColor * (0.62 + fresnel * 1.45)
           + vec3(1.0, 0.99, 1.0) * (spec1 * 1.45 + spec2 * 0.6)
           + inReachGlow;

  float alpha = clamp(0.32 + fresnel * 0.68 + spec1 * 0.62 + uGoldMix * 0.18 + uDepthProximity * 0.14, 0.32, 0.97);
  gl_FragColor = vec4(col, alpha);
}
`;

// Custom GLSL Vibrant Cosmic Nebula Shader for the Panoramic Space Window
const NEBULA_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const NEBULA_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
varying vec2 vUv;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.05 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  vec2 drift = vec2(uTime * 0.012, -uTime * 0.008);
  float n1 = fbm(uv * 3.1 + drift);
  float n2 = fbm(uv * 5.4 - drift * 1.4 + vec2(n1 * 1.2));

  vec3 deepSpace = vec3(0.012, 0.031, 0.102);
  vec3 royalIndigo = vec3(0.11, 0.1, 0.42);
  vec3 magentaNeb = vec3(0.8, 0.18, 0.68);
  vec3 turquoiseNeb = vec3(0.08, 0.78, 0.94);

  vec3 col = mix(deepSpace, royalIndigo, smoothstep(0.24, 0.74, n1));
  col = mix(col, magentaNeb, smoothstep(0.42, 0.84, n2) * 0.68);
  col += turquoiseNeb * smoothstep(0.52, 0.88, n1 * n2 * 1.65) * 0.78;

  float rad = length((uv - 0.5) * vec2(1.05, 1.3));
  col *= smoothstep(1.1, 0.25, rad) * 0.9 + 0.1;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class SpacePopScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'space-pop';

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly avatar: AvatarRigWithFlight;
  private resizeObserver: ResizeObserver | null = null;

  private readonly difficulty: TrackDifficulty;
  private readonly playerIndex: PlayerSlot;
  private readonly isSplitscreen: boolean;
  private readonly ownsMusic: boolean;
  private readonly onHudUpdate: (hud: HudSnapshot) => void;
  private readonly onFinish: (result: RunResult) => void;

  // Panoramic window & atmospheric lab motes
  private nebulaMat!: THREE.ShaderMaterial;
  private planetGroup!: THREE.Group;
  private moonPivot!: THREE.Group;
  private starPoints!: THREE.Points;
  private dustMotes!: THREE.Points;

  // Portal vents, glass delivery tube previews, formations & bubbles
  private portals: PortalVent[] = [];
  private queuedBubbles: QueuedTubeBubble[] = [];
  private formations = new Map<number, FormationTracker>();
  private bubbles: BubbleEntity[] = [];
  private particles: PopParticle[] = [];
  private nextBubbleId = 1;
  private nextFormationId = 1;
  private formationCycleIdx = 0;

  // Avatar floor projection ring + crisp thin vertical beam + floor/wall depth-rail indicators
  private avatarFloorRing!: THREE.Mesh;
  private avatarFloorRingMat!: THREE.MeshBasicMaterial;
  private avatarTetherGeo!: THREE.BufferGeometry;
  private avatarTetherLine!: THREE.Line;
  private depthBandMesh!: THREE.Mesh;
  private depthBandMat!: THREE.MeshBasicMaterial;
  private wallDepthLeft!: THREE.Mesh;
  private wallDepthRight!: THREE.Mesh;

  // Shared disposable geometries, materials, textures
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private sharedTextures: THREE.Texture[] = [];
  private bubbleGeo!: THREE.SphereGeometry;
  private tubePreviewGeo!: THREE.SphereGeometry;
  private goldenCoreGeo!: THREE.OctahedronGeometry;
  private goldenHaloGeo!: THREE.TorusGeometry;
  private floorRingGeo!: THREE.RingGeometry;
  private bubbleShadowGeo!: THREE.CircleGeometry;
  private bubbleShadowMat!: THREE.MeshBasicMaterial;
  private sparkGeo!: THREE.OctahedronGeometry;
  private wispGeo!: THREE.SphereGeometry;
  private popRingGeo!: THREE.RingGeometry;

  // Scratch vectors (zero per-frame GC)
  private readonly leftHandWorld = new THREE.Vector3();
  private readonly rightHandWorld = new THREE.Vector3();
  private readonly headWorld = new THREE.Vector3();
  private readonly torsoWorld = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();

  // Silky 3D Swimming Zero-G Avatar physics state
  private avatarX = 0;
  private avatarY = 1.65;
  private avatarZ = -1.75;
  private avatarVx = 0;
  private avatarVy = 0;
  private avatarVz = 0;
  private lastFlapAudioAt = 0;
  private lastWispAt = 0;
  private lastSwimRingAt = 0;
  private wasFlapping = false;
  private hoverActive = false;
  private divingActive = false;
  private swimmingForward = false;
  private swimmingBackward = false;
  private thrustVisualTimer = 0;

  // Demo mode local 3D depth / swim / hover keys
  private readonly keysDown = new Set<string>();
  private demoX = 0;

  // Runtime & scoring state
  private rafId: number | null = null;
  private finishTimeoutId: number | null = null;
  private lastTime = 0;
  private animTime = 0;
  private paused = false;
  private finished = false;
  private disposed = false;

  private countdownTimer = 3.2;
  private lastCountdownInt = 4;
  private elapsedPlay = 0;
  private formationTimer = 0.55;

  private score = 0;
  private bubblesPopped = 0;
  private missedBubbles = 0;
  private combo = 0;
  private maxCombo = 0;
  private comboDecayTimer = 0;
  private hitFlashTimer = 0;
  private hitNonce = 0;
  private pauseHoldMs = 0;

  private calloutId = 1;
  private callouts: { id: number; text: string; color: string; expiresAt: number }[] = [];

  // Highlight photo flags
  private snappedPerfekt = false;
  private snappedMega = false;
  private snappedHover = false;

  // FPS tracking
  private renderFrames = 0;
  private fpsCheckAt = performance.now();
  private renderFps = 60;
  private lastHudEmit = 0;

  constructor(options: MiniGameSceneOptions) {
    this.container = options.container;
    this.difficulty = options.difficulty;
    this.playerIndex = options.playerIndex ?? 0;
    this.isSplitscreen = Boolean(options.isSplitscreen);
    this.ownsMusic = !this.isSplitscreen || this.playerIndex === 0;
    this.onHudUpdate = options.onHudUpdate;
    this.onFinish = options.onFinish;

    if (this.ownsMusic) {
      highlightEngine.reset('space-pop');
    }

    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSplitscreen,
      powerPreference: 'high-performance',
      alpha: false,
    });
    const maxDpr = this.isSplitscreen ? 1.25 : 1.75;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.container.appendChild(this.renderer.domElement);

    // Rich cosmic night-blue exterior contrasting sharply against the structured titanium/anthracite Zero-G chamber
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#03081a');
    this.scene.fog = new THREE.FogExp2('#0c1e38', 0.005);

    const fov = this.isSplitscreen ? 58 : 53;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 120);
    this.camera.position.set(0, 2.85, 6.85);
    this.camera.lookAt(0, 2.25, -1.75);

    this.initSharedAssets();
    this.buildLighting();
    this.buildSpaceWindow();
    this.buildBrightZeroGChamber();
    this.buildPortalVentsAndTubes();

    // Hero Avatar in Zero-G mode (with smooth flight velocity banking!)
    this.avatar = new AvatarRig(options.avatarPreset, {
      mode: 'rail-cart',
      castShadow: false,
    }) as AvatarRigWithFlight;
    this.avatar.setZeroGravity?.(true);
    this.avatar.setPlayerBadge?.(this.playerIndex);
    this.avatar.group.position.set(this.avatarX, this.avatarY, this.avatarZ);
    this.scene.add(this.avatar.group);

    this.buildAvatarGuides();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }

    this.lastTime = performance.now();
    // 3s countdown intro banner explaining intuitive 3D swimming controls
    this.pushCallout(
      'Schwingen = Hoch • Brustschwimmen = Vor • Zurückrudern = Zurück • Still = Sinken',
      '#22d3ee',
      3400
    );
    this.emitHud();
    this.rafId = requestAnimationFrame(this.loop);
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

  private initSharedAssets(): void {
    this.bubbleGeo = this.trackGeo(new THREE.SphereGeometry(1, 24, 18));
    this.tubePreviewGeo = this.trackGeo(new THREE.SphereGeometry(0.24, 14, 12));
    this.goldenCoreGeo = this.trackGeo(new THREE.OctahedronGeometry(0.34, 0));
    this.goldenHaloGeo = this.trackGeo(new THREE.TorusGeometry(1.18, 0.042, 8, 28));
    this.floorRingGeo = this.trackGeo(new THREE.RingGeometry(0.28, 0.43, 24));
    this.bubbleShadowGeo = this.trackGeo(new THREE.CircleGeometry(0.27, 18));
    this.bubbleShadowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#0f172a',
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.085, 0));
    this.wispGeo = this.trackGeo(new THREE.SphereGeometry(0.055, 8, 8));
    this.popRingGeo = this.trackGeo(new THREE.RingGeometry(0.36, 0.52, 24));
  }

  private buildLighting(): void {
    // High-contrast studio-lab lighting: lower flat fill, crisp strong key + colored rim separation
    const hemi = new THREE.HemisphereLight('#f0f9ff', '#1e293b', 0.72);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#ffffff', 1.75);
    key.position.set(3.2, 8.8, 6.2);
    this.scene.add(key);

    const rimLeft = new THREE.DirectionalLight('#38bdf8', 0.85);
    rimLeft.position.set(-5.8, 4.4, -2.5);
    this.scene.add(rimLeft);

    const rimRight = new THREE.DirectionalLight('#fb923c', 0.42);
    rimRight.position.set(5.6, 2.2, 3.2);
    this.scene.add(rimRight);

    // Overhead turquoise skylight pool
    const labGlow = new THREE.PointLight('#22d3ee', 1.85, 18, 1.4);
    labGlow.position.set(0, 4.5, -1.5);
    this.scene.add(labGlow);

    // Cosmic nebula violet-cyan rim bounce near the panoramic space window
    const nebulaBounce = new THREE.PointLight('#c084fc', 1.9, 16, 1.4);
    nebulaBounce.position.set(0, 2.8, -5.2);
    this.scene.add(nebulaBounce);
  }

  private buildSpaceWindow(): void {
    // 1. Vibrant cosmic nebula backdrop behind the giant panoramic window
    this.nebulaMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: NEBULA_VERTEX_SHADER,
        fragmentShader: NEBULA_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
        },
        depthWrite: false,
      })
    );
    const nebulaPlane = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(46, 26)),
      this.nebulaMat
    );
    nebulaPlane.position.set(0, 3.2, -28);
    this.scene.add(nebulaPlane);

    // 2. Multi-color twinkling starfield
    const starCount = this.isSplitscreen ? 380 : 650;
    const starPos = new Float32Array(starCount * 3);
    const starCols = new Float32Array(starCount * 3);
    const palette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#bae6fd'),
      new THREE.Color('#fde68a'),
      new THREE.Color('#e9d5ff'),
      new THREE.Color('#fbcfe8'),
    ];
    for (let i = 0; i < starCount; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 44;
      starPos[i * 3 + 1] = -4 + Math.random() * 19;
      starPos[i * 3 + 2] = -9 - Math.random() * 18;
      const c = palette[i % palette.length];
      starCols[i * 3] = c.r;
      starCols[i * 3 + 1] = c.g;
      starCols[i * 3 + 2] = c.b;
    }
    const starGeo = this.trackGeo(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCols, 3));
    const starMat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.14,
        vertexColors: true,
        transparent: true,
        opacity: 0.94,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.starPoints = new THREE.Points(starGeo, starMat);
    this.scene.add(this.starPoints);

    // 3. Slowly rotating ringed planet + orbiting moon outside panoramic window
    this.planetGroup = new THREE.Group();
    this.planetGroup.position.set(4.5, 4.0, -18.5);
    this.planetGroup.rotation.z = -0.26;

    const planetSphere = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(2.65, 32, 24)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#4c1d95',
          emissiveIntensity: 0.55,
          roughness: 0.45,
          metalness: 0.12,
        })
      )
    );
    this.planetGroup.add(planetSphere);

    const bandMesh = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(2.68, 0.18, 10, 40)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: '#f472b6',
          transparent: true,
          opacity: 0.4,
          blending: THREE.AdditiveBlending,
        })
      )
    );
    bandMesh.rotation.x = Math.PI / 2;
    this.planetGroup.add(bandMesh);

    const ringOuter = new THREE.Mesh(
      this.trackGeo(new THREE.RingGeometry(3.4, 5.1, 48)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: '#a5f3fc',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.46,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
    ringOuter.rotation.x = Math.PI * 0.42;
    this.planetGroup.add(ringOuter);

    const ringInner = new THREE.Mesh(
      this.trackGeo(new THREE.RingGeometry(3.85, 4.45, 48)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: '#f0abfc',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.38,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
    ringInner.rotation.x = Math.PI * 0.42;
    this.planetGroup.add(ringInner);

    this.moonPivot = new THREE.Group();
    const moon = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.45, 16, 12)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#f59e0b',
          emissiveIntensity: 0.4,
          roughness: 0.55,
        })
      )
    );
    moon.position.set(-5.8, 0.9, 1.2);
    this.moonPivot.add(moon);
    this.planetGroup.add(this.moonPivot);
    this.scene.add(this.planetGroup);

    // 4. Sleek white-silver brushed-aluminum panoramic window frame
    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dbe7f0',
        metalness: 0.42,
        roughness: 0.28,
      })
    );
    const trimCyanMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.92,
      })
    );

    const topBeam = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 + 0.8, 0.55, 0.48)),
      frameMat
    );
    topBeam.position.set(0, CHAMBER_HEIGHT - 0.1, CHAMBER_Z_BACK);
    this.scene.add(topBeam);

    const botBeam = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 + 0.8, 0.55, 0.48)),
      frameMat
    );
    botBeam.position.set(0, 0.15, CHAMBER_Z_BACK);
    this.scene.add(botBeam);

    for (const side of [-1, 1]) {
      const sidePillar = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.62, CHAMBER_HEIGHT + 0.4, 0.52)),
        frameMat
      );
      sidePillar.position.set(side * (CHAMBER_HALF_X + 0.1), CHAMBER_HEIGHT * 0.5, CHAMBER_Z_BACK);
      this.scene.add(sidePillar);

      const glowStrip = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.07, CHAMBER_HEIGHT - 0.72, 0.09)),
        trimCyanMat
      );
      glowStrip.position.set(side * (CHAMBER_HALF_X - 0.22), CHAMBER_HEIGHT * 0.5, CHAMBER_Z_BACK + 0.24);
      this.scene.add(glowStrip);
    }

    const topTrim = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 - 0.5, 0.07, 0.09)),
      trimCyanMat
    );
    topTrim.position.set(0, CHAMBER_HEIGHT - 0.4, CHAMBER_Z_BACK + 0.24);
    this.scene.add(topTrim);

    const botTrim = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 - 0.5, 0.07, 0.09)),
      trimCyanMat
    );
    botTrim.position.set(0, 0.44, CHAMBER_Z_BACK + 0.24);
    this.scene.add(botTrim);
  }

  private createZoneLabelTexture(label: string, accentHex: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 256, 96);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.roundRect(12, 14, 232, 68, 18);
      ctx.fill();
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '900 38px Outfit, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 128, 50);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return this.trackTex(tex);
  }

  private buildBrightZeroGChamber(): void {
    const chamberDepth = CHAMBER_Z_FRONT - CHAMBER_Z_BACK;
    const centerZ = (CHAMBER_Z_FRONT + CHAMBER_Z_BACK) * 0.5;

    // High-contrast structured Zero-G lab decks: brushed titanium + anthracite ribs + cyan & expedition-orange accents
    const floorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dde9f2',
        metalness: 0.3,
        roughness: 0.34,
      })
    );
    const ceilingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e6eff7',
        metalness: 0.28,
        roughness: 0.38,
      })
    );

    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 + 0.6, chamberDepth + 1.2)),
      floorMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, centerZ);
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 + 0.6, chamberDepth + 1.2)),
      ceilingMat
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, CHAMBER_HEIGHT, centerZ);
    this.scene.add(ceiling);

    // Contrasting brushed titanium walls + anthracite structural arches + cyan & orange trim
    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        metalness: 0.34,
        roughness: 0.36,
      })
    );
    const anthraciteMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        metalness: 0.65,
        roughness: 0.3,
      })
    );
    const titaniumMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        metalness: 0.72,
        roughness: 0.24,
      })
    );
    const ledCyanMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#06b6d4',
        transparent: true,
        opacity: 0.92,
      })
    );
    const orangeAccentMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f97316',
        emissive: '#ea580c',
        emissiveIntensity: 0.45,
        metalness: 0.35,
        roughness: 0.35,
      })
    );

    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(chamberDepth + 1.2, CHAMBER_HEIGHT)),
        wallMat
      );
      wall.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      wall.position.set(side * CHAMBER_HALF_X, CHAMBER_HEIGHT * 0.5, centerZ);
      this.scene.add(wall);

      // Contrasting anthracite baseboard & crown cornice
      const baseboard = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.16, 0.26, chamberDepth + 0.4)),
        anthraciteMat
      );
      baseboard.position.set(side * (CHAMBER_HALF_X - 0.06), 0.13, centerZ);
      this.scene.add(baseboard);

      const cornice = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.2, 0.26, chamberDepth + 0.4)),
        anthraciteMat
      );
      cornice.position.set(side * (CHAMBER_HALF_X - 0.08), CHAMBER_HEIGHT - 0.13, centerZ);
      this.scene.add(cornice);

      // Crisp horizontal cyan LED rail + expedition orange safety accent line
      for (const y of [0.3, CHAMBER_HEIGHT - 0.3]) {
        const strip = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(0.07, 0.07, chamberDepth)),
          ledCyanMat
        );
        strip.position.set(side * (CHAMBER_HALF_X - 0.04), y, centerZ);
        this.scene.add(strip);
      }
      const orangeRail = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.05, 0.06, chamberDepth)),
        orangeAccentMat
      );
      orangeRail.position.set(side * (CHAMBER_HALF_X - 0.04), 0.42, centerZ);
      this.scene.add(orangeRail);
    }

    // Overhead luminous skylight panels, subtle volumetric light shafts & ribbed structural arches
    const panelMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#f0fdfa',
        transparent: true,
        opacity: 0.94,
      })
    );
    const shaftMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#a5f3fc',
        transparent: true,
        opacity: 0.055,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const shaftGeo = this.trackGeo(new THREE.PlaneGeometry(4.4, CHAMBER_HEIGHT - 0.3));

    for (let z = -4.6; z <= 0.8; z += 1.8) {
      // Recessed anthracite skylight housing + glowing light panel
      const skylightFrame = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(5.5, 0.12, 0.72)),
        anthraciteMat
      );
      skylightFrame.position.set(0, CHAMBER_HEIGHT - 0.04, z);
      this.scene.add(skylightFrame);

      const lightPanel = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(5.1, 0.5)),
        panelMat
      );
      lightPanel.rotation.x = Math.PI / 2;
      lightPanel.position.set(0, CHAMBER_HEIGHT - 0.11, z);
      this.scene.add(lightPanel);

      // Subtle volumetric skylight shaft
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      shaft.position.set(0, CHAMBER_HEIGHT * 0.5, z);
      this.scene.add(shaft);

      // Ribbed metallic structural arch: anthracite outer strut + brushed titanium inlay + orange clamp
      const topArch = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2, 0.22, 0.22)),
        anthraciteMat
      );
      topArch.position.set(0, CHAMBER_HEIGHT - 0.11, z + 0.9);
      this.scene.add(topArch);

      for (const side of [-1, 1]) {
        const rib = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(0.22, CHAMBER_HEIGHT, 0.24)),
          anthraciteMat
        );
        rib.position.set(side * (CHAMBER_HALF_X - 0.08), CHAMBER_HEIGHT * 0.5, z);
        this.scene.add(rib);

        const inlay = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(0.25, CHAMBER_HEIGHT - 0.7, 0.09)),
          titaniumMat
        );
        inlay.position.set(side * (CHAMBER_HALF_X - 0.09), CHAMBER_HEIGHT * 0.5, z);
        this.scene.add(inlay);

        const clamp = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(0.28, 0.28, 0.28)),
          orangeAccentMat
        );
        clamp.position.set(side * (CHAMBER_HALF_X - 0.1), 2.5, z);
        this.scene.add(clamp);
      }
    }

    // Floating micro-dust motes caught in the overhead skylight shafts
    const moteCount = this.isSplitscreen ? 55 : 105;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (Math.random() - 0.5) * (CHAMBER_HALF_X * 1.8);
      motePos[i * 3 + 1] = 0.4 + Math.random() * (CHAMBER_HEIGHT - 0.8);
      motePos[i * 3 + 2] = CHAMBER_Z_BACK + 0.6 + Math.random() * (chamberDepth - 1.0);
    }
    const moteGeo = this.trackGeo(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = this.trackMat(
      new THREE.PointsMaterial({
        color: '#e0f2fe',
        size: 0.055,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.dustMotes = new THREE.Points(moteGeo, moteMat);
    this.scene.add(this.dustMotes);

    // --- Crystal-Clear 3-Zone Depth Guide (NAH / MITTE / FERN) + Wall Depth Rulers ---
    this.buildThreeZoneDepthGuide(chamberDepth);
  }

  private buildThreeZoneDepthGuide(chamberDepth: number): void {
    const zones: {
      label: string;
      zStart: number;
      zEnd: number;
      color: string;
      wallAccent: string;
    }[] = [
      { label: 'FERN', zStart: CHAMBER_Z_BACK, zEnd: -3.4, color: '#a855f7', wallAccent: '#c084fc' },
      { label: 'MITTE', zStart: -3.4, zEnd: -0.8, color: '#0ea5e9', wallAccent: '#38bdf8' },
      { label: 'NAH', zStart: -0.8, zEnd: CHAMBER_Z_FRONT, color: '#06b6d4', wallAccent: '#22d3ee' },
    ];

    for (const zone of zones) {
      const len = zone.zEnd - zone.zStart;
      const zMid = (zone.zStart + zone.zEnd) * 0.5;

      // Subtle color-banded floor zone tint
      const floorBand = new THREE.Mesh(
        this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 - 0.18, len - 0.08)),
        this.trackMat(
          new THREE.MeshBasicMaterial({
            color: zone.color,
            transparent: true,
            opacity: 0.13,
            depthWrite: false,
          })
        )
      );
      floorBand.rotation.x = -Math.PI / 2;
      floorBand.position.set(0, 0.012, zMid);
      this.scene.add(floorBand);

      // Matching subtle color-banded side-wall depth guide strip
      for (const side of [-1, 1]) {
        const wallBand = new THREE.Mesh(
          this.trackGeo(new THREE.PlaneGeometry(len - 0.1, CHAMBER_HEIGHT - 0.85)),
          this.trackMat(
            new THREE.MeshBasicMaterial({
              color: zone.wallAccent,
              transparent: true,
              opacity: 0.085,
              depthWrite: false,
            })
          )
        );
        wallBand.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
        wallBand.position.set(side * (CHAMBER_HALF_X - 0.03), CHAMBER_HEIGHT * 0.5, zMid);
        this.scene.add(wallBand);
      }

      // Crisp NAH / MITTE / FERN badge on both floor edges + glowing wall-mounted vertical depth-scale rulers
      const badgeTex = this.createZoneLabelTexture(zone.label, zone.color);
      const badgeMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          map: badgeTex,
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
        })
      );
      const badgeGeo = this.trackGeo(new THREE.PlaneGeometry(1.05, 0.4));
      const wallBadgeGeo = this.trackGeo(new THREE.PlaneGeometry(0.95, 0.36));
      const rulerMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: zone.color,
          transparent: true,
          opacity: 0.72,
        })
      );
      for (const side of [-1, 1]) {
        const badge = new THREE.Mesh(badgeGeo, badgeMat);
        badge.rotation.x = -Math.PI / 2;
        badge.position.set(side * (CHAMBER_HALF_X - 0.72), 0.022, zMid);
        this.scene.add(badge);

        // Glowing wall-mounted vertical depth-scale ruler + zone label
        const wallRuler = new THREE.Mesh(
          this.trackGeo(new THREE.BoxGeometry(0.05, 2.2, 0.06)),
          rulerMat
        );
        wallRuler.position.set(side * (CHAMBER_HALF_X - 0.14), 1.85, zMid);
        this.scene.add(wallRuler);

        const wallLabel = new THREE.Mesh(wallBadgeGeo, badgeMat);
        wallLabel.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
        wallLabel.position.set(side * (CHAMBER_HALF_X - 0.14), 0.85, zMid);
        this.scene.add(wallLabel);
      }
    }

    // Crisp turquoise floor depth-grid lines
    const gridMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: '#0891b2',
        transparent: true,
        opacity: 0.34,
      })
    );
    const floorPts: number[] = [];
    const xCols = 8;
    for (let i = 0; i <= xCols; i++) {
      const x = -CHAMBER_HALF_X + (i / xCols) * (CHAMBER_HALF_X * 2);
      floorPts.push(x, 0.018, CHAMBER_Z_BACK, x, 0.018, CHAMBER_Z_FRONT);
    }
    const zRows = 9;
    for (let j = 0; j <= zRows; j++) {
      const z = CHAMBER_Z_BACK + (j / zRows) * chamberDepth;
      floorPts.push(-CHAMBER_HALF_X, 0.018, z, CHAMBER_HALF_X, 0.018, z);
    }
    const gridGeo = this.trackGeo(new THREE.BufferGeometry());
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(floorPts, 3));
    this.scene.add(new THREE.LineSegments(gridGeo, gridMat));

    // Active player Z-depth tracking strip on floor
    this.depthBandMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: this.playerIndex === 0 ? '#06b6d4' : '#f97316',
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.depthBandMesh = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 - 0.2, 0.48)),
      this.depthBandMat
    );
    this.depthBandMesh.rotation.x = -Math.PI / 2;
    this.depthBandMesh.position.set(0, 0.026, this.avatarZ);
    this.scene.add(this.depthBandMesh);
  }

  private buildPortalVentsAndTubes(): void {
    const portalConfigs: { pos: THREE.Vector3; normal: THREE.Vector3; color: string }[] = [
      // Left wall portals
      { pos: new THREE.Vector3(-CHAMBER_HALF_X + 0.05, 1.55, -4.15), normal: new THREE.Vector3(1, 0, 0), color: '#06b6d4' },
      { pos: new THREE.Vector3(-CHAMBER_HALF_X + 0.05, 3.45, -1.25), normal: new THREE.Vector3(1, 0, 0), color: '#a855f7' },
      // Right wall portals
      { pos: new THREE.Vector3(CHAMBER_HALF_X - 0.05, 3.5, -4.05), normal: new THREE.Vector3(-1, 0, 0), color: '#06b6d4' },
      { pos: new THREE.Vector3(CHAMBER_HALF_X - 0.05, 1.6, -1.05), normal: new THREE.Vector3(-1, 0, 0), color: '#ec4899' },
      // Floor portals
      { pos: new THREE.Vector3(-2.15, 0.04, -3.55), normal: new THREE.Vector3(0, 1, 0), color: '#0ea5e9' },
      { pos: new THREE.Vector3(2.15, 0.04, -0.65), normal: new THREE.Vector3(0, 1, 0), color: '#8b5cf6' },
      // Ceiling portals
      { pos: new THREE.Vector3(2.05, CHAMBER_HEIGHT - 0.04, -3.65), normal: new THREE.Vector3(0, -1, 0), color: '#0ea5e9' },
      { pos: new THREE.Vector3(-2.05, CHAMBER_HEIGHT - 0.04, -0.85), normal: new THREE.Vector3(0, -1, 0), color: '#d946ef' },
    ];

    const housingGeo = this.trackGeo(new THREE.TorusGeometry(0.64, 0.12, 12, 24));
    const housingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        metalness: 0.78,
        roughness: 0.24,
      })
    );
    const flangeGeo = this.trackGeo(new THREE.TorusGeometry(0.74, 0.045, 8, 24));
    const flangeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        metalness: 0.8,
        roughness: 0.2,
      })
    );
    const cavityGeo = this.trackGeo(new THREE.CylinderGeometry(0.52, 0.52, 0.28, 20));
    const cavityMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#090f1d',
      })
    );
    const orangeRimGeo = this.trackGeo(new THREE.TorusGeometry(0.57, 0.028, 8, 24));
    const orangeRimMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f97316',
        emissive: '#ea580c',
        emissiveIntensity: 0.5,
        roughness: 0.35,
      })
    );
    const coreGeo = this.trackGeo(new THREE.CircleGeometry(0.5, 24));
    const innerRingGeo = this.trackGeo(new THREE.TorusGeometry(0.41, 0.038, 8, 24));

    // Transparent glass bubble-delivery tube protruding slightly from each portal
    const tubeLen = 1.15;
    const glassTubeGeo = this.trackGeo(new THREE.CylinderGeometry(0.44, 0.44, tubeLen, 18, 1, true));
    const glassTubeMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.28,
        roughness: 0.08,
        metalness: 0.1,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const tubeCollarGeo = this.trackGeo(new THREE.TorusGeometry(0.46, 0.04, 8, 20));
    const upZ = new THREE.Vector3(0, 0, 1);
    const upY = new THREE.Vector3(0, 1, 0);

    portalConfigs.forEach((cfg, index) => {
      const g = new THREE.Group();
      g.position.copy(cfg.pos);
      g.quaternion.setFromUnitVectors(upZ, cfg.normal);

      const housing = new THREE.Mesh(housingGeo, housingMat);
      g.add(housing);

      const flange = new THREE.Mesh(flangeGeo, flangeMat);
      flange.position.z = -0.02;
      g.add(flange);

      const cavity = new THREE.Mesh(cavityGeo, cavityMat);
      cavity.rotation.x = Math.PI / 2;
      cavity.position.z = -0.14;
      g.add(cavity);

      const orangeRim = new THREE.Mesh(orangeRimGeo, orangeRimMat);
      orangeRim.position.z = 0.06;
      g.add(orangeRim);

      const coreMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.34,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.z = 0.02;
      g.add(core);

      const ringMesh = new THREE.Mesh(
        innerRingGeo,
        this.trackMat(
          new THREE.MeshBasicMaterial({
            color: cfg.color,
            transparent: true,
            opacity: 0.9,
          })
        )
      );
      ringMesh.position.z = 0.05;
      g.add(ringMesh);
      this.scene.add(g);

      // Transparent glass delivery tube extending behind/outward from the portal
      const tubeCenter = cfg.pos.clone().addScaledVector(cfg.normal, -tubeLen * 0.42);
      const tubeStart = cfg.pos.clone().addScaledVector(cfg.normal, -tubeLen * 0.92);
      const tubeMesh = new THREE.Mesh(glassTubeGeo, glassTubeMat);
      tubeMesh.position.copy(tubeCenter);
      tubeMesh.quaternion.setFromUnitVectors(upY, cfg.normal);
      this.scene.add(tubeMesh);

      const collar = new THREE.Mesh(tubeCollarGeo, housingMat);
      collar.position.copy(cfg.pos.clone().addScaledVector(cfg.normal, 0.12));
      collar.quaternion.setFromUnitVectors(upZ, cfg.normal);
      this.scene.add(collar);

      this.portals.push({
        index,
        position: cfg.pos.clone(),
        normal: cfg.normal.clone(),
        tubeStart,
        coreMat,
        ringMesh,
        pulse: 0,
      });
    });
  }

  private buildAvatarGuides(): void {
    const accent = this.playerIndex === 0 ? '#06b6d4' : '#f97316';

    // Crisp floor light projection ring directly under the avatar
    this.avatarFloorRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.avatarFloorRing = new THREE.Mesh(
      this.trackGeo(new THREE.RingGeometry(0.42, 0.58, 28)),
      this.avatarFloorRingMat
    );
    this.avatarFloorRing.rotation.x = -Math.PI / 2;
    this.avatarFloorRing.position.set(this.avatarX, 0.035, this.avatarZ);
    this.scene.add(this.avatarFloorRing);

    // Thin vertical light beam from floor projection ring up to avatar feet
    this.avatarTetherGeo = this.trackGeo(new THREE.BufferGeometry());
    this.avatarTetherGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [this.avatarX, 0.035, this.avatarZ, this.avatarX, this.avatarY, this.avatarZ],
        3
      )
    );
    const tetherMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.62,
      })
    );
    this.avatarTetherLine = new THREE.Line(this.avatarTetherGeo, tetherMat);
    this.scene.add(this.avatarTetherLine);

    // Glowing wall-mounted depth-rail indicators gliding smoothly along Z beside the avatar
    const wallRailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.88,
      })
    );
    const wallRailGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 3.6, 0.1));
    this.wallDepthLeft = new THREE.Mesh(wallRailGeo, wallRailMat);
    this.wallDepthLeft.position.set(-CHAMBER_HALF_X + 0.12, 2.0, this.avatarZ);
    this.wallDepthRight = new THREE.Mesh(wallRailGeo, wallRailMat);
    this.wallDepthRight.position.set(CHAMBER_HALF_X - 0.12, 2.0, this.avatarZ);
    this.scene.add(this.wallDepthLeft, this.wallDepthRight);
  }

  private readPose(): PoseState {
    const engine = poseEngine as PoseEngineWithMulti;
    if (typeof engine.getPlayerPose === 'function') {
      return engine.getPlayerPose(this.playerIndex);
    }
    return poseEngine.getState();
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.keysDown.add(e.code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
  };

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (this.ownsMusic) {
      if (paused) {
        soundEngine.stopMusic();
      } else if (this.countdownTimer <= 0 && !this.finished) {
        soundEngine.startSpaceMusic();
      }
    }
    this.emitHud();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  private pushCallout(text: string, color: string, durationMs = 1150): void {
    this.callouts.push({
      id: this.calloutId++,
      text,
      color,
      expiresAt: performance.now() + durationMs,
    });
    if (this.callouts.length > 4) {
      this.callouts.shift();
    }
  }

  // --- CHOREOGRAPHED ORIGINAL BUBBLE FORMATIONS ---

  private spawnNextFormation(): void {
    const cfg = SPACE_POP_TUNING[this.difficulty];
    if (this.bubbles.length + this.queuedBubbles.length >= cfg.maxBubbles) return;

    const speedScale =
      this.difficulty === 'endless'
        ? 1 + Math.min(0.6, this.elapsedPlay * 0.007)
        : 1 + Math.min(0.25, (this.elapsedPlay / cfg.durationSec) * 0.25);
    const baseSpeed = cfg.baseDriftSpeed * speedScale;

    // Cycle cleanly through Chain -> Diagonal Depth Stairs -> Floating Ring -> Mega-Bubble
    const cycle: FormationKind[] = ['chain', 'stairs', 'ring', 'mega'];
    let kind = cycle[this.formationCycleIdx % cycle.length];
    if (kind === 'mega' && Math.random() > cfg.megaChance + 0.5) {
      kind = 'chain';
    }
    this.formationCycleIdx++;

    const formationId = this.nextFormationId++;

    if (kind === 'chain') {
      // 4–6 iridescent bubbles curving from one wall portal to the opposite side!
      const count = this.difficulty === 'basic' ? 4 : this.difficulty === 'advanced' ? 6 : 5;
      const fromLeft = Math.random() < 0.5;
      const portalIdx = fromLeft ? (Math.random() < 0.5 ? 0 : 1) : Math.random() < 0.5 ? 2 : 3;
      const destX = fromLeft ? PLAY_MAX_X - 0.3 : PLAY_MIN_X + 0.3;
      const baseZ = PLAY_MIN_Z + 0.7 + Math.random() * (PLAY_MAX_Z - PLAY_MIN_Z - 1.4);

      this.formations.set(formationId, { id: formationId, kind, total: count, popped: 0, resolved: 0 });
      for (let i = 0; i < count; i++) {
        const arcY = 1.15 + Math.sin((i / Math.max(1, count - 1)) * Math.PI) * 2.15;
        const target = new THREE.Vector3(destX, arcY, baseZ + (i - count * 0.5) * 0.22);
        const bKind: BubbleKind = i === count - 1 ? 'golden' : 'normal';
        this.enqueueTubeBubble(portalIdx, bKind, formationId, i, i * 0.42, target, baseSpeed * 1.05);
      }
    } else if (kind === 'stairs') {
      // Diagonal Depth Stairs spanning NAH -> MITTE -> FERN & rising in altitude!
      const count = 5;
      const portalIdx = Math.random() < 0.5 ? 4 : 5; // Floor portal launch
      const leftToRight = portalIdx === 4;
      this.formations.set(formationId, { id: formationId, kind, total: count, popped: 0, resolved: 0 });
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const tx = THREE.MathUtils.lerp(leftToRight ? -2.4 : 2.4, leftToRight ? 2.4 : -2.4, t);
        const ty = THREE.MathUtils.lerp(1.0, 3.65, t);
        const tz = THREE.MathUtils.lerp(PLAY_MAX_Z - 0.35, PLAY_MIN_Z + 0.45, t);
        const bKind: BubbleKind = i === count - 1 ? 'golden' : i % 2 === 1 ? 'speed' : 'normal';
        this.enqueueTubeBubble(portalIdx, bKind, formationId, i, i * 0.38, new THREE.Vector3(tx, ty, tz), baseSpeed * 0.95);
      }
    } else if (kind === 'ring') {
      // Floating Zero-G Ring of 5 rotating bubbles drifting through MITTE!
      const count = 5;
      const portalIdx = Math.random() < 0.5 ? 6 : 7; // Ceiling portal launch
      const center = new THREE.Vector3(
        (Math.random() - 0.5) * 1.6,
        2.45 + (Math.random() - 0.5) * 0.6,
        -1.9 + (Math.random() - 0.5) * 1.2
      );
      const ringVel = new THREE.Vector3(
        (Math.random() - 0.5) * 0.45,
        -0.14,
        (Math.random() - 0.5) * 0.25
      );
      this.formations.set(formationId, { id: formationId, kind, total: count, popped: 0, resolved: 0 });
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const r = 1.25;
        const target = new THREE.Vector3(
          center.x + Math.cos(angle) * r,
          center.y + Math.sin(angle) * r,
          center.z
        );
        this.enqueueTubeBubble(
          portalIdx,
          i === 0 ? 'golden' : 'normal',
          formationId,
          i,
          i * 0.22,
          target,
          baseSpeed,
          center.clone(),
          angle,
          r,
          ringVel.clone()
        );
      }
    } else {
      // Giant Mega-Bubble that splits into 4 golden mini-bubbles when popped!
      const portalIdx = Math.floor(Math.random() * 4);
      const portal = this.portals[portalIdx];
      const target = new THREE.Vector3(
        portal.position.x < 0 ? 2.2 : -2.2,
        2.2 + (Math.random() - 0.5) * 1.1,
        -1.8 + (Math.random() - 0.5) * 2.0
      );
      this.formations.set(formationId, { id: formationId, kind: 'mega', total: 1, popped: 0, resolved: 0 });
      this.enqueueTubeBubble(portalIdx, 'mega', formationId, 0, 0, target, baseSpeed * 0.85);
    }
  }

  private enqueueTubeBubble(
    portalIndex: number,
    kind: BubbleKind,
    formationId: number,
    chainStep: number,
    delay: number,
    targetPos: THREE.Vector3,
    driftSpeed: number,
    ringCenter?: THREE.Vector3,
    ringAngle?: number,
    ringRadius?: number,
    ringVel?: THREE.Vector3
  ): void {
    const portal = this.portals[portalIndex];
    if (!portal) return;

    const color =
      kind === 'mega'
        ? '#f0abfc'
        : kind === 'golden'
          ? '#fde047'
          : kind === 'speed'
            ? '#f472b6'
            : '#38bdf8';

    const previewMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.78,
    });
    const previewMesh = new THREE.Mesh(this.tubePreviewGeo, previewMat);
    previewMesh.position.copy(portal.tubeStart);
    previewMesh.visible = false;
    this.scene.add(previewMesh);

    this.queuedBubbles.push({
      portalIndex,
      kind,
      formationId,
      chainStep,
      delay,
      travelTime: 0.65,
      elapsed: 0,
      previewMesh,
      previewMat,
      targetPos,
      driftSpeed,
      ringCenter,
      ringAngle,
      ringRadius,
      ringVel,
    });
  }

  private updateQueuedTubeBubbles(dt: number): void {
    for (let i = this.queuedBubbles.length - 1; i >= 0; i--) {
      const q = this.queuedBubbles[i];
      if (q.delay > 0) {
        q.delay -= dt;
        continue;
      }
      const portal = this.portals[q.portalIndex];
      q.previewMesh.visible = true;
      q.elapsed += dt;
      const t = Math.min(1, q.elapsed / q.travelTime);
      q.previewMesh.position.lerpVectors(portal.tubeStart, portal.position, t);
      const scale = q.kind === 'mega' ? 1.45 : 1.0;
      q.previewMesh.scale.setScalar(scale * (0.75 + t * 0.35));

      if (t >= 1) {
        this.scene.remove(q.previewMesh);
        q.previewMat.dispose();
        portal.pulse = 1.0;
        const startPos = portal.position.clone().addScaledVector(portal.normal, 0.55);
        this.createBubbleEntity(
          q.kind,
          startPos,
          q.targetPos,
          q.driftSpeed,
          q.formationId,
          q.chainStep,
          q.ringCenter,
          q.ringAngle,
          q.ringRadius,
          q.ringVel
        );
        this.queuedBubbles.splice(i, 1);
      }
    }
  }

  private createBubbleEntity(
    kind: BubbleKind,
    startPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    driftSpeed: number,
    formationId: number,
    chainStep: number,
    ringCenter?: THREE.Vector3,
    ringAngle?: number,
    ringRadius?: number,
    ringVel?: THREE.Vector3
  ): void {
    const radius =
      kind === 'mega'
        ? 0.82
        : kind === 'mini-gold'
          ? 0.36
          : kind === 'golden'
            ? 0.5
            : kind === 'speed'
              ? 0.42
              : 0.48;

    const dir = targetPos.clone().sub(startPos);
    if (dir.lengthSq() < 0.01) dir.set(0, 0.5, 0);
    dir.normalize();
    const velocity = dir.multiplyScalar(driftSpeed * (kind === 'speed' ? 1.45 : 1.0));

    const tintA =
      kind === 'mega'
        ? new THREE.Color('#e879f9')
        : kind === 'golden' || kind === 'mini-gold'
          ? new THREE.Color('#fde047')
          : kind === 'speed'
            ? new THREE.Color('#f472b6')
            : new THREE.Color('#22d3ee');
    const tintB =
      kind === 'mega'
        ? new THREE.Color('#facc15')
        : kind === 'golden' || kind === 'mini-gold'
          ? new THREE.Color('#f97316')
          : kind === 'speed'
            ? new THREE.Color('#e879f9')
            : new THREE.Color('#8b5cf6');

    const sphereMat = new THREE.ShaderMaterial({
      vertexShader: BUBBLE_VERTEX_SHADER,
      fragmentShader: BUBBLE_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: this.animTime },
        uWobble: { value: kind === 'mega' ? 1.45 : kind === 'speed' ? 1.3 : 1.0 },
        uTintA: { value: tintA },
        uTintB: { value: tintB },
        uGoldMix: { value: kind === 'golden' || kind === 'mini-gold' ? 0.74 : kind === 'mega' ? 0.38 : 0.0 },
        uDepthProximity: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    const group = new THREE.Group();
    group.position.copy(startPos);

    const sphereMesh = new THREE.Mesh(this.bubbleGeo, sphereMat);
    sphereMesh.scale.setScalar(radius);
    group.add(sphereMesh);

    let haloMesh: THREE.Mesh | undefined;
    if (kind === 'golden' || kind === 'mini-gold' || kind === 'mega') {
      const core = new THREE.Mesh(
        this.goldenCoreGeo,
        new THREE.MeshBasicMaterial({
          color: kind === 'mega' ? '#f0abfc' : '#fef08a',
          transparent: true,
          opacity: 0.92,
        })
      );
      core.scale.setScalar(radius * (kind === 'mega' ? 0.72 : 0.85));
      group.add(core);

      haloMesh = new THREE.Mesh(
        this.goldenHaloGeo,
        new THREE.MeshBasicMaterial({
          color: kind === 'mega' ? '#e879f9' : '#facc15',
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      haloMesh.scale.setScalar(radius);
      group.add(haloMesh);
    }

    this.scene.add(group);

    // Floor shadow/light projection ring + thin vertical tether under EVERY bubble
    const ringColor =
      kind === 'mega'
        ? '#d946ef'
        : kind === 'golden' || kind === 'mini-gold'
          ? '#eab308'
          : kind === 'speed'
            ? '#ec4899'
            : '#0284c7';

    const floorRingMat = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const floorRing = new THREE.Mesh(this.floorRingGeo, floorRingMat);
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.scale.setScalar(radius * 1.48);
    floorRing.position.set(startPos.x, 0.032, startPos.z);
    // Crisp dark contrast shadow core inside the bubble's floor ring (shared geo/mat, zero leak)
    const shadowCore = new THREE.Mesh(this.bubbleShadowGeo, this.bubbleShadowMat);
    floorRing.add(shadowCore);
    this.scene.add(floorRing);

    const tetherGeo = new THREE.BufferGeometry();
    tetherGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [startPos.x, 0.03, startPos.z, startPos.x, Math.max(0.06, startPos.y - radius), startPos.z],
        3
      )
    );
    const tetherMat = new THREE.LineBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.32,
    });
    const tetherLine = new THREE.Line(tetherGeo, tetherMat);
    this.scene.add(tetherLine);

    const points =
      kind === 'mega'
        ? 300
        : kind === 'golden'
          ? 250
          : kind === 'mini-gold'
            ? 180
            : kind === 'speed'
              ? 180
              : 100;

    this.bubbles.push({
      id: this.nextBubbleId++,
      kind,
      formationId,
      chainStep,
      group,
      sphereMat,
      haloMesh,
      floorRing,
      floorRingMat,
      tetherLine,
      tetherGeo,
      tetherMat,
      position: startPos.clone(),
      velocity,
      radius,
      age: 0,
      maxAge: kind === 'mini-gold' ? 5.2 : kind === 'mega' ? 11.5 : 9.8,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleAmp: 0.18 + Math.random() * 0.16,
      points,
      ringCenter,
      ringAngle,
      ringRadius,
      ringVel,
    });
  }

  private removeBubbleAt(index: number): void {
    const b = this.bubbles[index];
    this.scene.remove(b.group, b.floorRing, b.tetherLine);
    b.sphereMat.dispose();
    b.floorRingMat.dispose();
    b.tetherGeo.dispose();
    b.tetherMat.dispose();
    b.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material !== b.sphereMat) {
        const m = obj.material;
        if (Array.isArray(m)) m.forEach((mat) => mat.dispose());
        else m.dispose();
      }
    });
    this.bubbles.splice(index, 1);
  }

  private spawnMegaSplitMiniBubbles(origin: THREE.Vector3): void {
    const offsets = [
      new THREE.Vector3(-0.95, 0.65, 0.25),
      new THREE.Vector3(0.95, 0.65, -0.25),
      new THREE.Vector3(-0.85, -0.5, -0.3),
      new THREE.Vector3(0.85, -0.5, 0.3),
    ];
    const splitFormationId = this.nextFormationId++;
    this.formations.set(splitFormationId, {
      id: splitFormationId,
      kind: 'ring',
      total: 4,
      popped: 0,
      resolved: 0,
    });
    offsets.forEach((off, idx) => {
      const start = origin.clone().addScaledVector(off, 0.35);
      start.x = THREE.MathUtils.clamp(start.x, PLAY_MIN_X + 0.3, PLAY_MAX_X - 0.3);
      start.y = THREE.MathUtils.clamp(start.y, 0.7, CHAMBER_HEIGHT - 0.7);
      start.z = THREE.MathUtils.clamp(start.z, PLAY_MIN_Z + 0.3, PLAY_MAX_Z - 0.3);
      const target = start.clone().addScaledVector(off, 1.4);
      this.createBubbleEntity('mini-gold', start, target, 0.55, splitFormationId, idx);
    });
  }

  private spawnPopBurst(pos: THREE.Vector3, kind: BubbleKind): void {
    const palette =
      kind === 'mega'
        ? ['#f0abfc', '#fde047', '#22d3ee', '#ffffff']
        : kind === 'golden' || kind === 'mini-gold'
          ? ['#fef08a', '#facc15', '#fb923c', '#ffffff']
          : kind === 'speed'
            ? ['#f472b6', '#e879f9', '#38bdf8', '#ffffff']
            : ['#22d3ee', '#a855f7', '#f472b6', '#67e8f9', '#fde047'];

    const ringMat = new THREE.MeshBasicMaterial({
      color: palette[0],
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.popRingGeo, ringMat);
    ring.position.copy(pos);
    ring.lookAt(this.camera.position);
    this.scene.add(ring);
    this.particles.push({
      mesh: ring,
      mat: ringMat,
      vx: 0,
      vy: 0,
      vz: 0,
      life: kind === 'mega' ? 0.45 : 0.34,
      maxLife: kind === 'mega' ? 0.45 : 0.34,
      isRing: true,
      ringExpandRate: kind === 'mega' ? 6.5 : 4.5,
    });

    const count = kind === 'mega' ? 18 : this.isSplitscreen ? 9 : 13;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: palette[i % palette.length],
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(pos);
      this.scene.add(mesh);

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = (kind === 'mega' ? 2.8 : 2.0) + Math.random() * 3.2;
      this.particles.push({
        mesh,
        mat,
        vx: Math.sin(phi) * Math.cos(theta) * spd,
        vy: Math.cos(phi) * spd,
        vz: Math.sin(phi) * Math.sin(theta) * spd,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        isRing: false,
        ringExpandRate: 0,
      });
    }
  }

  /**
   * Directional Zero-G fluid wisps / thrust rings streaming opposite to the swim stroke
   * (downward when swimming up, backward when breaststroking forward, forward when reverse-rowing!).
   */
  private spawnHandAirWisps(dirX: number, dirY: number, dirZ: number): void {
    this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);
    for (const handPos of [this.leftHandWorld, this.rightHandWorld]) {
      for (let k = 0; k < 2; k++) {
        const mat = new THREE.MeshBasicMaterial({
          color: k === 0 ? '#67e8f9' : '#ffffff',
          transparent: true,
          opacity: 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const wisp = new THREE.Mesh(this.wispGeo, mat);
        wisp.position.set(
          handPos.x + (Math.random() - 0.5) * 0.16,
          handPos.y + (Math.random() - 0.5) * 0.1,
          handPos.z + (Math.random() - 0.5) * 0.14
        );
        this.scene.add(wisp);
        this.particles.push({
          mesh: wisp,
          mat,
          vx: dirX + (Math.random() - 0.5) * 0.55,
          vy: dirY + (Math.random() - 0.5) * 0.45,
          vz: dirZ + (Math.random() - 0.5) * 0.55,
          life: 0.36 + Math.random() * 0.14,
          maxLife: 0.5,
          isRing: false,
          ringExpandRate: 0,
        });
      }
    }
  }

  private spawnSwimThrustRing(dirZ: number, dirY: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: dirZ < 0 ? '#f97316' : '#22d3ee',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.popRingGeo, mat);
    ring.position.set(this.avatarX, this.avatarY + 0.9, this.avatarZ + (dirZ > 0 ? 0.35 : -0.35));
    if (Math.abs(dirZ) > Math.abs(dirY)) {
      ring.rotation.set(0, 0, 0);
    } else {
      ring.rotation.x = Math.PI / 2;
    }
    ring.scale.setScalar(0.55);
    this.scene.add(ring);
    this.particles.push({
      mesh: ring,
      mat,
      vx: 0,
      vy: dirY,
      vz: dirZ,
      life: 0.36,
      maxLife: 0.36,
      isRing: true,
      ringExpandRate: 2.6,
    });
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    this.renderFrames++;
    if (now - this.fpsCheckAt >= 500) {
      this.renderFps = Math.round((this.renderFrames * 1000) / (now - this.fpsCheckAt));
      this.renderFrames = 0;
      this.fpsCheckAt = now;
    }

    const pose = this.readPose();

    // Pause gesture detection (hold left hand out to side for ~1.1s)
    if (!this.finished && this.countdownTimer <= 0 && pose.pauseGestureActive) {
      this.pauseHoldMs += dt * 1000;
      if (this.pauseHoldMs >= 1100) {
        this.pauseHoldMs = 0;
        this.setPaused(!this.paused);
      }
    } else {
      this.pauseHoldMs = 0;
    }

    if (!this.paused) {
      this.update(dt, now, pose);
    }

    this.renderer.render(this.scene, this.camera);

    if (now - this.lastHudEmit >= 65) {
      this.lastHudEmit = now;
      this.emitHud();
    }
  };

  private update(dt: number, now: number, pose: PoseState): void {
    this.animTime += dt;

    // Animate cosmic panoramic backdrop & floating lab micro-dust motes
    this.nebulaMat.uniforms.uTime.value = this.animTime;
    this.planetGroup.rotation.y += dt * 0.06;
    this.moonPivot.rotation.y += dt * 0.24;
    this.starPoints.rotation.y = Math.sin(this.animTime * 0.05) * 0.06;
    if (this.dustMotes) {
      this.dustMotes.position.y = Math.sin(this.animTime * 0.45) * 0.18;
      this.dustMotes.rotation.y = Math.sin(this.animTime * 0.12) * 0.04;
    }

    // Animate portal vents
    for (const portal of this.portals) {
      portal.pulse = Math.max(0, portal.pulse - dt * 1.4);
      portal.ringMesh.rotation.z += dt * (0.9 + portal.pulse * 4.5);
      portal.coreMat.opacity = 0.26 + Math.sin(this.animTime * 2.5) * 0.06 + portal.pulse * 0.55;
    }

    // Countdown sequence (3..2..1..GO)
    if (this.countdownTimer > 0) {
      this.countdownTimer = Math.max(0, this.countdownTimer - dt);
      const cInt = Math.ceil(this.countdownTimer);
      if (cInt !== this.lastCountdownInt) {
        this.lastCountdownInt = cInt;
        if (this.ownsMusic) {
          if (cInt > 0) {
            soundEngine.playCountdown(false);
          } else {
            soundEngine.playCountdown(true);
            soundEngine.startSpaceMusic();
          }
        }
      }
      const idleY = 1.35 + Math.sin(this.animTime * 2.4) * 0.1;
      this.avatar.setFlightVelocity?.(0, 0, 0);
      this.avatar.updateFromPose(pose, 0, Math.max(0, idleY - 0.22), dt);
      this.avatar.group.position.set(0, idleY, this.avatarZ);
      this.updateAvatarGuides();
      return;
    }

    if (this.finished) {
      this.updateParticles(dt);
      this.avatar.setFlightVelocity?.(0, 0, 0);
      this.avatar.updateFromPose(pose, this.avatarX, Math.max(0, this.avatarY - 0.22), dt);
      this.avatar.group.position.set(this.avatarX, this.avatarY, this.avatarZ);
      return;
    }

    const cfg = SPACE_POP_TUNING[this.difficulty];
    this.elapsedPlay += dt;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    }
    if (this.thrustVisualTimer > 0) {
      this.thrustVisualTimer = Math.max(0, this.thrustVisualTimer - dt);
    }

    if (this.combo > 0) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) {
        this.combo = 0;
      }
    }

    // --- 1. SILKY ZERO-G FLIGHT PHYSICS ---
    this.updateAvatarFlight(dt, now, pose);

    // --- 2. CHOREOGRAPHED FORMATIONS & GLASS DELIVERY TUBES ---
    this.formationTimer -= dt;
    if (this.formationTimer <= 0) {
      this.spawnNextFormation();
      const paceFactor =
        this.difficulty === 'endless'
          ? Math.max(0.62, 1 - this.elapsedPlay * 0.004)
          : 1;
      this.formationTimer = cfg.formationIntervalSec * paceFactor;
    }
    this.updateQueuedTubeBubbles(dt);
    this.updateBubbles(dt, now);

    // --- 3. PARTICLES & CALLOUTS ---
    this.updateParticles(dt);
    this.callouts = this.callouts.filter((c) => c.expiresAt > now);

    // --- 4. CHECK FINISH CONDITIONS ---
    if (this.difficulty !== 'endless' && this.elapsedPlay >= cfg.durationSec) {
      this.finishRun();
    } else if (this.difficulty === 'endless' && this.missedBubbles >= ENDLESS_MAX_ESCAPES) {
      this.finishRun();
    }
  }

  private updateAvatarFlight(dt: number, now: number, pose: PoseState): void {
    const isP1 = this.playerIndex === 0;
    const isDemo = pose.demoMode || !pose.detected;

    let demoLift = 0;
    let demoHover = false;
    let demoDive = false;
    let demoThrustZ = 0;

    if (isDemo) {
      let moveX = 0;
      if (isP1) {
        if (this.keysDown.has('KeyA') || (!this.isSplitscreen && this.keysDown.has('ArrowLeft'))) moveX -= 1;
        if (this.keysDown.has('KeyD') || (!this.isSplitscreen && this.keysDown.has('ArrowRight'))) moveX += 1;
      } else {
        if (this.keysDown.has('ArrowLeft')) moveX -= 1;
        if (this.keysDown.has('ArrowRight')) moveX += 1;
      }
      if (moveX !== 0) {
        this.demoX = Math.max(-1, Math.min(1, this.demoX + moveX * dt * 2.2));
      } else {
        this.demoX += (pose.leanX - this.demoX) * (1 - Math.exp(-7 * dt));
      }

      if (isP1) {
        if (this.keysDown.has('KeyW') || this.keysDown.has('KeyE') || (!this.isSplitscreen && this.keysDown.has('ArrowUp'))) {
          demoThrustZ -= 0.9;
        }
        if (this.keysDown.has('KeyS') || this.keysDown.has('KeyQ') || (!this.isSplitscreen && this.keysDown.has('ArrowDown'))) {
          demoThrustZ += 0.9;
        }
        if (this.keysDown.has('Space')) demoLift = 0.92;
        demoHover = this.keysDown.has('ShiftLeft');
        demoDive = this.keysDown.has('KeyC');
      } else {
        if (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyN')) demoThrustZ -= 0.9;
        if (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyM')) demoThrustZ += 0.9;
        if (this.keysDown.has('Enter') || this.keysDown.has('ShiftRight')) demoLift = 0.92;
        demoHover = this.keysDown.has('ControlRight');
      }
    }

    // --- 1. LATERAL X GLIDE ---
    const effectiveLeanX = isDemo ? this.demoX : pose.leanX;
    const targetX = THREE.MathUtils.clamp(effectiveLeanX, -1, 1) * PLAY_MAX_X;
    const prevX = this.avatarX;
    this.avatarX += (targetX - this.avatarX) * (1 - Math.exp(-9.0 * dt));
    this.avatarVx = (this.avatarX - prevX) / dt;

    // --- 2. VELOCITY-BASED 3D FORWARD/BACKWARD SWIM GLIDING (swimThrustZ) ---
    const poseThrustZ = pose.swimThrustZ ?? 0;
    const effectiveThrustZ = isDemo
      ? THREE.MathUtils.clamp(demoThrustZ !== 0 ? demoThrustZ : poseThrustZ, -1, 1)
      : THREE.MathUtils.clamp(poseThrustZ, -1, 1);

    // Integrate swimThrustZ into smooth 3D Z velocity with pleasant Zero-G fluid drag
    if (Math.abs(effectiveThrustZ) > 0.08) {
      const zAccel = effectiveThrustZ * 8.5;
      this.avatarVz = THREE.MathUtils.clamp(this.avatarVz + zAccel * dt, -3.4, 3.4);
      this.thrustVisualTimer = Math.max(this.thrustVisualTimer, 0.22);
    } else {
      // Pleasant fluid glide drag
      this.avatarVz *= Math.exp(-2.6 * dt);
      // Gentle depthZ nudge when standing/stepping without active stroke
      if (!isDemo && Math.abs(pose.depthZ ?? 0) > 0.15) {
        const depthTargetZ = THREE.MathUtils.lerp(
          PLAY_MIN_Z,
          PLAY_MAX_Z,
          (THREE.MathUtils.clamp(pose.depthZ ?? 0, -1, 1) + 1) * 0.5
        );
        this.avatarVz += THREE.MathUtils.clamp((depthTargetZ - this.avatarZ) * 0.9, -1.2, 1.2) * dt;
      }
    }

    this.avatarZ += this.avatarVz * dt;
    if (this.avatarZ < PLAY_MIN_Z) {
      this.avatarZ = PLAY_MIN_Z;
      this.avatarVz = Math.max(0, this.avatarVz * -0.15);
    } else if (this.avatarZ > PLAY_MAX_Z) {
      this.avatarZ = PLAY_MAX_Z;
      this.avatarVz = Math.min(0, this.avatarVz * -0.15);
    }

    this.swimmingForward = effectiveThrustZ < -0.14 || this.avatarVz < -0.65;
    this.swimmingBackward = effectiveThrustZ > 0.14 || this.avatarVz > 0.65;

    // --- 3. INTUITIVE VERTICAL 3D SWIMMING (UP / HOVER / DIVE / NOTICEABLE SINKING) ---
    const swimLift = Math.max(
      0,
      Math.min(1, Math.max(pose.swimLiftY ?? 0, pose.flapImpulse ?? 0, demoLift))
    );
    const isSwimmingUp = swimLift > 0.06;
    this.divingActive = !isSwimmingUp && (pose.swimState === 'diving' || pose.duckAmount > 0.45 || demoDive);
    this.hoverActive =
      !isSwimmingUp &&
      !this.divingActive &&
      (pose.swimState === 'hovering' || Boolean(pose.hoverSpread) || demoHover);

    if (isSwimmingUp) {
      const liftAccel = 5.6 + swimLift * 6.4;
      if (!this.wasFlapping && this.avatarVy < 0.75) {
        this.avatarVy = Math.max(this.avatarVy, 0.25) + 0.55;
      }
      this.avatarVy = Math.min(3.5, this.avatarVy + liftAccel * dt);
      this.thrustVisualTimer = 0.26;
      if (now - this.lastFlapAudioAt >= 260) {
        this.lastFlapAudioAt = now;
        soundEngine.playWingFlap();
      }
    } else if (this.hoverActive) {
      // Smooth brake & rock-steady hover
      this.avatarVy *= Math.exp(-11.5 * dt);
    } else if (this.divingActive) {
      // Smooth downward dive (-2.2 m/s)
      this.avatarVy += (-2.2 - this.avatarVy) * (1 - Math.exp(-5.5 * dt));
    } else {
      // Idle = Noticeable steady sinking toward the chamber floor (-1.05 m/s)
      const sinkTarget = -1.05;
      this.avatarVy += (sinkTarget - this.avatarVy) * (1 - Math.exp(-2.8 * dt));
    }
    this.wasFlapping = isSwimmingUp;

    this.avatarY += this.avatarVy * dt;

    // Soft cushioned floor landing & ceiling cushion
    if (this.avatarY < PLAY_MIN_Y) {
      this.avatarY = PLAY_MIN_Y;
      this.avatarVy = Math.max(0, this.avatarVy * -0.12);
    } else if (this.avatarY > PLAY_MAX_Y) {
      this.avatarY = PLAY_MAX_Y;
      this.avatarVy = Math.min(0, this.avatarVy * -0.2);
    }

    // --- 4. DIRECTIONAL SWIM THRUST PARTICLES & RINGS (OPPOSITE TO STROKE) ---
    if ((isSwimmingUp || Math.abs(effectiveThrustZ) > 0.14) && now - this.lastWispAt >= 80) {
      this.lastWispAt = now;
      const streamY = isSwimmingUp ? -1.45 : -0.25;
      const streamZ = Math.abs(effectiveThrustZ) > 0.14 ? -effectiveThrustZ * 2.4 : 0;
      this.spawnHandAirWisps(-this.avatarVx * 0.25, streamY, streamZ);
    }
    if ((isSwimmingUp || Math.abs(effectiveThrustZ) > 0.2) && now - this.lastSwimRingAt >= 280) {
      this.lastSwimRingAt = now;
      const ringZ = Math.abs(effectiveThrustZ) > 0.2 ? -effectiveThrustZ * 2.2 : 0;
      const ringY = isSwimmingUp ? -1.4 : 0;
      this.spawnSwimThrustRing(ringZ, ringY);
    }

    // Gentle weightless ±0.04m breathing bob when hovering/floating + full 3D swimmer pose
    const zeroGBob = this.avatarY <= PLAY_MIN_Y + 0.02 ? 0 : Math.sin(this.animTime * 2.5) * 0.04;
    this.avatar.setFlightVelocity?.(this.avatarVx, this.avatarVy, this.avatarVz);
    this.avatar.setTilt(
      THREE.MathUtils.clamp(-this.avatarVx * 0.04, -0.24, 0.24),
      0
    );
    this.avatar.setWindSpeed(
      0.35 + Math.min(1.0, Math.hypot(this.avatarVy, this.avatarVz) * 0.32)
    );
    this.avatar.updateFromPose(
      pose,
      this.avatarX,
      Math.max(0, this.avatarY + zeroGBob - 0.22),
      dt
    );
    this.avatar.group.position.set(this.avatarX, this.avatarY + zeroGBob, this.avatarZ);

    this.updateAvatarGuides();
  }

  private updateAvatarGuides(): void {
    this.avatarFloorRing.position.set(this.avatarX, 0.035, this.avatarZ);
    const ringScale = 1.0 + Math.sin(this.animTime * 4.0) * 0.06;
    this.avatarFloorRing.scale.setScalar(ringScale);

    const posAttr = this.avatarTetherGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, this.avatarX, 0.035, this.avatarZ);
    posAttr.setXYZ(1, this.avatarX, Math.max(0.1, this.avatarY), this.avatarZ);
    posAttr.needsUpdate = true;

    this.depthBandMesh.position.z = this.avatarZ;
    this.wallDepthLeft.position.z = this.avatarZ;
    this.wallDepthRight.position.z = this.avatarZ;
  }

  private updateBubbles(dt: number, now: number): void {
    this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);
    this.headWorld.set(this.avatarX, this.avatarY + 1.48, this.avatarZ);
    this.torsoWorld.set(this.avatarX, this.avatarY + 0.96, this.avatarZ);

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.age += dt;

      if (b.ringCenter && b.ringAngle !== undefined && b.ringRadius !== undefined && b.ringVel) {
        // Rotating Zero-G Ring formation
        b.ringCenter.addScaledVector(b.ringVel, dt);
        b.ringCenter.x = THREE.MathUtils.clamp(b.ringCenter.x, -2.0, 2.0);
        b.ringCenter.y = THREE.MathUtils.clamp(b.ringCenter.y, 1.55, 3.35);
        b.ringAngle += dt * 0.85;
        const targetX = b.ringCenter.x + Math.cos(b.ringAngle) * b.ringRadius;
        const targetY = b.ringCenter.y + Math.sin(b.ringAngle) * b.ringRadius;
        const targetZ = b.ringCenter.z;
        const blend = 1 - Math.exp(-3.2 * dt);
        b.position.x += (targetX - b.position.x) * blend;
        b.position.y += (targetY - b.position.y) * blend;
        b.position.z += (targetZ - b.position.z) * blend;
      } else {
        // Graceful Zero-G drift with subtle sinusoidal sway
        const swayX = Math.sin(this.animTime * 1.5 + b.wobblePhase) * b.wobbleAmp * dt;
        const swayY = Math.cos(this.animTime * 1.8 + b.wobblePhase) * b.wobbleAmp * dt;
        b.position.x += b.velocity.x * dt + swayX;
        b.position.y += b.velocity.y * dt + swayY;
        b.position.z += b.velocity.z * dt;
      }

      // Soft bounce inside chamber walls for first 70% of lifetime
      if (b.age < b.maxAge * 0.7) {
        if (b.position.x < -CHAMBER_HALF_X + b.radius + 0.18) {
          b.position.x = -CHAMBER_HALF_X + b.radius + 0.18;
          b.velocity.x = Math.abs(b.velocity.x);
        } else if (b.position.x > CHAMBER_HALF_X - b.radius - 0.18) {
          b.position.x = CHAMBER_HALF_X - b.radius - 0.18;
          b.velocity.x = -Math.abs(b.velocity.x);
        }
        if (b.position.y < b.radius + 0.25) {
          b.position.y = b.radius + 0.25;
          b.velocity.y = Math.abs(b.velocity.y);
        } else if (b.position.y > CHAMBER_HEIGHT - b.radius - 0.22) {
          b.position.y = CHAMBER_HEIGHT - b.radius - 0.22;
          b.velocity.y = -Math.abs(b.velocity.y);
        }
        if (b.position.z < PLAY_MIN_Z - 0.25) {
          b.position.z = PLAY_MIN_Z - 0.25;
          b.velocity.z = Math.abs(b.velocity.z);
        } else if (b.position.z > PLAY_MAX_Z + 0.25) {
          b.position.z = PLAY_MAX_Z + 0.25;
          b.velocity.z = -Math.abs(b.velocity.z);
        }
      }

      const spawnScale = Math.min(1, b.age / 0.32);
      const despawnScale = b.age > b.maxAge - 0.45 ? Math.max(0.01, (b.maxAge - b.age) / 0.45) : 1;
      b.group.position.copy(b.position);
      b.group.scale.setScalar(spawnScale * despawnScale);
      if (b.haloMesh) {
        b.haloMesh.rotation.x += dt * 1.8;
        b.haloMesh.rotation.y += dt * 2.4;
      }

      // Depth-proximity feedback: bright cyan-white Fresnel rim when |avatarZ - bubbleZ| < 1.1!
      const zDiff = Math.abs(b.position.z - this.avatarZ);
      const depthProximity = THREE.MathUtils.clamp(1 - zDiff / 1.1, 0, 1);
      b.sphereMat.uniforms.uTime.value = this.animTime;
      b.sphereMat.uniforms.uDepthProximity.value = depthProximity;

      b.floorRing.position.set(b.position.x, 0.03, b.position.z);
      b.floorRingMat.opacity = 0.28 + depthProximity * 0.6;
      b.tetherMat.opacity = 0.18 + depthProximity * 0.48;
      const tPos = b.tetherGeo.getAttribute('position') as THREE.BufferAttribute;
      tPos.setXYZ(0, b.position.x, 0.03, b.position.z);
      tPos.setXYZ(1, b.position.x, Math.max(0.06, b.position.y - b.radius), b.position.z);
      tPos.needsUpdate = true;

      // Generous 3D collision with hands, head, or torso
      const hitHandL = this.tmpVec.subVectors(b.position, this.leftHandWorld).length() <= b.radius + 0.52;
      const hitHandR = this.tmpVec.subVectors(b.position, this.rightHandWorld).length() <= b.radius + 0.52;
      const hitHead = this.tmpVec.subVectors(b.position, this.headWorld).length() <= b.radius + 0.46;
      const hitTorso = this.tmpVec.subVectors(b.position, this.torsoWorld).length() <= b.radius + 0.52;

      if (hitHandL || hitHandR || hitHead || hitTorso) {
        this.onBubblePopped(b, now);
        this.removeBubbleAt(i);
        continue;
      }

      // Expired bubble leaves chamber
      if (b.age >= b.maxAge) {
        this.resolveFormationBubble(b.formationId, false);
        this.removeBubbleAt(i);
        if (this.difficulty === 'endless' && b.kind !== 'mini-gold') {
          this.missedBubbles++;
          this.combo = 0;
          this.hitFlashTimer = 0.36;
          this.hitNonce++;
        }
      }
    }
  }

  private resolveFormationBubble(formationId: number, popped: boolean): void {
    const tracker = this.formations.get(formationId);
    if (!tracker) return;
    tracker.resolved++;
    if (popped) tracker.popped++;

    if (tracker.resolved >= tracker.total) {
      if (tracker.popped === tracker.total && tracker.total >= 3) {
        this.score += 400;
        this.avatar.triggerCelebrate();
        soundEngine.playFormationClear();
        this.pushCallout('100% PERFEKT! +400', '#22d3ee', 1450);
        if (this.ownsMusic && !this.snappedPerfekt) {
          this.snappedPerfekt = true;
          highlightEngine.captureMoment(
            '100% Blasen-Formation perfekt!',
            'PERFEKT!',
            this.score,
            4000,
            'space-pop'
          );
        }
      }
      this.formations.delete(formationId);
    }
  }

  private onBubblePopped(b: BubbleEntity, _now: number): void {
    this.bubblesPopped++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboDecayTimer = 4.4;

    const multiplier = 1 + Math.min(2.5, Math.floor(this.combo / 3) * 0.25);
    const gained = Math.round(b.points * multiplier);
    this.score += gained;

    this.spawnPopBurst(b.position, b.kind);

    if (b.kind === 'mega') {
      soundEngine.playMegaBubbleSplit();
      this.avatar.triggerCelebrate();
      this.pushCallout(`MEGA-SPLIT! +${gained}`, '#e879f9', 1350);
      this.spawnMegaSplitMiniBubbles(b.position);
      if (this.ownsMusic && !this.snappedMega) {
        this.snappedMega = true;
        highlightEngine.captureMoment(
          'Mega-Blase gesprengt!',
          'MEGA SPLIT',
          this.score,
          4000,
          'space-pop'
        );
      }
    } else {
      // Musical ascending scale pop for chains & combos!
      const tracker = this.formations.get(b.formationId);
      if (tracker && tracker.total >= 3) {
        soundEngine.playScaleBubblePop(tracker.popped);
      } else {
        soundEngine.playBubblePop(this.combo);
      }

      if (b.kind === 'golden' || b.kind === 'mini-gold') {
        this.pushCallout(`GOLD! +${gained}`, '#facc15', 1050);
      } else if (this.combo > 0 && this.combo % 5 === 0) {
        this.avatar.triggerCelebrate();
        this.pushCallout(`${this.combo}× KOMBO!`, '#a855f7', 1200);
      } else {
        this.pushCallout(`+${gained}`, '#06b6d4', 780);
      }
    }

    this.resolveFormationBubble(b.formationId, true);

    if (this.ownsMusic && !this.snappedHover && this.hoverActive && this.avatarY >= 1.85) {
      this.snappedHover = true;
      highlightEngine.captureMoment(
        'Schwerelos im Raumknall!',
        'ZERO-G HOVER',
        this.score,
        4000,
        'space-pop'
      );
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mat.dispose();
        this.particles.splice(i, 1);
        continue;
      }

      const ratio = p.life / p.maxLife;
      p.mat.opacity = ratio * 0.9;

      if (p.isRing) {
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        const s = 1 + (1 - ratio) * p.ringExpandRate;
        p.mesh.scale.setScalar(s);
      } else {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.vz *= 0.96;
        p.mesh.rotation.x += dt * 6;
        p.mesh.rotation.y += dt * 5;
        p.mesh.scale.setScalar(Math.max(0.05, ratio * 1.2));
      }
    }
  }

  private finishRun(): void {
    if (this.finished) return;
    this.finished = true;

    if (this.ownsMusic) {
      soundEngine.stopMusic();
      soundEngine.playVictory();
      highlightEngine.captureMoment(
        'Raumknall abgeschlossen!',
        'FINISH',
        this.score,
        0,
        'space-pop'
      );
    }

    const { isNewHighscore, previousHighscore } = saveHighscore(
      'space-pop',
      this.difficulty,
      this.score
    );

    const result: RunResult = {
      discipline: 'space-pop',
      difficulty: this.difficulty,
      score: this.score,
      coins: this.bubblesPopped,
      maxCombo: this.maxCombo,
      dodged: this.bubblesPopped,
      hits: this.missedBubbles,
      distanceMeters: Math.round(this.bubblesPopped * 12),
      medal: computeSpacePopMedal(this.score, this.difficulty),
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
    const cfg = SPACE_POP_TUNING[this.difficulty];
    const remaining =
      this.difficulty === 'endless'
        ? Math.max(0, ENDLESS_MAX_ESCAPES - this.missedBubbles)
        : Math.max(0, Math.ceil(cfg.durationSec - this.elapsedPlay));

    const progress =
      this.difficulty === 'endless'
        ? (this.bubblesPopped % 20) / 20
        : Math.min(1, this.elapsedPlay / cfg.durationSec);

    let statusLabel: string | undefined;
    if (this.hoverActive) {
      statusLabel = 'ZERO-G HOVER';
    } else if (this.divingActive) {
      statusLabel = 'ABTAUCHEN';
    } else if (this.swimmingForward) {
      statusLabel = 'BRUSTSCHWIMMEN VOR';
    } else if (this.swimmingBackward) {
      statusLabel = 'ZURÜCKRUDERN';
    } else if (this.thrustVisualTimer > 0) {
      statusLabel = 'SCHWIMMEN HOCH';
    }

    this.onHudUpdate({
      discipline: 'space-pop',
      score: this.score,
      coins: this.bubblesPopped,
      combo: this.combo,
      maxCombo: this.maxCombo,
      speedKmh: Math.round(Math.hypot(this.avatarVx, this.avatarVy, this.avatarVz) * 12),
      progress,
      distanceMeters: Math.round(this.bubblesPopped * 12),
      timeRemaining: remaining,
      hits: this.missedBubbles,
      dodged: this.bubblesPopped,
      boostActive: this.thrustVisualTimer > 0 || this.hoverActive,
      hitFlash: Math.min(1, this.hitFlashTimer / 0.36),
      hitNonce: this.hitNonce,
      statusLabel,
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

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);

    if (this.ownsMusic) {
      soundEngine.stopMusic();
    }

    for (const q of this.queuedBubbles) {
      this.scene.remove(q.previewMesh);
      q.previewMat.dispose();
    }
    this.queuedBubbles.length = 0;
    this.formations.clear();

    while (this.bubbles.length > 0) {
      this.removeBubbleAt(this.bubbles.length - 1);
    }

    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      p.mat.dispose();
    }
    this.particles.length = 0;

    for (const geo of this.sharedGeos) geo.dispose();
    for (const mat of this.sharedMats) mat.dispose();
    for (const tex of this.sharedTextures) tex.dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.sharedTextures.length = 0;

    this.avatar.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
