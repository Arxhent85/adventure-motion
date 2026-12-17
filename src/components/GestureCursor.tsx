import React, { useEffect, useRef, useState } from 'react';
import { Hand, Check } from 'lucide-react';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';

interface GestureCursorProps {
  enabled: boolean;
  dwellMs?: number;
}

const EXIT_HYSTERESIS_PX = 24;
const FLICKER_GRACE_FRAMES = 2;

/**
 * Kinect-Adventures-inspired right-hand-only golden sun/compass cursor (~0.8s hover fill)
 * with sticky hover hysteresis, gentle button magnetism, and "Hand synchronisiert!" feedback.
 */
export const GestureCursor: React.FC<GestureCursorProps> = ({
  enabled,
  dwellMs = 820,
}) => {
  const [pos, setPos] = useState({ x: 0.5, y: 0.5, active: false });
  const [progress, setProgress] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [showSyncedToast, setShowSyncedToast] = useState(false);

  const hoveredElRef = useRef<HTMLElement | null>(null);
  const hoverStartRef = useRef<number>(0);
  const lastTriggerRef = useRef<number>(0);
  const missFramesRef = useRef<number>(0);
  const prevSyncedRef = useRef<boolean>(false);
  const syncedToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      if (hoveredElRef.current) {
        hoveredElRef.current.removeAttribute('data-gesture-hover');
        hoveredElRef.current = null;
      }
      setProgress(0);
      setHovering(false);
      return;
    }

    const unsub = poseEngine.onUpdate((pose) => {
      const { active, x, y } = pose.cursor;

      // Trigger brief "Hand synchronisiert!" pill when camera right-hand anchor locks in
      const isSynced = Boolean(pose.cursorSynced);
      if (!pose.demoMode && isSynced && !prevSyncedRef.current) {
        setShowSyncedToast(true);
        if (syncedToastTimerRef.current !== null) {
          window.clearTimeout(syncedToastTimerRef.current);
        }
        syncedToastTimerRef.current = window.setTimeout(() => {
          setShowSyncedToast(false);
          syncedToastTimerRef.current = null;
        }, 1700);
      }
      prevSyncedRef.current = isSynced;

      if (!active) {
        setPos({ x, y, active: false });
        if (hoveredElRef.current) {
          hoveredElRef.current.removeAttribute('data-gesture-hover');
          hoveredElRef.current = null;
        }
        setProgress(0);
        setHovering(false);
        return;
      }

      const px = x * window.innerWidth;
      const py = y * window.innerHeight;
      const el = document.elementFromPoint(px, py) as HTMLElement | null;
      let target = el?.closest('[data-gesture-target="true"]') as HTMLElement | null;

      // Sticky hover hysteresis: keep current hovered button locked until cursor exits by > 24px
      if (!target && hoveredElRef.current && hoveredElRef.current.isConnected) {
        const rect = hoveredElRef.current.getBoundingClientRect();
        const insideBuffer =
          px >= rect.left - EXIT_HYSTERESIS_PX &&
          px <= rect.right + EXIT_HYSTERESIS_PX &&
          py >= rect.top - EXIT_HYSTERESIS_PX &&
          py <= rect.bottom + EXIT_HYSTERESIS_PX;
        if (insideBuffer && !hoveredElRef.current.hasAttribute('disabled')) {
          target = hoveredElRef.current;
          missFramesRef.current = 0;
        } else if (missFramesRef.current < FLICKER_GRACE_FRAMES) {
          // 1-2 frame flicker retention so brief tracking jitter never resets dwell progress
          missFramesRef.current += 1;
          target = hoveredElRef.current;
        }
      }

      const now = performance.now();

      if (target && !target.hasAttribute('disabled')) {
        missFramesRef.current = 0;
        if (hoveredElRef.current !== target) {
          hoveredElRef.current?.removeAttribute('data-gesture-hover');
          hoveredElRef.current = target;
          target.setAttribute('data-gesture-hover', 'true');
          hoverStartRef.current = now;
          soundEngine.playHoverTick();
        }

        // Gentle magnetic attraction: softly damp cursor toward button center while dwelling
        const rect = target.getBoundingClientRect();
        const cx = (rect.left + rect.width * 0.5) / Math.max(1, window.innerWidth);
        const cy = (rect.top + rect.height * 0.5) / Math.max(1, window.innerHeight);
        const magX = x + (cx - x) * 0.35;
        const magY = y + (cy - y) * 0.35;
        setPos({ x: magX, y: magY, active: true });
        setHovering(true);

        if (now - lastTriggerRef.current > 650) {
          const elapsed = now - hoverStartRef.current;
          const pct = Math.min(1, elapsed / dwellMs);
          setProgress(pct);

          if (pct >= 1) {
            lastTriggerRef.current = now;
            hoverStartRef.current = now + 9999;
            setProgress(0);
            soundEngine.playSelect();
            target.click();
          }
        }
      } else {
        missFramesRef.current = 0;
        setPos({ x, y, active: true });
        if (hoveredElRef.current) {
          hoveredElRef.current.removeAttribute('data-gesture-hover');
          hoveredElRef.current = null;
        }
        setHovering(false);
        setProgress(0);
      }
    });

    return () => {
      unsub();
      if (syncedToastTimerRef.current !== null) {
        window.clearTimeout(syncedToastTimerRef.current);
        syncedToastTimerRef.current = null;
      }
      hoveredElRef.current?.removeAttribute('data-gesture-hover');
      hoveredElRef.current = null;
    };
  }, [enabled, dwellMs]);

  if (!enabled) return null;

  const radius = 27;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <>
      {showSyncedToast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#15803d]/95 border-2 border-[#bef264] text-[#fffbeb] text-xs font-black tracking-wide shadow-lg">
            <Check className="w-3.5 h-3.5 text-[#bef264]" />
            <span>Hand synchronisiert!</span>
          </div>
        </div>
      )}

      {pos.active && (
        <div
          className="fixed pointer-events-none z-50 -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
          style={{
            left: `${pos.x * 100}%`,
            top: `${pos.y * 100}%`,
          }}
        >
          <div className="relative flex items-center justify-center w-20 h-20">
            <svg
              viewBox="0 0 80 80"
              className="w-20 h-20 -rotate-90 drop-shadow-[0_4px_12px_rgba(58,27,7,0.55)]"
            >
              {/* Outer carved brass bezel */}
              <circle
                cx="40"
                cy="40"
                r={radius + 4}
                fill="rgba(58, 28, 8, 0.72)"
                stroke="#ffe36e"
                strokeWidth="2.5"
              />
              {/* Compass cardinal ticks */}
              <line x1="40" y1="6" x2="40" y2="11" stroke="#ffe36e" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="40" y1="69" x2="40" y2="74" stroke="#ffe36e" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="6" y1="40" x2="11" y2="40" stroke="#ffe36e" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="69" y1="40" x2="74" y2="40" stroke="#ffe36e" strokeWidth="2.5" strokeLinecap="round" />
              {/* Warm cream inner medallion */}
              <circle
                cx="40"
                cy="40"
                r={radius - 3}
                fill={hovering ? 'rgba(255, 248, 220, 0.92)' : 'rgba(255, 248, 230, 0.78)'}
              />
              {/* Track ring */}
              <circle
                cx="40"
                cy="40"
                r={radius}
                fill="none"
                stroke="rgba(122, 68, 31, 0.45)"
                strokeWidth="6"
              />
              {/* Golden dwell progress arc */}
              <circle
                cx="40"
                cy="40"
                r={radius}
                fill="none"
                stroke={hovering ? '#22b155' : '#ffc82c'}
                strokeWidth="6.5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <Hand
              className={`absolute w-7 h-7 transition-transform ${
                hovering
                  ? 'text-[#15803d] scale-115'
                  : 'text-[#7a441f]'
              }`}
            />
            {/* Small "R" right-hand indicator badge */}
            <span className="absolute bottom-1 right-1 w-5 h-5 rounded-full bg-[#3a1c08] border border-[#ffe36e] text-[#ffe36e] text-[10px] font-black flex items-center justify-center shadow">
              R
            </span>
          </div>
        </div>
      )}
    </>
  );
};
