import React, { useEffect, useState } from 'react';
import { Maximize2, RotateCw, ArrowLeft, Smartphone } from 'lucide-react';
import {
  enterLandscapeFullscreen,
  isFullscreenActive,
  isLandscapeViewport,
  supportsFullscreenApi,
} from '../utils/fullscreen';
import { soundEngine } from '../audio/SoundEngine';

interface LandscapeFullscreenGateProps {
  /** Whether the gate is currently blocking before/during gameplay */
  active: boolean;
  /** Title shown on the prompt (e.g. "Reflex Ridge") */
  activityTitle: string;
  /** Called once device is in landscape AND fullscreen attempt completed */
  onReady: () => void;
  /** Optional cancel button to return to menu */
  onCancel?: () => void;
}

/**
 * Prompts the player to rotate their smartphone/tablet to landscape after
 * choosing their game/mode, and automatically launches true fullscreen
 * (hiding browser chrome) once in landscape.
 */
export const LandscapeFullscreenGate: React.FC<LandscapeFullscreenGateProps> = ({
  active,
  activityTitle,
  onReady,
  onCancel,
}) => {
  const [landscape, setLandscape] = useState<boolean>(isLandscapeViewport);
  const [needsTapForFullscreen, setNeedsTapForFullscreen] = useState(false);

  // Listen for orientation & resize changes
  useEffect(() => {
    if (!active) return;

    const check = () => {
      const nowLandscape = isLandscapeViewport();
      setLandscape(nowLandscape);
    };

    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, [active]);

  // As soon as device rotates into landscape, try entering fullscreen automatically
  useEffect(() => {
    if (!active || !landscape) {
      setNeedsTapForFullscreen(false);
      return;
    }

    let cancelled = false;
    const attempt = async () => {
      const entered = await enterLandscapeFullscreen();
      if (cancelled) return;

      if (entered || !supportsFullscreenApi()) {
        // Fullscreen active (or iPhone Safari where FS API isn't exposed -> proceed in clean 100dvh landscape)
        onReady();
      } else {
        // Browser blocked automatic fullscreen after orientation change -> ask for 1 quick tap
        setNeedsTapForFullscreen(true);
      }
    };

    void attempt();
    return () => {
      cancelled = true;
    };
  }, [active, landscape, onReady]);

  if (!active) return null;

  const handleTapFullscreenStart = async () => {
    soundEngine.unlock();
    soundEngine.playSelect();
    await enterLandscapeFullscreen();
    onReady();
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center p-6 bg-[radial-gradient(ellipse_at_center,_#163d4f_0%,_#08131c_75%)] text-center">
      <div className="adventure-card rounded-3xl p-7 sm:p-10 max-w-md w-full flex flex-col items-center gap-6">
        {!landscape ? (
          <>
            {/* Animated rotating phone graphic */}
            <div className="relative flex items-center justify-center w-28 h-28 rounded-3xl bg-lime-400/15 border-2 border-lime-400/40">
              <Smartphone className="w-14 h-14 text-lime-300 animate-[spin_2.4s_ease-in-out_infinite]" />
              <RotateCw className="w-6 h-6 text-amber-300 absolute -bottom-2 -right-2 bg-slate-950 rounded-full p-1 border border-amber-300/60" />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-lime-300">
                {activityTitle}
              </div>
              <h2 className="font-display text-3xl font-bold text-white leading-tight">
                Bitte ins Querformat drehen!
              </h2>
              <p className="text-slate-300 text-sm leading-relaxed">
                Lege dein Smartphone oder iPad quer (16:9). Sobald es im
                Querformat ist, startet das Spiel automatisch im{' '}
                <strong className="text-white">Vollbildmodus</strong> ohne
                Browser-Leiste.
              </p>
            </div>

            <div className="w-full px-4 py-3 rounded-2xl bg-slate-950/60 border border-white/10 text-xs text-slate-400">
              Achte darauf, dass die Ausrichtungssperre (Rotation Lock)
              deaktiviert ist.
            </div>
          </>
        ) : needsTapForFullscreen ? (
          <>
            <div className="w-20 h-20 rounded-3xl bg-lime-400/20 border-2 border-lime-400 flex items-center justify-center shadow-xl shadow-lime-500/20">
              <Maximize2 className="w-10 h-10 text-lime-300" />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-lime-300">
                Querformat erkannt!
              </div>
              <h2 className="font-display text-3xl font-bold text-white">
                Bereit fürs Vollbild
              </h2>
              <p className="text-slate-300 text-sm">
                Tippe einmal, um die Browser-Leiste komplett auszublenden und{' '}
                <strong className="text-white">{activityTitle}</strong> zu
                starten.
              </p>
            </div>

            <button
              onClick={() => void handleTapFullscreenStart()}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-lime-400 to-emerald-400 hover:brightness-110 text-slate-950 font-display font-bold text-2xl flex items-center justify-center gap-3 shadow-xl shadow-lime-500/25 cursor-pointer"
            >
              <Maximize2 className="w-6 h-6" />
              <span>VOLLBILD & STARTEN</span>
            </button>
          </>
        ) : (
          <div className="space-y-3 py-4">
            <Maximize2 className="w-10 h-10 text-lime-300 mx-auto animate-pulse" />
            <div className="font-display text-2xl font-bold text-white">
              Starte Vollbild...
            </div>
          </div>
        )}

        {onCancel && (
          <button
            onClick={onCancel}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-300 text-sm font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Zurück zur Auswahl</span>
          </button>
        )}
      </div>

      {!isFullscreenActive() && landscape && needsTapForFullscreen && (
        <button
          onClick={onReady}
          className="mt-4 text-xs text-slate-400 underline hover:text-slate-200 cursor-pointer"
        >
          Ohne Vollbild fortfahren
        </button>
      )}
    </div>
  );
};
