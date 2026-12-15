import React, { useEffect, useRef } from 'react';
import { poseEngine, LM } from '../tracking/PoseEngine';

interface CameraPiPProps {
  visible: boolean;
  size?: 'sm' | 'lg';
  className?: string;
}

const BONES: [number, number][] = [
  [LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER],
  [LM.LEFT_SHOULDER, LM.LEFT_ELBOW],
  [LM.LEFT_ELBOW, LM.LEFT_WRIST],
  [LM.RIGHT_SHOULDER, LM.RIGHT_ELBOW],
  [LM.RIGHT_ELBOW, LM.RIGHT_WRIST],
  [LM.LEFT_SHOULDER, LM.LEFT_HIP],
  [LM.RIGHT_SHOULDER, LM.RIGHT_HIP],
  [LM.LEFT_HIP, LM.RIGHT_HIP],
  [LM.LEFT_HIP, LM.LEFT_KNEE],
  [LM.LEFT_KNEE, LM.LEFT_ANKLE],
  [LM.RIGHT_HIP, LM.RIGHT_KNEE],
  [LM.RIGHT_KNEE, LM.RIGHT_ANKLE],
];

/**
 * Compact Picture-in-Picture camera preview + live skeleton overlay
 * so players can verify their framing & stance from the couch/TV.
 */
export const CameraPiP: React.FC<CameraPiPProps> = ({
  visible,
  size = 'sm',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!visible) return;
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);

          const video = poseEngine.getVideoElement();
          const pose = poseEngine.getState();

          if (video && video.readyState >= 2 && !pose.demoMode) {
            ctx.save();
            if (poseEngine.getFacing() === 'user') {
              ctx.translate(w, 0);
              ctx.scale(-1, 1);
            }
            ctx.drawImage(video, 0, 0, w, h);
            ctx.restore();
            ctx.fillStyle = 'rgba(9, 17, 26, 0.25)';
            ctx.fillRect(0, 0, w, h);
          } else {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, w, h);
          }

          // Draw calibration body frame guide
          if (size === 'lg') {
            ctx.strokeStyle = pose.detected
              ? 'rgba(163, 230, 53, 0.7)'
              : 'rgba(255, 255, 255, 0.35)';
            ctx.lineWidth = 3;
            ctx.setLineDash([10, 8]);
            ctx.strokeRect(w * 0.24, h * 0.08, w * 0.52, h * 0.86);
            ctx.setLineDash([]);
          }

          // Draw live skeleton
          if (pose.detected && pose.landmarks.length >= 29) {
            const color =
              pose.stance === 'jumping'
                ? '#38bdf8'
                : pose.stance === 'ducking'
                  ? '#f59e0b'
                  : '#a3e635';

            ctx.strokeStyle = color;
            ctx.lineWidth = size === 'lg' ? 4 : 2.5;
            ctx.lineCap = 'round';

            for (const [a, b] of BONES) {
              const p1 = pose.landmarks[a];
              const p2 = pose.landmarks[b];
              if (p1.visibility > 0.25 && p2.visibility > 0.25) {
                ctx.beginPath();
                ctx.moveTo(p1.x * w, p1.y * h);
                ctx.lineTo(p2.x * w, p2.y * h);
                ctx.stroke();
              }
            }

            // Head circle
            const nose = pose.landmarks[LM.NOSE];
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(nose.x * w, nose.y * h, size === 'lg' ? 10 : 5, 0, Math.PI * 2);
            ctx.fill();
          }

          // Stance label pill
          const label = !pose.detected
            ? 'KEIN SPIELER'
            : pose.stance === 'jumping'
              ? 'SPRUNG!'
              : pose.stance === 'ducking'
                ? 'DUCKEN!'
                : 'BEREIT';
          ctx.fillStyle = 'rgba(9, 17, 26, 0.78)';
          ctx.beginPath();
          ctx.roundRect(8, h - 28, 96, 20, 10);
          ctx.fill();
          ctx.fillStyle = pose.detected ? '#bef264' : '#fb7185';
          ctx.font = 'bold 11px Outfit, sans-serif';
          ctx.fillText(label, 16, h - 14);
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [visible, size]);

  if (!visible) return null;

  const dims =
    size === 'lg'
      ? 'w-full max-w-[540px] aspect-video'
      : 'w-44 sm:w-52 aspect-video';

  return (
    <div
      className={`overflow-hidden rounded-2xl border-2 border-lime-400/50 bg-slate-950/90 shadow-2xl ${dims} ${className}`}
    >
      <canvas
        ref={canvasRef}
        width={size === 'lg' ? 640 : 320}
        height={size === 'lg' ? 360 : 180}
        className="w-full h-full block"
      />
    </div>
  );
};
