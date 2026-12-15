import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';

export interface GraphicsPipelineOptions {
  bloomIntensity?: number;
  bloomThreshold?: number;
  vignetteDarkness?: number;
  chromaticAberration?: boolean;
  multisampling?: number;
}

const ARCADE_OVERLAY_FRAGMENT = /* glsl */ `
uniform float uHitFlash;
uniform float uBoost;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 centered = uv - 0.5;
  float dist = length(centered) * 1.41421356;
  float edge = smoothstep(0.35, 1.05, dist);

  vec3 col = inputColor.rgb;

  // Punchy red-coral edge flash + slight warm tint on obstacle hit
  if (uHitFlash > 0.001) {
    vec3 hitColor = vec3(1.0, 0.16, 0.24);
    float hitMask = clamp(edge * 0.72 + 0.14, 0.0, 1.0) * uHitFlash;
    col = mix(col, hitColor, hitMask * 0.58);
  }

  // Luminous cyan-gold arcade edge glow during speed boost
  if (uBoost > 0.001) {
    vec3 boostTint = mix(vec3(0.15, 0.85, 1.0), vec3(1.0, 0.9, 0.45), smoothstep(0.2, 0.9, uv.y));
    col += boostTint * edge * uBoost * 0.26;
  }

  outputColor = vec4(col, inputColor.a);
}
`;

/**
 * Lightweight custom postprocessing Effect merged into the main EffectPass
 * (zero extra render passes) for arcade hit-flash and boost edge feedback.
 */
class ArcadeOverlayEffect extends Effect {
  public readonly hitFlashUniform: THREE.Uniform<number>;
  public readonly boostUniform: THREE.Uniform<number>;

  constructor() {
    const hitFlashUniform = new THREE.Uniform(0);
    const boostUniform = new THREE.Uniform(0);

    super('ArcadeOverlayEffect', ARCADE_OVERLAY_FRAGMENT, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ['uHitFlash', hitFlashUniform],
        ['uBoost', boostUniform],
      ]),
    });

    this.hitFlashUniform = hitFlashUniform;
    this.boostUniform = boostUniform;
  }
}

function detectMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const uaMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  return uaMobile || coarsePointer;
}

