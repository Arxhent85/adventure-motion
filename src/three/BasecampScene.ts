import * as THREE from 'three';
import type {
  AvatarPreset,
  PlayableDisciplineId,
  PoseState,
  SkyTimeOfDay,
} from '../types/game';
import { AvatarRig } from './AvatarRig';
import { SkyEnvironment } from './SkyEnvironment';
import { WaterSurface } from './WaterShader';
import {
  createPbrTextureSet,
  createSoftGlowTexture,
  type PbrTextureSet,
} from './ProceduralTextures';

export type BasecampMode = 'landing' | 'hub' | 'calibration' | 'summary';

interface CameraPreset {
  pos: [number, number, number];
  look: [number, number, number];
  avatarRotY: number;
}

const CAMERA_PRESETS: Record<BasecampMode, CameraPreset> = {
  // Avatar framed cleanly on the RIGHT (~72% X), facing camera with warm 3/4 turn
  landing: {
    pos: [-1.48, 1.72, 5.35],
    look: [-1.68, 1.15, 0],
    avatarRotY: Math.PI - 0.22,
  },
  // Full-body hero showcase on the LEFT (~18% X), facing camera toward discipline cards
  hub: {
    pos: [2.25, 1.54, 5.55],
    look: [2.46, 1.06, 0],
    avatarRotY: Math.PI + 0.24,
  },
  // Gently framed at far left edge so calibration camera preview owns center stage
  calibration: {
    pos: [2.88, 1.65, 5.85],
    look: [3.12, 1.1, 0],
    avatarRotY: Math.PI + 0.28,
  },
  // Joyful celebrating hero on the LEFT (~17% X) beside the Expedition Photo Album
  summary: {
    pos: [2.15, 1.5, 5.15],
    look: [2.36, 1.08, 0],
    avatarRotY: Math.PI + 0.2,
  },
};

interface FlagEntry {
  geo: THREE.PlaneGeometry;
  baseZ: Float32Array;
  phase: number;
}

