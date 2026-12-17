import React, { useEffect, useRef, useState } from 'react';
import { poseEngine, LM } from '../tracking/PoseEngine';
import type { PlayerMode, PoseState, ZoneStatus } from '../types/game';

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

function isZoneAlert(status?: ZoneStatus): boolean {
  return status === 'too-center' || status === 'too-edge';
}

function getZoneHintText(
  isTwoPlayer: boolean,
  p1: PoseState,
  p2?: PoseState
): string | null {
  const p1Bad = p1.detected && isZoneAlert(p1.zoneStatus);
  const p2Bad = isTwoPlayer && Boolean(p2?.detected && isZoneAlert(p2.zoneStatus));
  if (!p1Bad && !p2Bad) return null;

  const hints: string[] = [];
  if (p1Bad) {
    hints.push(
      p1.zoneMessage ||
        (p1.zoneStatus === 'too-center'
          ? 'Spieler 1 etwas nach links'
          : 'Spieler 1 etwas weiter ins Bild')
    );
  }
  if (p2Bad && p2) {
    hints.push(
      p2.zoneMessage ||
        (p2.zoneStatus === 'too-center'
          ? 'Spieler 2 etwas nach rechts'
          : 'Spieler 2 etwas weiter ins Bild')
    );
  }
  return hints.join(' • ');
}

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

  const zoneAlert = isZoneAlert(pose.zoneStatus);
  const baseColor = zoneAlert
    ? '#fb7185'
    : isTwoPlayer
      ? slot === 0
        ? '#22d3ee' // P1 Cyan/Lime
        : '#fb923c' // P2 Orange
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

    ctx.fillStyle = zoneAlert ? '#e11d48' : slot === 0 ? '#0891b2' : '#ea580c';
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

