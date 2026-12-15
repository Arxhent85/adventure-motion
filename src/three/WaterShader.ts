import * as THREE from 'three';
import { createWeatherNoiseTexture } from './ProceduralTextures';

export type WaterVariant = 'canyon-river' | 'rapids';

export interface WaterSurfaceOptions {
  width: number;
  length: number;
  widthSegments?: number;
  lengthSegments?: number;
  variant?: WaterVariant;
  flowSpeed?: number;
  sunDirection?: THREE.Vector3;
}

const WATER_VERTEX_SHADER = /* glsl */ `
#include <fog_pars_vertex>

uniform float uTime;
uniform float uFlowOffset;
uniform float uWaveAmp;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vWaveHeight;

void main() {
  vUv = uv;
  vec3 pos = position;

  // Flow moves in +Z direction (toward the player camera)
  float flowZ = pos.z - uFlowOffset;
  float x = pos.x;

  // 4-octave Gerstner-inspired arcade swells & cross-ripples
  float w1 = sin(flowZ * 0.22 + x * 0.14 + uTime * 2.1) * 0.48;
  float w2 = cos(flowZ * 0.41 - x * 0.29 + uTime * 2.8) * 0.27;
  float w3 = sin(flowZ * 0.78 + x * 0.58 - uTime * 3.6) * 0.16;
  float w4 = cos(flowZ * 1.35 - x * 0.92 + uTime * 4.7) * 0.09;
  float height = (w1 + w2 + w3 + w4) * uWaveAmp;

  // Analytic partial derivatives for crisp water normals
  float dHdx = (
    cos(flowZ * 0.22 + x * 0.14 + uTime * 2.1) * 0.48 * 0.14 +
    sin(flowZ * 0.41 - x * 0.29 + uTime * 2.8) * 0.27 * 0.29 +
    cos(flowZ * 0.78 + x * 0.58 - uTime * 3.6) * 0.16 * 0.58 +
    sin(flowZ * 1.35 - x * 0.92 + uTime * 4.7) * 0.09 * 0.92
  ) * uWaveAmp;

  float dHdz = (
    cos(flowZ * 0.22 + x * 0.14 + uTime * 2.1) * 0.48 * 0.22 -
    sin(flowZ * 0.41 - x * 0.29 + uTime * 2.8) * 0.27 * 0.41 +
    cos(flowZ * 0.78 + x * 0.58 - uTime * 3.6) * 0.16 * 0.78 -
    sin(flowZ * 1.35 - x * 0.92 + uTime * 4.7) * 0.09 * 1.35
  ) * uWaveAmp;

  pos.y += height;
  vWaveHeight = height;

  vec3 localNormal = normalize(vec3(-dHdx, 1.0, -dHdz));
  vNormal = normalize(mat3(modelMatrix) * localNormal);

  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;

  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;

  #include <fog_vertex>
}
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
#include <fog_pars_fragment>

uniform sampler2D uNoiseTex;
uniform float uTime;
uniform float uFlowOffset;
uniform float uFoamIntensity;
uniform vec3 uDeepColor;
uniform vec3 uMidColor;
uniform vec3 uShallowColor;
uniform vec3 uFoamColor;
uniform vec3 uSkyReflectColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uWakeOrigin; // x, z, speedNorm (0..1.5)

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vWaveHeight;

void main() {
  // Anisotropic longitudinal world-space UVs for sleek flowing whitewater streaks (no dotty blotches)
  vec2 uvRip1 = vec2(vWorldPos.x * 0.11, (vWorldPos.z - uFlowOffset) * 0.055);
  vec2 uvRip2 = vec2(vWorldPos.x * 0.23 + 0.37, (vWorldPos.z - uFlowOffset * 1.32) * 0.115);

  // High-frequency longitudinal flow-streak UVs (tight in X, elongated along Z flow)
  vec2 uvStreak1 = vec2(vWorldPos.x * 0.26, (vWorldPos.z - uFlowOffset * 1.08) * 0.042);
  vec2 uvStreak2 = vec2(vWorldPos.x * 0.54 + 0.19, (vWorldPos.z - uFlowOffset * 1.48) * 0.088);

  vec4 n1 = texture2D(uNoiseTex, uvRip1 + vec2(0.0, -uTime * 0.04));
  vec4 n2 = texture2D(uNoiseTex, uvRip2 + vec2(uTime * 0.025, -uTime * 0.08));
  vec4 s1 = texture2D(uNoiseTex, uvStreak1 + vec2(0.0, -uTime * 0.06));
  vec4 s2 = texture2D(uNoiseTex, uvStreak2 + vec2(0.0, -uTime * 0.12));

  float ripple = n1.r * 0.52 + n2.g * 0.48;
  float streakFlow = s1.a * 0.58 + s2.g * 0.42;
  float fineLace = s2.a * 0.65 + n2.g * 0.35;

  // Perturb normal with fine scrolling ripples for lively crystalline specular glints
  vec3 N = normalize(vNormal + vec3((n1.g - 0.5) * 0.38, 0.0, (n2.r - 0.5) * 0.44));
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Rich crystalline sapphire-teal center -> vibrant turquoise-emerald banks
  float edgeDist = abs(vUv.x - 0.5) * 2.0;
  float shallowFactor = smoothstep(0.32, 0.94, edgeDist);

  vec3 waterCol = mix(uDeepColor, uMidColor, smoothstep(0.22, 0.80, ripple));
  waterCol = mix(waterCol, uShallowColor, shallowFactor * 0.85);

  // Subsurface emerald-turquoise glow on backlit wave crests
  float crestGlow = smoothstep(0.05, 0.34, vWaveHeight + (n2.g - 0.5) * 0.18);
  waterCol += uShallowColor * crestGlow * 0.24;

  // Capped Schlick Fresnel (<= 0.40) so grazing 3rd-person camera never washes out the river
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.03 + 0.92 * pow(1.0 - ndotv, 4.5);
  float reflectMix = min(0.40, fresnel * 0.42);
  waterCol = mix(waterCol, uSkyReflectColor, reflectMix);

  // Crisp sun specular + sparkling HDR micro-glints
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  float specBroad = pow(ndoth, 56.0) * 0.42;
  float specSparkle = pow(ndoth, 260.0) * (1.25 + s2.a * 1.55);
  waterCol += uSunColor * (specBroad + specSparkle);

  // Crisp longitudinal whitewater ribbons & sharper riverbank foam (zero blurry polka-dots)
  float bankEdge = edgeDist + (s1.g - 0.5) * 0.18 + (s2.a - 0.5) * 0.08;
  float bankFoam = smoothstep(0.76, 0.94, bankEdge) * (0.65 + fineLace * 0.45);

  float streakSignal = streakFlow * 0.68 + fineLace * 0.32 + crestGlow * 0.22;
  float rapidsThreshold = 0.74 - uFoamIntensity * 0.14;
  float rapidsRibbons = smoothstep(rapidsThreshold, rapidsThreshold + 0.15, streakSignal) * uFoamIntensity * 0.78;
  float foamMask = clamp(bankFoam * 0.92 + rapidsRibbons, 0.0, 1.0);

  // Unmistakable storm-run-style V-shaped raft wake & hull contact AO shadow
  float wakeSpeed = uWakeOrigin.z;
  if (wakeSpeed > 0.01) {
    float dx = vWorldPos.x - uWakeOrigin.x;
    float dz = vWorldPos.z - uWakeOrigin.y; // positive behind the raft (+Z)

    // Hull contact AO darkening directly beneath the raft for grounded weight
    float hullDist = length(vec2(dx * 0.7, dz * 0.45));
    float hullAo = 1.0 - smoothstep(1.45, 0.25, hullDist) * 0.42;
    waterCol *= hullAo;

    if (dz > -1.4 && dz < 20.0) {
      float t = clamp((dz + 1.4) / 21.4, 0.0, 1.0);
      float armHalfWidth = 0.78 + max(0.0, dz) * 0.38;
      float armDist = abs(abs(dx) - armHalfWidth);
      float armWidth = 0.34 + t * 0.65;
      float vArmCore = smoothstep(armWidth, armWidth * 0.12, armDist);
      float vArmFade = smoothstep(0.0, 0.06, t) * pow(1.0 - t, 1.25);
      float vArm = vArmCore * vArmFade * (0.72 + fineLace * 0.45);

      // Churning frothy stern wash trailing down the center of the V
      float sternWash = exp(-abs(dx) * 1.1) * smoothstep(-0.5, 0.7, dz) * exp(-max(0.0, dz) * 0.22);
      sternWash *= (0.55 + streakFlow * 0.65);

      float wakeFoam = clamp((vArm * 1.15 + sternWash * 0.85) * min(1.25, wakeSpeed), 0.0, 1.0);
      foamMask = clamp(foamMask + wakeFoam, 0.0, 1.0);
    }
  }

  vec3 finalColor = mix(waterCol, uFoamColor, foamMask * 0.95);

  gl_FragColor = vec4(finalColor, 0.97);

  #include <fog_fragment>
}
`;