export class BasecampScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sky: SkyEnvironment;
  private readonly frontFillLight: THREE.DirectionalLight;
  private readonly water: WaterSurface;
  private readonly avatarPivot: THREE.Group;
  private readonly avatar: AvatarRig;

  private readonly woodPbr: PbrTextureSet;
  private readonly rockPbr: PbrTextureSet;
  private readonly moteTex: THREE.CanvasTexture;
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private readonly flags: FlagEntry[] = [];
  private motesPoints!: THREE.Points;
  private moteBaseY!: Float32Array;

  private mode: BasecampMode;
  private currentMood: SkyTimeOfDay = 'morning';
  private celebrating = false;
  private currentPresetId: string;

  // Smooth camera & avatar animation state (zero per-frame allocations)
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly targetCamPos = new THREE.Vector3();
  private readonly targetCamLook = new THREE.Vector3();
  private avatarRotY = Math.PI;
  private targetAvatarRotY = Math.PI;

  private switchSpinTimer = 0;
  private celebratePulseTimer = 0;
  private elapsed = 0;
  private lastTime = 0;
  private rafId: number | null = null;
  private disposed = false;

  // Reusable synthetic PoseState for lively idle/wave/celebration poses
  private readonly idlePose: PoseState = {
    detected: false,
    demoMode: true,
    landmarks: [],
    leanX: 0,
    stance: 'standing',
    jumpHeight: 0,
    duckAmount: 0,
    armsSpread: false,
    cursor: { active: false, x: 0.5, y: 0.5, hand: 'none' },
    pauseGestureActive: false,
    leftHand: { x: -0.5, y: 0.5, visible: false },
    rightHand: { x: 0.5, y: 0.5, visible: false },
    trackingFps: 60,
  };

  constructor(
    container: HTMLElement,
    initialMode: BasecampMode,
    avatarPreset: AvatarPreset,
    selectedDiscipline?: PlayableDisciplineId,
    celebrating = false
  ) {
    this.container = container;
    this.mode = initialMode;
    this.currentPresetId = avatarPreset.id;
    this.celebrating = celebrating;

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    // Lightweight, silky-60fps renderer for menu backdrop (no heavy post-processing composer)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.15, 240);

    // Sunlit Sky & Water
    this.currentMood = selectedDiscipline === 'reflex-ridge' ? 'golden' : 'morning';
    this.sky = new SkyEnvironment(this.renderer, this.scene, {
      theme: 'river-tropical',
      mood: this.currentMood,
      enableClouds: true,
      enablePmrem: true,
      enableSunShafts: true,
    });

    // Warm sunlit front-fill light so hero face, dock planks & island fronts glow vibrantly
    this.frontFillLight = new THREE.DirectionalLight('#fff8e1', 1.35);
    this.frontFillLight.position.set(12, 16, 22);
    this.scene.add(this.frontFillLight);

    this.water = new WaterSurface({
      width: 190,
      length: 190,
      widthSegments: 36,
      lengthSegments: 36,
      variant: 'rapids',
      flowSpeed: 2.8,
      sunDirection: this.sky.sunDirection,
    });
    // Bright sunlit tropical turquoise lagoon palette behind the wooden dock
    (this.water.material.uniforms.uDeepColor.value as THREE.Color).set('#0284c7');
    (this.water.material.uniforms.uMidColor.value as THREE.Color).set('#06b6d4');
    (this.water.material.uniforms.uShallowColor.value as THREE.Color).set('#2dd4bf');
    (this.water.material.uniforms.uSkyReflectColor.value as THREE.Color).set('#bae6fd');
    this.water.mesh.position.set(0, -0.92, -46);
    this.scene.add(this.water.mesh);

    // PBR Textures & Glow Sprite
    this.woodPbr = createPbrTextureSet('wood-plank', 2, 2);
    this.rockPbr = createPbrTextureSet('canyon-rock', 2, 2);
    this.moteTex = createSoftGlowTexture(64);

    // Build sunlit Expedition Basecamp dock, islands, trees & sun motes
    this.buildDockAndProps();
    this.buildScenicIslands();
    this.buildSunMotes();

    // Real 3D Hero Avatar mounted inside avatarPivot so updateFromPose's internal
    // group.rotation.set(..., 0, ...) never overrides our camera-facing Y yaw!
    this.avatarPivot = new THREE.Group();
    this.avatarPivot.position.set(0, 0.24, 0);
    this.avatar = new AvatarRig(avatarPreset, {
      opacity: 1.0,
      mode: 'rail-cart',
      castShadow: true,
    });
    this.avatar.setWindSpeed(0.72);
    this.avatarPivot.add(this.avatar.group);
    this.scene.add(this.avatarPivot);

    // Snap initial camera framing cleanly to the requested mode
    const preset = CAMERA_PRESETS[this.mode];
    this.camPos.set(...preset.pos);
    this.camLook.set(...preset.look);
    this.targetCamPos.copy(this.camPos);
    this.targetCamLook.copy(this.camLook);
    this.avatarRotY = preset.avatarRotY;
    this.targetAvatarRotY = preset.avatarRotY;
    this.avatarPivot.rotation.y = this.avatarRotY;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    if (this.celebrating) {
      this.avatar.triggerCelebrate();
    }

    window.addEventListener('resize', this.handleResize);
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

  private buildDockAndProps(): void {
    const dockGroup = new THREE.Group();

    const woodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: this.woodPbr.map,
        bumpMap: this.woodPbr.bumpMap,
        bumpScale: 0.04,
        roughnessMap: this.woodPbr.roughnessMap,
        roughness: 0.85,
        metalness: 0.04,
      })
    );
    const darkWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#6e3f1d',
        map: this.woodPbr.map,
        bumpMap: this.woodPbr.bumpMap,
        bumpScale: 0.04,
        roughness: 0.88,
      })
    );
    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f5c84c',
        metalness: 0.78,
        roughness: 0.25,
      })
    );
    const ropeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#d9b578',
        roughness: 0.92,
      })
    );

    // Sunlit carved wooden dock planks (individual beveled planks for tactile craft!)
    const plankGeo = this.trackGeo(new THREE.BoxGeometry(6.8, 0.22, 0.56));
    for (let i = 0; i < 7; i++) {
      const plank = new THREE.Mesh(plankGeo, woodMat);
      plank.position.set(0, 0.12, -1.8 + i * 0.61);
      plank.receiveShadow = true;
      plank.castShadow = true;
      dockGroup.add(plank);
    }

    // Heavy timber side beams under the planks
    const beamGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.28, 4.4));
    for (const bx of [-2.9, 0, 2.9]) {
      const beam = new THREE.Mesh(beamGeo, darkWoodMat);
      beam.position.set(bx, -0.1, 0.03);
      dockGroup.add(beam);
    }

    // 6 sturdy wooden dock pilings with brass caps plunging into the lagoon
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.18, 2.75, 10));
    const capGeo = this.trackGeo(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 10));
    const postCoords: [number, number][] = [
      [-3.15, -1.95],
      [0, -1.95],
      [3.15, -1.95],
      [-3.15, 1.95],
      [3.15, 1.95],
    ];
    for (const [px, pz] of postCoords) {
      const isBack = pz < 0;
      const post = new THREE.Mesh(postGeo, darkWoodMat);
      post.position.set(px, isBack ? -0.15 : -0.75, pz);
      post.castShadow = true;
      post.receiveShadow = true;
      dockGroup.add(post);

      if (isBack) {
        const cap = new THREE.Mesh(capGeo, brassMat);
        cap.position.set(px, 1.24, pz);
        dockGroup.add(cap);
      }
    }

    // Draped natural rope rails spanning the back dock posts
    for (const [x0, x1] of [
      [-3.15, 0],
      [0, 3.15],
    ]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x0, 1.05, -1.95),
        new THREE.Vector3((x0 + x1) * 0.5, 0.72, -1.92),
        new THREE.Vector3(x1, 1.05, -1.95),
      ]);
      const ropeGeo = this.trackGeo(new THREE.TubeGeometry(curve, 14, 0.045, 7, false));
      const rope = new THREE.Mesh(ropeGeo, ropeMat);
      rope.castShadow = true;
      dockGroup.add(rope);
    }

    // Wooden Expedition Trail Signpost (left-back of dock)
    const signPost = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.08, 0.11, 2.35, 8)),
      darkWoodMat
    );
    signPost.position.set(-2.35, 1.28, -1.55);
    signPost.castShadow = true;
    dockGroup.add(signPost);

    const signBoard1 = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.15, 0.28, 0.08)),
      this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#22b155', roughness: 0.65 })
      )
    );
    signBoard1.position.set(-2.15, 2.12, -1.55);
    signBoard1.rotation.y = 0.28;
    signBoard1.rotation.z = 0.05;
    signBoard1.castShadow = true;
    dockGroup.add(signBoard1);

    const signBoard2 = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.05, 0.26, 0.08)),
      this.trackMat(
        new THREE.MeshStandardMaterial({ color: '#f05a28', roughness: 0.65 })
      )
    );
    signBoard2.position.set(-2.5, 1.74, -1.52);
    signBoard2.rotation.y = -0.32;
    signBoard2.rotation.z = -0.04;
    signBoard2.castShadow = true;
    dockGroup.add(signBoard2);

    // 3 Fluttering Colorful Expedition Pennants
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.035, 0.045, 2.8, 7));
    const flagSpecs: [number, number, string, number][] = [
      [2.85, -1.8, '#ffc82c', 0.0],
      [2.15, -1.9, '#1aa7ec', 1.7],
      [-3.15, -1.95, '#f05a28', 3.4],
    ];
    for (const [fx, fz, hex, phase] of flagSpecs) {
      const pole = new THREE.Mesh(poleGeo, darkWoodMat);
      pole.position.set(fx, 1.55, fz);
      pole.castShadow = true;
      dockGroup.add(pole);

      const finial = new THREE.Mesh(
        this.trackGeo(new THREE.SphereGeometry(0.075, 10, 10)),
        brassMat
      );
      finial.position.set(fx, 2.98, fz);
      dockGroup.add(finial);

      const flagGeo = this.trackGeo(new THREE.PlaneGeometry(1.05, 0.42, 8, 2));
      // Taper right edge into a festive pennant triangle
      const posAttr = flagGeo.attributes.position as THREE.BufferAttribute;
      const baseZ = new Float32Array(posAttr.count);
      for (let vi = 0; vi < posAttr.count; vi++) {
        const vx = posAttr.getX(vi);
        const vy = posAttr.getY(vi);
        const t = (vx + 0.525) / 1.05; // 0 at pole, 1 at tip
        posAttr.setX(vi, vx + 0.525); // pivot at x = 0
        posAttr.setY(vi, vy * (1 - t * 0.72));
        baseZ[vi] = posAttr.getZ(vi);
      }
      posAttr.needsUpdate = true;
      flagGeo.computeVertexNormals();

      const flagMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.68,
          side: THREE.DoubleSide,
        })
      );
      const flagMesh = new THREE.Mesh(flagGeo, flagMat);
      flagMesh.position.set(fx + 0.03, 2.68, fz);
      flagMesh.castShadow = true;
      dockGroup.add(flagMesh);
      this.flags.push({ geo: flagGeo, baseZ, phase });
    }

    // Expedition timber crate & brass lantern on right side of dock
    const crate = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.72, 0.62, 0.72)),
      woodMat
    );
    crate.position.set(2.15, 0.54, -1.2);
    crate.rotation.y = 0.24;
    crate.castShadow = true;
    crate.receiveShadow = true;
    dockGroup.add(crate);

    const lanternGlass = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.11, 0.13, 0.26, 8)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#f59e0b',
          emissiveIntensity: 1.15,
          roughness: 0.2,
        })
      )
    );
    lanternGlass.position.set(2.15, 0.99, -1.2);
    dockGroup.add(lanternGlass);

    this.scene.add(dockGroup);
  }

  private buildScenicIslands(): void {
    const cliffMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f2cba0',
        map: this.rockPbr.map,
        bumpMap: this.rockPbr.bumpMap,
        bumpScale: 0.12,
        roughness: 0.92,
        metalness: 0.0,
      })
    );
    const grassCapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#4ade80',
        roughness: 0.88,
        metalness: 0.0,
      })
    );

    // Sunlit tropical sandstone islands pushed further back so sparkling turquoise lagoon shines behind the hero
    const islandSpecs: [number, number, number, number, number][] = [
      [-26, -2.2, -42, 11, 10.5],
      [29, -2.4, -46, 12.5, 11.5],
      [-46, -2.0, -72, 18, 19],
      [8, -2.6, -84, 20, 21],
      [48, -2.2, -74, 18, 18],
    ];

    const islandGeo = this.trackGeo(new THREE.CylinderGeometry(0.62, 1.08, 1, 9));
    const capGeo = this.trackGeo(new THREE.CylinderGeometry(0.64, 0.72, 0.16, 9));

    for (const [x, y, z, radius, height] of islandSpecs) {
      const cliff = new THREE.Mesh(islandGeo, cliffMat);
      cliff.scale.set(radius, height, radius * 0.85);
      cliff.position.set(x, y + height * 0.42, z);
      cliff.rotation.y = x * 0.17;
      this.scene.add(cliff);

      const cap = new THREE.Mesh(capGeo, grassCapMat);
      cap.scale.set(radius * 0.96, 1.4, radius * 0.82);
      cap.position.set(x, y + height * 0.92, z);
      cap.rotation.y = x * 0.17;
      this.scene.add(cap);
    }

    // Instanced lush multi-tier trees perched on the scenic islands (3 draw calls total)
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.36, 2.4, 6));
    const trunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.92 })
    );
    const crownGeo = this.trackGeo(new THREE.ConeGeometry(1.85, 3.8, 7));
    const crownMat1 = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#1f7a44', roughness: 0.86 })
    );
    const crownMat2 = this.trackMat(
      new THREE.MeshStandardMaterial({ color: '#2ea054', roughness: 0.84 })
    );

    const treePositions: [number, number, number, number][] = [];
    for (const [ix, iy, iz, ir, ih] of islandSpecs) {
      const topY = iy + ih * 0.92;
      for (let k = 0; k < 5; k++) {
        const ang = k * 1.25 + ix * 0.1;
        const dist = ir * (0.18 + (k % 3) * 0.15);
        treePositions.push([
          ix + Math.cos(ang) * dist,
          topY - 0.35,
          iz + Math.sin(ang) * dist * 0.75,
          0.85 + (k % 3) * 0.28,
        ]);
      }
    }

    const count = treePositions.length;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const crowns1 = new THREE.InstancedMesh(crownGeo, crownMat1, count);
    const crowns2 = new THREE.InstancedMesh(crownGeo, crownMat2, count);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const [tx, ty, tz, s] = treePositions[i];
      dummy.position.set(tx, ty + 1.1 * s, tz);
      dummy.rotation.set(0, i * 0.7, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, ty + 3.1 * s, tz);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      crowns1.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, ty + 4.9 * s, tz);
      dummy.scale.set(s * 0.74, s * 0.72, s * 0.74);
      dummy.updateMatrix();
      crowns2.setMatrixAt(i, dummy.matrix);
    }

    trunks.instanceMatrix.needsUpdate = true;
    crowns1.instanceMatrix.needsUpdate = true;
    crowns2.instanceMatrix.needsUpdate = true;
    this.instancedMeshes.push(trunks, crowns1, crowns2);
    this.scene.add(trunks, crowns1, crowns2);
  }

  private buildSunMotes(): void {
    const count = 42;
    const positions = new Float32Array(count * 3);
    this.moteBaseY = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 16;
      const y = 0.6 + Math.random() * 5.2;
      positions[i * 3 + 1] = y;
      this.moteBaseY[i] = y;
      positions[i * 3 + 2] = -12 + Math.random() * 14;
    }

    const geo = this.trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = this.trackMat(
      new THREE.PointsMaterial({
        map: this.moteTex,
        color: '#fff4c2',
        size: 0.24,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    this.motesPoints = new THREE.Points(geo, mat);
    this.scene.add(this.motesPoints);
  }

  public setMode(mode: BasecampMode): void {
    if (this.disposed || this.mode === mode) return;
    this.mode = mode;
    const preset = CAMERA_PRESETS[mode];
    this.targetCamPos.set(...preset.pos);
    this.targetCamLook.set(...preset.look);
    this.targetAvatarRotY = preset.avatarRotY;
  }

  public setAvatarPreset(preset: AvatarPreset): void {
    if (this.disposed) return;
    if (preset.id !== this.currentPresetId) {
      this.currentPresetId = preset.id;
      this.avatar.applyPreset(preset);
      // Playful celebratory spin + hop when picking a new hero!
      this.switchSpinTimer = 0.65;
      this.avatar.triggerCelebrate();
    }
  }

  public setDiscipline(discipline?: PlayableDisciplineId): void {
    if (this.disposed) return;
    const nextMood: SkyTimeOfDay =
      discipline === 'reflex-ridge' ? 'golden' : 'morning';
    if (nextMood !== this.currentMood) {
      this.currentMood = nextMood;
      this.sky.setMood(nextMood);
      this.water.setSunDirection(this.sky.sunDirection);
    }
  }

  public setCelebrating(celebrating: boolean): void {
    if (this.disposed) return;
    if (celebrating && !this.celebrating) {
      this.avatar.triggerCelebrate();
      this.celebratePulseTimer = 0;
    }
    this.celebrating = celebrating;
  }

  private handleResize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private loop = (now: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsed += dt;

    // Gentle sunlit environment animation
    this.sky.update(dt, 4.5);
    this.water.update(dt, 3.2, 0.24);

    // Flutter expedition pennants in the warm canyon breeze
    for (let f = 0; f < this.flags.length; f++) {
      const flag = this.flags[f];
      const posAttr = flag.geo.attributes.position as THREE.BufferAttribute;
      for (let vi = 0; vi < posAttr.count; vi++) {
        const vx = posAttr.getX(vi); // 0..1.05
        const wave =
          Math.sin(this.elapsed * 5.2 - vx * 4.8 + flag.phase) * 0.14 * vx;
        posAttr.setZ(vi, flag.baseZ[vi] + wave);
      }
      posAttr.needsUpdate = true;
    }

    // Float golden sunlit motes gently
    const motePos = this.motesPoints.geometry.attributes
      .position as THREE.BufferAttribute;
    for (let i = 0; i < this.moteBaseY.length; i++) {
      motePos.setY(
        i,
        this.moteBaseY[i] + Math.sin(this.elapsed * 0.9 + i * 1.3) * 0.28
      );
    }
    motePos.needsUpdate = true;

    // Smooth camera glide + subtle handheld breathing sway
    const damp = 1 - Math.exp(-dt * 4.8);
    this.camPos.lerp(this.targetCamPos, damp);
    this.camLook.lerp(this.targetCamLook, damp);

    const swayX = Math.sin(this.elapsed * 0.48) * 0.08;
    const swayY = Math.cos(this.elapsed * 0.65) * 0.04;
    this.camera.position.set(
      this.camPos.x + swayX,
      this.camPos.y + swayY,
      this.camPos.z
    );
    this.camera.lookAt(this.camLook);

    // Lively Hero Avatar animation: breathing, friendly wave, preset-switch spin, or celebration
    let hopY = 0;
    let spinOffset = 0;
    if (this.switchSpinTimer > 0) {
      this.switchSpinTimer = Math.max(0, this.switchSpinTimer - dt);
      const t = 1 - this.switchSpinTimer / 0.65;
      hopY = Math.sin(t * Math.PI) * 0.34;
      spinOffset = Math.sin(t * Math.PI * 0.5) * Math.PI * 2;
    }

    if (this.celebrating) {
      this.celebratePulseTimer += dt;
      if (this.celebratePulseTimer > 1.75) {
        this.celebratePulseTimer = 0;
        this.avatar.triggerCelebrate();
      }
      hopY = Math.max(hopY, Math.abs(Math.sin(this.elapsed * 4.2)) * 0.18);
    }

    // Periodic friendly wave in landing/hub
    const waveCycle = this.elapsed % 5.5;
    const waving = !this.celebrating && waveCycle > 1.4 && waveCycle < 2.6;

    this.idlePose.leanX = Math.sin(this.elapsed * 1.15) * 0.16;
    this.idlePose.armsSpread = waving || this.celebrating;
    this.idlePose.stance = hopY > 0.14 ? 'jumping' : 'standing';
    this.idlePose.jumpHeight = hopY;

    this.avatarRotY += (this.targetAvatarRotY - this.avatarRotY) * damp;
    this.avatarPivot.rotation.y = this.avatarRotY + spinOffset;
    this.avatar.setWindSpeed(this.celebrating ? 1.15 : 0.72 + Math.sin(this.elapsed * 0.9) * 0.16);
    this.avatar.updateFromPose(this.idlePose, 0, hopY, dt);

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);

    for (const im of this.instancedMeshes) im.dispose();
    for (const geo of this.sharedGeos) geo.dispose();
    for (const mat of this.sharedMats) mat.dispose();
    this.instancedMeshes.length = 0;
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;

    this.woodPbr.dispose();
    this.rockPbr.dispose();
    this.moteTex.dispose();

    this.scene.remove(this.frontFillLight);
    this.frontFillLight.dispose();
    this.avatar.dispose();
    this.water.dispose();
    this.sky.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