function drawTwoPlayerZones(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isLg: boolean,
  p1: PoseState,
  p2: PoseState | undefined,
  pulse: number
): void {
  const p1Alert = p1.detected && isZoneAlert(p1.zoneStatus);
  const p2Alert = Boolean(p2?.detected && isZoneAlert(p2.zoneStatus));
  const centerAlert =
    (p1.detected && p1.zoneStatus === 'too-center') ||
    Boolean(p2?.detected && p2.zoneStatus === 'too-center');

  // Left (0.02..0.47) & Right (0.53..0.98) play-area boxes in lg / calibration view
  if (isLg) {
    ctx.save();
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);

    // P1 Left Zone (Cyan/Lime)
    ctx.strokeStyle = p1Alert
      ? `rgba(244, 63, 94, ${0.7 + 0.3 * pulse})`
      : p1.detected
        ? 'rgba(34, 211, 238, 0.9)'
        : 'rgba(163, 230, 53, 0.45)';
    ctx.fillStyle = p1Alert
      ? `rgba(244, 63, 94, ${0.08 + 0.08 * pulse})`
      : p1.detected
        ? 'rgba(34, 211, 238, 0.06)'
        : 'rgba(15, 23, 42, 0.08)';
    ctx.fillRect(w * 0.02, h * 0.08, w * 0.45, h * 0.83);
    ctx.strokeRect(w * 0.02, h * 0.08, w * 0.45, h * 0.83);

    // P2 Right Zone (Orange)
    ctx.strokeStyle = p2Alert
      ? `rgba(244, 63, 94, ${0.7 + 0.3 * pulse})`
      : p2?.detected
        ? 'rgba(251, 146, 60, 0.9)'
        : 'rgba(251, 146, 60, 0.45)';
    ctx.fillStyle = p2Alert
      ? `rgba(244, 63, 94, ${0.08 + 0.08 * pulse})`
      : p2?.detected
        ? 'rgba(251, 146, 60, 0.06)'
        : 'rgba(15, 23, 42, 0.08)';
    ctx.fillRect(w * 0.53, h * 0.08, w * 0.45, h * 0.83);
    ctx.strokeRect(w * 0.53, h * 0.08, w * 0.45, h * 0.83);

    ctx.restore();
  }

  // Centered 2P target-center lines & "Mitte P1" (26%) / "Mitte P2" (74%) markers
  const targets: { x: number; label: string; color: string; bg: string; border: string }[] = [
    {
      x: w * 0.26,
      label: 'Mitte P1',
      color: 'rgba(34, 211, 238, 0.55)',
      bg: 'rgba(8, 51, 68, 0.84)',
      border: 'rgba(34, 211, 238, 0.78)',
    },
    {
      x: w * 0.74,
      label: 'Mitte P2',
      color: 'rgba(251, 146, 60, 0.55)',
      bg: 'rgba(67, 20, 7, 0.84)',
      border: 'rgba(251, 146, 60, 0.78)',
    },
  ];
  ctx.save();
  for (const t of targets) {
    // Subtle vertical center-target line
    ctx.strokeStyle = t.color;
    ctx.lineWidth = isLg ? 1.8 : 1.2;
    ctx.setLineDash(isLg ? [5, 6] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(t.x, isLg ? 25 : 17);
    ctx.lineTo(t.x, h - (isLg ? 32 : 28));
    ctx.stroke();
    ctx.setLineDash([]);

    // Top & bottom center-target ticks
    ctx.strokeStyle = t.border;
    ctx.lineWidth = isLg ? 2 : 1.4;
    ctx.beginPath();
    ctx.moveTo(t.x - (isLg ? 6 : 4), h - (isLg ? 32 : 28));
    ctx.lineTo(t.x + (isLg ? 6 : 4), h - (isLg ? 32 : 28));
    ctx.stroke();

    // Compact "Mitte P1" / "Mitte P2" chip at top of each zone
    const tagW = isLg ? 58 : 44;
    const tagH = isLg ? 16 : 12;
    const tagX = t.x - tagW * 0.5;
    const tagY = isLg ? 5 : 3;
    ctx.fillStyle = t.bg;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 5);
    ctx.fill();
    ctx.strokeStyle = t.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${isLg ? 9.5 : 7}px Nunito, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(t.label, t.x, tagY + (isLg ? 11.2 : 8.5));
  }
  ctx.textAlign = 'left';
  ctx.restore();

  // 6% Center Safety Buffer Strip (0.47..0.53)
  const bufX = w * 0.47;
  const bufW = w * 0.06;
  ctx.save();
  ctx.fillStyle = centerAlert
    ? `rgba(239, 68, 68, ${0.22 + 0.2 * pulse})`
    : 'rgba(239, 68, 68, 0.11)';
  ctx.fillRect(bufX, 0, bufW, h);

  // Zone boundary ticks at 0.47, 0.53 and outer edges (0.02, 0.98)
  const tickLen = isLg ? 10 : 6;
  ctx.strokeStyle = centerAlert
    ? `rgba(251, 113, 133, ${0.75 + 0.25 * pulse})`
    : 'rgba(251, 191, 36, 0.75)';
  ctx.lineWidth = isLg ? 2 : 1.5;
  for (const bx of [w * 0.02, w * 0.47, w * 0.53, w * 0.98]) {
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx, tickLen);
    ctx.moveTo(bx, h - tickLen);
    ctx.lineTo(bx, h);
    ctx.stroke();
  }

  // Dashed red-amber center divider line at 50%
  if (centerAlert) {
    ctx.shadowColor = 'rgba(239, 68, 68, 0.95)';
    ctx.shadowBlur = isLg ? 16 : 9;
  }
  ctx.lineWidth = isLg ? 3 : 2;
  ctx.setLineDash(isLg ? [9, 6] : [6, 5]);
  ctx.strokeStyle = centerAlert
    ? `rgba(248, 113, 113, ${0.75 + 0.25 * pulse})`
    : 'rgba(239, 68, 68, 0.85)';
  ctx.beginPath();
  ctx.moveTo(w * 0.5, isLg ? 26 : 18);
  ctx.lineTo(w * 0.5, h - (isLg ? 8 : 6));
  ctx.stroke();

  // Alternating amber accent dashes for high-contrast visibility
  ctx.lineDashOffset = isLg ? 7.5 : 5.5;
  ctx.strokeStyle = centerAlert ? '#fde047' : 'rgba(250, 204, 21, 0.85)';
  ctx.beginPath();
  ctx.moveTo(w * 0.5, isLg ? 26 : 18);
  ctx.lineTo(w * 0.5, h - (isLg ? 8 : 6));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;

  // Top-center "NICHT ÜBERTRETEN" badge
  const label = 'NICHT ÜBERTRETEN';
  const pillW = isLg ? 132 : 94;
  const pillH = isLg ? 18 : 13;
  const pillX = w * 0.5 - pillW * 0.5;
  const pillY = isLg ? 5 : 3;
  ctx.fillStyle = centerAlert
    ? `rgba(220, 38, 38, ${0.88 + 0.12 * pulse})`
    : 'rgba(127, 29, 29, 0.88)';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 6);
  ctx.fill();
  ctx.strokeStyle = centerAlert ? '#fde047' : 'rgba(251, 191, 36, 0.75)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#fef08a';
  ctx.font = `900 ${isLg ? 10 : 7.5}px Nunito, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, w * 0.5, pillY + (isLg ? 12.5 : 9.2));
  ctx.textAlign = 'left';
  ctx.restore();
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
  const [zoneAlertActive, setZoneAlertActive] = useState(false);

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
          const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.012);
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

          const hintText = getZoneHintText(isTwoPlayer, p1, p2);
          const hasAlert = Boolean(hintText);
          setZoneAlertActive((prev) => (prev === hasAlert ? prev : hasAlert));

          // Play-area guides & 2P center divider
          if (isTwoPlayer) {
            drawTwoPlayerZones(ctx, w, h, isLg, p1, p2, pulse);
          } else if (isLg) {
            const p1Alert = p1.detected && isZoneAlert(p1.zoneStatus);
            ctx.save();
            ctx.lineWidth = 3;
            ctx.setLineDash([10, 8]);
            ctx.strokeStyle = p1Alert
              ? `rgba(244, 63, 94, ${0.7 + 0.3 * pulse})`
              : p1.detected
                ? 'rgba(163, 230, 53, 0.75)'
                : 'rgba(255, 255, 255, 0.35)';
            ctx.strokeRect(w * 0.06, h * 0.08, w * 0.88, h * 0.84);
            ctx.setLineDash([]);
            ctx.restore();
          }

          // Draw live skeletons (P1 cyan/lime, P2 orange)
          drawSkeleton(ctx, p1, 0, w, h, isLg, isTwoPlayer);
          if (isTwoPlayer && p2) {
            drawSkeleton(ctx, p2, 1, w, h, isLg, true);
          }

          // Subtle pulsing red border + compact German hint chip when outside safe zone
          if (hintText) {
            ctx.save();
            ctx.strokeStyle = `rgba(239, 68, 68, ${0.55 + 0.45 * pulse})`;
            ctx.lineWidth = isLg ? 8 : 5;
            ctx.strokeRect(
              ctx.lineWidth * 0.5,
              ctx.lineWidth * 0.5,
              w - ctx.lineWidth,
              h - ctx.lineWidth
            );

            ctx.font = `900 ${isLg ? 11.5 : 8.5}px Nunito, sans-serif`;
            const textW = Math.min(w - 24, ctx.measureText(hintText).width + 18);
            const chipH = isLg ? 22 : 16;
            const chipX = w * 0.5 - textW * 0.5;
            const chipY = isLg ? h - 27 : isTwoPlayer ? 19 : 6;
            ctx.fillStyle = 'rgba(153, 27, 27, 0.92)';
            ctx.beginPath();
            ctx.roundRect(chipX, chipY, textW, chipH, 8);
            ctx.fill();
            ctx.strokeStyle = '#fca5a5';
            ctx.lineWidth = 1.2;
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText(
              hintText,
              w * 0.5,
              chipY + (isLg ? 14.5 : 11),
              textW - 10
            );
            ctx.textAlign = 'left';
            ctx.restore();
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
              const zoneBad = detected && isZoneAlert(pose?.zoneStatus);
              const stance = !detected
                ? 'WARTEN'
                : pose?.zoneStatus === 'too-center'
                  ? 'ZU NAH!'
                  : pose?.zoneStatus === 'too-edge'
                    ? 'ZU WEIT!'
                    : pose?.stance === 'jumping' || pose?.handsRaisedJump
                      ? 'SPRUNG!'
                      : pose?.stance === 'ducking'
                        ? 'DUCKEN!'
                        : 'BEREIT';
              ctx.fillStyle = zoneBad
                ? 'rgba(127, 29, 29, 0.9)'
                : 'rgba(9, 17, 26, 0.82)';
              ctx.beginPath();
              ctx.roundRect(x, h - 26, 108, 20, 8);
              ctx.fill();
              ctx.fillStyle = zoneBad
                ? '#fde047'
                : detected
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
            const zoneBad = p1.detected && isZoneAlert(p1.zoneStatus);
            const label = !p1.detected
              ? 'KEIN SPIELER'
              : p1.zoneStatus === 'too-edge'
                ? 'ZU WEIT AUSSEN!'
                : p1.stance === 'jumping' || p1.handsRaisedJump
                  ? 'SPRUNG!'
                  : p1.stance === 'ducking'
                    ? 'DUCKEN!'
                    : 'BEREIT';
            ctx.fillStyle = zoneBad
              ? 'rgba(127, 29, 29, 0.9)'
              : 'rgba(9, 17, 26, 0.78)';
            ctx.beginPath();
            ctx.roundRect(8, h - 28, zoneBad ? 122 : 102, 20, 10);
            ctx.fill();
            ctx.fillStyle = zoneBad
              ? '#fde047'
              : p1.detected
                ? '#bef264'
                : '#fb7185';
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
      className={`overflow-hidden rounded-2xl border-2 transition-colors bg-slate-950/90 shadow-2xl ${
        zoneAlertActive
          ? 'border-red-500 ring-2 ring-red-500/75 shadow-red-900/50'
          : 'border-[#ffe36e]/70'
      } ${dims} ${className}`}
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
