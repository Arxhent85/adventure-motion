import * as THREE from 'three';
import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { createPbrTextureSet, type PbrTextureSet } from './ProceduralTextures';

export type TerrainBiome = 'canyon-mesa' | 'tropical-gorge';

export interface CanyonTerrainOptions {
  biome: TerrainBiome;
  length: number;
  width: number;
  corridorHalfWidth: number;
  curveFn?: (z: number) => number;
  seed?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Shared 2-tier waterfall vertical step function (CPU & GPU exact match).
 * - worldZ >= wfZ           ->  0            (upper canyon & upper river)
 * - wfZ > worldZ > wfZ - 7  -> -dropHeight * smoothstep((wfZ - worldZ) / 7.0)
 * - worldZ <= wfZ - 7       -> -dropHeight  (lower canyon & lower riverbed)
 */
export function waterfallStepY(worldZ: number, wfZ: number | null, dropHeight = 18): number {
  if (wfZ === null) return 0;
  const t = Math.max(0, Math.min(1, (wfZ - worldZ) / 7.0));
  return -dropHeight * (t * t * (3 - 2 * t));
}

/**
 * Continuous, seamlessly scrolling sculpted canyon & gorge terrain.
 * Uses domain-warped periodic simplex-noise heightmaps, organic craggy cliff walls,
 * matte mineral PBR rock detail, and slope+altitude vertex-color biome blending.
 */
export class CanyonTerrain {
  public readonly group = new THREE.Group();

  private readonly biome: TerrainBiome;
  private readonly chunkLength: number;
  private readonly width: number;
  private readonly corridorHalfWidth: number;
  private readonly curveFn?: (z: number) => number;
  private readonly noise2D: NoiseFunction2D;

  private readonly chunks: THREE.Mesh[] = [];
  private readonly chunkGeo: THREE.BufferGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly textures: PbrTextureSet;

  private readonly startZ = 24;
  private scrollAccum = 0;

  private waterfallZ: number | null = null;
  private waterfallDropHeight = 18;
  private readonly waterfallUniforms = {
    uHasWaterfall: { value: 0 },
    uWaterfallZ: { value: -9999 },
    uDropHeight: { value: 18 },
  };

  constructor(options: CanyonTerrainOptions) {
    this.biome = options.biome;
    this.chunkLength = Math.max(60, options.length);
    this.width = Math.max(40, options.width);
    this.corridorHalfWidth = Math.max(2.5, options.corridorHalfWidth);
    this.curveFn = options.curveFn;
    this.noise2D = createNoise2D(
      mulberry32(options.seed ?? (this.biome === 'canyon-mesa' ? 1337 : 4242))
    );

    // Procedural PBR rock texture set — kept matte mineral (no glossy plastic sheen)
    this.textures = createPbrTextureSet(
      this.biome === 'canyon-mesa' ? 'canyon-rock' : 'alpine-rock',
      10,
      14
    );

    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.textures.map,
      bumpMap: this.textures.bumpMap,
      bumpScale: this.biome === 'canyon-mesa' ? 0.18 : 0.14,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.22,
    });

