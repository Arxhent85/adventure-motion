import * as THREE from 'three';
import {
  createMistPuffTexture,
  createWeatherNoiseTexture,
} from './ProceduralTextures';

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

const MAX_WATER_OBSTACLES = 12;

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
uniform vec4 uObstacles[${MAX_WATER_OBSTACLES}]; // x, z, radius, active

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vWaveHeight;

void main() {
  // Anisotropic longitudinal world-space UVs for sleek flowing whitewater streaks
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

  // Depth profile across river width (0 = deep center, 1 = shallow pebbled banks)
  float edgeDist = abs(vUv.x - 0.5) * 2.0;
  float shallowFactor = smoothstep(0.28, 0.94, edgeDist);

  // Visible sunlit sandy-pebble riverbed & animated dual-layer underwater caustics
  vec2 bedUv = vec2(vWorldPos.x * 0.18, (vWorldPos.z - uFlowOffset * 0.92) * 0.16);
  float pebbles = texture2D(uNoiseTex, bedUv * 1.65).b;
  vec3 bedColor = mix(vec3(0.08, 0.30, 0.40), vec3(0.24, 0.56, 0.54), pebbles * 0.65 + shallowFactor * 0.35);

  vec2 caustUv1 = bedUv * 1.15 + vec2(uTime * 0.05, -uTime * 0.09) + (n1.rg - 0.5) * 0.08;
  vec2 caustUv2 = bedUv * 1.75 + vec2(-uTime * 0.04, -uTime * 0.13) + (n2.gb - 0.5) * 0.08;
  float c1 = texture2D(uNoiseTex, caustUv1).b;
  float c2 = texture2D(uNoiseTex, caustUv2).b;
  float causticWeb = pow(clamp(1.0 - abs(c1 - c2) * 3.4, 0.0, 1.0), 2.8);
  float causticVisibility = (0.45 + shallowFactor * 0.55) * smoothstep(0.12, 0.85, max(dot(N, V), 0.0));
  bedColor += vec3(0.45, 0.98, 0.94) * causticWeb * 0.75 * causticVisibility;

  // Rich crystalline sunlit sapphire-teal center -> vibrant turquoise-emerald banks over riverbed
  vec3 surfaceTint = mix(uDeepColor, uMidColor, smoothstep(0.22, 0.80, ripple));
  surfaceTint = mix(surfaceTint, uShallowColor, shallowFactor * 0.82);

  float bedBlend = clamp(0.28 + shallowFactor * 0.36, 0.0, 0.64);
  vec3 waterCol = mix(surfaceTint, bedColor, bedBlend * (0.48 + causticWeb * 0.48));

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

  // Crisp longitudinal whitewater ribbons & sharper riverbank foam
  float bankEdge = edgeDist + (s1.g - 0.5) * 0.18 + (s2.a - 0.5) * 0.08;
  float bankFoam = smoothstep(0.76, 0.94, bankEdge) * (0.65 + fineLace * 0.45);

  float streakSignal = streakFlow * 0.68 + fineLace * 0.32 + crestGlow * 0.22;
  float rapidsThreshold = 0.74 - uFoamIntensity * 0.14;
  float rapidsRibbons = smoothstep(rapidsThreshold, rapidsThreshold + 0.15, streakSignal) * uFoamIntensity * 0.78;
  float foamMask = clamp(bankFoam * 0.92 + rapidsRibbons, 0.0, 1.0);

  // Dynamic swirling whitewater foam rings & downstream wakes around river rocks/obstacles
  float obstacleFoam = 0.0;
  for (int i = 0; i < ${MAX_WATER_OBSTACLES}; i++) {
    vec4 ob = uObstacles[i];
    if (ob.w > 0.5) {
      vec2 d = vWorldPos.xz - ob.xy;
      float dist = length(d);
      float rad = ob.z;
      // Frothy collar hugging the rock waterline
      float ring = smoothstep(rad + 1.05, rad * 0.68, dist) * smoothstep(rad * 0.25, rad * 0.78, dist);
      // Swirling turbulent wake trailing downstream (+Z) behind the rock
      float wakeTail = 0.0;
      if (d.y > -0.2 && d.y < 6.5) {
        float tTail = clamp(d.y / 6.5, 0.0, 1.0);
        float halfW = rad * (0.95 + tTail * 0.55);
        wakeTail = smoothstep(halfW, halfW * 0.15, abs(d.x)) * (1.0 - tTail) * 0.75;
      }
      obstacleFoam += (ring * 1.15 + wakeTail) * (0.62 + fineLace * 0.52);
    }
  }
  foamMask = clamp(foamMask + obstacleFoam, 0.0, 1.0);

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

  gl_FragColor = vec4(finalColor, 0.96);

  #include <fog_fragment>
}
`;

export class WaterSurface {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;

  private readonly geometry: THREE.PlaneGeometry;
  private readonly noiseTex: THREE.DataTexture;
  private readonly obstacleUniforms: THREE.Vector4[];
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
    this.obstacleUniforms = Array.from(
      { length: MAX_WATER_OBSTACLES },
      () => new THREE.Vector4(0, 0, 1, 0)
    );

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
          value: new THREE.Color(isRapids ? '#06669c' : '#083b5c'),
        },
        uMidColor: {
          value: new THREE.Color(isRapids ? '#0ea5c8' : '#0a6482'),
        },
        uShallowColor: {
          value: new THREE.Color(isRapids ? '#22d3cc' : '#14a8b0'),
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
        uObstacles: { value: this.obstacleUniforms },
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

  /**
   * Updates up to 12 nearby river rocks/obstacles in-place (zero allocations)
   * so swirling whitewater foam rings and downstream wakes wrap around them.
   */
  public setObstaclePositions(
    positions: readonly { x: number; z: number; radius: number }[]
  ): void {
    if (this.disposed) return;
    const count = Math.min(positions.length, MAX_WATER_OBSTACLES);
    for (let i = 0; i < count; i++) {
      const p = positions[i];
      this.obstacleUniforms[i].set(p.x, p.z, Math.max(0.4, p.radius), 1.0);
    }
    for (let i = count; i < MAX_WATER_OBSTACLES; i++) {
      this.obstacleUniforms[i].set(0, 0, 1, 0);
    }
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
uniform float uOpacity;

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
  float topCrest = smoothstep(0.76, 1.0, vUv.y);
  float bottomMist = smoothstep(0.34, 0.0, vUv.y);
  float foam = clamp(smoothstep(0.32, 0.74, streak * 0.65 + froth * 0.55) + topCrest * 0.72 + bottomMist * 0.78, 0.0, 1.0);

  // Self-lit radiant daylight waterfall palette so the vertical drop face never looks dark
  vec3 col = mix(uCoreColor, uFoamColor, foam);
  col += vec3(0.14, 0.24, 0.28) * (1.0 - foam * 0.5);
  col += uFoamColor * pow(foam, 2.4) * 0.32;

  // Soft side edges & alpha-faded mist skirt at the bottom
  float sideFade = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
  float bottomFade = smoothstep(0.0, 0.16, vUv.y);
  float topFade = smoothstep(1.0, 0.96, vUv.y);
  float alpha = sideFade * bottomFade * topFade * (0.76 + foam * 0.22) * uOpacity;

  gl_FragColor = vec4(col, alpha);

  #include <fog_fragment>
}
`;