export class WaterSurface {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;

  private readonly geometry: THREE.PlaneGeometry;
  private readonly noiseTex: THREE.DataTexture;
  private flowSpeed: number;
  private flowOffset = 0;
  private elapsed = 0;
  private disposed = false;

  constructor(options: WaterSurfaceOptions) {
    const variant: WaterVariant = options.variant ?? 'rapids';
    const isRapids = variant === 'rapids';
    this.flowSpeed = options.flowSpeed ?? (isRapids ? 16 : 9);

    const widthSegments = options.widthSegments ?? (isRapids ? 44 : 28);
    const lengthSegments = options.lengthSegments ?? (isRapids ? 96 : 56);

    // Pre-rotate onto XZ plane so callers can simply position `water.mesh`
    this.geometry = new THREE.PlaneGeometry(
      options.width,
      options.length,
      widthSegments,
      lengthSegments
    );
    this.geometry.rotateX(-Math.PI / 2);

    this.noiseTex = createWeatherNoiseTexture(128);

    const sunDir = options.sunDirection
      ? options.sunDirection.clone().normalize()
      : new THREE.Vector3(0.35, 0.5, -0.78).normalize();

    const uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uNoiseTex: { value: this.noiseTex },
        uTime: { value: 0 },
        uFlowOffset: { value: 0 },
        uWaveAmp: { value: isRapids ? 0.24 : 0.14 },
        uFoamIntensity: { value: isRapids ? 0.65 : 0.34 },
        uDeepColor: {
          value: new THREE.Color(isRapids ? '#064e7a' : '#083b5c'),
        },
        uMidColor: {
          value: new THREE.Color(isRapids ? '#0a7ea4' : '#0a6482'),
        },
        uShallowColor: {
          value: new THREE.Color(isRapids ? '#12b8b8' : '#14a8b0'),
        },
        uFoamColor: {
          value: new THREE.Color('#f4fbff'),
        },
        uSkyReflectColor: {
          value: new THREE.Color(isRapids ? '#7dd3fc' : '#f5c89a'),
        },
        uSunDir: { value: sunDir },
        uSunColor: { value: new THREE.Color('#fff7d6') },
        uWakeOrigin: { value: new THREE.Vector3(0, 0, 0) },
      },
    ]);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms,
      fog: true,
      transparent: true,
      depthWrite: true,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.receiveShadow = false;
  }

  public update(dt: number, flowSpeed?: number, foamIntensity?: number): void {
    if (this.disposed) return;
    if (flowSpeed !== undefined) {
      this.flowSpeed = flowSpeed;
    }
    this.elapsed += dt;
    this.flowOffset += dt * this.flowSpeed;

    this.material.uniforms.uTime.value = this.elapsed;
    this.material.uniforms.uFlowOffset.value = this.flowOffset;

    if (foamIntensity !== undefined) {
      this.material.uniforms.uFoamIntensity.value = Math.max(
        0,
        Math.min(1.5, foamIntensity)
      );
    }
  }

  public setSunDirection(dir: THREE.Vector3): void {
    if (this.disposed) return;
    (this.material.uniforms.uSunDir.value as THREE.Vector3).copy(dir).normalize();
  }

  /**
   * Drives the storm-run-inspired V-shaped Kelvin wake & hull contact shadow behind the raft.
   */
  public setWakeOrigin(x: number, z: number, speedNorm = 1): void {
    if (this.disposed) return;
    const wake = this.material.uniforms.uWakeOrigin.value as THREE.Vector3;
    wake.set(x, z, Math.max(0, Math.min(1.6, speedNorm)));
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry.dispose();
    this.material.dispose();
    this.noiseTex.dispose();
  }
}

