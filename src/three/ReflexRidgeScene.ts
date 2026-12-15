import * as THREE from 'three';
import type {
  AvatarPreset,
  HudSnapshot,
  MedalTier,
  RunResult,
  TrackDifficulty,
} from '../types/game';
import { AvatarRig } from './AvatarRig';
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
  y: number;
  z: number;
  collected: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

const DIFFICULTY_CONFIG: Record<
  TrackDifficulty,
  {
    durationSec: number;
    baseSpeed: number;
    maxSpeed: number;
    spawnIntervalZ: number;
    medalThresholds: [number, number, number, number];
  }
> = {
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
  const [bronze, silver, gold, platinum] = DIFFICULTY_CONFIG[diff].medalThresholds;
  if (score >= platinum) return 'platinum';
  if (score >= gold) return 'gold';
  if (score >= silver) return 'silver';
  if (score >= bronze) return 'bronze';
  return 'none';
}

export class ReflexRidgeScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private avatar: AvatarRig;
  private cartGroup: THREE.Group;

  private difficulty: TrackDifficulty;
  private onHudUpdate: (hud: HudSnapshot) => void;
  private onFinish: (result: RunResult) => void;

  // Scrolling world pools
  private ties: THREE.Mesh[] = [];
  private trees: THREE.Group[] = [];
  private rocks: THREE.Mesh[] = [];
  private obstacles: ObstacleItem[] = [];
  private coins: CoinItem[] = [];
  private particles: SparkParticle[] = [];

  // Shared geometries & materials for mobile 60 FPS
  private coinGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.1, 16);
  private coinMat = new THREE.MeshStandardMaterial({
    color: '#facc15',
    emissive: '#ca8a04',
    emissiveIntensity: 0.45,
    metalness: 0.65,
    roughness: 0.25,
  });
  private sparkGeo = new THREE.OctahedronGeometry(0.11, 0);

  // Runtime state
  private rafId: number | null = null;
  private lastTime = 0;
  private paused = false;
  private finished = false;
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

  constructor(
    container: HTMLElement,
    avatarPreset: AvatarPreset,
    difficulty: TrackDifficulty,
    onHudUpdate: (hud: HudSnapshot) => void,
    onFinish: (result: RunResult) => void
  ) {
    this.container = container;
    this.difficulty = difficulty;
    this.onHudUpdate = onHudUpdate;
    this.onFinish = onFinish;
    this.speed = DIFFICULTY_CONFIG[difficulty].baseSpeed;

    highlightEngine.reset();

    // Renderer (capped DPR for iOS/iPad smooth 60 FPS + AirPlay)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    // Scene & Golden-Hour Adventure Sky
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#6ec6f5');
    this.scene.fog = new THREE.FogExp2('#9ad7f5', 0.0085);

    this.camera = new THREE.PerspectiveCamera(
      62,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      240
    );
    this.camera.position.set(0, 2.75, 4.6);
    this.camera.lookAt(0, 1.35, -14);

    // Lights
    const hemi = new THREE.HemisphereLight('#dff4ff', '#3a5a30', 1.15);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight('#fff3d1', 1.8);
    sun.position.set(18, 32, 14);
    this.scene.add(sun);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 0.5);
    rimLight.position.set(-14, 10, -20);
    this.scene.add(rimLight);

    // Build static & pooled environment
    this.buildEnvironment();

    // Build Adventure Rail Cart
    this.cartGroup = this.buildCart();
    this.scene.add(this.cartGroup);

    // Build Semi-Transparent 3D Avatar
    this.avatar = new AvatarRig(avatarPreset, 0.76);
    this.scene.add(this.avatar.group);

    // Pre-populate initial obstacles & coins
    for (let i = 0; i < 6; i++) {
      this.spawnWave(this.nextSpawnZ);
      this.nextSpawnZ -= DIFFICULTY_CONFIG[difficulty].spawnIntervalZ;
    }

    window.addEventListener('resize', this.handleResize);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private buildEnvironment(): void {
    // Canyon river water below
    const waterGeo = new THREE.PlaneGeometry(140, 260);
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#0e7490',
      roughness: 0.22,
      metalness: 0.35,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, -5.5, -100);
    this.scene.add(water);

    // Left & Right canyon banks
    const bankGeo = new THREE.PlaneGeometry(65, 260);
    const bankMat = new THREE.MeshStandardMaterial({
      color: '#3f6212',
      roughness: 0.92,
    });
    const leftBank = new THREE.Mesh(bankGeo, bankMat);
    leftBank.rotation.x = -Math.PI / 2;
    leftBank.rotation.z = -0.18;
    leftBank.position.set(-36, -1.5, -100);
    this.scene.add(leftBank);

    const rightBank = new THREE.Mesh(bankGeo, bankMat);
    rightBank.rotation.x = -Math.PI / 2;
    rightBank.rotation.z = 0.18;
    rightBank.position.set(36, -1.5, -100);
    this.scene.add(rightBank);

    // Distant mountain silhouettes
    const mtnMat = new THREE.MeshStandardMaterial({
      color: '#2e5968',
      roughness: 0.95,
    });
    const mtnPositions = [
      [-45, 16, -165, 38, 42],
      [0, 22, -180, 48, 56],
      [52, 18, -160, 42, 46],
    ];
    for (const [x, y, z, r, h] of mtnPositions) {
      const mtn = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mtnMat);
      mtn.position.set(x, y - 8, z);
      this.scene.add(mtn);
    }

    // Steel Rails
    const railGeo = new THREE.BoxGeometry(0.14, 0.14, 220);
    const railMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.8,
      roughness: 0.25,
    });
    const leftRail = new THREE.Mesh(railGeo, railMat);
    leftRail.position.set(-1.35, 0, -98);
    const rightRail = new THREE.Mesh(railGeo, railMat);
    rightRail.position.set(1.35, 0, -98);
    this.scene.add(leftRail, rightRail);

    // Wooden guardrails along the trestle bridge
    const guardGeo = new THREE.BoxGeometry(0.16, 0.16, 220);
    const guardMat = new THREE.MeshStandardMaterial({
      color: '#78350f',
      roughness: 0.85,
    });
    const leftGuard = new THREE.Mesh(guardGeo, guardMat);
    leftGuard.position.set(-2.35, 0.65, -98);
    const rightGuard = new THREE.Mesh(guardGeo, guardMat);
    rightGuard.position.set(2.35, 0.65, -98);
    this.scene.add(leftGuard, rightGuard);

    // Pooled wooden ties
    const tieGeo = new THREE.BoxGeometry(3.8, 0.16, 0.36);
    const tieMat = new THREE.MeshStandardMaterial({
      color: '#92400e',
      roughness: 0.88,
    });
    for (let i = 0; i < 65; i++) {
      const tie = new THREE.Mesh(tieGeo, tieMat);
      tie.position.set(0, -0.1, 8 - i * 3.1);
      this.scene.add(tie);
      this.ties.push(tie);
    }

    // Pooled Pine Trees along both sides of the canyon
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c3a21', roughness: 0.9 });
    const foliageGeo = new THREE.ConeGeometry(2.1, 5.8, 7);
    const foliageMat1 = new THREE.MeshStandardMaterial({ color: '#166534', roughness: 0.85 });
    const foliageMat2 = new THREE.MeshStandardMaterial({ color: '#15803d', roughness: 0.85 });

    for (let i = 0; i < 42; i++) {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.6;
      const cone1 = new THREE.Mesh(foliageGeo, i % 2 === 0 ? foliageMat1 : foliageMat2);
      cone1.position.y = 4.6;
      const cone2 = new THREE.Mesh(foliageGeo, foliageMat2);
      cone2.scale.set(0.76, 0.72, 0.76);
      cone2.position.y = 6.9;
      tree.add(trunk, cone1, cone2);

      const side = i % 2 === 0 ? -1 : 1;
      const x = side * (6.2 + (i % 5) * 3.1);
      const z = 12 - i * 4.6;
      const scale = 0.85 + (i % 4) * 0.22;
      tree.scale.setScalar(scale);
      tree.position.set(x, -2.5, z);
      this.scene.add(tree);
      this.trees.push(tree);
    }

    // Pooled Canyon Rocks
    const rockGeo = new THREE.DodecahedronGeometry(1.8, 0);
    const rockMat = new THREE.MeshStandardMaterial({
      color: '#78716c',
      roughness: 0.92,
    });
    for (let i = 0; i < 18; i++) {
      const rock = new THREE.Mesh(rockGeo, rockMat);
      const side = i % 2 === 0 ? -1 : 1;
      rock.position.set(side * (4.5 + (i % 3) * 2.5), -2.2, 5 - i * 11);
      rock.scale.set(1.2, 0.8 + (i % 3) * 0.35, 1.3);
      rock.rotation.set(i * 0.4, i * 0.7, 0);
      this.scene.add(rock);
      this.rocks.push(rock);
    }
  }

  private buildCart(): THREE.Group {
    const group = new THREE.Group();

    // Red Adventure Platform Deck (classic Reflex Ridge look)
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(2.85, 0.24, 2.6),
      new THREE.MeshStandardMaterial({
        color: '#dc2626',
        roughness: 0.35,
        metalness: 0.25,
      })
    );
    deck.position.y = 0.14;
    group.add(deck);

    // Metallic border trim
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(2.98, 0.12, 2.72),
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        metalness: 0.75,
        roughness: 0.28,
      })
    );
    trim.position.y = 0.06;
    group.add(trim);

    // Glowing target ring on the platform
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.72, 28),
      new THREE.MeshBasicMaterial({
        color: '#fef08a',
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.27;
    group.add(ring);

    // Front Headlight
    const lightHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.26, 0.24, 14),
      new THREE.MeshStandardMaterial({
        color: '#facc15',
        emissive: '#f59e0b',
        emissiveIntensity: 0.8,
      })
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
      // Red high bar (must duck underneath!)
      const bar = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.32, 3.6, 8, 16),
        new THREE.MeshStandardMaterial({
          color: '#ef4444',
          emissive: '#991b1b',
          emissiveIntensity: 0.25,
          roughness: 0.35,
        })
      );
      bar.rotation.z = Math.PI / 2;
      bar.position.y = 1.68;
      group.add(bar);

      // Side support posts
      const postGeo = new THREE.CylinderGeometry(0.1, 0.12, 2.2, 8);
      const postMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.6 });
      const lp = new THREE.Mesh(postGeo, postMat);
      lp.position.set(-2.1, 1.1, 0);
      const rp = new THREE.Mesh(postGeo, postMat);
      rp.position.set(2.1, 1.1, 0);
      group.add(lp, rp);

      // Low coins rewarding the duck!
      this.spawnCoinLine(0, 0.78, zPos + 3.5, zPos - 3.5, 3);
    } else if (kind === 'jump') {
      // Blue low hurdle (must jump over!)
      const hurdle = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.24, 3.3, 8, 16),
        new THREE.MeshStandardMaterial({
          color: '#0ea5e9',
          emissive: '#0369a1',
          emissiveIntensity: 0.35,
          roughness: 0.3,
        })
      );
      hurdle.rotation.z = Math.PI / 2;
      hurdle.position.y = 0.56;
      group.add(hurdle);

      // High arc of coins rewarding the jump!
      this.spawnCoin(0, 1.75, zPos + 2.5);
      this.spawnCoin(0, 2.2, zPos);
      this.spawnCoin(0, 1.75, zPos - 2.5);
    } else if (kind === 'dodge-right') {
      // Purple wall blocking the LEFT side -> move RIGHT!
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 2.2, 0.65),
        new THREE.MeshStandardMaterial({
          color: '#a855f7',
          emissive: '#6b21a8',
          emissiveIntensity: 0.3,
          roughness: 0.35,
        })
      );
      wall.position.set(-0.95, 1.25, 0);
      group.add(wall);

      // Coins on the safe RIGHT lane
      this.spawnCoinLine(1.05, 1.35, zPos + 4, zPos - 4, 3);
    } else {
      // Purple wall blocking the RIGHT side -> move LEFT!
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 2.2, 0.65),
        new THREE.MeshStandardMaterial({
          color: '#a855f7',
          emissive: '#6b21a8',
          emissiveIntensity: 0.3,
          roughness: 0.35,
        })
      );
      wall.position.set(0.95, 1.25, 0);
      group.add(wall);

      // Coins on the safe LEFT lane
      this.spawnCoinLine(-1.05, 1.35, zPos + 4, zPos - 4, 3);
    }

    this.scene.add(group);
    this.obstacles.push({ kind, group, z: zPos, resolved: false });
  }

  private spawnCoin(x: number, y: number, z: number): void {
    const mesh = new THREE.Mesh(this.coinGeo, this.coinMat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.coins.push({ mesh, x, y, z, collected: false });
  }

  private spawnCoinLine(x: number, y: number, zStart: number, zEnd: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      this.spawnCoin(x, y, zStart + (zEnd - zStart) * t);
    }
  }

  private spawnBurst(x: number, y: number, z: number, color: string, count = 10): void {
    const mat = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(x, y, z);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: (Math.random() - 0.5) * 6,
        vy: Math.random() * 4.5 + 1.2,
        vz: (Math.random() - 0.5) * 6,
        life: 0.55 + Math.random() * 0.25,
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
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private loop = (now: number) => {
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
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

    // Always keep avatar responsive to player pose
    const cartX = Math.max(-1.15, Math.min(1.15, pose.leanX * 1.15));
    this.avatar.updateFromPose(pose, cartX, this.jumpVisualY);

    // Subtle camera follow & hit shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      shakeX = (Math.random() - 0.5) * 0.28;
      shakeY = (Math.random() - 0.5) * 0.22;
    }
    this.camera.position.x += (cartX * 0.35 + shakeX - this.camera.position.x) * 0.12;
    this.camera.position.y += (2.75 + this.jumpVisualY * 0.3 + shakeY - this.camera.position.y) * 0.12;
    this.camera.lookAt(cartX * 0.2, 1.3, -15);

    this.renderer.render(this.scene, this.camera);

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
      this.spawnBurst(pose.leanX * 1.1, 0.25, 0.2, '#38bdf8', 8);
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
      (this.boostTimer > 0 ? 7.5 : 0);

    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 3.5);
    const dz = this.speed * dt;
    this.distance += dz;

    // Scroll ties, trees & rocks
    for (const tie of this.ties) {
      tie.position.z += dz;
      if (tie.position.z > 10) tie.position.z -= 65 * 3.1;
    }
    for (const tree of this.trees) {
      tree.position.z += dz;
      if (tree.position.z > 14) tree.position.z -= 42 * 4.6;
    }
    for (const rock of this.rocks) {
      rock.position.z += dz;
      if (rock.position.z > 12) rock.position.z -= 18 * 11;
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
            this.boostTimer = 2.4;
            soundEngine.playBoost();
            this.addCallout(`SPEED BOOST! +${pts}`, '#38bdf8');
            this.spawnBurst(playerX, 0.5, 0, '#38bdf8', 14);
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
          this.spawnBurst(playerX, 1.2, 0, '#fb7185', 16);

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

    // Update & check coins
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += dz;
      c.mesh.position.z = c.z;
      c.mesh.rotation.z += dt * 3.5;

      if (!c.collected && c.z >= -0.9 && c.z <= 0.9) {
        const playerCenterY =
          pose.stance === 'ducking' ? 0.78 : 1.25 + this.jumpVisualY;
        const bodyDist = Math.hypot(c.x - playerX, c.y - playerCenterY);
        const leftHandDist = pose.leftHand.visible
          ? Math.hypot(c.x - (playerX + pose.leftHand.x * 0.8), c.y - (pose.leftHand.y * 2.1 + this.jumpVisualY))
          : 99;
        const rightHandDist = pose.rightHand.visible
          ? Math.hypot(c.x - (playerX + pose.rightHand.x * 0.8), c.y - (pose.rightHand.y * 2.1 + this.jumpVisualY))
          : 99;

        if (Math.min(bodyDist, leftHandDist, rightHandDist) < 1.05) {
          c.collected = true;
          this.coinsCollected++;
          const coinPts = 40 + Math.min(60, this.combo * 10);
          this.score += coinPts;
          soundEngine.playCoin(this.combo);
          this.spawnBurst(c.x, c.y, c.z, '#facc15', 7);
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

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.vy -= 9.8 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(Math.max(0.01, p.life * 1.4));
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

    // Capture finish line celebration snapshot
    highlightEngine.captureMoment('Zieleinlauf in Reflex Ridge!', 'FINISH', this.score, 0);

    const storageKey = `adventure-motion-hs-${this.difficulty}`;
    const prevHs = Number(localStorage.getItem(storageKey) || '0');
    const isNew = this.score > prevHs;
    if (isNew) {
      localStorage.setItem(storageKey, String(this.score));
    }

    const result: RunResult = {
      difficulty: this.difficulty,
      score: this.score,
      coins: this.coinsCollected,
      maxCombo: this.maxCombo,
      dodged: this.dodged,
      hits: this.hits,
      distanceMeters: Math.round(this.distance),
      medal: computeMedal(this.score, this.difficulty),
      isNewHighscore: isNew,
      previousHighscore: prevHs,
      photos: highlightEngine.getPhotos(),
    };

    this.emitHud();
    window.setTimeout(() => {
      this.onFinish(result);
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
      countdown: Math.max(0, Math.ceil(this.countdownTimer)),
      callouts: this.callouts.map(({ id, text, color }) => ({ id, text, color })),
      renderFps: this.renderFps,
      paused: this.paused,
    });
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    soundEngine.stopMusic();
    this.avatar.dispose();
    this.coinGeo.dispose();
    this.coinMat.dispose();
    this.sparkGeo.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
