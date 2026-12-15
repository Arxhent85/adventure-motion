import * as THREE from 'three';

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

  // Layered Gerstner-inspired arcade swells & cross-ripples
  float w1 = sin(flowZ * 0.24 + x * 0.14 + uTime * 2.1) * 0.55;
  float w2 = cos(flowZ * 0.42 - x * 0.31 + uTime * 2.9) * 0.30;
  float w3 = sin(flowZ * 0.85 + x * 0.62 - uTime * 3.8) * 0.15;
  float height = (w1 + w2 + w3) * uWaveAmp;

  // Analytic partial derivatives for crisp water normals
  float dHdx = (
    cos(flowZ * 0.24 + x * 0.14 + uTime * 2.1) * 0.55 * 0.14 +
    sin(flowZ * 0.42 - x * 0.31 + uTime * 2.9) * 0.30 * 0.31 +
    cos(flowZ * 0.85 + x * 0.62 - uTime * 3.8) * 0.15 * 0.62
  ) * uWaveAmp;

  float dHdz = (
    cos(flowZ * 0.24 + x * 0.14 + uTime * 2.1) * 0.55 * 0.24 -
    sin(flowZ * 0.42 - x * 0.31 + uTime * 2.9) * 0.30 * 0.42 +
    cos(flowZ * 0.85 + x * 0.62 - uTime * 3.8) * 0.15 * 0.85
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

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vWaveHeight;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p = p * 2.15 + vec2(11.3, 7.9);
    a *= 0.48;
  }
  return v;
}

void main() {
  // World-space flowing UVs so water scales cleanly to any river size
  vec2 flowUv1 = vec2(vWorldPos.x * 0.16, (vWorldPos.z - uFlowOffset) * 0.14);
  vec2 flowUv2 = vec2(vWorldPos.x * 0.34 + 3.1, (vWorldPos.z - uFlowOffset * 1.32) * 0.28);

  float n1 = fbm(flowUv1 + vec2(0.0, -uTime * 0.35));
  float n2 = fbm(flowUv2 + vec2(uTime * 0.18, -uTime * 0.55));
  float ripple = (n1 * 0.6 + n2 * 0.4);

  // Perturb normal with fine scrolling ripples for lively specular sparkles
  vec3 N = normalize(vNormal + vec3((n1 - 0.5) * 0.38, 0.0, (n2 - 0.5) * 0.45));
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Depth / riverbank gradient across river width (0 = center, 1 = bank edges)
  float edgeDist = abs(vUv.x - 0.5) * 2.0;
  float shallowFactor = smoothstep(0.32, 0.96, edgeDist);

  vec3 waterCol = mix(uDeepColor, uMidColor, smoothstep(0.18, 0.78, ripple));
  waterCol = mix(waterCol, uShallowColor, shallowFactor * 0.78);

  // Subtle subsurface turquoise glow on wave crests
  float crestGlow = smoothstep(0.05, 0.38, vWaveHeight + (n2 - 0.45) * 0.25);
  waterCol += uShallowColor * crestGlow * 0.22;

  // Schlick Fresnel sky reflection
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.0);
  waterCol = mix(waterCol, uSkyReflectColor, fresnel * 0.62);

  // Crisp sun specular + micro-sparkles (HDR peaks bloom softly)
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  float specBroad = pow(ndoth, 42.0) * 0.55;
  float specSparkle = pow(ndoth, 220.0) * (1.35 + n2 * 1.45);
  waterCol += uSunColor * (specBroad + specSparkle);

  // Animated whitewater foam along banks, wave crests, and turbulent rapids
  float bankFoam = smoothstep(0.68, 0.96, edgeDist + (n1 - 0.45) * 0.28);
  float rapidsStreaks = smoothstep(0.62 - uFoamIntensity * 0.24, 0.84, ripple + crestGlow * 0.35);
  float foamMask = clamp(bankFoam * 0.9 + rapidsStreaks * uFoamIntensity, 0.0, 1.0);

  vec3 finalColor = mix(waterCol, uFoamColor, foamMask * 0.92);

  gl_FragColor = vec4(finalColor, 0.96);

  #include <fog_fragment>
}
`;

export class WaterSurface {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;

  private readonly geometry: THREE.PlaneGeometry;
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

    const sunDir = options.sunDirection
      ? options.sunDirection.clone().normalize()
      : new THREE.Vector3(0.35, 0.5, -0.78).normalize();

    const uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uFlowOffset: { value: 0 },
        uWaveAmp: { value: isRapids ? 0.24 : 0.14 },
        uFoamIntensity: { value: isRapids ? 0.65 : 0.32 },
        uDeepColor: {
          value: new THREE.Color(isRapids ? '#0369a1' : '#0c4a6e'),
        },
        uMidColor: {
          value: new THREE.Color(isRapids ? '#06b6d4' : '#0891b2'),
        },
        uShallowColor: {
          value: new THREE.Color(isRapids ? '#5eead4' : '#22d3ee'),
        },
        uFoamColor: {
          value: new THREE.Color('#f4fbff'),
        },
        uSkyReflectColor: {
          value: new THREE.Color(isRapids ? '#bae6fd' : '#fde6c4'),
        },
        uSunDir: { value: sunDir },
        uSunColor: { value: new THREE.Color('#fff7d6') },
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

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry.dispose();
    this.material.dispose();
  }
}