export interface WaterfallCurtainOptions {
  width: number;
  height: number;
  flowSpeed?: number;
}

const WATERFALL_VERTEX_SHADER = /* glsl */ `
#include <fog_pars_vertex>

uniform float uTime;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;

  // Subtle curved crest at the top lip + lively falling sheet ripple
  float lipCurve = smoothstep(0.62, 1.0, uv.y);
  pos.z += lipCurve * lipCurve * 1.15;
  pos.z += sin(uv.x * 16.0 + uTime * 3.5) * 0.08 * (1.0 - lipCurve);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  #include <fog_vertex>
}
`;

const WATERFALL_FRAGMENT_SHADER = /* glsl */ `
#include <fog_pars_fragment>

uniform sampler2D uNoiseTex;
uniform float uScroll;
uniform vec3 uCoreColor;
uniform vec3 uFoamColor;

varying vec2 vUv;

void main() {
  // Fast vertical cascading streaks
  vec2 uv1 = vec2(vUv.x * 2.2, vUv.y * 1.4 + uScroll);
  vec2 uv2 = vec2(vUv.x * 4.5 + 0.31, vUv.y * 2.6 + uScroll * 1.45);

  vec4 s1 = texture2D(uNoiseTex, uv1);
  vec4 s2 = texture2D(uNoiseTex, uv2);

  float streak = s1.a * 0.58 + s2.g * 0.42;
  float froth = s1.b * 0.5 + s2.b * 0.5;

  // Bright aerated crest at top lip & frothy mist skirt near plunge pool
  float topCrest = smoothstep(0.78, 1.0, vUv.y);
  float bottomMist = smoothstep(0.32, 0.0, vUv.y);
  float foam = clamp(smoothstep(0.36, 0.78, streak * 0.65 + froth * 0.5) + topCrest * 0.65 + bottomMist * 0.75, 0.0, 1.0);

  vec3 col = mix(uCoreColor, uFoamColor, foam);
  // Subtle HDR boost on brightest foam ridges for selective bloom
  col += uFoamColor * pow(foam, 3.0) * 0.25;

  // Soft side edges & alpha-faded mist skirt at the bottom
  float sideFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
  float bottomFade = smoothstep(0.0, 0.22, vUv.y);
  float topFade = smoothstep(1.0, 0.94, vUv.y);
  float alpha = sideFade * bottomFade * topFade * (0.68 + foam * 0.28);

  gl_FragColor = vec4(col, alpha);

  #include <fog_fragment>
}
`;

