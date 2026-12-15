import * as THREE from 'three';

export type SkyTheme = 'canyon-golden' | 'river-tropical';

export interface SkyEnvironmentOptions {
  theme: SkyTheme;
  enableClouds?: boolean;
  enablePmrem?: boolean;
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
}

const THEME_PALETTES: Record<SkyTheme, ThemePalette> = {
  'canyon-golden': {
    zenithColor: '#1b49a8',
    midSkyColor: '#38a8e8',
    horizonColor: '#ffbe76',
    nadirColor: '#b4532a',
    sunColor: '#fff5cc',
    cloudLightColor: '#fff7e6',
    cloudShadowColor: '#d89b88',
    fogColor: '#f3c392',
    fogDensity: 0.0064,
    sunDirection: [0.42, 0.34, -0.84],
    sunLightColor: '#fff0c4',
    sunLightIntensity: 2.15,
    hemiSkyColor: '#bae6fd',
    hemiGroundColor: '#b4532a',
    hemiIntensity: 1.08,
    rimLightColor: '#38bdf8',
    rimLightIntensity: 0.55,
  },
  'river-tropical': {
    zenithColor: '#0369a1',
    midSkyColor: '#22b8e8',
    horizonColor: '#c8f5fc',
    nadirColor: '#0e7490',
    sunColor: '#fffbe6',
    cloudLightColor: '#ffffff',
    cloudShadowColor: '#93c5e8',
    fogColor: '#9de5f2',
    fogDensity: 0.0058,
    sunDirection: [-0.36, 0.5, -0.79],
    sunLightColor: '#fffbeb',
    sunLightIntensity: 2.2,
    hemiSkyColor: '#e0f2fe',
    hemiGroundColor: '#0f766e',
    hemiIntensity: 1.15,
    rimLightColor: '#5eead4',
    rimLightIntensity: 0.5,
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
uniform float uTime;
uniform float uEnableClouds;

varying vec3 vWorldDirection;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.52;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    value += amp * valueNoise(p);
    p = rot * p * 2.05 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return value;
}

void main() {
  vec3 dir = normalize(vWorldDirection);
  float h = dir.y;

  // Multi-stop vertical sky gradient
  vec3 skyCol;
  if (h >= 0.0) {
    float tLow = smoothstep(0.0, 0.28, h);
    float tHigh = smoothstep(0.18, 0.85, h);
    skyCol = mix(uHorizonColor, uMidSkyColor, tLow);
    skyCol = mix(skyCol, uZenithColor, tHigh);
  } else {
    skyCol = mix(uHorizonColor, uNadirColor, smoothstep(0.0, -0.38, h));
  }

  // Sun disc + warm atmospheric Mie scatter
  vec3 sunDir = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDir), 0.0);
  float sunHalo = pow(sunDot, 7.0) * 0.42 + pow(sunDot, 48.0) * 0.55;
  float sunDisc = smoothstep(0.9965, 0.9991, sunDot);

  // Subtle horizon warmth boost toward the sun azimuth
  float horizonBand = exp(-abs(h) * 6.5);
  skyCol += uSunColor * sunHalo * (0.65 + 0.55 * horizonBand);
  // HDR peak on the sun disc so selective bloom gives it a soft arcade glow
  skyCol += uSunColor * sunDisc * 2.1;

  // Stylized drifting arcade clouds above the horizon
  if (uEnableClouds > 0.5 && h > 0.025) {
    vec2 cloudUv = dir.xz / (h + 0.22);
    vec2 drift = vec2(uTime * 0.022, uTime * 0.045);
    float n1 = fbm(cloudUv * 1.15 + drift);
    float n2 = fbm(cloudUv * 2.35 - drift * 0.6 + vec2(4.2, 8.7));
    float density = smoothstep(0.46, 0.78, n1 * 0.72 + n2 * 0.34);

    // Fade clouds near horizon so they tuck cleanly into atmospheric haze
    float horizonFade = smoothstep(0.03, 0.24, h);
    density *= horizonFade * 0.88;

    // Stylized top/sunlit shading
    float sunLit = clamp(0.45 + 0.55 * sunDot + (n1 - n2) * 0.55, 0.0, 1.0);
    vec3 cloudCol = mix(uCloudShadowColor, uCloudLightColor, sunLit);
    // Silver lining near sun
    cloudCol += uSunColor * pow(sunDot, 12.0) * 0.35;

    skyCol = mix(skyCol, cloudCol, density);
  }

  gl_FragColor = vec4(skyCol, 1.0);
}
`;

export class SkyEnvironment {
  public readonly sunDirection: THREE.Vector3;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;

  private readonly scene: THREE.Scene;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly skyGeo: THREE.SphereGeometry;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;
  private readonly pmremTarget: THREE.WebGLRenderTarget | null;
  private readonly previousEnv: THREE.Texture | null;
  private elapsed = 0;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    options: SkyEnvironmentOptions
  ) {
    this.scene = scene;
    const palette = THEME_PALETTES[options.theme];
    const enableClouds = options.enableClouds !== false;
    const enablePmrem = options.enablePmrem !== false;

    this.sunDirection = new THREE.Vector3(...palette.sunDirection).normalize();

    // Scene atmospheric fog matched to horizon color
    this.scene.fog = new THREE.FogExp2(palette.fogColor, palette.fogDensity);
    this.scene.background = new THREE.Color(palette.horizonColor);

    // Custom GLSL Sky Dome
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
        uTime: { value: 0 },
        uEnableClouds: { value: enableClouds ? 1.0 : 0.0 },
      },
    });
    this.skyMesh = new THREE.Mesh(this.skyGeo, this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -100;
    this.scene.add(this.skyMesh);

    // Vibrant Hemisphere ambient bounce light
    this.hemiLight = new THREE.HemisphereLight(
      palette.hemiSkyColor,
      palette.hemiGroundColor,
      palette.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    // Crisp sun DirectionalLight with soft shadow map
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
    this.sunLight.shadow.camera.far = 130;
    this.sunLight.shadow.camera.left = -22;
    this.sunLight.shadow.camera.right = 22;
    this.sunLight.shadow.camera.top = 22;
    this.sunLight.shadow.camera.bottom = -22;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);

    // Subtle cool rim light opposite the sun for Nintendo-style silhouette pop
    this.rimLight = new THREE.DirectionalLight(
      palette.rimLightColor,
      palette.rimLightIntensity
    );
    this.rimLight.position.set(
      -this.sunDirection.x * 24,
      14,
      -this.sunDirection.z * 20
    );
    this.scene.add(this.rimLight);

    // Procedural PMREM environment map baked once from the sky dome
    this.previousEnv = this.scene.environment;
    if (enablePmrem) {
      this.pmremTarget = this.bakeSkyPmrem(renderer);
      if (this.pmremTarget) {
        this.scene.environment = this.pmremTarget.texture;
      }
    } else {
      this.pmremTarget = null;
    }
  }

  private bakeSkyPmrem(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget | null {
    try {
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      pmremGenerator.compileCubemapShader();

      const tempScene = new THREE.Scene();
      const tempGeo = new THREE.SphereGeometry(20, 24, 16);
      const tempMesh = new THREE.Mesh(tempGeo, this.skyMat);
      tempScene.add(tempMesh);

      const rt = pmremGenerator.fromScene(tempScene, 0.035);
      tempGeo.dispose();
      pmremGenerator.dispose();
      return rt;
    } catch {
      return null;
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

    this.skyGeo.dispose();
    this.skyMat.dispose();

    if (this.pmremTarget) {
      if (this.scene.environment === this.pmremTarget.texture) {
        this.scene.environment = this.previousEnv;
      }
      this.pmremTarget.dispose();
    }
  }
}