/**
 * Animated vertical cascading whitewater curtain with curved top lip
 * and alpha-faded mist skirt (used for side canyon falls & legacy drops).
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
        uOpacity: { value: 1.0 },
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

export interface ParabolicWaterfallOptions {
  width: number;
  dropHeight: number;
  forwardReach?: number;
  flowSpeed?: number;
}

const PARABOLIC_CASCADE_VERTEX = /* glsl */ `
#include <fog_pars_vertex>

uniform float uTime;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;

  // Dynamic billowing turbulence along the falling cascade
  float fallT = 1.0 - uv.y;
  pos.z += sin(uv.x * 18.0 + uTime * 4.5 - fallT * 8.0) * 0.16 * fallT;
  pos.x += cos(uv.y * 12.0 + uTime * 3.8) * 0.08 * fallT;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  #include <fog_vertex>
}
`;

const RAINBOW_ARC_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RAINBOW_ARC_FRAGMENT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;

vec3 spectralColor(float t) {
  // Smooth natural rainbow spectrum (red -> orange -> yellow -> green -> cyan -> violet)
  vec3 c1 = vec3(1.0, 0.28, 0.24);
  vec3 c2 = vec3(1.0, 0.72, 0.18);
  vec3 c3 = vec3(0.32, 0.95, 0.45);
  vec3 c4 = vec3(0.22, 0.78, 1.0);
  vec3 c5 = vec3(0.66, 0.42, 1.0);

  if (t < 0.25) return mix(c1, c2, t / 0.25);
  if (t < 0.5) return mix(c2, c3, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c3, c4, (t - 0.5) / 0.25);
  return mix(c4, c5, (t - 0.75) / 0.25);
}