export class GraphicsPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly composer: EffectComposer | null;
  private readonly bloomEffect: BloomEffect | null;
  private readonly vignetteEffect: VignetteEffect | null;
  private readonly chromaticEffect: ChromaticAberrationEffect | null;
  private readonly overlayEffect: ArcadeOverlayEffect | null;
  private readonly toneMappingEffect: ToneMappingEffect | null;

  private readonly baseBloomIntensity: number;
  private readonly baseVignetteDarkness: number;
  private readonly maxDpr: number;
  private readonly chromaticOffset = new THREE.Vector2(0, 0);

  private boostIntensity = 0;
  private hitFlashIntensity = 0;

  // Dynamic quality scaling (ring buffer, zero per-frame allocations)
  private readonly frameTimes = new Float32Array(45);
  private frameIndex = 0;
  private frameCount = 0;
  private perfEvalAccum = 0;
  private smoothRecoveryAccum = 0;
  private qualityTier: 0 | 1 | 2 = 2; // 2 = full, 1 = medium, 0 = performance
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options: GraphicsPipelineOptions = {}
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const isMobile = detectMobileDevice();
    this.maxDpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.75 : 2);

    // Core renderer configuration for crisp PBR lighting & soft shadows
    this.renderer.setPixelRatio(this.maxDpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMappingExposure = 1.08;

    this.baseBloomIntensity = options.bloomIntensity ?? 0.62;
    this.baseVignetteDarkness = options.vignetteDarkness ?? 0.3;

    const bloomThreshold = options.bloomThreshold ?? 0.92;
    const enableChromatic = options.chromaticAberration !== false;
    const multisampling = options.multisampling ?? (isMobile ? 0 : 4);

    let composer: EffectComposer | null = null;
    let bloomEffect: BloomEffect | null = null;
    let vignetteEffect: VignetteEffect | null = null;
    let chromaticEffect: ChromaticAberrationEffect | null = null;
    let overlayEffect: ArcadeOverlayEffect | null = null;
    let toneMappingEffect: ToneMappingEffect | null = null;

    try {
      // Disable renderer-level tone mapping while EffectComposer is active
      // so ACES Filmic is applied exactly once by ToneMappingEffect at the end.
      this.renderer.toneMapping = THREE.NoToneMapping;

      composer = new EffectComposer(this.renderer, {
        frameBufferType: THREE.HalfFloatType,
        multisampling,
      });

      const renderPass = new RenderPass(this.scene, this.camera);
      composer.addPass(renderPass);

      bloomEffect = new BloomEffect({
        mipmapBlur: true,
        luminanceThreshold: bloomThreshold,
        luminanceSmoothing: 0.28,
        intensity: this.baseBloomIntensity,
        radius: 0.62,
      });

      vignetteEffect = new VignetteEffect({
        eskil: false,
        offset: 0.34,
        darkness: this.baseVignetteDarkness,
      });

      overlayEffect = new ArcadeOverlayEffect();

      toneMappingEffect = new ToneMappingEffect({
        mode: ToneMappingMode.ACES_FILMIC,
      });

      const effects: Effect[] = [bloomEffect];
      if (enableChromatic) {
        chromaticEffect = new ChromaticAberrationEffect({
          offset: this.chromaticOffset,
          radialModulation: true,
          modulationOffset: 0.45,
        });
        effects.push(chromaticEffect);
      }
      effects.push(overlayEffect, vignetteEffect, toneMappingEffect);

      const effectPass = new EffectPass(this.camera, ...effects);
      composer.addPass(effectPass);
    } catch {
      // Graceful fallback to direct WebGL rendering with ACES Filmic tone mapping
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      composer = null;
      bloomEffect = null;
      vignetteEffect = null;
      chromaticEffect = null;
      overlayEffect = null;
      toneMappingEffect = null;
    }

    this.composer = composer;
    this.bloomEffect = bloomEffect;
    this.vignetteEffect = vignetteEffect;
    this.chromaticEffect = chromaticEffect;
    this.overlayEffect = overlayEffect;
    this.toneMappingEffect = toneMappingEffect;
  }

  public setBoostEffect(intensity: number): void {
    this.boostIntensity = Math.max(0, Math.min(1, intensity));
    this.applyDynamicEffects();
  }

  public setHitFlash(intensity: number): void {
    this.hitFlashIntensity = Math.max(0, Math.min(1, intensity));
    this.applyDynamicEffects();
  }

  private applyDynamicEffects(): void {
    const qualityBloomScale =
      this.qualityTier === 2 ? 1.0 : this.qualityTier === 1 ? 0.8 : 0.45;

    if (this.bloomEffect) {
      this.bloomEffect.intensity =
        (this.baseBloomIntensity + this.boostIntensity * 0.42) * qualityBloomScale;
    }

    if (this.vignetteEffect) {
      this.vignetteEffect.darkness =
        this.baseVignetteDarkness +
        this.boostIntensity * 0.14 +
        this.hitFlashIntensity * 0.18;
    }

    if (this.chromaticEffect) {
      const caAmount =
        this.boostIntensity * 0.0026 + this.hitFlashIntensity * 0.0042;
      this.chromaticOffset.set(caAmount, caAmount * 0.55);
      this.chromaticEffect.offset.copy(this.chromaticOffset);
    }

    if (this.overlayEffect) {
      this.overlayEffect.boostUniform.value = this.boostIntensity;
      this.overlayEffect.hitFlashUniform.value = this.hitFlashIntensity;
    }
  }

  private updatePerformanceScaling(dt: number): void {
    if (dt <= 0.0005 || dt > 0.25) return;

    this.frameTimes[this.frameIndex] = dt;
    this.frameIndex = (this.frameIndex + 1) % this.frameTimes.length;
    if (this.frameCount < this.frameTimes.length) {
      this.frameCount++;
    }

    this.perfEvalAccum += dt;
    if (this.perfEvalAccum < 0.6 || this.frameCount < 20) return;
    this.perfEvalAccum = 0;

    let sum = 0;
    for (let i = 0; i < this.frameCount; i++) {
      sum += this.frameTimes[i];
    }
    const avgFps = this.frameCount / Math.max(0.001, sum);

    if (avgFps < 40 && this.qualityTier > 0) {
      this.smoothRecoveryAccum = 0;
      this.setQualityTier((this.qualityTier - 1) as 0 | 1 | 2);
    } else if (avgFps > 53 && this.qualityTier < 2) {
      this.smoothRecoveryAccum += 0.6;
      if (this.smoothRecoveryAccum >= 2.4) {
        this.smoothRecoveryAccum = 0;
        this.setQualityTier((this.qualityTier + 1) as 0 | 1 | 2);
      }
    } else {
      this.smoothRecoveryAccum = 0;
    }
  }

  private setQualityTier(tier: 0 | 1 | 2): void {
    if (this.qualityTier === tier) return;
    this.qualityTier = tier;

    const dprScale = tier === 2 ? 1.0 : tier === 1 ? 0.8 : 0.65;
    const targetDpr = Math.max(0.75, this.maxDpr * dprScale);
    this.renderer.setPixelRatio(targetDpr);

    if (this.composer) {
      const size = this.renderer.getSize(new THREE.Vector2());
      this.composer.setSize(size.x, size.y, false);
    }

    this.applyDynamicEffects();
  }

  public setSize(width: number, height: number): void {
    if (this.disposed) return;
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    this.renderer.setSize(safeW, safeH);
    if (this.composer) {
      this.composer.setSize(safeW, safeH);
    }
  }

  public render(dt = 0.016): void {
    if (this.disposed) return;
    this.updatePerformanceScaling(dt);
    if (this.composer) {
      this.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.composer?.dispose();
    this.bloomEffect?.dispose();
    this.vignetteEffect?.dispose();
    this.chromaticEffect?.dispose();
    this.overlayEffect?.dispose();
    this.toneMappingEffect?.dispose();
  }
}
