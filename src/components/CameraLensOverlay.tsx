import React, { useEffect, useRef } from 'react';
import type { WaterfallPhase } from '../types/game';

export interface CameraLensOverlayProps {
  active: boolean;
  splashNonce: number;
  splashIntensity: number;
  sprayRate: number;
  waterfallPhase?: WaterfallPhase;
  paused?: boolean;
}

interface LensDroplet {
  alive: boolean;
  x: number;
  y: number;
  startY: number;
  radius: number;
  vy: number;
  age: number;
  maxAge: number;
  aspect: number;
  slideDelay: number;
}

const MAX_DROPLETS = 56;

export const CameraLensOverlay: React.FC<CameraLensOverlayProps> = ({
  active,
  splashNonce,
  splashIntensity,
  sprayRate,
  waterfallPhase = 'none',
  paused = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync latest props into a ref so the 60fps Canvas loop never triggers React re-renders
  const stateRef = useRef({
    active,
    splashIntensity,
    sprayRate,
    waterfallPhase,
    paused,
  });
  stateRef.current.active = active;
  stateRef.current.splashIntensity = splashIntensity;
  stateRef.current.sprayRate = sprayRate;
  stateRef.current.waterfallPhase = waterfallPhase;
  stateRef.current.paused = paused;

  const poolRef = useRef<LensDroplet[]>([]);
  const lastSplashNonceRef = useRef<number>(splashNonce);

  // Helper to spawn a refractive water droplet biased toward edges/mid-ring (keeping center clear)
  const spawnDroplet = (
    w: number,
    h: number,
    intensity: number,
    fromBurst: boolean
  ) => {
    const pool = poolRef.current;
    let slot: LensDroplet | null = null;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].alive) {
        slot = pool[i];
        break;
      }
    }
    if (!slot) {
      // Recycle oldest droplet
      let oldest = pool[0];
      for (let i = 1; i < pool.length; i++) {
        if (pool[i].age > oldest.age) oldest = pool[i];
      }
      slot = oldest;
    }

    // Polar ring bias so droplets frame the lens authentically without blocking center obstacles
    const angle = Math.random() * Math.PI * 2;
    const minRing = fromBurst ? 0.24 : 0.34;
    const dist = minRing + Math.random() * (0.56 - minRing * 0.45);
    const x = Math.max(12, Math.min(w - 12, w * (0.5 + Math.cos(angle) * dist)));
    const y = Math.max(12, Math.min(h - 12, h * (0.48 + Math.sin(angle) * dist * 0.92)));

    const baseR = fromBurst
      ? 4.5 + Math.random() * (9.5 + intensity * 6.5)
      : 3.0 + Math.random() * 6.5;

    slot.alive = true;
    slot.x = x;
    slot.y = y;
    slot.startY = y;
    slot.radius = baseR;
    slot.vy = 0;
    slot.age = 0;
    slot.maxAge = 1.7 + Math.random() * 1.55;
    slot.aspect = 1.05 + Math.random() * 0.22;
    slot.slideDelay = 0.14 + Math.random() * 0.38;
  };

  // Trigger dramatic droplet wave whenever splashNonce increments
  useEffect(() => {
    if (splashNonce === lastSplashNonceRef.current) return;
    lastSplashNonceRef.current = splashNonce;

    if (!active || splashNonce <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const strength = Math.max(0.15, Math.min(1, splashIntensity || 0.75));
    const count = Math.round(9 + strength * 20);
    for (let i = 0; i < count; i++) {
      spawnDroplet(w, h, strength, true);
    }
  }, [splashNonce, splashIntensity, active]);

  // Main lightweight 2D canvas animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Pre-allocate droplet pool once (zero per-frame GC allocations)
    if (poolRef.current.length === 0) {
      for (let i = 0; i < MAX_DROPLETS; i++) {
        poolRef.current.push({
          alive: false,
          x: 0,
          y: 0,
          startY: 0,
          radius: 5,
          vy: 0,
          age: 0,
          maxAge: 2.2,
          aspect: 1.1,
          slideDelay: 0.2,
        });
      }
    }

    let width = 1;
    let height = 1;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTime = performance.now();
    let sprayAccum = 0;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const s = stateRef.current;
      if (s.paused) return;

      const pool = poolRef.current;

      // Continuous light rapids mist & intensified waterfall spray
      if (s.active) {
        let rate = Math.max(0, s.sprayRate) * 4.8;
        if (s.waterfallPhase === 'drop') rate += 9.5;
        else if (s.waterfallPhase === 'splash') rate += 15.0;
        else if (s.waterfallPhase === 'approach') rate += 2.4;

        sprayAccum += dt * rate;
        while (sprayAccum >= 1) {
          sprayAccum -= 1;
          spawnDroplet(
            width,
            height,
            s.waterfallPhase === 'splash' ? 0.9 : 0.45,
            s.waterfallPhase === 'splash'
          );
        }
      }

      ctx.clearRect(0, 0, width, height);

      // Subtle cool translucent lens mist veil during waterfall drop/splash
      if (s.active && (s.waterfallPhase === 'drop' || s.waterfallPhase === 'splash')) {
        const mistAlpha = s.waterfallPhase === 'splash' ? 0.16 : 0.08;
        const grad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.5,
          Math.min(width, height) * 0.28,
          width * 0.5,
          height * 0.5,
          Math.max(width, height) * 0.68
        );
        grad.addColorStop(0, 'rgba(224, 248, 255, 0)');
        grad.addColorStop(1, `rgba(210, 245, 255, ${mistAlpha})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      // Update & draw refractive glossy droplets
      for (let i = 0; i < pool.length; i++) {
        const d = pool[i];
        if (!d.alive) continue;

        d.age += dt;
        if (d.age >= d.maxAge || d.y - d.radius > height + 24) {
          d.alive = false;
          continue;
        }

        // Larger droplets overcome surface tension and slide downward under gravity
        if (d.radius > 7.8 && d.age > d.slideDelay) {
          const gravity = (d.radius - 6.8) * 28;
          d.vy = Math.min(260, d.vy + gravity * dt);
          d.y += d.vy * dt;
        }

        const lifeT = d.age / d.maxAge;
        const fadeIn = Math.min(1, d.age * 16);
        const fadeOut = lifeT > 0.65 ? Math.max(0, 1 - (lifeT - 0.65) / 0.35) : 1;
        const alpha = fadeIn * fadeOut;
        if (alpha <= 0.01) continue;

        const rx = d.radius;
        const ry = d.radius * d.aspect;

        // Thin glistening wet streak trail left behind sliding droplets
        const trailLen = d.y - d.startY;
        if (trailLen > 4) {
          const trailTop = Math.max(d.startY, d.y - Math.min(trailLen, 95));
          const trailGrad = ctx.createLinearGradient(d.x, trailTop, d.x, d.y);
          trailGrad.addColorStop(0, 'rgba(235, 252, 255, 0)');
          trailGrad.addColorStop(1, `rgba(225, 248, 255, ${(alpha * 0.36).toFixed(3)})`);
          ctx.strokeStyle = trailGrad;
          ctx.lineWidth = Math.max(1.4, rx * 0.34);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(d.x, trailTop);
          ctx.lineTo(d.x, d.y - ry * 0.4);
          ctx.stroke();
        }

        ctx.save();
        ctx.translate(d.x, d.y);

        // Soft refractive contact shadow underneath droplet
        ctx.fillStyle = `rgba(6, 40, 62, ${(alpha * 0.22).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(0.8, 1.8, rx * 1.02, ry * 1.02, 0, 0, Math.PI * 2);
        ctx.fill();

        // Translucent refractive glass-bead droplet interior
        const bodyGrad = ctx.createRadialGradient(
          -rx * 0.28,
          -ry * 0.3,
          rx * 0.08,
          0,
          ry * 0.2,
          ry * 1.05
        );
        bodyGrad.addColorStop(0, `rgba(255, 255, 255, ${(alpha * 0.42).toFixed(3)})`);
        bodyGrad.addColorStop(0.55, `rgba(186, 238, 255, ${(alpha * 0.18).toFixed(3)})`);
        bodyGrad.addColorStop(1, `rgba(240, 253, 255, ${(alpha * 0.52).toFixed(3)})`);
        ctx.fillStyle = bodyGrad;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp refractive rim stroke
        ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.48).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Glossy white specular highlight dot near upper-left
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.92).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(
          -rx * 0.32,
          -ry * 0.34,
          Math.max(1.2, rx * 0.28),
          Math.max(0.9, ry * 0.18),
          -0.45,
          0,
          Math.PI * 2
        );
        ctx.fill();

        ctx.restore();
      }
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[15] w-full h-full pointer-events-none"
    />
  );
};

export default CameraLensOverlay;