void main() {
  // Subtle atmospheric sun-mist rainbow (peak alpha strictly capped <= 0.22)
  vec2 centered = vUv - 0.5;
  float r = length(centered) * 2.0;
  float band = clamp((r - 0.72) / 0.26, 0.0, 1.0);
  float radialFade = pow(sin(band * 3.14159265), 1.35);
  float arcFade = smoothstep(0.0, 0.26, vUv.y - 0.48);
  float shimmer = 0.88 + 0.12 * sin(uTime * 1.4 + vUv.x * 5.0);

  vec3 col = spectralColor(band);
  float alpha = min(0.22, radialFade * arcFade * 0.21 * shimmer);
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * True 3D Parabolic Waterfall Cascade (~18m drop):
 * - Origin (0, 0, 0) sits cleanly at the upper river's foaming cliff lip.
 * - Curves forward in -Z (`forwardReach`) and plunges straight down (`-dropHeight`)
 *   into the lower river basin, complete with outer spray veil, churning crest lip,
 *   boiling plunge-pool foam ring, rising mist plumes, and a shimmering rainbow arc!
 */
export class ParabolicWaterfallCascade {
  public readonly group = new THREE.Group();

  private readonly noiseTex: THREE.DataTexture;
  private readonly mistTex: THREE.CanvasTexture;
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly cascadeMat: THREE.ShaderMaterial;
  private readonly veilMat: THREE.ShaderMaterial;
  private readonly rainbowMat: THREE.ShaderMaterial;
  private readonly mistMeshes: { mesh: THREE.Mesh; baseY: number; phase: number }[] = [];

  private flowSpeed: number;
  private scroll = 0;
  private elapsed = 0;
  private disposed = false;

  constructor(options: ParabolicWaterfallOptions) {
    const width = options.width;
    const dropHeight = options.dropHeight;
    const forwardReach = options.forwardReach ?? Math.max(4.5, dropHeight * 0.34);
    this.flowSpeed = options.flowSpeed ?? 3.1;

    this.noiseTex = createWeatherNoiseTexture(128);
    this.mistTex = createMistPuffTexture(128);

    // Build true parabolic falling sheet geometry (t=0 at top lip y=0,z=0 -> t=1 at y=-dropHeight, z=-forwardReach)
    const buildParabolicGeo = (
      w: number,
      reach: number,
      height: number,
      zBias: number,
      yBias: number
    ): THREE.BufferGeometry => {
      const geo = new THREE.PlaneGeometry(w, 1, 24, 28);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const v = uv.getY(i); // 1 at top lip, 0 at plunge pool
        const t = 1 - v; // 0 at lip, 1 at bottom
        const y = -height * (t * t) + yBias;
        const z = -reach * Math.pow(t, 0.72) + zBias;
        pos.setY(i, y);
        pos.setZ(i, z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      this.sharedGeos.push(geo);
      return geo;
    };

    const mainGeo = buildParabolicGeo(width, forwardReach, dropHeight, 0, 0);
    const veilGeo = buildParabolicGeo(width * 1.06, forwardReach + 0.85, dropHeight, -0.45, 0.25);

    this.cascadeMat = new THREE.ShaderMaterial({
      vertexShader: PARABOLIC_CASCADE_VERTEX,
      fragmentShader: WATERFALL_FRAGMENT_SHADER,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uNoiseTex: { value: this.noiseTex },
          uTime: { value: 0 },
          uScroll: { value: 0 },
          uCoreColor: { value: new THREE.Color('#38e8ff') },
          uFoamColor: { value: new THREE.Color('#ffffff') },
          uOpacity: { value: 0.98 },
        },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sharedMats.push(this.cascadeMat);

    this.veilMat = new THREE.ShaderMaterial({
      vertexShader: PARABOLIC_CASCADE_VERTEX,
      fragmentShader: WATERFALL_FRAGMENT_SHADER,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uNoiseTex: { value: this.noiseTex },
          uTime: { value: 0 },
          uScroll: { value: 0 },
          uCoreColor: { value: new THREE.Color('#a5f3fc') },
          uFoamColor: { value: new THREE.Color('#ffffff') },
          uOpacity: { value: 0.54 },
        },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sharedMats.push(this.veilMat);

    const mainMesh = new THREE.Mesh(mainGeo, this.cascadeMat);
    const veilMesh = new THREE.Mesh(veilGeo, this.veilMat);
    this.group.add(mainMesh, veilMesh);

    // Radiant white foaming crest lip at y=0, z=0
    const lipGeo = new THREE.CapsuleGeometry(0.55, width * 0.94, 6, 16);
    lipGeo.rotateZ(Math.PI / 2);
    this.sharedGeos.push(lipGeo);
    const lipMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.94,
    });
    this.sharedMats.push(lipMat);
    const lipMesh = new THREE.Mesh(lipGeo, lipMat);
    lipMesh.position.set(0, -0.04, -0.32);
    this.group.add(lipMesh);

    // Wide boiling white plunge-pool foam ring at bottom basin (y = -dropHeight + 0.18)
    const poolGeo = new THREE.RingGeometry(width * 0.14, width * 0.72, 32);
    poolGeo.rotateX(-Math.PI / 2);
    this.sharedGeos.push(poolGeo);
    const poolMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sharedMats.push(poolMat);
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.scale.set(1.08, 1.0, 0.62);
    poolMesh.position.set(0, -dropHeight + 0.18, -forwardReach);
    this.group.add(poolMesh);

    // Billowing bright sunlit mist & spray clouds rising at the plunge basin
    const mistGeo = new THREE.PlaneGeometry(width * 0.52, width * 0.52);
    this.sharedGeos.push(mistGeo);
    const mistMat = new THREE.MeshBasicMaterial({
      map: this.mistTex,
      color: '#f8feff',
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sharedMats.push(mistMat);

    const mistCount = 8;
    for (let i = 0; i < mistCount; i++) {
      const m = new THREE.Mesh(mistGeo, mistMat);
      const frac = mistCount > 1 ? i / (mistCount - 1) - 0.5 : 0;
      const baseY = -dropHeight + 2.2 + (i % 3) * 1.35;
      m.position.set(
        frac * width * 0.95,
        baseY,
        -forwardReach - 0.5 + (i % 2) * 1.6
      );
      m.scale.setScalar(0.95 + (i % 3) * 0.28);
      this.group.add(m);
      this.mistMeshes.push({ mesh: m, baseY, phase: i * 1.15 });
    }

    // Subtle atmospheric sun-mist rainbow arc offset high & to the side (never blocking center drop!)
    const rainbowGeo = new THREE.RingGeometry(
      width * 0.72,
      width * 0.96,
      40,
      1,
      0,
      Math.PI
    );
    this.sharedGeos.push(rainbowGeo);
    this.rainbowMat = new THREE.ShaderMaterial({
      vertexShader: RAINBOW_ARC_VERTEX,
      fragmentShader: RAINBOW_ARC_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sharedMats.push(this.rainbowMat);
    const rainbowMesh = new THREE.Mesh(rainbowGeo, this.rainbowMat);
    rainbowMesh.position.set(
      width * 0.36,
      -dropHeight * 0.28,
      -forwardReach - 6.0
    );
    rainbowMesh.rotation.y = -0.22;
    rainbowMesh.rotation.z = -0.14;
    this.group.add(rainbowMesh);
  }

  public update(dt: number, flowSpeed?: number): void {
    if (this.disposed) return;
    if (flowSpeed !== undefined) {
      this.flowSpeed = flowSpeed;
    }
    this.elapsed += dt;
    this.scroll += dt * this.flowSpeed;

    this.cascadeMat.uniforms.uTime.value = this.elapsed;
    this.cascadeMat.uniforms.uScroll.value = this.scroll;
    this.veilMat.uniforms.uTime.value = this.elapsed;
    this.veilMat.uniforms.uScroll.value = this.scroll * 1.25;
    this.rainbowMat.uniforms.uTime.value = this.elapsed;

    // Gentle rising & breathing mist plumes
    for (let i = 0; i < this.mistMeshes.length; i++) {
      const entry = this.mistMeshes[i];
      const wave = Math.sin(this.elapsed * 1.7 + entry.phase);
      entry.mesh.position.y = entry.baseY + wave * 0.9;
      entry.mesh.rotation.z = wave * 0.14;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const geo of this.sharedGeos) geo.dispose();
    for (const mat of this.sharedMats) mat.dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.noiseTex.dispose();
    this.mistTex.dispose();
  }
}
