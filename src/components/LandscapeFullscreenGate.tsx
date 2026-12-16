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
    'Tipp: Lehne dich zum Ausweichen, springe oder hebe beide Hände über blaue Schranken und ducke dich unter rote Balken.',
  'river-rush':
    'Tipp: Lehne dich zum Steuern, springe oder hebe beide Hände für Rampen & Wasserfälle und breite die Arme für Pins aus!',
  '20000-leaks':
    'Tipp: Halte Risse in der Tiefsee-Glaskammer mit Händen, Füßen & Kopf dicht, bis die Anzeige voll ist!',
  rallyball:
    'Tipp: Schlage die Energiebälle mit Händen, Füßen & Kopf zurück gegen die Zielblöcke — löse Multi-Ball-Ketten aus!',
  'space-pop':
    'Tipp: Flattere mit den Armen zum Aufsteigen, breite die Arme zum Schweben aus und lasse alle Zero-G-Blasen platzen!',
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

  const handleTapFullscreenStart = () => {
    soundEngine.unlock();
    soundEngine.playSelect();
    // Call enterLandscapeFullscreen synchronously in click handler
    void enterLandscapeFullscreen().then(() => {
      onReady();
    });
  };

  return (
    <div className="fixed inset-0 z-50 w-full h-[100dvh] overflow-hidden flex flex-col items-center justify-center p-3 sm:p-5 bg-gradient-to-b from-[#1aa7ec]/95 via-[#0f7cc4]/95 to-[#0a528a]/95 backdrop-blur-sm text-center">
      <div className="max-w-md w-full max-h-full flex flex-col justify-center gap-2 sm:gap-3.5 min-h-0">
        {/* Carved Wood Header */}
        <div className="adv-wood-panel shrink-0 rounded-2xl px-4 py-2 sm:py-2.5 flex items-center justify-center gap-2">
          {isRiver ? (
            <Waves className="w-5 h-5 text-[#7ed6ff] shrink-0" />
          ) : (
            <Mountain className="w-5 h-5 text-[#ffe36e] shrink-0" />
          )}
          <span className="adv-title-emboss-sm text-lg sm:text-xl uppercase text-[#fff8e6] truncate">
            {activityTitle}
          </span>
        </div>

        {/* Scrapbook Parchment Gate Card */}
        <div className="relative adv-parchment-card adv-map-lines adv-stitched rounded-2xl sm:rounded-3xl p-4 sm:p-6 flex flex-col items-center gap-2.5 sm:gap-4 -rotate-[0.4deg]">
          <span
            aria-hidden="true"
            className={`adv-tape -top-2.5 left-10 -rotate-3 ${
              isRiver ? 'adv-tape-sky' : 'adv-tape-coral'
            }`}
          />
          <span
            aria-hidden="true"
            className="adv-pin adv-pin-gold top-2.5 right-3"
          />

          {!landscape ? (
            <>
              <div className="relative z-10 flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[#ffe36e]/35 border-[3px] border-[#9c642e]">
                <Smartphone className="w-9 h-9 sm:w-11 sm:h-11 text-[#7a441f] animate-[spin_2.4s_ease-in-out_infinite]" />
                <RotateCw className="w-5 h-5 text-[#fff8e6] absolute -bottom-2 -right-2 bg-[#f05a28] rounded-full p-1 border-2 border-[#522b11]" />
              </div>

              <div className="relative z-10 space-y-1">
                <span className="adv-stamp adv-stamp-coral">QUERFORMAT</span>
                <h2
                  className="font-display text-[#3b200c] leading-tight"
                  style={{ fontSize: 'clamp(1.25rem, 4vh, 1.85rem)' }}
                >
                  Bitte ins Querformat drehen!
                </h2>
                <p className="text-[#5c3618] font-bold text-xs sm:text-sm leading-snug">
                  Lege dein Smartphone oder iPad quer (16:9). Danach startet{' '}
                  <strong className="text-[#3b200c]">{activityTitle}</strong>{' '}
                  automatisch im Vollbildmodus.
                </p>
              </div>

              <div className="relative z-10 w-full px-3 py-2 rounded-xl bg-[#f5e6c4] border-2 border-[#c99d62] text-[11px] sm:text-xs font-bold text-[#5c3618] space-y-0.5">
                <div>{DISCIPLINE_HINTS[discipline]}</div>
                <div className="text-[#7a441f] font-semibold">
                  Achte darauf, dass die Ausrichtungssperre deaktiviert ist.
                </div>
              </div>
            </>
          ) : needsTapForFullscreen ? (
            <>
              <div className="relative z-10 flex items-center gap-3">
                <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-[#ffc82c]/35 border-[3px] border-[#8f4904] flex items-center justify-center shadow-md shrink-0">
                  <Maximize2 className="w-6 h-6 sm:w-8 sm:h-8 text-[#7a441f]" />
                </div>
                <div className="text-left">
                  <span className="adv-stamp adv-stamp-emerald">
                    QUERFORMAT BEREIT
                  </span>
                  <h2
                    className="font-display text-[#3b200c] leading-tight mt-0.5"
                    style={{ fontSize: 'clamp(1.15rem, 3.8vh, 1.75rem)' }}
                  >
                    Bereit fürs Vollbild
                  </h2>
                </div>
              </div>

              <div className="relative z-10 w-full px-3 py-2 rounded-xl bg-[#f5e6c4] border-2 border-[#c99d62] text-[11px] sm:text-xs font-bold text-[#5c3618]">
                {DISCIPLINE_HINTS[discipline]}
              </div>

              <button
                type="button"
                onClick={handleTapFullscreenStart}
                className={`relative z-10 w-full py-2.5 sm:py-3.5 adv-btn ${
                  isRiver ? 'adv-btn-emerald' : 'adv-btn-gold'
                }`}
                style={{ fontSize: 'clamp(1rem, 3.2vh, 1.45rem)' }}
              >
                <Maximize2 className="w-5 h-5 sm:w-6 sm:h-6" />
                <span>VOLLBILD &amp; STARTEN</span>
              </button>
            </>
          ) : (
            <div className="relative z-10 space-y-2 py-3">
              <Maximize2 className="w-9 h-9 text-[#0b6fb8] mx-auto animate-pulse" />
              <div className="font-display text-xl sm:text-2xl text-[#3b200c]">
                Starte {activityTitle}...
              </div>
            </div>
          )}

          <div className="relative z-10 flex items-center justify-center gap-3 flex-wrap">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="adv-btn adv-btn-wood px-4 py-1.5 text-xs sm:text-sm"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Zurück</span>
              </button>
            )}

            {!isFullscreenActive() && landscape && needsTapForFullscreen && (
              <button
                type="button"
                onClick={onReady}
                className="text-xs font-extrabold text-[#7a441f] underline hover:text-[#3b200c] cursor-pointer"
              >
                Ohne Vollbild fortfahren
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
