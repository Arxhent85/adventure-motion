import React, { useEffect, useState } from 'react';
import {
  Maximize2,
  RotateCw,
  ArrowLeft,
  Smartphone,
  Mountain,
  Waves,
} from 'lucide-react';
import type { PlayableDisciplineId } from '../types/game';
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
  /** Title shown on the prompt (e.g. "Reflex Ridge" or "River Rush") */
  activityTitle: string;
  /** Selected playable discipline for tailored hints & accent styling */
  discipline?: PlayableDisciplineId;
  /** Called once device is in landscape AND fullscreen attempt completed */
  onReady: () => void;
  /** Optional cancel button to return to menu */
  onCancel?: () => void;
}

const DISCIPLINE_HINTS: Record<PlayableDisciplineId, string> = {
  'reflex-ridge':
    'Tipp: Lehne dich zum Ausweichen, springe über blaue Schranken und ducke dich unter rote Balken.',
  'river-rush':
    'Tipp: Lehne dich zum Steuern, springe über Rampen & Felsen, ducke dich unter Brücken und breite die Arme für Pins aus!',
};

/**
 * Prompts the player to rotate their smartphone/tablet to landscape after
 * choosing their game/mode, and launches fullscreen once in landscape.
 */
export const LandscapeFullscreenGate: React.FC<LandscapeFullscreenGateProps> = ({
  active,
  activityTitle,
  discipline = 'reflex-ridge',
  onReady,
  onCancel,
}) => {
  const [landscape, setLandscape] = useState<boolean>(isLandscapeViewport);
  const [needsTapForFullscreen, setNeedsTapForFullscreen] = useState(false);

  const isRiver = discipline === 'river-rush';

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
        onReady();
      } else {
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
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center p-6 bg-gradient-to-b from-[#1aa7ec]/95 via-[#0f7cc4]/95 to-[#0a528a]/95 backdrop-blur-sm text-center">
      <div className="max-w-md w-full space-y-4">
        {/* Carved Wood Header */}
        <div className="adv-wood-panel rounded-2xl px-5 py-3 flex items-center justify-center gap-2">
          {isRiver ? (
            <Waves className="w-5 h-5 text-[#7ed6ff]" />
          ) : (
            <Mountain className="w-5 h-5 text-[#ffe36e]" />
          )}
          <span className="adv-title-emboss-sm text-xl uppercase text-[#fff8e6]">
            {activityTitle}
          </span>
        </div>

        {/* Parchment Gate Card */}
        <div className="adv-parchment-card rounded-3xl p-6 sm:p-8 flex flex-col items-center gap-5">
          {!landscape ? (
            <>
              <div className="relative flex items-center justify-center w-24 h-24 rounded-3xl bg-[#ffe36e]/35 border-[3px] border-[#9c642e]">
                <Smartphone className="w-12 h-12 text-[#7a441f] animate-[spin_2.4s_ease-in-out_infinite]" />
                <RotateCw className="w-6 h-6 text-[#fff8e6] absolute -bottom-2 -right-2 bg-[#f05a28] rounded-full p-1 border-2 border-[#522b11]" />
              </div>

              <div className="space-y-2">
                <h2 className="font-display text-3xl text-[#3b200c] leading-tight">
                  Bitte ins Querformat drehen!
                </h2>
                <p className="text-[#5c3618] font-bold text-sm leading-relaxed">
                  Lege dein Smartphone oder iPad quer (16:9). Danach startet{' '}
                  <strong className="text-[#3b200c]">{activityTitle}</strong>{' '}
                  automatisch im Vollbildmodus.
                </p>
              </div>

              <div className="w-full px-4 py-3 rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-xs font-bold text-[#5c3618] space-y-1">
                <div>{DISCIPLINE_HINTS[discipline]}</div>
                <div className="text-[#7a441f] font-semibold">
                  Achte darauf, dass die Ausrichtungssperre deaktiviert ist.
                </div>
              </div>
            </>
          ) : needsTapForFullscreen ? (
            <>
              <div className="w-20 h-20 rounded-3xl bg-[#ffc82c]/35 border-[3px] border-[#8f4904] flex items-center justify-center shadow-md">
                <Maximize2 className="w-10 h-10 text-[#7a441f]" />
              </div>

              <div className="space-y-2">
                <div className="text-xs font-extrabold uppercase tracking-widest text-[#15803d]">
                  Querformat erkannt!
                </div>
                <h2 className="font-display text-3xl text-[#3b200c]">
                  Bereit fürs Vollbild
                </h2>
                <p className="text-[#5c3618] font-bold text-sm">
                  Tippe einmal, um <strong>{activityTitle}</strong> im
                  Vollbildmodus zu starten.
                </p>
              </div>

              <div className="w-full px-4 py-2.5 rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-xs font-bold text-[#5c3618]">
                {DISCIPLINE_HINTS[discipline]}
              </div>

              <button
                onClick={() => void handleTapFullscreenStart()}
                className={`w-full py-4 text-2xl adv-btn ${
                  isRiver ? 'adv-btn-emerald' : 'adv-btn-gold'
                }`}
              >
                <Maximize2 className="w-6 h-6" />
                <span>VOLLBILD &amp; STARTEN</span>
              </button>
            </>
          ) : (
            <div className="space-y-3 py-4">
              <Maximize2 className="w-10 h-10 text-[#0b6fb8] mx-auto animate-pulse" />
              <div className="font-display text-2xl text-[#3b200c]">
                Starte {activityTitle}...
              </div>
            </div>
          )}

          {onCancel && (
            <button
              onClick={onCancel}
              className="adv-btn adv-btn-wood px-5 py-2 text-sm"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Zurück zur Auswahl</span>
            </button>
          )}
        </div>
      </div>

      {!isFullscreenActive() && landscape && needsTapForFullscreen && (
        <button
          onClick={onReady}
          className="mt-4 text-xs font-bold text-[#fff8e6] underline hover:text-[#ffe36e] cursor-pointer"
        >
          Ohne Vollbild fortfahren
        </button>
      )}
    </div>
  );
};