/**
 * Animated vertical cascading whitewater curtain with curved top lip
 * and alpha-faded mist skirt for River Rush waterfall drops.
 */
export class WaterfallCurtain {
  public readonly mesh: THREE.Mesh;

  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly noiseTex: THREE.DataTexture;
  private flowSpeed: number;
  private scroll = 0;
  private elapsed = 0;
  private disposed = false;

  constructor(options: WaterfallCurtainOptions) {
    this.flowSpeed = options.flowSpeed ?? 2.4;
    this.geometry = new THREE.PlaneGeometry(options.width, options.height, 20, 24);
    this.noiseTex = createWeatherNoiseTexture(128);

    const uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uNoiseTex: { value: this.noiseTex },
        uTime: { value: 0 },
        uScroll: { value: 0 },
        uCoreColor: { value: new THREE.Color('#06b6d4') },
        uFoamColor: { value: new THREE.Color('#f0fdff') },
      },
    ]);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATERFALL_VERTEX_SHADER,
      fragmentShader: WATERFALL_FRAGMENT_SHADER,
      uniforms,
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
  }

  public update(dt: number, flowSpeed?: number): void {
    if (this.disposed) return;
    if (flowSpeed !== undefined) {
      this.flowSpeed = flowSpeed;
    }
    this.elapsed += dt;
    this.scroll += dt * this.flowSpeed;
    this.material.uniforms.uTime.value = this.elapsed;
    this.material.uniforms.uScroll.value = this.scroll;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry.dispose();
    this.material.dispose();
    this.noiseTex.dispose();
  }
}
