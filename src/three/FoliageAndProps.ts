import * as THREE from 'three';
import {
  createPbrTextureSet,
  createSoftGlowTexture,
  type PbrTextureSet,
} from './ProceduralTextures';
import { waterfallStepY } from './TerrainBuilder';

export type FoliageTheme = 'canyon' | 'tropical-river';

export interface FoliageFieldOptions {
  theme: FoliageTheme;
  length: number;
  corridorHalfWidth: number;
  curveFn?: (z: number) => number;
  /** Optional terrain height query so trees, boulders & grass sit grounded on slopes */
  getHeightAt?: (x: number, z: number) => number;
  isMobile?: boolean;
}

interface PropSlot {
  side: -1 | 1;
  offsetX: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  phase: number;
}

interface BirdAgent {
  angle: number;
  radius: number;
  centerX: number;
  centerZ: number;
  altitude: number;
  speed: number;
  flapSpeed: number;
  phase: number;
  scale: number;
}

interface MoteAgent {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  phase: number;
  scale: number;
}

/**
 * Builds a low, multi-blade organic grass/fern fan cluster (5 splayed curved blades)
 * so grass reads as lush foliage rather than single primitive cones.
 */
function createGrassClusterGeometry(): THREE.BufferGeometry {
  const bladeCount = 5;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.25;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const perpX = -sinA;
    const perpZ = cosA;

    const halfW = 0.085 + (b % 2) * 0.02;
    const height = 0.42 + (b % 3) * 0.14;
    const lean = 0.26 + (b % 2) * 0.14;
    const baseOff = 0.06;

    const baseIdx = b * 5;
    // Bottom-left, bottom-right, mid-left, mid-right, tip
    const pts: [number, number, number][] = [
      [cosA * baseOff - perpX * halfW, 0, sinA * baseOff - perpZ * halfW],
      [cosA * baseOff + perpX * halfW, 0, sinA * baseOff + perpZ * halfW],
      [
        cosA * (baseOff + lean * 0.45) - perpX * halfW * 0.6,
        height * 0.55,
        sinA * (baseOff + lean * 0.45) - perpZ * halfW * 0.6,
      ],
      [
        cosA * (baseOff + lean * 0.45) + perpX * halfW * 0.6,
        height * 0.55,
        sinA * (baseOff + lean * 0.45) + perpZ * halfW * 0.6,
      ],
      [cosA * (baseOff + lean), height, sinA * (baseOff + lean)],
    ];

    for (const [px, py, pz] of pts) {
      positions.push(px, py, pz);
      normals.push(cosA * 0.35, 0.9, sinA * 0.35);
    }

    indices.push(
      baseIdx + 0,
      baseIdx + 1,
      baseIdx + 2,
      baseIdx + 1,
      baseIdx + 3,
      baseIdx + 2,
      baseIdx + 2,
      baseIdx + 3,
      baseIdx + 4
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a craggy, faceted sandstone rock arch geometry (not a smooth torus tube).
 */
function createCraggyArchGeometry(): THREE.BufferGeometry {
  const geo = new THREE.TorusGeometry(11.2, 1.55, 7, 16, Math.PI);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const crag =
      Math.sin(x * 1.15 + y * 0.85) * 0.28 +
      Math.cos(z * 1.4 - x * 0.7) * 0.22;
    const bulge = 1.0 + crag * 0.18;
    pos.setXYZ(i, x * bulge, y + crag * 0.32, z * (1.0 + crag * 0.25));
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Pooled, zero-allocation instanced foliage, props, soaring canyon birds
 * (aurelia-isle-of-light wildlife technique), and additive sunlit dust/pollen motes.
 */
export class FoliageField {
  public readonly group = new THREE.Group();

  private readonly theme: FoliageTheme;
  private readonly spanLength: number;
  private readonly corridorHalfWidth: number;
  private readonly curveFn?: (z: number) => number;
  private readonly getHeightAt?: (x: number, z: number) => number;

  // Instanced multi-tier trees (trunk + 3 foliage canopy tiers)
  private trunkInstanced!: THREE.InstancedMesh;
  private canopy1Instanced!: THREE.InstancedMesh;
  private canopy2Instanced!: THREE.InstancedMesh;
  private canopy3Instanced!: THREE.InstancedMesh;
  private treeSlots: PropSlot[] = [];

  // Instanced boulders
  private boulderInstanced!: THREE.InstancedMesh;
  private boulderSlots: PropSlot[] = [];

  // Instanced wind-swaying multi-blade grass / fern tufts
  private grassInstanced!: THREE.InstancedMesh;
  private grassSlots: PropSlot[] = [];

  // Hero rocky canyon stone arches (canyon theme)
  private archInstanced: THREE.InstancedMesh | null = null;
  private archTextures: PbrTextureSet | null = null;
  private boulderTextures: PbrTextureSet | null = null;
  private archSlots: PropSlot[] = [];

  // Single-draw-call soaring canyon birds (left & right flapping wings)
  private birdLeftWingInstanced!: THREE.InstancedMesh;
  private birdRightWingInstanced!: THREE.InstancedMesh;
  private birds: BirdAgent[] = [];

  // Additive sunlit motes / pollen
  private motesPoints!: THREE.Points;
  private motePositions!: Float32Array;
  private motes: MoteAgent[] = [];
  private moteTexture!: THREE.CanvasTexture;

  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private elapsed = 0;

  private waterfallZ: number | null = null;
  private waterfallDropHeight = 18;

  constructor(options: FoliageFieldOptions) {
    this.theme = options.theme;
    this.spanLength = Math.max(140, options.length);
    this.corridorHalfWidth = Math.max(3, options.corridorHalfWidth);
    this.curveFn = options.curveFn;
    this.getHeightAt = options.getHeightAt;

    const isMobile =
      options.isMobile ??
      (typeof window !== 'undefined' &&
        (window.innerWidth < 900 || /iPad|iPhone|Android/i.test(navigator.userAgent)));

    const treeCount = isMobile ? 60 : 90;
    const boulderCount = isMobile ? 44 : 68;
    const grassCount = isMobile ? 90 : 140;
    const birdCount = isMobile ? 10 : 14;
    const moteCount = isMobile ? 42 : 70;

    this.buildTrees(treeCount);
    this.buildBoulders(boulderCount);
    this.buildGrassTufts(grassCount);
    if (this.theme === 'canyon') {
      this.buildCanyonArches(isMobile ? 4 : 5);
    }
    this.buildSoaringBirds(birdCount);
    this.buildSunMotes(moteCount);

    // Initial placement
    this.update(0.016, 0);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private getCurveX(z: number): number {
    return this.curveFn ? this.curveFn(z) : 0;
  }

  private sampleGroundY(x: number, z: number, fallbackY: number): number {
    if (this.getHeightAt) {
      return this.getHeightAt(x, z);
    }
    return fallbackY + waterfallStepY(z, this.waterfallZ, this.waterfallDropHeight);
  }

  public setWaterfallStep(wfZ: number | null, dropHeight = 18): void {
    const changed = this.waterfallZ !== wfZ || this.waterfallDropHeight !== dropHeight;
    this.waterfallZ = wfZ;
    this.waterfallDropHeight = dropHeight;
    if (changed) {
      this.updateGroundedProps(0);
    }
  }

  private buildTrees(count: number): void {
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.36, 3.4, 7));
    const trunkMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: this.theme === 'canyon' ? '#5c3b24' : '#4a3220',
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.25,
      })
    );

    // Differentiate silhouettes: Canyon = crisp alpine pines; Tropical River = lush broadleaf/cedar crowns
    const canopyGeo =
      this.theme === 'canyon'
        ? this.trackGeo(new THREE.ConeGeometry(1.9, 3.4, 7))
        : this.trackGeo(new THREE.DodecahedronGeometry(1.85, 1));

    const canopyMat1 = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: this.theme === 'canyon' ? '#2c6630' : '#14532d',
        roughness: 0.88,
        metalness: 0.0,
        envMapIntensity: 0.28,
      })
    );
    const canopyMat2 = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: this.theme === 'canyon' ? '#3d7837' : '#166534',
        roughness: 0.86,
        metalness: 0.0,
        envMapIntensity: 0.28,
      })
    );
    const canopyMat3 = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: this.theme === 'canyon' ? '#528c3e' : '#1f8a4c',
        roughness: 0.84,
        metalness: 0.0,
        envMapIntensity: 0.3,
      })
    );

    this.trunkInstanced = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    this.canopy1Instanced = new THREE.InstancedMesh(canopyGeo, canopyMat1, count);
    this.canopy2Instanced = new THREE.InstancedMesh(canopyGeo, canopyMat2, count);
    this.canopy3Instanced = new THREE.InstancedMesh(canopyGeo, canopyMat3, count);
    this.trunkInstanced.frustumCulled = false;
    this.canopy1Instanced.frustumCulled = false;
    this.canopy2Instanced.frustumCulled = false;
    this.canopy3Instanced.frustumCulled = false;

    const palette =
      this.theme === 'canyon'
        ? ['#2b612e', '#387034', '#478039', '#396832']
        : ['#14532d', '#166534', '#15803d', '#0f766e', '#1e7e45'];

    for (let i = 0; i < count; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const tier = i % 4;
      const z = 18 - (i / count) * this.spanLength;
      const offsetX =
        this.corridorHalfWidth + 3.2 + tier * 3.8 + ((i * 19) % 11) * 0.42;
      const scale = 0.8 + ((i * 7) % 5) * 0.19;
      const fallbackY =
        this.theme === 'canyon'
          ? -3.5 + tier * 2.4
          : 0.8 + tier * 2.1;

      this.treeSlots.push({
        side,
        offsetX,
        y: fallbackY,
        z,
        scaleX: scale,
        scaleY: scale * (0.94 + (i % 3) * 0.14),
        scaleZ: scale,
        rotY: (i * 1.37) % (Math.PI * 2),
        phase: i * 0.61,
      });

      this.canopy1Instanced.setColorAt(i, this.tmpColor.set(palette[i % palette.length]));
      this.canopy2Instanced.setColorAt(i, this.tmpColor.set(palette[(i + 1) % palette.length]));
      this.canopy3Instanced.setColorAt(i, this.tmpColor.set(palette[(i + 2) % palette.length]));
    }
    if (this.canopy1Instanced.instanceColor) this.canopy1Instanced.instanceColor.needsUpdate = true;
    if (this.canopy2Instanced.instanceColor) this.canopy2Instanced.instanceColor.needsUpdate = true;
    if (this.canopy3Instanced.instanceColor) this.canopy3Instanced.instanceColor.needsUpdate = true;

    this.group.add(
      this.trunkInstanced,
      this.canopy1Instanced,
      this.canopy2Instanced,
      this.canopy3Instanced
    );
  }

  private buildBoulders(count: number): void {
    const geo = this.trackGeo(new THREE.DodecahedronGeometry(1.15, 1));
    this.boulderTextures = createPbrTextureSet(
      this.theme === 'canyon' ? 'canyon-rock' : 'alpine-rock',
      2,
      2
    );
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: this.theme === 'canyon' ? '#b36744' : '#647482',
        map: this.boulderTextures.map,
        bumpMap: this.boulderTextures.bumpMap,
        bumpScale: 0.34,
        roughnessMap: this.boulderTextures.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.2,
      })
    );
    this.boulderInstanced = new THREE.InstancedMesh(geo, mat, count);
    this.boulderInstanced.frustumCulled = false;

    const palette =
      this.theme === 'canyon'
        ? ['#a35e3e', '#874b31', '#b37149', '#755643']
        : ['#495661', '#596670', '#3f4a54', '#465e52'];

    for (let i = 0; i < count; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 18 - (i / count) * this.spanLength;
      const offsetX =
        this.corridorHalfWidth + 1.85 + (i % 4) * 2.1 + ((i * 7) % 5) * 0.38;
      const fallbackY =
        this.theme === 'canyon'
          ? -4.6 + (i % 4) * 1.1
          : 0.25 + (i % 3) * 0.45;

      this.boulderSlots.push({
        side,
        offsetX,
        y: fallbackY,
        z,
        scaleX: 0.9 + (i % 4) * 0.4,
        scaleY: 0.65 + (i % 3) * 0.32,
        scaleZ: 0.95 + ((i + 1) % 4) * 0.36,
        rotY: (i * 0.83) % (Math.PI * 2),
        phase: i * 0.4,
      });

      this.boulderInstanced.setColorAt(i, this.tmpColor.set(palette[i % palette.length]));
    }
    if (this.boulderInstanced.instanceColor) {
      this.boulderInstanced.instanceColor.needsUpdate = true;
    }
    this.group.add(this.boulderInstanced);
  }

  private buildGrassTufts(count: number): void {
    const geo = this.trackGeo(createGrassClusterGeometry());
    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: this.theme === 'canyon' ? '#6d853a' : '#25733b',
        roughness: 0.88,
        metalness: 0.0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.25,
      })
    );
    this.grassInstanced = new THREE.InstancedMesh(geo, mat, count);
    this.grassInstanced.frustumCulled = false;

    const palette =
      this.theme === 'canyon'
        ? ['#637d34', '#758c3c', '#546b2b', '#877f3c']
        : ['#1e6632', '#26783c', '#18572c', '#2e8240'];

    for (let i = 0; i < count; i++) {
      const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
      const z = 16 - (i / count) * this.spanLength;
      // Strictly on bank terrain, well outside the water/rail corridor!
      const offsetX =
        this.corridorHalfWidth + 2.2 + ((i * 13) % 10) * 1.15;
      const fallbackY =
        this.theme === 'canyon'
          ? -4.2 + ((i * 5) % 4) * 0.9
          : 0.5 + ((i * 7) % 4) * 0.65;

      this.grassSlots.push({
        side,
        offsetX,
        y: fallbackY,
        z,
        scaleX: 0.9 + (i % 3) * 0.32,
        scaleY: 0.85 + (i % 4) * 0.25,
        scaleZ: 0.9 + (i % 3) * 0.32,
        rotY: (i * 1.11) % (Math.PI * 2),
        phase: i * 0.73,
      });

      this.grassInstanced.setColorAt(i, this.tmpColor.set(palette[i % palette.length]));
    }
    if (this.grassInstanced.instanceColor) {
      this.grassInstanced.instanceColor.needsUpdate = true;
    }
    this.group.add(this.grassInstanced);
  }

  private buildCanyonArches(count: number): void {
    const archGeo = this.trackGeo(createCraggyArchGeometry());
    this.archTextures = createPbrTextureSet('canyon-rock', 4, 2);
    const archMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: '#b05a38',
        map: this.archTextures.map,
        bumpMap: this.archTextures.bumpMap,
        bumpScale: 0.38,
        roughnessMap: this.archTextures.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        envMapIntensity: 0.18,
      })
    );
    this.archInstanced = new THREE.InstancedMesh(archGeo, archMat, count);

    for (let i = 0; i < count; i++) {
      const z = -24 - (i / count) * this.spanLength;
      this.archSlots.push({
        side: 1,
        offsetX: (i % 2 === 0 ? -1 : 1) * 1.2,
        y: -2.0,
        z,
        scaleX: 1.05 + (i % 2) * 0.16,
        scaleY: 0.92 + (i % 3) * 0.12,
        scaleZ: 1.18,
        rotY: (i % 2 === 0 ? 1 : -1) * 0.12,
        phase: i,
      });
    }
    this.group.add(this.archInstanced);
  }

  private buildSoaringBirds(count: number): void {
    const leftWingGeo = this.trackGeo(new THREE.BoxGeometry(0.68, 0.04, 0.24));
    leftWingGeo.translate(-0.34, 0, 0);
    const rightWingGeo = this.trackGeo(new THREE.BoxGeometry(0.68, 0.04, 0.24));
    rightWingGeo.translate(0.34, 0, 0);

    const wingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: this.theme === 'canyon' ? '#291c15' : '#0f172a',
      })
    );

    this.birdLeftWingInstanced = new THREE.InstancedMesh(leftWingGeo, wingMat, count);
    this.birdRightWingInstanced = new THREE.InstancedMesh(rightWingGeo, wingMat, count);

    for (let i = 0; i < count; i++) {
      this.birds.push({
        angle: (i / count) * Math.PI * 2,
        radius: 14 + (i % 5) * 6.5,
        centerX: (i % 2 === 0 ? -1 : 1) * (6 + (i % 4) * 5),
        centerZ: -38 - (i % 5) * 24,
        altitude: 15 + (i % 5) * 3.8,
        speed: 0.28 + (i % 4) * 0.08,
        flapSpeed: 5.5 + (i % 3) * 1.4,
        phase: i * 1.27,
        scale: 0.85 + (i % 3) * 0.28,
      });
    }

    this.group.add(this.birdLeftWingInstanced, this.birdRightWingInstanced);
  }

  private buildSunMotes(count: number): void {
    this.moteTexture = createSoftGlowTexture(64);
    this.motePositions = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const m: MoteAgent = {
        x: (Math.random() - 0.5) * 26,
        y: 0.8 + Math.random() * 9.5,
        z: 6 - Math.random() * 85,
        vx: (Math.random() - 0.5) * 0.6,
        vy: 0.15 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
        scale: 0.5 + Math.random() * 0.7,
      };
      this.motes.push(m);
      this.motePositions[i * 3] = m.x;
      this.motePositions[i * 3 + 1] = m.y;
      this.motePositions[i * 3 + 2] = m.z;
    }

    const geo = this.trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(this.motePositions, 3));

    const mat = this.trackMat(
      new THREE.PointsMaterial({
        size: 0.52,
        map: this.moteTexture,
        color: this.theme === 'canyon' ? '#fef08a' : '#bae6fd',
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    this.motesPoints = new THREE.Points(geo, mat);
    this.group.add(this.motesPoints);
  }

  private updateGroundedProps(dz: number): void {
    const isTropical = this.theme === 'tropical-river';

    // 1. Update multi-tier trees grounded on terrain (sunk -0.65 so zero trunks float on slopes!)
    for (let i = 0; i < this.treeSlots.length; i++) {
      const s = this.treeSlots[i];
      if (dz !== 0) {
        s.z += dz;
        if (s.z > 20) s.z -= this.spanLength;
      }
      const baseX = this.getCurveX(s.z) + s.side * s.offsetX;
      const groundY = this.sampleGroundY(baseX, s.z, s.y) - 0.65;
      const sway = Math.sin(this.elapsed * 1.9 + s.phase) * 0.032;

      // Trunk
      this.dummy.position.set(baseX, groundY + 1.65 * s.scaleY, s.z);
      this.dummy.rotation.set(0, s.rotY, sway * 0.4);
      this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      this.dummy.updateMatrix();
      this.trunkInstanced.setMatrixAt(i, this.dummy.matrix);

      if (isTropical) {
        // Lush layered broadleaf / cedar canopy crowns
        this.dummy.position.set(baseX, groundY + 3.8 * s.scaleY, s.z);
        this.dummy.rotation.set(sway * 0.5, s.rotY, sway);
        this.dummy.scale.set(s.scaleX * 1.32, s.scaleY * 0.72, s.scaleZ * 1.26);
        this.dummy.updateMatrix();
        this.canopy1Instanced.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(
          baseX + Math.cos(s.rotY) * 0.55 * s.scaleX,
          groundY + 4.9 * s.scaleY,
          s.z + Math.sin(s.rotY) * 0.55 * s.scaleZ
        );
        this.dummy.rotation.set(sway * 0.7, s.rotY + 0.8, sway * 1.2);
        this.dummy.scale.set(s.scaleX * 1.05, s.scaleY * 0.68, s.scaleZ * 1.02);
        this.dummy.updateMatrix();
        this.canopy2Instanced.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(
          baseX - Math.cos(s.rotY) * 0.35 * s.scaleX,
          groundY + 5.75 * s.scaleY,
          s.z - Math.sin(s.rotY) * 0.35 * s.scaleZ
        );
        this.dummy.rotation.set(sway, s.rotY + 1.6, sway * 1.4);
        this.dummy.scale.set(s.scaleX * 0.74, s.scaleY * 0.58, s.scaleZ * 0.74);
        this.dummy.updateMatrix();
        this.canopy3Instanced.setMatrixAt(i, this.dummy.matrix);
      } else {
        // Crisp 3-tier alpine canyon pines
        this.dummy.position.set(baseX, groundY + 3.55 * s.scaleY, s.z);
        this.dummy.rotation.set(sway * 0.5, s.rotY, sway);
        this.dummy.scale.set(s.scaleX * 1.12, s.scaleY * 0.92, s.scaleZ * 1.12);
        this.dummy.updateMatrix();
        this.canopy1Instanced.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(baseX, groundY + 5.15 * s.scaleY, s.z);
        this.dummy.rotation.set(sway * 0.8, s.rotY + 0.5, sway * 1.25);
        this.dummy.scale.set(s.scaleX * 0.84, s.scaleY * 0.82, s.scaleZ * 0.84);
        this.dummy.updateMatrix();
        this.canopy2Instanced.setMatrixAt(i, this.dummy.matrix);

        this.dummy.position.set(baseX, groundY + 6.55 * s.scaleY, s.z);
        this.dummy.rotation.set(sway, s.rotY + 1.0, sway * 1.5);
        this.dummy.scale.set(s.scaleX * 0.55, s.scaleY * 0.68, s.scaleZ * 0.55);
        this.dummy.updateMatrix();
        this.canopy3Instanced.setMatrixAt(i, this.dummy.matrix);
      }
    }
    this.trunkInstanced.instanceMatrix.needsUpdate = true;
    this.canopy1Instanced.instanceMatrix.needsUpdate = true;
    this.canopy2Instanced.instanceMatrix.needsUpdate = true;
    this.canopy3Instanced.instanceMatrix.needsUpdate = true;

    // 2. Update boulders (sunk deeper into terrain slope so zero float!)
    for (let i = 0; i < this.boulderSlots.length; i++) {
      const s = this.boulderSlots[i];
      if (dz !== 0) {
        s.z += dz;
        if (s.z > 18) s.z -= this.spanLength;
      }
      const bx = this.getCurveX(s.z) + s.side * s.offsetX;
      const groundY = this.sampleGroundY(bx, s.z, s.y);
      this.dummy.position.set(bx, groundY - 0.5 * s.scaleY, s.z);
      this.dummy.rotation.set(0.15, s.rotY, 0.1);
      this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      this.dummy.updateMatrix();
      this.boulderInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.boulderInstanced.instanceMatrix.needsUpdate = true;

    // 3. Update wind-swaying multi-blade grass tufts (strictly grounded on dry bank terrain!)
    for (let i = 0; i < this.grassSlots.length; i++) {
      const s = this.grassSlots[i];
      if (dz !== 0) {
        s.z += dz;
        if (s.z > 16) s.z -= this.spanLength;
      }
      const gx = this.getCurveX(s.z) + s.side * s.offsetX;
      const groundY = this.sampleGroundY(gx, s.z, s.y);
      const stepY = waterfallStepY(s.z, this.waterfallZ, this.waterfallDropHeight);

      // Hide any tuft that would fall below waterline on upper or lower stepped tier
      if (isTropical && groundY < stepY + 0.35) {
        this.dummy.position.set(gx, -50, s.z);
        this.dummy.scale.setScalar(0.001);
      } else {
        const sway = Math.sin(this.elapsed * 3.1 + s.phase) * 0.12;
        this.dummy.position.set(gx, groundY - 0.08, s.z);
        this.dummy.rotation.set(sway * 0.5, s.rotY, sway);
        this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
      }
      this.dummy.updateMatrix();
      this.grassInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.grassInstanced.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, dz: number): void {
    this.elapsed += dt;
    this.updateGroundedProps(dz);

    // 4. Update hero rocky canyon stone arches
    if (this.archInstanced) {
      for (let i = 0; i < this.archSlots.length; i++) {
        const s = this.archSlots[i];
        s.z += dz;
        if (s.z > 20) s.z -= this.spanLength;
        this.dummy.position.set(this.getCurveX(s.z) + s.offsetX, s.y, s.z);
        this.dummy.rotation.set(0, s.rotY, 0);
        this.dummy.scale.set(s.scaleX, s.scaleY, s.scaleZ);
        this.dummy.updateMatrix();
        this.archInstanced.setMatrixAt(i, this.dummy.matrix);
      }
      this.archInstanced.instanceMatrix.needsUpdate = true;
    }

    // 5. Update soaring canyon birds
    for (let i = 0; i < this.birds.length; i++) {
      const b = this.birds[i];
      b.angle += b.speed * dt;
      const bx = b.centerX + Math.cos(b.angle) * b.radius;
      const bz = b.centerZ + Math.sin(b.angle) * (b.radius * 0.7);
      const by = b.altitude + Math.sin(this.elapsed * 1.2 + b.phase) * 1.1;
      const heading = -b.angle;
      const flap = Math.sin(this.elapsed * b.flapSpeed + b.phase) * 0.45;

      this.dummy.position.set(bx, by, bz);
      this.dummy.rotation.set(0, heading, flap);
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.birdLeftWingInstanced.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(bx, by, bz);
      this.dummy.rotation.set(0, heading, -flap);
      this.dummy.scale.setScalar(b.scale);
      this.dummy.updateMatrix();
      this.birdRightWingInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.birdLeftWingInstanced.instanceMatrix.needsUpdate = true;
    this.birdRightWingInstanced.instanceMatrix.needsUpdate = true;

    // 6. Update additive sunlit dust / pollen motes
    const posAttr = this.motesPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.z += dz * 0.65;
      m.x += Math.sin(this.elapsed * 1.2 + m.phase) * 0.35 * dt + m.vx * dt;
      m.y += Math.cos(this.elapsed * 1.5 + m.phase) * 0.25 * dt;
      if (m.z > 8) {
        m.z -= 88;
        m.x = (Math.random() - 0.5) * 26;
      }
      this.motePositions[i * 3] = m.x;
      this.motePositions[i * 3 + 1] = m.y;
      this.motePositions[i * 3 + 2] = m.z;
    }
    posAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.trunkInstanced.dispose();
    this.canopy1Instanced.dispose();
    this.canopy2Instanced.dispose();
    this.canopy3Instanced.dispose();
    this.boulderInstanced.dispose();
    this.grassInstanced.dispose();
    this.archInstanced?.dispose();
    this.archTextures?.dispose();
    this.boulderTextures?.dispose();
    this.birdLeftWingInstanced.dispose();
    this.birdRightWingInstanced.dispose();
    this.moteTexture.dispose();

    for (const geo of this.sharedGeos) geo.dispose();
    for (const mat of this.sharedMats) mat.dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
  }
}
