import React, { useEffect, useRef } from 'react';
import { poseEngine, LM } from '../tracking/PoseEngine';
import type { PlayerMode, PoseState } from '../types/game';

interface CameraPiPProps {
  visible: boolean;
  size?: 'sm' | 'lg';
  playerMode?: PlayerMode;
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

function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  pose: PoseState,
  slot: 0 | 1,
  w: number,
  h: number,
  isLg: boolean,
  isTwoPlayer: boolean
): void {
  if (!pose.detected || pose.landmarks.length < 29) return;

  const baseColor = isTwoPlayer
    ? slot === 0
      ? '#22d3ee' // P1 Cyan/Lime
      : '#fb923c' // P2 Orange/Magenta
    : pose.stance === 'jumping'
      ? '#38bdf8'
      : pose.stance === 'ducking'
        ? '#f59e0b'
        : '#a3e635';

  ctx.strokeStyle = baseColor;
  ctx.lineWidth = isLg ? 4 : 2.5;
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

  const nose = pose.landmarks[LM.NOSE];
  const headX = nose.x * w;
  const headY = nose.y * h;

  ctx.fillStyle = baseColor;
  ctx.beginPath();
  ctx.arc(headX, headY, isLg ? 10 : 5, 0, Math.PI * 2);
  ctx.fill();

  if (isTwoPlayer) {
    const tag = slot === 0 ? 'P1' : 'P2';
    const pillW = isLg ? 34 : 24;
    const pillH = isLg ? 20 : 14;
    const px = Math.max(4, Math.min(w - pillW - 4, headX - pillW * 0.5));
    const py = Math.max(4, headY - (isLg ? 34 : 22));

    ctx.fillStyle = slot === 0 ? '#0891b2' : '#ea580c';
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 6);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${isLg ? 12 : 9}px Nunito, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(tag, px + pillW * 0.5, py + (isLg ? 14 : 10));
    ctx.textAlign = 'left';
  }
}

/**
 * Compact Picture-in-Picture camera preview + live 1P / 2P color-coded skeleton overlay
 * so players can verify their framing & stance from the couch/TV.
 */
export const CameraPiP: React.FC<CameraPiPProps> = ({
  visible,
  size = 'sm',
  playerMode,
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
          const isLg = size === 'lg';
          ctx.clearRect(0, 0, w, h);

          const video = poseEngine.getVideoElement();
          const activeMode: PlayerMode =
            playerMode ?? poseEngine.getPlayerMode?.() ?? 1;
          const isTwoPlayer = activeMode === 2;
          const poses = isTwoPlayer
            ? poseEngine.getActivePoses?.() ?? [poseEngine.getState()]
            : [poseEngine.getState()];
          const p1 = poses[0] ?? poseEngine.getState();
          const p2 = poses[1];

          if (video && video.readyState >= 2 && !p1.demoMode) {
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

          // Calibration body frame guide(s)
          if (isLg) {
            ctx.lineWidth = 3;
            ctx.setLineDash([10, 8]);
            if (isTwoPlayer) {
              ctx.strokeStyle = p1.detected
                ? 'rgba(34, 211, 238, 0.85)'
                : 'rgba(255, 255, 255, 0.35)';
              ctx.strokeRect(w * 0.06, h * 0.08, w * 0.41, h * 0.84);

              ctx.strokeStyle = p2?.detected
                ? 'rgba(251, 146, 60, 0.85)'
                : 'rgba(255, 255, 255, 0.35)';
              ctx.strokeRect(w * 0.53, h * 0.08, w * 0.41, h * 0.84);
            } else {
              ctx.strokeStyle = p1.detected
                ? 'rgba(163, 230, 53, 0.7)'
                : 'rgba(255, 255, 255, 0.35)';
              ctx.strokeRect(w * 0.24, h * 0.08, w * 0.52, h * 0.86);
            }
            ctx.setLineDash([]);
          }

          // Draw live skeletons (P1 cyan/lime, P2 orange)
          drawSkeleton(ctx, p1, 0, w, h, isLg, isTwoPlayer);
          if (isTwoPlayer && p2) {
            drawSkeleton(ctx, p2, 1, w, h, isLg, true);
          }

          // Status pills
          if (isTwoPlayer) {
            const drawSlotPill = (
              x: number,
              slot: 0 | 1,
              pose?: PoseState
            ) => {
              const detected = Boolean(pose?.detected);
              const tag = slot === 0 ? 'P1' : 'P2';
              const stance = !detected
                ? 'WARTEN'
                : pose?.stance === 'jumping' || pose?.handsRaisedJump
                  ? 'SPRUNG!'
                  : pose?.stance === 'ducking'
                    ? 'DUCKEN!'
                    : 'BEREIT';
              ctx.fillStyle = 'rgba(9, 17, 26, 0.82)';
              ctx.beginPath();
              ctx.roundRect(x, h - 26, 108, 20, 8);
              ctx.fill();
              ctx.fillStyle = detected
                ? slot === 0
                  ? '#22d3ee'
                  : '#fb923c'
                : '#fb7185';
              ctx.font = '800 10px Nunito, sans-serif';
              ctx.fillText(`${tag}: ${stance}`, x + 8, h - 12);
            };
            drawSlotPill(8, 0, p1);
            drawSlotPill(w - 116, 1, p2);
          } else {
            const label = !p1.detected
              ? 'KEIN SPIELER'
              : p1.stance === 'jumping' || p1.handsRaisedJump
                ? 'SPRUNG!'
                : p1.stance === 'ducking'
                  ? 'DUCKEN!'
                  : 'BEREIT';
            ctx.fillStyle = 'rgba(9, 17, 26, 0.78)';
            ctx.beginPath();
            ctx.roundRect(8, h - 28, 102, 20, 10);
            ctx.fill();
            ctx.fillStyle = p1.detected ? '#bef264' : '#fb7185';
            ctx.font = '800 11px Nunito, sans-serif';
            ctx.fillText(label, 16, h - 14);
          }
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [visible, size, playerMode]);

  if (!visible) return null;

  const dims =
    size === 'lg'
      ? 'w-full max-w-[540px] aspect-video'
      : 'w-44 sm:w-52 aspect-video';

  return (
    <div
      className={`overflow-hidden rounded-2xl border-2 border-[#ffe36e]/70 bg-slate-950/90 shadow-2xl ${dims} ${className}`}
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
