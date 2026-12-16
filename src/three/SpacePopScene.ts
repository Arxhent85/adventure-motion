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

type BubbleKind = 'normal' | 'speed' | 'golden';

interface SpacePopDifficultyConfig {
  durationSec: number;
  spawnIntervalSec: number;
  maxBubbles: number;
  baseDriftSpeed: number;
  speedChance: number;
  goldenChance: number;
  medalThresholds: [number, number, number, number];
}

const SPACE_POP_TUNING: Record<TrackDifficulty, SpacePopDifficultyConfig> = {
  basic: {
    durationSec: 60,
    spawnIntervalSec: 1.55,
    maxBubbles: 7,
    baseDriftSpeed: 1.15,
    speedChance: 0.16,
    goldenChance: 0.12,
    medalThresholds: [900, 1800, 3000, 4400],
  },
  intermediate: {
    durationSec: 75,
    spawnIntervalSec: 1.22,
    maxBubbles: 9,
    baseDriftSpeed: 1.5,
    speedChance: 0.24,
    goldenChance: 0.15,
    medalThresholds: [1400, 2800, 4400, 6200],
  },
  advanced: {
    durationSec: 90,
    spawnIntervalSec: 0.95,
    maxBubbles: 11,
    baseDriftSpeed: 1.9,
    speedChance: 0.32,
    goldenChance: 0.18,
    medalThresholds: [1800, 3600, 5600, 7800],
  },
  endless: {
    durationSec: 9999,
    spawnIntervalSec: 1.35,
    maxBubbles: 10,
    baseDriftSpeed: 1.35,
    speedChance: 0.24,
    goldenChance: 0.16,
    medalThresholds: [1200, 2600, 4500, 7000],
  },
};

export function computeSpacePopMedal(score: number, diff: TrackDifficulty): MedalTier {
  return computeMedalFromThresholds(score, SPACE_POP_TUNING[diff].medalThresholds);
}

// Chamber play-volume constants (meters)
const CHAMBER_HALF_X = 4.2;
const CHAMBER_HEIGHT = 5.0;
const CHAMBER_Z_BACK = -6.0;
const CHAMBER_Z_FRONT = 1.8;

const PLAY_MIN_X = -3.35;
const PLAY_MAX_X = 3.35;
const PLAY_MIN_Y = 0.25;
const PLAY_MAX_Y = 3.3;
const PLAY_MIN_Z = -4.6;
const PLAY_MAX_Z = 1.05;

const ENDLESS_MAX_ESCAPES = 5;

interface PortalVent {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  coreMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  pulse: number;
}