    this.material.customProgramCacheKey = () => 'canyon-terrain-waterfall-step-v1';
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uHasWaterfall = this.waterfallUniforms.uHasWaterfall;
      shader.uniforms.uWaterfallZ = this.waterfallUniforms.uWaterfallZ;
      shader.uniforms.uDropHeight = this.waterfallUniforms.uDropHeight;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
uniform float uHasWaterfall;
uniform float uWaterfallZ;
uniform float uDropHeight;`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  float worldZ = (modelMatrix * vec4(transformed, 1.0)).z;
  float wfT = clamp((uWaterfallZ - worldZ) / 7.0, 0.0, 1.0);
  float wfDrop = uHasWaterfall * uDropHeight * (wfT * wfT * (3.0 - 2.0 * wfT));
  transformed.y -= wfDrop;
}`
      );
    };

    this.chunkGeo = this.buildChunkGeometry();

    // 2 seamlessly tiled chunks covering [startZ .. startZ - chunkLength * 2]
    for (let i = 0; i < 2; i++) {
      const mesh = new THREE.Mesh(this.chunkGeo, this.material);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.position.set(0, 0, this.startZ - i * this.chunkLength - this.chunkLength * 0.5);
      this.group.add(mesh);
      this.chunks.push(mesh);
    }
  }

  /**
   * Periodic fBM noise along localZ in [0, chunkLength) so chunk seams are mathematically C-infinity smooth.
   */
  private samplePeriodicNoise(x: number, localZ: number, freqX: number, freqZ: number): number {
    const theta = (localZ / this.chunkLength) * Math.PI * 2;
    const radius = (this.chunkLength * freqZ) / (Math.PI * 2);
    const nz1 = Math.cos(theta) * radius;
    const nz2 = Math.sin(theta) * radius;
    const n1 = this.noise2D(x * freqX, nz1);
    const n2 = this.noise2D(x * freqX + 37.3, nz2);
    return (n1 + n2) * 0.5;
  }

  private computeLocalHeight(x: number, localZ: number): number {
    const centerX = this.curveFn ? this.curveFn(localZ) : 0;
    const absDx = Math.abs(x - centerX);
    const bankDist = Math.max(0, absDx - this.corridorHalfWidth);

    // Domain-warp x slightly so ridges are craggy & organic rather than uniform horizontal stripes
    const warp = this.samplePeriodicNoise(x + 5.2, localZ, 0.028, 0.022) * 4.5;
    const wx = x + warp;

    const nLarge = this.samplePeriodicNoise(wx, localZ, 0.026, 0.02);
    const nMed = this.samplePeriodicNoise(wx + 19.1, localZ, 0.072, 0.058);
    const nDetail = this.samplePeriodicNoise(x - 11.7, localZ, 0.19, 0.15);
    // Ridged noise for natural rocky crags
    const ridge = (1.0 - Math.abs(this.samplePeriodicNoise(wx - 7.4, localZ, 0.048, 0.038))) * 2.0 - 1.0;

    if (this.biome === 'canyon-mesa') {
      const floorY = -7.2 + nMed * 0.4;
      if (bankDist <= 0.01) {
        return floorY;
      }

      const riseT = smoothstep(0, 20, bankDist);
      const farRise = smoothstep(14, 48, bankDist);
      const rawHeight =
        riseT * 13.5 +
        farRise * 17.5 +
        nLarge * 6.2 * riseT +
        ridge * 3.2 * riseT +
        nMed * 2.0 * riseT +
        nDetail * 0.55;

      // Subtle natural mesa ledge terracing (kept gentle so it never looks corrugated)
      const stepSize = 6.2;
      const stepped =
        Math.floor(rawHeight / stepSize) * stepSize +
        smoothstep(0.12, 0.88, (rawHeight % stepSize) / stepSize) * stepSize;
      const terraced = THREE.MathUtils.lerp(rawHeight, stepped, 0.24 * riseT);

      return floorY + terraced;
    }

    // 'tropical-gorge': Lush sculpted alpine-tropical riverbanks & craggy mossy cliffs
    const riverBedY = -1.85 + nDetail * 0.18;
    if (bankDist <= 0.01) {
      return riverBedY;
    }

    const shoreT = smoothstep(0, 6.2, bankDist);
    const cliffT = smoothstep(4.5, 25.0, bankDist);
    const peakT = smoothstep(18.0, 46.0, bankDist);

    const h =
      riverBedY +
      shoreT * 2.6 +
      cliffT * 12.8 +
      peakT * 13.5 +
      nLarge * 5.6 * cliffT +
      ridge * 2.8 * cliffT +
      nMed * 1.9 * shoreT +
      nDetail * 0.45;

    return h;
  }

  private buildChunkGeometry(): THREE.BufferGeometry {
    const segX = 76;
    const segZ = 56;
    const geo = new THREE.PlaneGeometry(this.width, this.chunkLength, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const localZ = z + this.chunkLength * 0.5;
      const y = this.computeLocalHeight(x, localZ);
      pos.setY(i, y);
    }

    geo.computeVertexNormals();

    const norm = geo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(count * 3);
    const c = new THREE.Color();

    if (this.biome === 'canyon-mesa') {
      const wetRock = new THREE.Color('#3b2f28');
      const canyonFloor = new THREE.Color('#806844');
      const sageGrass = new THREE.Color('#5a6e38');
      const sandstoneA = new THREE.Color('#b85b37');
      const sandstoneB = new THREE.Color('#8f3e24');
      const ochreBand = new THREE.Color('#cc7f47');
      const mesaTop = new THREE.Color('#c9915b');

      for (let i = 0; i < count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const ny = norm.getY(i);
        const patch = this.samplePeriodicNoise(x, z + this.chunkLength * 0.5, 0.055, 0.055);
        const strata = Math.sin(y * 0.65 + patch * 3.2) * 0.5 + 0.5;

        if (y < -5.2) {
          c.copy(wetRock);
        } else {
          c.copy(sandstoneA).lerp(sandstoneB, strata * 0.72);
          if (patch > 0.25) {
            c.lerp(ochreBand, (patch - 0.25) * 0.65);
          }

          const flatness = smoothstep(0.6, 0.88, ny);
          if (y < 2.2) {
            c.lerp(canyonFloor, flatness * 0.6);
            c.lerp(sageGrass, flatness * smoothstep(-4.8, -0.8, y) * 0.45);
          } else if (y > 8.5) {
            c.lerp(mesaTop, flatness * 0.68);
          } else {
            c.lerp(ochreBand, flatness * 0.35);
          }
        }

        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
    } else {
      // 'tropical-gorge': Rich mossy emerald, warm earthy rock, and deep slate (zero white/plastic stripes!)
      const wetSlate = new THREE.Color('#233036');
      const deepMoss = new THREE.Color('#21592c');
      const lushGreen = new THREE.Color('#327839');
      const slateRock = new THREE.Color('#424e56');
      const earthyRock = new THREE.Color('#5e5141');
      const ridgeMoss = new THREE.Color('#2c6b36');

      for (let i = 0; i < count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const ny = norm.getY(i);
        const patchA =
          this.samplePeriodicNoise(x, z + this.chunkLength * 0.5, 0.055, 0.055) * 0.5 + 0.5;
        const patchB =
          this.samplePeriodicNoise(x + 23.7, z + this.chunkLength * 0.5, 0.11, 0.11) * 0.5 + 0.5;

        if (y < 0.2) {
          c.copy(wetSlate).lerp(slateRock, smoothstep(-1.5, 0.2, y) * 0.4);
        } else {
          // Base rocky cliff: natural blend of slate and warm earthy brown rock
          c.copy(slateRock).lerp(earthyRock, patchA * 0.62);
          // Lush moss & grass on gentler slopes and shelves
          const flatness = smoothstep(0.46, 0.82, ny);
          const mossColor = y < 5.5 ? deepMoss : ridgeMoss;
          c.lerp(mossColor, flatness * 0.88);
          if (y > 0.8 && y < 11.0) {
            c.lerp(lushGreen, flatness * patchB * 0.52);
          }
        }

        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  public updateScroll(dz: number): void {
    this.scrollAccum += dz;
    const totalSpan = this.chunkLength * this.chunks.length;
    const wrapZ = this.startZ + this.chunkLength * 0.5;

    for (let i = 0; i < this.chunks.length; i++) {
      const mesh = this.chunks[i];
      mesh.position.z += dz;
      if (mesh.position.z > wrapZ) {
        mesh.position.z -= totalSpan;
      }
    }
  }

  public setWaterfallStep(wfZ: number | null, dropHeight = 18): void {
    this.waterfallZ = wfZ;
    this.waterfallDropHeight = dropHeight;
    this.waterfallUniforms.uHasWaterfall.value = wfZ === null ? 0 : 1;
    this.waterfallUniforms.uWaterfallZ.value = wfZ === null ? -9999 : wfZ;
    this.waterfallUniforms.uDropHeight.value = dropHeight;
  }

  public getHeightAt(x: number, z: number): number {
    const rawLocal = (this.startZ - z + this.scrollAccum) % this.chunkLength;
    const localZ = rawLocal < 0 ? rawLocal + this.chunkLength : rawLocal;
    return (
      this.computeLocalHeight(x, localZ) +
      waterfallStepY(z, this.waterfallZ, this.waterfallDropHeight)
    );
  }

  public dispose(): void {
    this.chunkGeo.dispose();
    this.material.dispose();
    this.textures.dispose();
  }
}
