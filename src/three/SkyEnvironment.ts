import * as THREE from 'three';
import type { SkyTimeOfDay } from '../types/game';
import { createWeatherNoiseTexture } from './ProceduralTextures';

export type SkyTheme = 'canyon-golden' | 'river-tropical';

export interface SkyEnvironmentOptions {
  theme: SkyTheme;
  mood?: SkyTimeOfDay;
  enableClouds?: boolean;
  enablePmrem?: boolean;
  enableSunShafts?: boolean;
}

interface ThemePalette {
  zenithColor: string;
  midSkyColor: string;
  horizonColor: string;
  nadirColor: string;
  sunColor: string;
  cloudLightColor: string;
  cloudShadowColor: string;
  fogColor: string;
  fogDensity: number;
  sunDirection: [number, number, number];
  sunLightColor: string;
  sunLightIntensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  rimLightColor: string;
  rimLightIntensity: number;
  sunShaftStrength: number;
}

const MOOD_PALETTES: Record<SkyTheme, Record<SkyTimeOfDay, ThemePalette>> = {
  'canyon-golden': {
    morning: {
      zenithColor: '#1d63c4',
      midSkyColor: '#52bdf2',
      horizonColor: '#fde4b8',
      nadirColor: '#b96438',
      sunColor: '#fffbeb',
      cloudLightColor: '#ffffff',
      cloudShadowColor: '#b5cde2',
      fogColor: '#edd7b8',
      fogDensity: 0.0052,
      sunDirection: [0.38, 0.54, -0.75],
      sunLightColor: '#fff6db',
      sunLightIntensity: 2.1,
      hemiSkyColor: '#d0efff',
      hemiGroundColor: '#b96438',
      hemiIntensity: 1.12,
      rimLightColor: '#38bdf8',
      rimLightIntensity: 0.52,
      sunShaftStrength: 0.34,
    },
    golden: {
      zenithColor: '#1b49a8',
      midSkyColor: '#38a8e8',
      horizonColor: '#ffbe76',
      nadirColor: '#b4532a',
      sunColor: '#fff5cc',
      cloudLightColor: '#fff7e6',
      cloudShadowColor: '#d89b88',
      fogColor: '#f3c392',
      fogDensity: 0.006,
      sunDirection: [0.42, 0.34, -0.84],
      sunLightColor: '#fff0c4',
      sunLightIntensity: 2.2,
      hemiSkyColor: '#bae6fd',
      hemiGroundColor: '#b4532a',
      hemiIntensity: 1.08,
      rimLightColor: '#38bdf8',
      rimLightIntensity: 0.58,
      sunShaftStrength: 0.45,
    },
    sunset: {
      zenithColor: '#242b7a',
      midSkyColor: '#a84f86',
      horizonColor: '#ff8a4c',
      nadirColor: '#7c2d12',
      sunColor: '#ffd996',
      cloudLightColor: '#ffd8a8',
      cloudShadowColor: '#7a4468',
      fogColor: '#e5946d',
      fogDensity: 0.0066,
      sunDirection: [0.48, 0.21, -0.85],
      sunLightColor: '#ffd08c',
      sunLightIntensity: 2.15,
      hemiSkyColor: '#fbcfe8',
      hemiGroundColor: '#9a3412',
      hemiIntensity: 1.0,
      rimLightColor: '#60a5fa',
      rimLightIntensity: 0.65,
      sunShaftStrength: 0.58,
    },
    twilight: {
      zenithColor: '#111942',
      midSkyColor: '#373078',
      horizonColor: '#e07a6e',
      nadirColor: '#3b1d2e',
      sunColor: '#ffc49b',
      cloudLightColor: '#f5b7a5',
      cloudShadowColor: '#3c315e',
      fogColor: '#8d5b6f',
      fogDensity: 0.0068,
      sunDirection: [0.44, 0.14, -0.88],
      sunLightColor: '#ffb788',
      sunLightIntensity: 1.75,
      hemiSkyColor: '#93c5fd',
      hemiGroundColor: '#581c4a',
      hemiIntensity: 0.92,
      rimLightColor: '#38bdf8',
      rimLightIntensity: 0.72,
      sunShaftStrength: 0.5,
    },
  },
  'river-tropical': {
    morning: {
      zenithColor: '#0284c7',
      midSkyColor: '#38ccf0',
      horizonColor: '#d9fafd',
      nadirColor: '#5eead4',
      sunColor: '#fffef0',
      cloudLightColor: '#ffffff',
      cloudShadowColor: '#9bd3ea',
      fogColor: '#b8f3fa',
      fogDensity: 0.0046,
      sunDirection: [-0.34, 0.58, -0.74],
      sunLightColor: '#fffdf2',
      sunLightIntensity: 2.25,
      hemiSkyColor: '#e0f2fe',
      hemiGroundColor: '#2dd4bf',
      hemiIntensity: 1.24,
      rimLightColor: '#5eead4',
      rimLightIntensity: 0.54,
      sunShaftStrength: 0.36,
    },
    golden: {
      zenithColor: '#0369a1',
      midSkyColor: '#22b8e8',
      horizonColor: '#d6f5e3',
      nadirColor: '#38bdf8',
      sunColor: '#fff6d1',
      cloudLightColor: '#fffdf5',
      cloudShadowColor: '#88bfd8',
      fogColor: '#b5eef2',
      fogDensity: 0.0048,
      sunDirection: [-0.38, 0.42, -0.82],
      sunLightColor: '#fff3cc',
      sunLightIntensity: 2.3,
      hemiSkyColor: '#e0f2fe',
      hemiGroundColor: '#2dd4bf',
      hemiIntensity: 1.22,
      rimLightColor: '#38bdf8',
      rimLightIntensity: 0.58,
      sunShaftStrength: 0.46,
    },
    sunset: {
      zenithColor: '#1e3a8a',
      midSkyColor: '#0ea5b7',
      horizonColor: '#ffb57a',
      nadirColor: '#5eead4',
      sunColor: '#ffe0a3',
      cloudLightColor: '#ffe4bd',
      cloudShadowColor: '#5b6c94',
      fogColor: '#e4c7b0',
      fogDensity: 0.0052,
      sunDirection: [-0.46, 0.24, -0.85],
      sunLightColor: '#ffd494',
      sunLightIntensity: 2.15,
      hemiSkyColor: '#fde68a',
      hemiGroundColor: '#2dd4bf',
      hemiIntensity: 1.12,
      rimLightColor: '#2dd4bf',
      rimLightIntensity: 0.64,
      sunShaftStrength: 0.58,
    },
    twilight: {
      zenithColor: '#0f1742',
      midSkyColor: '#1d4f7a',
      horizonColor: '#f0947d',
      nadirColor: '#38bdf8',
      sunColor: '#ffc99e',
      cloudLightColor: '#f7c1ab',
      cloudShadowColor: '#364d73',
      fogColor: '#8eb2cc',
      fogDensity: 0.0054,
      sunDirection: [-0.42, 0.16, -0.89],
      sunLightColor: '#ffbe8f',
      sunLightIntensity: 1.85,
      hemiSkyColor: '#7dd3fc',
      hemiGroundColor: '#22d3ee',
      hemiIntensity: 1.04,
      rimLightColor: '#22d3ee',
      rimLightIntensity: 0.72,
      sunShaftStrength: 0.5,
    },
  },
};

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDirection;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldDirection = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uMidSkyColor;
uniform vec3 uHorizonColor;
uniform vec3 uNadirColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCloudLightColor;
uniform vec3 uCloudShadowColor;
uniform sampler2D uWeatherTex;
uniform float uTime;
uniform float uEnableClouds;
uniform float uSunShaftStrength;