interface BubbleEntity {
  id: number;
  kind: BubbleKind;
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

type AvatarRigWithZeroG = AvatarRig & {
  setZeroGravity?: (enabled: boolean) => void;
  setPlayerBadge?: (slot: PlayerSlot) => void;
};

// Custom GLSL Iridescent Soap Bubble Shader (thin-film Fresnel rainbow)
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
  return 0.52 + 0.48 * cos(6.28318 * (phase + vec3(0.0, 0.33, 0.67)));
}

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDirWorld);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.15);

  float swirl = sin(vLocalPos.y * 5.0 + uTime * 1.9 + vLocalPos.x * 3.5) * 0.25
              + cos(vLocalPos.z * 4.5 - uTime * 1.4) * 0.2;
  vec3 rainbow = iridescence(fresnel * 1.45 + swirl + uTime * 0.16);
  vec3 baseTint = mix(uTintA, uTintB, fresnel);
  vec3 filmColor = mix(baseTint, rainbow, 0.62);

  if (uGoldMix > 0.01) {
    vec3 goldGlow = vec3(1.0, 0.86, 0.28);
    filmColor = mix(filmColor, goldGlow + rainbow * 0.35, uGoldMix);
  }

  // Crisp dual studio-window specular glints
  vec3 L1 = normalize(vec3(0.55, 0.85, 0.6));
  vec3 L2 = normalize(vec3(-0.65, 0.45, -0.5));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float spec1 = pow(max(dot(N, H1), 0.0), 64.0);
  float spec2 = pow(max(dot(N, H2), 0.0), 32.0);

  // Highlight rim slightly when aligned with player's Z-depth
  vec3 proximityGlow = vec3(0.45, 1.0, 0.92) * fresnel * uDepthProximity * 0.45;

  vec3 col = filmColor * (0.45 + fresnel * 1.15)
           + vec3(1.0, 0.98, 1.0) * (spec1 * 1.25 + spec2 * 0.5)
           + proximityGlow;

  float alpha = clamp(0.18 + fresnel * 0.72 + spec1 * 0.65 + uGoldMix * 0.16, 0.18, 0.94);
  gl_FragColor = vec4(col, alpha);
}
`;

// Custom GLSL Nebula Backdrop Shader for the Panoramic Space Window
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
  float n1 = fbm(uv * 3.2 + drift);
  float n2 = fbm(uv * 5.6 - drift * 1.4 + vec2(n1 * 1.2));

  vec3 deepSpace = vec3(0.025, 0.02, 0.075);
  vec3 indigoNeb = vec3(0.14, 0.08, 0.36);
  vec3 magentaNeb = vec3(0.68, 0.14, 0.58);
  vec3 cyanNeb = vec3(0.08, 0.62, 0.78);

  vec3 col = mix(deepSpace, indigoNeb, smoothstep(0.25, 0.72, n1));
  col = mix(col, magentaNeb, smoothstep(0.42, 0.82, n2) * 0.65);
  col += cyanNeb * smoothstep(0.55, 0.88, n1 * n2 * 1.55) * 0.65;

  // Soft horizon vignette around window edges
  float rad = length((uv - 0.5) * vec2(1.1, 1.35));
  col *= smoothstep(1.05, 0.25, rad) * 0.92 + 0.08;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class SpacePopScene implements MiniGameScene {
  public readonly discipline: PlayableDisciplineId = 'space-pop';

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly avatar: AvatarRigWithZeroG;

  private readonly difficulty: TrackDifficulty;
  private readonly playerIndex: PlayerSlot;
  private readonly isSplitscreen: boolean;
  private readonly ownsMusic: boolean;
  private readonly onHudUpdate: (hud: HudSnapshot) => void;
  private readonly onFinish: (result: RunResult) => void;

  // Panoramic window animated elements
  private nebulaMat!: THREE.ShaderMaterial;
  private planetGroup!: THREE.Group;
  private moonPivot!: THREE.Group;
  private starPoints!: THREE.Points;

  // Portal vents & bubbles
  private portals: PortalVent[] = [];
  private bubbles: BubbleEntity[] = [];
  private particles: PopParticle[] = [];
  private nextBubbleId = 1;

  // Avatar floor projection ring + vertical tether + depth-zone indicator
  private avatarFloorRing!: THREE.Mesh;
  private avatarFloorRingMat!: THREE.MeshBasicMaterial;
  private avatarTetherGeo!: THREE.BufferGeometry;
  private avatarTetherLine!: THREE.Line;
  private depthBandMesh!: THREE.Mesh;
  private hoverHaloLeft!: THREE.Mesh;
  private hoverHaloRight!: THREE.Mesh;

  // Shared disposable geometries & materials
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private bubbleGeo!: THREE.SphereGeometry;
  private goldenCoreGeo!: THREE.OctahedronGeometry;
  private goldenHaloGeo!: THREE.TorusGeometry;
  private floorRingGeo!: THREE.RingGeometry;
  private sparkGeo!: THREE.OctahedronGeometry;
  private popRingGeo!: THREE.RingGeometry;

  // Scratch vectors (zero per-frame GC)
  private readonly leftHandWorld = new THREE.Vector3();
  private readonly rightHandWorld = new THREE.Vector3();
  private readonly headWorld = new THREE.Vector3();
  private readonly torsoWorld = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();

  // Zero-G Avatar physics state
  private avatarX = 0;
  private avatarY = 1.25;
  private avatarZ = -1.6;
  private avatarVx = 0;
  private avatarVy = 0;
  private avatarVz = 0;
  private lastFlapAudioAt = 0;
  private lastFlapImpulseAt = 0;
  private hoverActive = false;
  private thrustVisualTimer = 0;

  // Demo mode local 3D depth / flap / hover keys
  private readonly keysDown = new Set<string>();
  private demoDepthZ = 0;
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
  private spawnTimer = 0.4;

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
  private snappedGold = false;
  private snappedCombo = false;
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
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070b1a');
    this.scene.fog = new THREE.FogExp2('#090e24', 0.018);

    const fov = this.isSplitscreen ? 58 : 53;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 120);
    this.camera.position.set(0, 2.85, 6.75);
    this.camera.lookAt(0, 2.25, -1.7);

    this.initSharedAssets();
    this.buildLighting();
    this.buildSpaceWindow();
    this.buildSpaceChamber();
    this.buildPortalVents();

    // Hero Avatar in Zero-G mode
    this.avatar = new AvatarRig(options.avatarPreset, {
      mode: 'rail-cart',
      castShadow: false,
    }) as AvatarRigWithZeroG;
    this.avatar.setZeroGravity?.(true);
    this.avatar.setPlayerBadge?.(this.playerIndex);
    this.avatar.group.position.set(this.avatarX, this.avatarY, this.avatarZ);
    this.scene.add(this.avatar.group);

    this.buildAvatarGuides();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    this.lastTime = performance.now();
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

  private initSharedAssets(): void {
    this.bubbleGeo = this.trackGeo(new THREE.SphereGeometry(1, 24, 18));
    this.goldenCoreGeo = this.trackGeo(new THREE.OctahedronGeometry(0.32, 0));
    this.goldenHaloGeo = this.trackGeo(new THREE.TorusGeometry(1.18, 0.045, 8, 28));
    this.floorRingGeo = this.trackGeo(new THREE.RingGeometry(0.28, 0.42, 24));
    this.sparkGeo = this.trackGeo(new THREE.OctahedronGeometry(0.085, 0));
    this.popRingGeo = this.trackGeo(new THREE.RingGeometry(0.35, 0.52, 24));
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight('#a5f3fc', '#312e81', 1.15);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#f8fafc', 1.35);
    key.position.set(4, 7.5, 6);
    this.scene.add(key);

    // Cosmic magenta/violet bounce light from the panoramic space window
    const nebulaLight = new THREE.PointLight('#c084fc', 2.4, 24, 1.4);
    nebulaLight.position.set(0, 3.2, -5.5);
    this.scene.add(nebulaLight);

    // Cool cyan deck bounce light from floor grid
    const floorLight = new THREE.PointLight('#22d3ee', 1.5, 16, 1.6);
    floorLight.position.set(0, 0.6, -1.0);
    this.scene.add(floorLight);
  }

  private buildSpaceWindow(): void {
    // 1. Procedural cosmic nebula backdrop behind the giant panoramic window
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
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.starPoints = new THREE.Points(starGeo, starMat);
    this.scene.add(this.starPoints);

    // 3. Slowly rotating ringed planet + orbiting moon visible through panoramic window
    this.planetGroup = new THREE.Group();
    this.planetGroup.position.set(4.6, 4.1, -18.5);
    this.planetGroup.rotation.z = -0.28;

    const planetSphere = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(2.65, 32, 24)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#3b0764',
          emissiveIntensity: 0.55,
          roughness: 0.48,
          metalness: 0.15,
        })
      )
    );
    this.planetGroup.add(planetSphere);

    // Equatorial glowing atmospheric band
    const bandMesh = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(2.68, 0.18, 10, 40)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: '#f472b6',
          transparent: true,
          opacity: 0.36,
          blending: THREE.AdditiveBlending,
        })
      )
    );
    bandMesh.rotation.x = Math.PI / 2;
    this.planetGroup.add(bandMesh);

    // Translucent planetary ring system
    const ringOuter = new THREE.Mesh(
      this.trackGeo(new THREE.RingGeometry(3.4, 5.1, 48)),
      this.trackMat(
        new THREE.MeshBasicMaterial({
          color: '#a5f3fc',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.42,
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
          opacity: 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
    ringInner.rotation.x = Math.PI * 0.42;
    this.planetGroup.add(ringInner);

    // Orbiting moon
    this.moonPivot = new THREE.Group();
    const moon = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.45, 16, 12)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fde68a',
          emissive: '#f59e0b',
          emissiveIntensity: 0.35,
          roughness: 0.6,
        })
      )
    );
    moon.position.set(-5.8, 0.9, 1.2);
    this.moonPivot.add(moon);
    this.planetGroup.add(this.moonPivot);
    this.scene.add(this.planetGroup);

    // 4. Giant panoramic window frame on the back bulkhead (z = CHAMBER_Z_BACK)
    const frameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        metalness: 0.72,
        roughness: 0.32,
      })
    );
    const trimCyanMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.85,
      })
    );

    // Top, bottom, left, right panoramic bulkhead beams
    const topBeam = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 + 0.8, 0.55, 0.45)),
      frameMat
    );
    topBeam.position.set(0, CHAMBER_HEIGHT - 0.1, CHAMBER_Z_BACK);
    this.scene.add(topBeam);

    const botBeam = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 + 0.8, 0.55, 0.45)),
      frameMat
    );
    botBeam.position.set(0, 0.15, CHAMBER_Z_BACK);
    this.scene.add(botBeam);

    for (const side of [-1, 1]) {
      const sidePillar = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.6, CHAMBER_HEIGHT + 0.4, 0.5)),
        frameMat
      );
      sidePillar.position.set(side * (CHAMBER_HALF_X + 0.1), CHAMBER_HEIGHT * 0.5, CHAMBER_Z_BACK);
      this.scene.add(sidePillar);

      // Glowing neon window edge strip
      const glowStrip = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.06, CHAMBER_HEIGHT - 0.7, 0.08)),
        trimCyanMat
      );
      glowStrip.position.set(side * (CHAMBER_HALF_X - 0.22), CHAMBER_HEIGHT * 0.5, CHAMBER_Z_BACK + 0.22);
      this.scene.add(glowStrip);
    }

    // Subtle horizontal neon trim top & bottom of panoramic window
    const topTrim = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 - 0.5, 0.06, 0.08)),
      trimCyanMat
    );
    topTrim.position.set(0, CHAMBER_HEIGHT - 0.4, CHAMBER_Z_BACK + 0.22);
    this.scene.add(topTrim);

    const botTrim = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(CHAMBER_HALF_X * 2 - 0.5, 0.06, 0.08)),
      trimCyanMat
    );
    botTrim.position.set(0, 0.45, CHAMBER_Z_BACK + 0.22);
    this.scene.add(botTrim);
  }

  private buildSpaceChamber(): void {
    const chamberDepth = CHAMBER_Z_FRONT - CHAMBER_Z_BACK;
    const centerZ = (CHAMBER_Z_FRONT + CHAMBER_Z_BACK) * 0.5;

    // Metallic floor & ceiling decks
    const deckMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0f172a',
        metalness: 0.65,
        roughness: 0.42,
      })
    );
    const floor = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 + 0.6, chamberDepth + 1.2)),
      deckMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, centerZ);
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 + 0.6, chamberDepth + 1.2)),
      deckMat
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, CHAMBER_HEIGHT, centerZ);
    this.scene.add(ceiling);

    // Translucent futuristic side walls so chamber feels enclosed yet luminous
    const wallMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#111827',
        metalness: 0.55,
        roughness: 0.45,
        transparent: true,
        opacity: 0.72,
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
    }

    // Glowing 3D depth-grid lines on Floor & Side Walls for crystal-clear depth perception
    this.buildGlowingDepthGrid(chamberDepth);
  }

  private buildGlowingDepthGrid(chamberDepth: number): void {
    const cyanLineMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.42,
      })
    );
    const violetLineMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: '#a855f7',
        transparent: true,
        opacity: 0.34,
      })
    );

    const floorPts: number[] = [];
    // Longitudinal X-lines along Z
    const xCols = 8;
    for (let i = 0; i <= xCols; i++) {
      const x = -CHAMBER_HALF_X + (i / xCols) * (CHAMBER_HALF_X * 2);
      floorPts.push(x, 0.015, CHAMBER_Z_BACK, x, 0.015, CHAMBER_Z_FRONT);
    }
    // Depth Z-lines across X (clear depth rungs!)
    const zRows = 8;
    for (let j = 0; j <= zRows; j++) {
      const z = CHAMBER_Z_BACK + (j / zRows) * chamberDepth;
      floorPts.push(-CHAMBER_HALF_X, 0.015, z, CHAMBER_HALF_X, 0.015, z);
    }
    const floorGridGeo = this.trackGeo(new THREE.BufferGeometry());
    floorGridGeo.setAttribute('position', new THREE.Float32BufferAttribute(floorPts, 3));
    this.scene.add(new THREE.LineSegments(floorGridGeo, cyanLineMat));

    // Side-wall & ceiling ribs at each depth rung
    const wallPts: number[] = [];
    for (let j = 1; j < zRows; j++) {
      const z = CHAMBER_Z_BACK + (j / zRows) * chamberDepth;
      // Left wall vertical
      wallPts.push(-CHAMBER_HALF_X + 0.02, 0.02, z, -CHAMBER_HALF_X + 0.02, CHAMBER_HEIGHT - 0.02, z);
      // Right wall vertical
      wallPts.push(CHAMBER_HALF_X - 0.02, 0.02, z, CHAMBER_HALF_X - 0.02, CHAMBER_HEIGHT - 0.02, z);
      // Ceiling arch line
      wallPts.push(-CHAMBER_HALF_X + 0.02, CHAMBER_HEIGHT - 0.02, z, CHAMBER_HALF_X - 0.02, CHAMBER_HEIGHT - 0.02, z);
    }
    // Horizontal altitude lines on left & right walls
    for (const h of [1.25, 2.5, 3.75]) {
      wallPts.push(-CHAMBER_HALF_X + 0.02, h, CHAMBER_Z_BACK, -CHAMBER_HALF_X + 0.02, h, CHAMBER_Z_FRONT);
      wallPts.push(CHAMBER_HALF_X - 0.02, h, CHAMBER_Z_BACK, CHAMBER_HALF_X - 0.02, h, CHAMBER_Z_FRONT);
    }
    const wallGridGeo = this.trackGeo(new THREE.BufferGeometry());
    wallGridGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPts, 3));
    this.scene.add(new THREE.LineSegments(wallGridGeo, violetLineMat));

    // Subtle translucent depth-zone strip on floor that tracks player's current Z plane
    const depthBandGeo = this.trackGeo(new THREE.PlaneGeometry(CHAMBER_HALF_X * 2 - 0.2, 0.45));
    const depthBandMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: this.playerIndex === 0 ? '#22d3ee' : '#fb923c',
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.depthBandMesh = new THREE.Mesh(depthBandGeo, depthBandMat);
    this.depthBandMesh.rotation.x = -Math.PI / 2;
    this.depthBandMesh.position.set(0, 0.022, this.avatarZ);
    this.scene.add(this.depthBandMesh);
  }

  private buildPortalVents(): void {
    const portalConfigs: { pos: THREE.Vector3; normal: THREE.Vector3; color: string }[] = [
      // Left wall portals
      { pos: new THREE.Vector3(-CHAMBER_HALF_X + 0.05, 1.5, -4.1), normal: new THREE.Vector3(1, 0, 0), color: '#22d3ee' },
      { pos: new THREE.Vector3(-CHAMBER_HALF_X + 0.05, 3.4, -1.2), normal: new THREE.Vector3(1, 0, 0), color: '#c084fc' },
      // Right wall portals
      { pos: new THREE.Vector3(CHAMBER_HALF_X - 0.05, 3.5, -4.0), normal: new THREE.Vector3(-1, 0, 0), color: '#22d3ee' },
      { pos: new THREE.Vector3(CHAMBER_HALF_X - 0.05, 1.6, -1.0), normal: new THREE.Vector3(-1, 0, 0), color: '#f472b6' },
      // Floor portals
      { pos: new THREE.Vector3(-2.1, 0.04, -3.5), normal: new THREE.Vector3(0, 1, 0), color: '#38bdf8' },
      { pos: new THREE.Vector3(2.1, 0.04, -0.6), normal: new THREE.Vector3(0, 1, 0), color: '#a855f7' },
      // Ceiling portals
      { pos: new THREE.Vector3(2.0, CHAMBER_HEIGHT - 0.04, -3.6), normal: new THREE.Vector3(0, -1, 0), color: '#38bdf8' },
      { pos: new THREE.Vector3(-2.0, CHAMBER_HEIGHT - 0.04, -0.8), normal: new THREE.Vector3(0, -1, 0), color: '#e879f9' },
    ];

    const housingGeo = this.trackGeo(new THREE.TorusGeometry(0.62, 0.1, 10, 24));
    const housingMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#334155',
        metalness: 0.8,
        roughness: 0.25,
      })
    );
    const coreGeo = this.trackGeo(new THREE.CircleGeometry(0.54, 24));
    const innerRingGeo = this.trackGeo(new THREE.TorusGeometry(0.42, 0.032, 8, 24));

    const up = new THREE.Vector3(0, 0, 1);

    for (const cfg of portalConfigs) {
      const g = new THREE.Group();
      g.position.copy(cfg.pos);
      g.quaternion.setFromUnitVectors(up, cfg.normal);

      const housing = new THREE.Mesh(housingGeo, housingMat);
      g.add(housing);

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
            opacity: 0.85,
          })
        )
      );
      ringMesh.position.z = 0.05;
      g.add(ringMesh);

      this.scene.add(g);
      this.portals.push({
        position: cfg.pos.clone(),
        normal: cfg.normal.clone(),
        coreMat,
        ringMesh,
        pulse: 0,
      });
    }
  }

  private buildAvatarGuides(): void {
    const accent = this.playerIndex === 0 ? '#22d3ee' : '#fb923c';

    // Glowing floor projection ring under the avatar
    this.avatarFloorRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.78,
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

    // Subtle vertical tether from floor ring up to avatar feet
    this.avatarTetherGeo = this.trackGeo(new THREE.BufferGeometry());
    this.avatarTetherGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([this.avatarX, 0.035, this.avatarZ, this.avatarX, this.avatarY, this.avatarZ], 3)
    );
    const tetherMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.5,
      })
    );
    this.avatarTetherLine = new THREE.Line(this.avatarTetherGeo, tetherMat);
    this.scene.add(this.avatarTetherLine);

    // Subtle glowing Zero-G hover/thrust rings around hands
    const handRingGeo = this.trackGeo(new THREE.TorusGeometry(0.18, 0.022, 8, 20));
    const handRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#67e8f9',
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.hoverHaloLeft = new THREE.Mesh(handRingGeo, handRingMat);
    this.hoverHaloRight = new THREE.Mesh(handRingGeo, handRingMat);
    this.hoverHaloLeft.rotation.x = Math.PI / 2;
    this.hoverHaloRight.rotation.x = Math.PI / 2;
    this.hoverHaloLeft.visible = false;
    this.hoverHaloRight.visible = false;
    this.scene.add(this.hoverHaloLeft, this.hoverHaloRight);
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
    this.renderer.setSize(width, height);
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

  private spawnBubble(): void {
    const cfg = SPACE_POP_TUNING[this.difficulty];
    if (this.bubbles.length >= cfg.maxBubbles || this.portals.length === 0) return;

    const portalIdx = Math.floor(Math.random() * this.portals.length);
    const portal = this.portals[portalIdx];
    portal.pulse = 1.0;

    // Pick bubble type
    const roll = Math.random();
    let kind: BubbleKind = 'normal';
    if (roll < cfg.goldenChance) {
      kind = 'golden';
    } else if (roll < cfg.goldenChance + cfg.speedChance) {
      kind = 'speed';
    }

    const radius =
      kind === 'golden'
        ? 0.48
        : kind === 'speed'
          ? 0.38 + Math.random() * 0.06
          : 0.44 + Math.random() * 0.1;

    const speedScale =
      this.difficulty === 'endless'
        ? 1 + Math.min(0.65, this.elapsedPlay * 0.008)
        : 1 + Math.min(0.25, (this.elapsedPlay / cfg.durationSec) * 0.25);

    const driftSpeed =
      cfg.baseDriftSpeed *
      speedScale *
      (kind === 'speed' ? 1.65 : kind === 'golden' ? 1.25 : 0.92 + Math.random() * 0.25);

    // Choose a target point in the opposite half of the chamber so bubbles traverse across the player
    const target = new THREE.Vector3(
      portal.position.x > 0
        ? PLAY_MIN_X + Math.random() * 2.4
        : portal.position.x < 0
          ? PLAY_MAX_X - Math.random() * 2.4
          : (Math.random() - 0.5) * 5.2,
      portal.position.y < 1.0
        ? 2.6 + Math.random() * 1.6
        : portal.position.y > 4.0
          ? 0.85 + Math.random() * 1.5
          : 1.0 + Math.random() * 2.9,
      PLAY_MIN_Z + Math.random() * (PLAY_MAX_Z - PLAY_MIN_Z)
    );

    const startPos = portal.position.clone().addScaledVector(portal.normal, radius + 0.15);
    const dir = target.sub(startPos).normalize();
    const velocity = dir.multiplyScalar(driftSpeed);

    const tintA =
      kind === 'golden'
        ? new THREE.Color('#fde047')
        : kind === 'speed'
          ? new THREE.Color('#f472b6')
          : new THREE.Color('#22d3ee');
    const tintB =
      kind === 'golden'
        ? new THREE.Color('#f97316')
        : kind === 'speed'
          ? new THREE.Color('#e879f9')
          : new THREE.Color('#a855f7');

    const sphereMat = new THREE.ShaderMaterial({
      vertexShader: BUBBLE_VERTEX_SHADER,
      fragmentShader: BUBBLE_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: this.animTime },
        uWobble: { value: kind === 'speed' ? 1.35 : 1.0 },
        uTintA: { value: tintA },
        uTintB: { value: tintB },
        uGoldMix: { value: kind === 'golden' ? 0.72 : 0.0 },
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
    if (kind === 'golden') {
      const core = new THREE.Mesh(
        this.goldenCoreGeo,
        new THREE.MeshBasicMaterial({
          color: '#fef08a',
          transparent: true,
          opacity: 0.9,
        })
      );
      core.scale.setScalar(radius);
      group.add(core);

      haloMesh = new THREE.Mesh(
        this.goldenHaloGeo,
        new THREE.MeshBasicMaterial({
          color: '#facc15',
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      haloMesh.scale.setScalar(radius);
      group.add(haloMesh);
    } else if (kind === 'speed') {
      haloMesh = new THREE.Mesh(
        this.goldenHaloGeo,
        new THREE.MeshBasicMaterial({
          color: '#f472b6',
          transparent: true,
          opacity: 0.55,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      haloMesh.scale.setScalar(radius * 0.96);
      group.add(haloMesh);
    }

    this.scene.add(group);

    // Bubble floor projection ring + vertical tether for effortless 3D depth alignment
    const ringColor = kind === 'golden' ? '#facc15' : kind === 'speed' ? '#f472b6' : '#38bdf8';
    const floorRingMat = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const floorRing = new THREE.Mesh(this.floorRingGeo, floorRingMat);
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.scale.setScalar(radius * 1.45);
    floorRing.position.set(startPos.x, 0.03, startPos.z);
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
      opacity: 0.28,
    });
    const tetherLine = new THREE.Line(tetherGeo, tetherMat);
    this.scene.add(tetherLine);

    this.bubbles.push({
      id: this.nextBubbleId++,
      kind,
      group,
      sphereMat,
      haloMesh,
      floorRing,
      floorRingMat,
      tetherLine,
      tetherGeo,
      tetherMat,
      position: startPos,
      velocity,
      radius,
      age: 0,
      maxAge: kind === 'speed' ? 6.8 : 9.5,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleAmp: 0.25 + Math.random() * 0.22,
      points: kind === 'golden' ? 350 : kind === 'speed' ? 200 : 100,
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

  private spawnPopBurst(pos: THREE.Vector3, kind: BubbleKind): void {
    const palette =
      kind === 'golden'
        ? ['#fef08a', '#facc15', '#fb923c', '#ffffff']
        : kind === 'speed'
          ? ['#f472b6', '#e879f9', '#38bdf8', '#ffffff']
          : ['#22d3ee', '#a855f7', '#f472b6', '#67e8f9', '#fde047'];

    // Expanding iridescent pop shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: palette[0],
      transparent: true,
      opacity: 0.9,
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
      life: 0.34,
      maxLife: 0.34,
      isRing: true,
      ringExpandRate: 4.5,
    });

    // Glittering rainbow droplets
    const count = this.isSplitscreen ? 9 : 14;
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
      const spd = 2.0 + Math.random() * 3.4;
      this.particles.push({
        mesh,
        mat,
        vx: Math.sin(phi) * Math.cos(theta) * spd,
        vy: Math.cos(phi) * spd,
        vz: Math.sin(phi) * Math.sin(theta) * spd,
        life: 0.45 + Math.random() * 0.28,
        maxLife: 0.72,
        isRing: false,
        ringExpandRate: 0,
      });
    }
  }

  private spawnHandThrustRings(): void {
    this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);
    for (const handPos of [this.leftHandWorld, this.rightHandWorld]) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#67e8f9',
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.popRingGeo, mat);
      ring.position.copy(handPos);
      ring.rotation.x = Math.PI / 2;
      ring.scale.setScalar(0.32);
      this.scene.add(ring);
      this.particles.push({
        mesh: ring,
        mat,
        vx: 0,
        vy: -1.6,
        vz: 0,
        life: 0.32,
        maxLife: 0.32,
        isRing: true,
        ringExpandRate: 2.1,
      });
    }
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // FPS measurement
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

    // Animate cosmic panoramic backdrop
    this.nebulaMat.uniforms.uTime.value = this.animTime;
    this.planetGroup.rotation.y += dt * 0.06;
    this.moonPivot.rotation.y += dt * 0.24;
    this.starPoints.rotation.y = Math.sin(this.animTime * 0.05) * 0.06;

    // Animate portal vents
    for (const portal of this.portals) {
      portal.pulse = Math.max(0, portal.pulse - dt * 1.4);
      portal.ringMesh.rotation.z += dt * (0.9 + portal.pulse * 4.5);
      portal.coreMat.opacity = 0.26 + Math.sin(this.animTime * 2.5) * 0.06 + portal.pulse * 0.52;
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
      // Gentle idle Zero-G float during countdown
      const idleY = 1.25 + Math.sin(this.animTime * 2.4) * 0.12;
      this.avatar.updateFromPose(pose, 0, Math.max(0, idleY - 0.22), dt);
      this.avatar.group.position.set(0, idleY, this.avatarZ);
      this.updateAvatarGuides();
      return;
    }

    if (this.finished) {
      this.updateParticles(dt);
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

    // Combo decay if player goes 4.2s without popping a bubble
    if (this.combo > 0) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) {
        this.combo = 0;
      }
    }

    // --- 1. TRUE 3D DEPTH + ZERO-G FLIGHT PHYSICS ---
    this.updateAvatarFlight(dt, now, pose);

    // --- 2. SPAWN & UPDATE BUBBLES ---
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnBubble();
      const paceFactor =
        this.difficulty === 'endless'
          ? Math.max(0.55, 1 - this.elapsedPlay * 0.005)
          : 1;
      this.spawnTimer = cfg.spawnIntervalSec * paceFactor * (0.85 + Math.random() * 0.3);
    }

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

    // Demo keyboard support for X, Z depth, Flap, and Hover
    let demoFlap = false;
    let demoHover = false;

    if (isDemo) {
      // X movement fallback in Demo Mode
      let moveX = 0;
      if (isP1) {
        if (this.keysDown.has('KeyA') || (!this.isSplitscreen && this.keysDown.has('ArrowLeft'))) moveX -= 1;
        if (this.keysDown.has('KeyD') || (!this.isSplitscreen && this.keysDown.has('ArrowRight'))) moveX += 1;
      } else {
        if (this.keysDown.has('ArrowLeft')) moveX -= 1;
        if (this.keysDown.has('ArrowRight')) moveX += 1;
      }
      if (moveX !== 0) {
        this.demoX = Math.max(-1, Math.min(1, this.demoX + moveX * dt * 2.1));
      } else {
        // Blend softly toward pose.leanX if PoseEngine is driving demo lean
        this.demoX += (pose.leanX - this.demoX) * Math.min(1, dt * 6);
      }

      // Z depth movement in Demo Mode:
      // P1: W/E = deeper into room (-1), S/Q = closer to camera (+1) (and Arrows in 1P)
      // P2: ArrowUp/KeyN = deeper (-1), ArrowDown/KeyM = closer (+1)
      let moveZ = 0;
      if (isP1) {
        if (this.keysDown.has('KeyW') || this.keysDown.has('KeyE') || (!this.isSplitscreen && this.keysDown.has('ArrowUp'))) {
          moveZ -= 1;
        }
        if (this.keysDown.has('KeyS') || this.keysDown.has('KeyQ') || (!this.isSplitscreen && this.keysDown.has('ArrowDown'))) {
          moveZ += 1;
        }
        demoFlap = this.keysDown.has('Space');
        demoHover = this.keysDown.has('ShiftLeft');
      } else {
        if (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyN')) moveZ -= 1;
        if (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyM')) moveZ += 1;
        demoFlap = this.keysDown.has('Enter');
        demoHover = this.keysDown.has('ControlRight') || this.keysDown.has('ShiftRight');
      }
      if (moveZ !== 0) {
        this.demoDepthZ = Math.max(-1, Math.min(1, this.demoDepthZ + moveZ * dt * 1.9));
      }
    }

    // Target X from leanX (-1..+1 -> PLAY_MIN_X..PLAY_MAX_X)
    const effectiveLeanX = isDemo ? this.demoX : pose.leanX;
    const targetX = THREE.MathUtils.clamp(effectiveLeanX, -1, 1) * PLAY_MAX_X;

    // Target Z from depthZ (-1 = deep back, +1 = close front)
    const rawDepthZ = isDemo
      ? THREE.MathUtils.clamp((pose.depthZ ?? 0) * 0.5 + this.demoDepthZ, -1, 1)
      : THREE.MathUtils.clamp(pose.depthZ ?? 0, -1, 1);
    const targetZ = THREE.MathUtils.lerp(PLAY_MIN_Z, PLAY_MAX_Z, (rawDepthZ + 1) * 0.5);

    const prevX = this.avatarX;
    const prevZ = this.avatarZ;
    const smoothXY = Math.min(1, dt * 8.5);
    const smoothZ = Math.min(1, dt * 6.5);
    this.avatarX += (targetX - this.avatarX) * smoothXY;
    this.avatarZ += (targetZ - this.avatarZ) * smoothZ;
    this.avatarVx = (this.avatarX - prevX) / dt;
    this.avatarVz = (this.avatarZ - prevZ) / dt;

    // Zero-G Vertical Physics: Flap, Hover, or gentle downward drift
    const flapImpulse = pose.flapImpulse ?? 0;
    const isFlapping = flapImpulse > 0.12 || demoFlap;
    this.hoverActive = Boolean(pose.hoverSpread || pose.armsSpread || demoHover);

    if (isFlapping && now - this.lastFlapImpulseAt >= 170) {
      this.lastFlapImpulseAt = now;
      const strength = Math.max(0.45, Math.min(1.0, demoFlap ? 0.72 : flapImpulse));
      this.avatarVy = Math.min(4.2, Math.max(this.avatarVy * 0.45, 0) + 2.3 + strength * 2.0);
      this.thrustVisualTimer = 0.28;
      this.spawnHandThrustRings();

      if (now - this.lastFlapAudioAt >= 190) {
        this.lastFlapAudioAt = now;
        soundEngine.playWingFlap();
      }
    } else if (this.hoverActive) {
      // Rock-steady Zero-G Hover holds current altitude
      this.avatarVy *= Math.exp(-11.0 * dt);
    } else {
      // Gentle slow Zero-G drift downward
      this.avatarVy = Math.max(-1.65, this.avatarVy - 1.35 * dt);
    }

    this.avatarY += this.avatarVy * dt;

    // Soft Zero-G floor & ceiling cushions
    if (this.avatarY < PLAY_MIN_Y) {
      this.avatarY = PLAY_MIN_Y;
      this.avatarVy = Math.max(0, this.avatarVy * -0.2);
    } else if (this.avatarY > PLAY_MAX_Y) {
      this.avatarY = PLAY_MAX_Y;
      this.avatarVy = Math.min(0, this.avatarVy * -0.25);
    }

    // Apply weightless pose, subtle Zero-G bob, and dynamic tilt to AvatarRig
    const zeroGBob = Math.sin(this.animTime * 2.6) * 0.05;
    this.avatar.setTilt(
      THREE.MathUtils.clamp(-this.avatarVx * 0.045, -0.28, 0.28),
      THREE.MathUtils.clamp(this.avatarVz * 0.035 + this.avatarVy * 0.04, -0.22, 0.22)
    );
    this.avatar.setWindSpeed(0.4 + Math.min(0.9, Math.abs(this.avatarVy) * 0.25));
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
    // Floor projection ring + vertical tether directly under avatar
    this.avatarFloorRing.position.set(this.avatarX, 0.035, this.avatarZ);
    const ringScale = 1.0 + Math.sin(this.animTime * 4.0) * 0.06;
    this.avatarFloorRing.scale.setScalar(ringScale);

    const posAttr = this.avatarTetherGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, this.avatarX, 0.035, this.avatarZ);
    posAttr.setXYZ(1, this.avatarX, Math.max(0.1, this.avatarY), this.avatarZ);
    posAttr.needsUpdate = true;

    this.depthBandMesh.position.z = this.avatarZ;

    // Hand hover/thrust halos
    const showHalos = this.hoverActive || this.thrustVisualTimer > 0;
    this.hoverHaloLeft.visible = showHalos;
    this.hoverHaloRight.visible = showHalos;
    if (showHalos) {
      this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);
      this.hoverHaloLeft.position.copy(this.leftHandWorld);
      this.hoverHaloRight.position.copy(this.rightHandWorld);
      const pulse = 0.92 + Math.sin(this.animTime * 10) * 0.14;
      this.hoverHaloLeft.scale.setScalar(pulse);
      this.hoverHaloRight.scale.setScalar(pulse);
    }
  }

  private updateBubbles(dt: number, now: number): void {
    // Compute player's 3D hit points (left hand, right hand, head, torso)
    this.avatar.getHandWorldPositions(this.leftHandWorld, this.rightHandWorld);
    this.headWorld.set(this.avatarX, this.avatarY + 1.48, this.avatarZ);
    this.torsoWorld.set(this.avatarX, this.avatarY + 0.96, this.avatarZ);

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.age += dt;

      // Zero-G sinusoidal drift
      const swayX = Math.sin(this.animTime * 1.6 + b.wobblePhase) * b.wobbleAmp * dt;
      const swayY = Math.cos(this.animTime * 1.9 + b.wobblePhase) * b.wobbleAmp * dt;
      b.position.x += b.velocity.x * dt + swayX;
      b.position.y += b.velocity.y * dt + swayY;
      b.position.z += b.velocity.z * dt;

      // Soft bounce inside chamber walls for first half of lifetime so bubbles stay playable
      if (b.age < b.maxAge * 0.65) {
        if (b.position.x < -CHAMBER_HALF_X + b.radius + 0.15) {
          b.position.x = -CHAMBER_HALF_X + b.radius + 0.15;
          b.velocity.x = Math.abs(b.velocity.x);
        } else if (b.position.x > CHAMBER_HALF_X - b.radius - 0.15) {
          b.position.x = CHAMBER_HALF_X - b.radius - 0.15;
          b.velocity.x = -Math.abs(b.velocity.x);
        }
        if (b.position.y < b.radius + 0.25) {
          b.position.y = b.radius + 0.25;
          b.velocity.y = Math.abs(b.velocity.y);
        } else if (b.position.y > CHAMBER_HEIGHT - b.radius - 0.2) {
          b.position.y = CHAMBER_HEIGHT - b.radius - 0.2;
          b.velocity.y = -Math.abs(b.velocity.y);
        }
        if (b.position.z < PLAY_MIN_Z - 0.35) {
          b.position.z = PLAY_MIN_Z - 0.35;
          b.velocity.z = Math.abs(b.velocity.z);
        } else if (b.position.z > PLAY_MAX_Z + 0.3) {
          b.position.z = PLAY_MAX_Z + 0.3;
          b.velocity.z = -Math.abs(b.velocity.z);
        }
      }

      // Smooth spawn-in & despawn scale
      const spawnScale = Math.min(1, b.age / 0.35);
      const despawnScale = b.age > b.maxAge - 0.45 ? Math.max(0.01, (b.maxAge - b.age) / 0.45) : 1;
      b.group.position.copy(b.position);
      b.group.scale.setScalar(spawnScale * despawnScale);
      if (b.haloMesh) {
        b.haloMesh.rotation.x += dt * 1.8;
        b.haloMesh.rotation.y += dt * 2.4;
      }

      // Depth-proximity visual feedback: glow brighter when aligned with player's Z depth!
      const zDiff = Math.abs(b.position.z - this.avatarZ);
      const depthProximity = THREE.MathUtils.clamp(1 - zDiff / 1.25, 0, 1);
      b.sphereMat.uniforms.uTime.value = this.animTime;
      b.sphereMat.uniforms.uDepthProximity.value = depthProximity;

      // Update floor projection ring + vertical tether
      b.floorRing.position.set(b.position.x, 0.03, b.position.z);
      b.floorRingMat.opacity = 0.28 + depthProximity * 0.55;
      b.tetherMat.opacity = 0.16 + depthProximity * 0.42;
      const tPos = b.tetherGeo.getAttribute('position') as THREE.BufferAttribute;
      tPos.setXYZ(0, b.position.x, 0.03, b.position.z);
      tPos.setXYZ(1, b.position.x, Math.max(0.06, b.position.y - b.radius), b.position.z);
      tPos.needsUpdate = true;

      // Check 3D collision with hands, head, or torso
      const hitHandL = this.tmpVec.subVectors(b.position, this.leftHandWorld).length() <= b.radius + 0.48;
      const hitHandR = this.tmpVec.subVectors(b.position, this.rightHandWorld).length() <= b.radius + 0.48;
      const hitHead = this.tmpVec.subVectors(b.position, this.headWorld).length() <= b.radius + 0.44;
      const hitTorso = this.tmpVec.subVectors(b.position, this.torsoWorld).length() <= b.radius + 0.5;

      if (hitHandL || hitHandR || hitHead || hitTorso) {
        this.onBubblePopped(b, now);
        this.removeBubbleAt(i);
        continue;
      }

      // Remove expired bubbles
      if (b.age >= b.maxAge) {
        this.removeBubbleAt(i);
        if (this.difficulty === 'endless') {
          this.missedBubbles++;
          this.combo = 0;
          this.hitFlashTimer = 0.35;
          this.hitNonce++;
          this.pushCallout('BLASE ENTKOMMEN!', '#f43f5e', 950);
        }
      }
    }
  }

  private onBubblePopped(b: BubbleEntity, _now: number): void {
    this.bubblesPopped++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboDecayTimer = 4.2;

    const multiplier = 1 + Math.min(2.5, Math.floor(this.combo / 3) * 0.25);
    const gained = Math.round(b.points * multiplier);
    this.score += gained;

    this.spawnPopBurst(b.position, b.kind);
    soundEngine.playBubblePop(this.combo);

    if (b.kind === 'golden') {
      this.avatar.triggerCelebrate();
      this.pushCallout(`GOLD-BLASE! +${gained}`, '#facc15', 1300);
      if (this.ownsMusic && !this.snappedGold) {
        this.snappedGold = true;
        highlightEngine.captureMoment(
          'Gold-Blase in Schwerelosigkeit!',
          'GOLD POP',
          this.score,
          4500,
          'space-pop'
        );
      }
    } else if (b.kind === 'speed') {
      this.pushCallout(`SPEED-BLASE! +${gained}`, '#f472b6', 1100);
    } else if (this.combo > 0 && this.combo % 5 === 0) {
      this.avatar.triggerCelebrate();
      this.pushCallout(`${this.combo}× ZERO-G KOMBO!`, '#a855f7', 1250);
      if (this.ownsMusic && !this.snappedCombo) {
        this.snappedCombo = true;
        highlightEngine.captureMoment(
          `${this.combo}× Zero-G Blasen-Kombo!`,
          `COMBO x${this.combo}`,
          this.score,
          4500,
          'space-pop'
        );
      }
    } else {
      this.pushCallout(`+${gained}`, '#67e8f9', 800);
    }

    // Bonus highlight photo when popping a bubble while hovering high in Zero-G
    if (this.ownsMusic && !this.snappedHover && this.hoverActive && this.avatarY >= 1.9) {
      this.snappedHover = true;
      highlightEngine.captureMoment(
        'Schwerelos im Raumknall!',
        'ZERO-G HOVER',
        this.score,
        4500,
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
        p.mesh.scale.setScalar(Math.max(0.05, ratio * 1.25));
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
    } else if (this.thrustVisualTimer > 0) {
      statusLabel = 'ZERO-G SCHUB';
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
      hitFlash: Math.min(1, this.hitFlashTimer / 0.35),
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

    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);

    if (this.ownsMusic) {
      soundEngine.stopMusic();
    }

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
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;

    this.avatar.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
