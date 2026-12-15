import React, { useEffect, useRef, useState } from 'react';
import { Hand } from 'lucide-react';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';

interface GestureCursorProps {
  enabled: boolean;
  dwellMs?: number;
}

/**
 * Kinect-Adventures-inspired hand cursor, upgraded to be snappy (~0.8s hover fill).
 * Finds any interactive DOM element marked with `data-gesture-target="true"`
 * and clicks it automatically once the circular ring fills.
 */
export const GestureCursor: React.FC<GestureCursorProps> = ({
  enabled,
  dwellMs = 820,
}) => {
  const [pos, setPos] = useState({ x: 0.5, y: 0.5, active: false });
  const [progress, setProgress] = useState(0);
  const [hovering, setHovering] = useState(false);

  const hoveredElRef = useRef<HTMLElement | null>(null);
  const hoverStartRef = useRef<number>(0);
  const lastTriggerRef = useRef<number>(0);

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
      setPos({ x, y, active });

      if (!active) {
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
      const target = el?.closest('[data-gesture-target="true"]') as HTMLElement | null;

      const now = performance.now();

      if (target && !target.hasAttribute('disabled')) {
        if (hoveredElRef.current !== target) {
          hoveredElRef.current?.removeAttribute('data-gesture-hover');
          hoveredElRef.current = target;
          target.setAttribute('data-gesture-hover', 'true');
          hoverStartRef.current = now;
          soundEngine.playHoverTick();
        }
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
      hoveredElRef.current?.removeAttribute('data-gesture-hover');
      hoveredElRef.current = null;
    };
  }, [enabled, dwellMs]);

  if (!enabled || !pos.active) return null;

  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <div
      className="fixed pointer-events-none z-50 -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
      style={{
        left: `${pos.x * 100}%`,
        top: `${pos.y * 100}%`,
      }}
    >
      <div className="relative flex items-center justify-center w-18 h-18">
        <svg className="w-18 h-18 -rotate-90 drop-shadow-[0_0_12px_rgba(163,230,53,0.65)]">
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="rgba(9, 17, 26, 0.55)"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="5"
          />
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="none"
            stroke={hovering ? '#bef264' : '#38bdf8'}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <Hand
          className={`absolute w-7 h-7 transition-transform ${
            hovering ? 'text-lime-300 scale-110' : 'text-sky-200'
          }`}
        />
      </div>
    </div>
  );
};