varying vec3 vWorldDirection;

void main() {
  vec3 dir = normalize(vWorldDirection);
  float h = dir.y;

  // Multi-stop vertical atmospheric sky gradient
  vec3 skyCol;
  if (h >= 0.0) {
    float tLow = smoothstep(0.0, 0.28, h);
    float tHigh = smoothstep(0.16, 0.84, h);
    skyCol = mix(uHorizonColor, uMidSkyColor, tLow);
    skyCol = mix(skyCol, uZenithColor, tHigh);
  } else {
    skyCol = mix(uHorizonColor, uNadirColor, smoothstep(0.0, -0.38, h));
  }

  // Sun disc + layered Mie atmospheric glow
  vec3 sunDir = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDir), 0.0);
  float sunHaloWide = pow(sunDot, 5.5) * 0.36;
  float sunHaloTight = pow(sunDot, 42.0) * 0.52;
  float sunDisc = smoothstep(0.9968, 0.9992, sunDot);

  float horizonBand = exp(-abs(h) * 6.0);
  skyCol += uSunColor * (sunHaloWide + sunHaloTight) * (0.65 + 0.52 * horizonBand);
  // Crisp HDR sun disc for gentle selective bloom
  skyCol += uSunColor * sunDisc * 2.15;

  // Dual-layer wind-sheared volumetric-feeling clouds via toroidal Weather DataTexture
  float cloudMask = 0.0;
  if (uEnableClouds > 0.5 && h > 0.015) {
    vec2 planeUv = dir.xz / (h + 0.24);
    float horizonFade = smoothstep(0.02, 0.24, h);

    // Layer 1: High-altitude wind-sheared cirrus wisps
    vec2 uvHigh = planeUv * 0.16 + vec2(uTime * 0.008, uTime * 0.014);
    vec4 sHigh = texture2D(uWeatherTex, uvHigh);
    float cirrus = smoothstep(0.56, 0.86, sHigh.a * 0.72 + sHigh.g * 0.28) * 0.42 * horizonFade;

    // Layer 2: Sculpted mid-altitude cumulus billows with punchy BotW/Aurelia contrast
    vec2 uvCumulus = planeUv * 0.26 + vec2(uTime * 0.015, uTime * 0.032);
    vec2 uvDetail = planeUv * 0.58 - vec2(uTime * 0.011, -uTime * 0.022);
    vec4 s1 = texture2D(uWeatherTex, uvCumulus);
    vec4 s2 = texture2D(uWeatherTex, uvDetail);

    float shape = s1.r * 0.66 + s2.g * 0.34;
    float cumulus = smoothstep(0.45, 0.72, shape) * horizonFade * 0.94;

    // Directional sun-side cloud shading for rich cream tops vs atmospheric undersides
    vec2 sunStep = sunDir.xz * 0.065;
    float litSample = texture2D(uWeatherTex, uvCumulus + sunStep).r;
    float thickness = clamp((s1.r - litSample) * 2.5 + 0.52, 0.0, 1.0);
    float sunLit = smoothstep(0.18, 0.88, thickness * 0.72 + sunDot * 0.42);

    vec3 deepShadow = uCloudShadowColor * 0.84;
    vec3 cumulusCol = mix(deepShadow, uCloudLightColor, sunLit);
    // Warm sunlit silver lining around cloud edges near the sun
    cumulusCol += uSunColor * pow(sunDot, 8.0) * (1.0 - cumulus * 0.38) * 0.55;

    skyCol = mix(skyCol, mix(uCloudLightColor, uSunColor, 0.25), cirrus);
    skyCol = mix(skyCol, cumulusCol, cumulus);
    cloudMask = clamp(cumulus + cirrus * 0.45, 0.0, 1.0);
  }

  // Analytical volumetric golden sun-shafts / crepuscular rays radiating from the sun
  if (uSunShaftStrength > 0.01 && h > -0.05) {
    vec3 upRef = abs(sunDir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 sunRight = normalize(cross(upRef, sunDir));
    vec3 sunUp = cross(sunDir, sunRight);
    float px = dot(dir, sunRight);
    float py = dot(dir, sunUp);
    float rayAngle = atan(py, px);

    float rayTex1 = texture2D(
      uWeatherTex,
      vec2(rayAngle * 0.52 + uTime * 0.016, 0.35 + sunDot * 0.25)
    ).g;
    float rayTex2 = texture2D(
      uWeatherTex,
      vec2(rayAngle * 1.1 - uTime * 0.011, 0.65 - sunDot * 0.2)
    ).a;
    float rayPattern = smoothstep(0.28, 0.78, rayTex1 * 0.62 + rayTex2 * 0.38);
    float cone = pow(sunDot, 2.35) * smoothstep(0.998, 0.91, sunDot);
    float shafts = cone * rayPattern * (1.0 - cloudMask * 0.42) * uSunShaftStrength;

    skyCol += uSunColor * shafts * 0.82;
  }

  // Multi-layered distant atmospheric mountain/canyon horizon ridge silhouettes (Aurelia depth)
  if (h > -0.06 && h < 0.20) {
    float az = atan(dir.x, -dir.z);
    // Far hazy peak range
    float farProfile =
      0.062 +
      sin(az * 3.0 + 0.6) * 0.026 +
      sin(az * 7.0 - 1.2) * 0.014 +
      cos(az * 13.0 + 2.4) * 0.007;
    float farMask = smoothstep(farProfile + 0.004, farProfile - 0.004, h) * smoothstep(-0.06, 0.0, h);
    vec3 farRidgeCol = mix(uHorizonColor, uZenithColor * 0.65 + uNadirColor * 0.35, 0.38);
    farRidgeCol += uSunColor * pow(sunDot, 6.0) * 0.22;
    skyCol = mix(skyCol, farRidgeCol, farMask * 0.65);

    // Mid-distant canyon/alpine ridge silhouette
    float midProfile =
      0.036 +
      sin(az * 4.0 + 2.1) * 0.019 +
      cos(az * 9.0 + 0.5) * 0.011 +
      sin(az * 17.0 - 0.8) * 0.005;
    float midMask = smoothstep(midProfile + 0.003, midProfile - 0.003, h) * smoothstep(-0.05, 0.005, h);
    vec3 midRidgeCol = mix(uHorizonColor * 0.82, uNadirColor * 0.72 + uZenithColor * 0.28, 0.56);
    midRidgeCol += uSunColor * pow(sunDot, 8.0) * 0.16;
    skyCol = mix(skyCol, midRidgeCol, midMask * 0.78);
  }

  gl_FragColor = vec4(skyCol, 1.0);
}
`;

export class SkyEnvironment {
  public readonly sunDirection: THREE.Vector3;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly theme: SkyTheme;
  private readonly enablePmrem: boolean;
  private readonly enableSunShafts: boolean;

  private readonly rimLight: THREE.DirectionalLight;
  private readonly weatherTex: THREE.DataTexture;
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;
  private pmremTarget: THREE.WebGLRenderTarget | null = null;
  private readonly previousEnv: THREE.Texture | null;
  private elapsed = 0;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    options: SkyEnvironmentOptions
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.theme = options.theme;
    this.enablePmrem = options.enablePmrem !== false;
    this.enableSunShafts = options.enableSunShafts !== false;

    const initialMood: SkyTimeOfDay = options.mood ?? 'golden';
    const palette = MOOD_PALETTES[this.theme][initialMood];
    const enableClouds = options.enableClouds !== false;

    this.sunDirection = new THREE.Vector3(...palette.sunDirection).normalize();
    this.weatherTex = createWeatherNoiseTexture(128);

    // Atmospheric FogExp2 matched to horizon
    this.scene.fog = new THREE.FogExp2(palette.fogColor, palette.fogDensity);
    this.scene.background = new THREE.Color(palette.horizonColor);

    // Custom GLSL Sky Dome with toroidal Weather DataTexture clouds + sun shafts
    this.skyGeo = new THREE.SphereGeometry(215, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenithColor: { value: new THREE.Color(palette.zenithColor) },
        uMidSkyColor: { value: new THREE.Color(palette.midSkyColor) },
        uHorizonColor: { value: new THREE.Color(palette.horizonColor) },
        uNadirColor: { value: new THREE.Color(palette.nadirColor) },
        uSunDir: { value: this.sunDirection.clone() },
        uSunColor: { value: new THREE.Color(palette.sunColor) },
        uCloudLightColor: { value: new THREE.Color(palette.cloudLightColor) },
        uCloudShadowColor: { value: new THREE.Color(palette.cloudShadowColor) },
        uWeatherTex: { value: this.weatherTex },
        uTime: { value: 0 },
        uEnableClouds: { value: enableClouds ? 1.0 : 0.0 },
        uSunShaftStrength: {
          value: this.enableSunShafts ? palette.sunShaftStrength : 0.0,
        },
      },
    });
    this.skyMesh = new THREE.Mesh(this.skyGeo, this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -100;
    this.scene.add(this.skyMesh);

    // 3-point BotW lighting: Hemisphere + Shadow Sun + Opposing Cool Rim
    this.hemiLight = new THREE.HemisphereLight(
      palette.hemiSkyColor,
      palette.hemiGroundColor,
      palette.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      palette.sunLightColor,
      palette.sunLightIntensity
    );
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(48);
    this.sunLight.castShadow = true;

    const isMobile =
      typeof navigator !== 'undefined' &&
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const shadowRes = isMobile ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 190;
    this.sunLight.shadow.camera.left = -28;
    this.sunLight.shadow.camera.right = 28;
    this.sunLight.shadow.camera.top = 44;
    this.sunLight.shadow.camera.bottom = -44;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(
      palette.rimLightColor,
      palette.rimLightIntensity
    );
    this.rimLight.position.set(
      -this.sunDirection.x * 26,
      14,
      -this.sunDirection.z * 22
    );
    this.scene.add(this.rimLight);

    this.previousEnv = this.scene.environment;
    if (this.enablePmrem) {
      this.rebuildPmrem();
    }
  }

  public setMood(mood: SkyTimeOfDay): void {
    if (this.disposed) return;
    const palette = MOOD_PALETTES[this.theme][mood];

    this.sunDirection.set(...palette.sunDirection).normalize();

    (this.skyMat.uniforms.uZenithColor.value as THREE.Color).set(palette.zenithColor);
    (this.skyMat.uniforms.uMidSkyColor.value as THREE.Color).set(palette.midSkyColor);
    (this.skyMat.uniforms.uHorizonColor.value as THREE.Color).set(palette.horizonColor);
    (this.skyMat.uniforms.uNadirColor.value as THREE.Color).set(palette.nadirColor);
    (this.skyMat.uniforms.uSunDir.value as THREE.Vector3).copy(this.sunDirection);
    (this.skyMat.uniforms.uSunColor.value as THREE.Color).set(palette.sunColor);
    (this.skyMat.uniforms.uCloudLightColor.value as THREE.Color).set(palette.cloudLightColor);
    (this.skyMat.uniforms.uCloudShadowColor.value as THREE.Color).set(palette.cloudShadowColor);
    this.skyMat.uniforms.uSunShaftStrength.value = this.enableSunShafts
      ? palette.sunShaftStrength
      : 0.0;

    this.scene.fog = new THREE.FogExp2(palette.fogColor, palette.fogDensity);
    this.scene.background = new THREE.Color(palette.horizonColor);

    this.sunLight.color.set(palette.sunLightColor);
    this.sunLight.intensity = palette.sunLightIntensity;
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(48);

    this.hemiLight.color.set(palette.hemiSkyColor);
    this.hemiLight.groundColor.set(palette.hemiGroundColor);
    this.hemiLight.intensity = palette.hemiIntensity;

    this.rimLight.color.set(palette.rimLightColor);
    this.rimLight.intensity = palette.rimLightIntensity;
    this.rimLight.position.set(
      -this.sunDirection.x * 26,
      14,
      -this.sunDirection.z * 22
    );

    if (this.enablePmrem) {
      this.rebuildPmrem();
    }
  }

  private rebuildPmrem(): void {
    const oldTarget = this.pmremTarget;
    try {
      const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      pmremGenerator.compileCubemapShader();

      const tempScene = new THREE.Scene();
      const tempGeo = new THREE.SphereGeometry(20, 24, 16);
      const tempMesh = new THREE.Mesh(tempGeo, this.skyMat);
      tempScene.add(tempMesh);

      const rt = pmremGenerator.fromScene(tempScene, 0.035);
      tempGeo.dispose();
      pmremGenerator.dispose();

      this.pmremTarget = rt;
      this.scene.environment = rt.texture;
      oldTarget?.dispose();
    } catch {
      // Keep previous PMREM target if baking fails
    }
  }

  public update(dt: number, scrollSpeed = 12): void {
    if (this.disposed) return;
    const speedFactor = 0.65 + Math.max(0, scrollSpeed) * 0.028;
    this.elapsed += dt * speedFactor;
    this.skyMat.uniforms.uTime.value = this.elapsed;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.scene.remove(this.skyMesh);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.hemiLight);
    this.scene.remove(this.rimLight);

    this.sunLight.dispose();
    this.hemiLight.dispose();
    this.rimLight.dispose();

    this.skyGeo.dispose();
    this.skyMat.dispose();
    this.weatherTex.dispose();

    if (this.pmremTarget) {
      if (this.scene.environment === this.pmremTarget.texture) {
        this.scene.environment = this.previousEnv;
      }
      this.pmremTarget.dispose();
      this.pmremTarget = null;
    }
  }
}
