import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose(): void;
}

export type SurfaceTextureKind =
  | 'canyon-rock'
  | 'alpine-rock'
  | 'wood-plank'
  | 'rail-metal'
  | 'raft-rubber'
  | 'fabric';

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >> 13)) * 1274126177;
  n = n ^ (n >> 16);
  return (n >>> 0) / 4294967295;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2Periodic(ix, iy, period, seed);
  const b = hash2Periodic(ix + 1, iy, period, seed);
  const c = hash2Periodic(ix, iy + 1, period, seed);
  const d = hash2Periodic(ix + 1, iy + 1, period, seed);

  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

function periodicFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(u, v, period, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function periodicCellular(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let minDist = 1.5;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const rx = hash2Periodic(cx, cy, period, seed);
      const ry = hash2Periodic(cx, cy, period, seed + 79);
      const dx = ox + rx - (x - ix);
      const dy = oy + ry - (y - iy);
      const dist = Math.hypot(dx, dy);
      if (dist < minDist) minDist = dist;
    }
  }
  return Math.min(1, minDist);
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates seamless tileable PBR texture sets (Albedo + Bump + Roughness)
 * using deterministic toroidal noise for crisp AAA surface detail with zero external assets.
 */
export function createPbrTextureSet(
  kind: SurfaceTextureKind,
  repeatX = 1,
  repeatY = 1
): PbrTextureSet {
  const size = 256;
  const [albedoCanvas, albedoCtx] = makeCanvas(size);
  const [bumpCanvas, bumpCtx] = makeCanvas(size);
  const [roughCanvas, roughCtx] = makeCanvas(size);

  const albedoImg = albedoCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);

  const aData = albedoImg.data;
  const bData = bumpImg.data;
  const rData = roughImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      let r = 180;
      let g = 180;
      let b = 180;
      let height = 0.5;
      let rough = 0.7;

      if (kind === 'canyon-rock') {
        // High-contrast stratified warm red-ochre sandstone with crisp cracks & deep AO crevices
        const warp = periodicFbm(u, v, 4, 4, 11) * 0.17;
        const strata = Math.sin((v + warp) * Math.PI * 16) * 0.5 + 0.5;
        const strataSharp = Math.pow(strata, 1.35);
        const fine = periodicFbm(u, v, 16, 3, 29);
        const crack = Math.pow(periodicCellular(u, v, 6, 47), 0.65);
        const crevice = crack < 0.22 ? crack / 0.22 : 1.0;
        const edgeLip = crack >= 0.22 && crack < 0.29 ? 1.14 : 1.0;

        const baseR = lerp(138, 236, strataSharp * 0.68 + fine * 0.32);
        const baseG = lerp(62, 136, strataSharp * 0.62 + fine * 0.38);
        const baseB = lerp(38, 80, strataSharp * 0.52 + fine * 0.48);

        const shade = lerp(0.36, 1.08, crevice) * edgeLip;
        r = baseR * shade;
        g = baseG * shade;
        b = baseB * shade;

        height = (strataSharp * 0.48 + fine * 0.28 + crevice * 0.24) * crevice;
        rough = lerp(0.96, 0.64, strataSharp * 0.55 + fine * 0.3);
      } else if (kind === 'alpine-rock') {
        // Crisp layered wet granite & mossy slate with deep fracture shadows
        const n1 = periodicFbm(u, v, 6, 4, 61);
        const n2 = periodicFbm(u * 2.0, v * 0.5, 8, 3, 73);
        const cell = periodicCellular(u, v, 7, 89);
        const fracture = cell < 0.2 ? cell / 0.2 : 1.0;
        const edgeHi = cell >= 0.2 && cell < 0.27 ? 1.16 : 1.0;
        const moss = Math.max(0, (n1 - 0.56) * 2.5) * (1 - cell * 0.35);
        const wetStreak = Math.max(0, Math.sin((u * 6 + n1 * 1.5) * Math.PI * 2) - 0.52) * 2.2;

        const rockR = lerp(48, 138, n1 * 0.52 + cell * 0.48) * lerp(0.4, 1.04, fracture) * edgeHi;
        const rockG = lerp(56, 146, n1 * 0.52 + cell * 0.48) * lerp(0.4, 1.04, fracture) * edgeHi;
        const rockB = lerp(66, 154, n2 * 0.48 + cell * 0.52) * lerp(0.42, 1.04, fracture) * edgeHi;

        r = lerp(rockR, 48, moss * 0.78);
        g = lerp(rockG, 126, moss * 0.84);
        b = lerp(rockB, 46, moss * 0.7);

        height = (cell * 0.52 + n1 * 0.32 + n2 * 0.16) * fracture;
        rough = lerp(0.92, 0.26, Math.min(1, wetStreak * 0.8 + moss * 0.15));
      } else if (kind === 'wood-plank') {
        // High-contrast weathered timber planks with deep dark bevel seams & crisp grain
        const plankCount = 4;
        const plankV = (v * plankCount) % 1;
        const plankIdx = Math.floor(v * plankCount);
        const seamDist = Math.min(plankV, 1 - plankV);
        const seam = seamDist < 0.055 ? seamDist / 0.055 : 1.0;
        const bevelHi = seamDist >= 0.055 && seamDist < 0.085 ? 1.14 : 1.0;

        const grainWarp = periodicFbm(u, v, 4, 3, 101 + plankIdx * 7) * 0.2;
        const grain =
          Math.pow(Math.sin((v * 30 + grainWarp * 16 + plankIdx * 1.9) * Math.PI) * 0.5 + 0.5, 1.3);
        const fiber = periodicFbm(u * 0.5, v * 4.5, 12, 3, 131);
        const plankTone = 0.82 + (plankIdx % 3) * 0.11;

        const seamShade = lerp(0.24, 1.0, seam) * bevelHi;
        r = lerp(92, 192, grain * 0.58 + fiber * 0.42) * plankTone * seamShade;
        g = lerp(50, 124, grain * 0.58 + fiber * 0.42) * plankTone * seamShade;
        b = lerp(24, 68, grain * 0.52 + fiber * 0.48) * plankTone * seamShade;

        height = (0.3 + grain * 0.42 + fiber * 0.28) * seam;
        rough = lerp(0.94, 0.54, grain * 0.65 + seam * 0.35);
      } else if (kind === 'rail-metal') {
        // Crisp brushed steel with darker welded joint seams & raised specular rivets
        const brush = periodicFbm(u * 0.25, v * 4.0, 16, 3, 157);
        const sheen = periodicNoise(u, v, 8, 173);
        const seamBand = Math.abs(v - 0.5) < 0.03 ? 0.42 : 1.0;
        const seamEdge = Math.abs(v - 0.5) >= 0.03 && Math.abs(v - 0.5) < 0.05 ? 1.16 : 1.0;

        // Raised rivets with dark AO ring & bright metallic crown
        const rivetU = ((u * 8) % 1) - 0.5;
        const rivetV = (v - 0.5) * 8;
        const rivetDist = Math.hypot(rivetU, rivetV);
        const rivetCrown = rivetDist < 0.15 ? 1.0 - rivetDist / 0.15 : 0.0;
        const rivetAo = rivetDist >= 0.15 && rivetDist < 0.23 ? 0.58 : 1.0;

        const base = lerp(152, 232, brush * 0.68 + sheen * 0.32) * seamBand * seamEdge * rivetAo;
        r = base + rivetCrown * 42;
        g = base + 5 + rivetCrown * 42;
        b = base + 14 + rivetCrown * 46;

        height = 0.48 + (brush - 0.5) * 0.28 + rivetCrown * 0.52 - (1 - seamBand) * 0.44;
        rough = lerp(0.38, 0.12, brush * 0.72 + sheen * 0.28);
      } else if (kind === 'raft-rubber') {
        // Tactile woven hypalon grip diamond grid with crisp micro-shadow grooves
        const gridU = Math.sin(u * Math.PI * 36);
        const gridV = Math.sin(v * Math.PI * 36);
        const weave = Math.pow(gridU * gridV * 0.5 + 0.5, 1.35);
        const micro = periodicFbm(u, v, 12, 2, 199);

        const lum = lerp(164, 240, weave * 0.65 + micro * 0.35);
        r = lum;
        g = lum;
        b = lum;

        height = 0.28 + weave * 0.56 + micro * 0.16;
        rough = lerp(0.62, 0.28, weave * 0.7 + micro * 0.3);
      } else {
        // Crisp cross-hatch woven expedition fabric with subtle darker thread troughs
        const warpThread = Math.sin(u * Math.PI * 48) * 0.5 + 0.5;
        const weftThread = Math.sin(v * Math.PI * 48) * 0.5 + 0.5;
        const weave = Math.pow((warpThread + weftThread) * 0.5, 1.25);
        const slub = periodicFbm(u, v, 10, 3, 227);

        const lum = lerp(176, 246, weave * 0.58 + slub * 0.42);
        r = lum;
        g = lum;
        b = lum;

        height = 0.28 + weave * 0.5 + slub * 0.22;
        rough = lerp(0.94, 0.68, weave * 0.55 + slub * 0.45);
      }

      aData[idx] = clampByte(r);
      aData[idx + 1] = clampByte(g);
      aData[idx + 2] = clampByte(b);
      aData[idx + 3] = 255;

      const bVal = clampByte(height * 255);
      bData[idx] = bVal;
      bData[idx + 1] = bVal;
      bData[idx + 2] = bVal;
      bData[idx + 3] = 255;

      const rVal = clampByte(rough * 255);
      rData[idx] = rVal;
      rData[idx + 1] = rVal;
      rData[idx + 2] = rVal;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = configureTexture(albedoCanvas, repeatX, repeatY, true);
  const bumpMap = configureTexture(bumpCanvas, repeatX, repeatY, false);
  const roughnessMap = configureTexture(roughCanvas, repeatX, repeatY, false);

  return {
    map,
    bumpMap,
    roughnessMap,
    dispose() {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Generates a tileable 6-octave toroidal RGBA DataTexture (aurelia / storm-run technique):
 * - R: 6-octave smooth billow fBM (clouds / broad foam)
 * - G: 4-octave medium turbulent lace (cloud detail / foam wisps)
 * - B: crisp cellular froth/bubbles (whitewater foam / spray lace)
 * - A: warped anisotropic flow streaks (wind-sheared clouds / rapids streaks)
 */
export function createWeatherNoiseTexture(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const billow = periodicFbm(u, v, 4, 6, 13);
      const lace = periodicFbm(u, v, 8, 4, 41);
      const froth = 1.0 - periodicCellular(u, v, 10, 79);
      const streakWarp = periodicFbm(u, v, 4, 3, 113) * 0.18;
      const streaks = periodicFbm(u * 2.0 + streakWarp, v * 0.5, 6, 4, 149);

      data[idx] = clampByte(billow * 255);
      data[idx + 1] = clampByte(lace * 255);
      data[idx + 2] = clampByte(Math.pow(Math.max(0, froth), 1.35) * 255);
      data[idx + 3] = clampByte(streaks * 255);
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Soft radial glow CanvasTexture for sunlit dust motes, waterfall mist, and pickup halos.
 */
export function createSoftGlowTexture(size = 128): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size);
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.22)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Billowy soft mist/spray puff CanvasTexture for waterfall plunge pools and rapids mist.
 */
export function createMistPuffTexture(size = 128): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const puffs: [number, number, number, number][] = [
    [0.5, 0.52, 0.42, 0.55],
    [0.36, 0.48, 0.3, 0.42],
    [0.64, 0.5, 0.32, 0.42],
    [0.48, 0.36, 0.28, 0.38],
    [0.54, 0.62, 0.26, 0.34],
  ];

  for (const [cx, cy, rad, alpha] of puffs) {
    const px = cx * size;
    const py = cy * size;
    const pr = rad * size;
    const grad = ctx.createRadialGradient(px, py, 0, px, py, pr);
    grad.addColorStop(0.0, `rgba(244, 252, 255, ${alpha})`);
    grad.addColorStop(0.5, `rgba(224, 246, 255, ${alpha * 0.48})`);
    grad.addColorStop(1.0, 'rgba(224, 246, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
