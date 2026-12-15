import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Play,
  Compass,
  Tv,
  ShieldCheck,
  Volume2,
  VolumeX,
  RefreshCw,
  AlertTriangle,
  Sparkles,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { CameraFacing } from '../types/game';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import {
  isFullscreenActive,
  subscribeFullscreenChange,
  toggleFullscreen,
} from '../utils/fullscreen';

interface LandingScreenProps {
  onReady: (isDemo: boolean) => void;
  muted: boolean;
  onToggleMute: () => void;
}

export const LandingScreen: React.FC<LandingScreenProps> = ({
  onReady,
  muted,
  onToggleMute,
}) => {
  const [facing, setFacing] = useState<CameraFacing>('user');
  const [loadingMsg, setLoadingMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fsActive, setFsActive] = useState<boolean>(isFullscreenActive);
  const [fsToast, setFsToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = subscribeFullscreenChange((active) => {
      setFsActive(active);
    });
    return () => {
      unsub();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    setFsToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setFsToast(null);
      toastTimerRef.current = null;
    }, 4200);
  };

  const handleToggleFullscreen = () => {
    soundEngine.unlock();
    soundEngine.playHoverTick();
    // Call toggleFullscreen synchronously inside click handler
    void toggleFullscreen().then((res) => {
      setFsActive(res.active);
      if ((res.unsupported || !res.ok) && res.message) {
        showToast(res.message);
      }
    });
  };

  const handleStartCamera = async () => {
    soundEngine.unlock();
    soundEngine.playSelect();
    setErrorMsg(null);
    setLoadingMsg('Initialisiere Kamera...');
    try {
      await poseEngine.startCamera(facing, (msg) => setLoadingMsg(msg));
      onReady(false);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Kamera konnte nicht gestartet werden.';
      setErrorMsg(msg);
      setLoadingMsg(null);
    }
  };

  const handleStartDemo = () => {
    soundEngine.unlock();
    soundEngine.playSelect();
    poseEngine.startDemoMode();
    onReady(true);
  };

  return (
    <div className="relative z-10 w-full h-[100dvh] flex flex-col justify-between p-2.5 sm:p-5 lg:p-8 [@media(max-height:480px)]:p-2.5 overflow-hidden bg-transparent">
      {/* Subtle warm left readability scrim so right 3D Avatar + sunlit dock stay crystal clear */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-gradient-to-r from-[#0b4f82]/48 via-[#0b4f82]/14 to-transparent"
      />

      {/* Non-blocking German Fullscreen Toast */}
      {fsToast && (
        <div
          role="status"
          className="fixed top-14 sm:top-16 right-3 sm:right-6 z-50 max-w-xs sm:max-w-sm adv-parchment-card adv-stitched rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm font-extrabold text-[#3b200c] shadow-2xl animate-adv-stamp"
        >
          {fsToast}
        </div>
      )}

      {/* Top Wooden Bar */}
      <header className="relative z-10 shrink-0 flex items-center justify-between gap-2 sm:gap-4">
        <div className="adv-wood-panel rounded-2xl px-4 sm:px-6 py-1.5 sm:py-2 flex items-center gap-2">
          <Compass className="w-4 h-4 sm:w-5 sm:h-5 text-[#ffe36e] animate-adv-wave shrink-0" />
          <span className="font-display text-xs sm:text-base tracking-wider uppercase text-[#fff8e6] whitespace-nowrap">
            Expedition Basecamp
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleFullscreen}
            className={`adv-btn px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm ${
              fsActive ? 'adv-btn-emerald' : 'adv-btn-gold'
            }`}
            title={fsActive ? 'Vollbild beenden' : 'Vollbild aktivieren'}
          >
            {fsActive ? (
              <>
                <Minimize2 className="w-4 h-4 shrink-0" />
                <span>VOLLBILD AUS</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-4 h-4 shrink-0" />
                <span>VOLLBILD</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className="adv-btn adv-btn-wood px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm"
          >
            {muted ? (
              <>
                <VolumeX className="w-4 h-4 text-[#ff8552]" />
                <span className="hidden sm:inline">Ton aus</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-[#ffe36e]" />
                <span className="hidden sm:inline">Ton an</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Hero Area — Left/Center-Left (leaving right ~35% open for live waving 3D Avatar!) */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col justify-center w-full max-w-[540px] lg:max-w-xl py-1 sm:py-2 gap-2 sm:gap-4 [@media(max-height:480px)]:gap-2">
        {/* Iconic Kinect Adventures!-Style Tilted Expedition Crest */}
        <div className="space-y-1 sm:space-y-2 shrink-0">
          <div className="adv-short-hide inline-flex items-center gap-1.5 px-3 py-0.5 sm:px-4 sm:py-1 rounded-full bg-[#ffc82c] border-2 sm:border-[3px] border-[#522b11] shadow-lg -rotate-1">
            <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#522b11] shrink-0" />
            <span className="font-extrabold text-[10px] sm:text-xs uppercase tracking-wider text-[#3b200c]">
              Reflex Ridge • River Rush • Bewegungsspiel
            </span>
          </div>

          <div className="relative inline-block -rotate-1 animate-adv-float">
            <h1
              className="adv-title-emboss leading-[0.92] text-[#ffe36e] tracking-wide"
              style={{ fontSize: 'clamp(1.6rem, 6.4vh, 4.4rem)' }}
            >
              ADVENTURE
              <span
                className="block text-[#fff8e6] mt-0.5"
                style={{ fontSize: 'clamp(1.35rem, 5.2vh, 3.6rem)' }}
              >
                MOTION!
              </span>
            </h1>
          </div>
        </div>

        {/* Tactile Scrapbook Parchment Expedition Brief — pinned with Washi-Tape & Push-Pin */}
        <div className="relative adv-parchment-card adv-map-lines adv-stitched rounded-2xl sm:rounded-3xl p-3 sm:p-5 lg:p-6 [@media(max-height:480px)]:p-3 max-w-xl -rotate-[0.6deg] hover:rotate-0 space-y-2.5 sm:space-y-4 [@media(max-height:480px)]:space-y-2">
          {/* Washi-Tape & 3D Push-Pin collage accents */}
          <span
            aria-hidden="true"
            className="adv-tape -top-2.5 left-8 -rotate-3"
          />
          <span
            aria-hidden="true"
            className="adv-pin adv-pin-coral top-2.5 right-3"
          />

          <div className="relative z-10 flex items-start justify-between gap-2 pr-5">
            <p
              className="text-[#3b200c] font-bold leading-snug"
              style={{ fontSize: 'clamp(0.76rem, 2.1vh, 1.05rem)' }}
            >
              Springe, ducke dich und lenke mit deinem ganzen Körper! Spiele per{' '}
              <span className="text-[#0b6fb8] font-extrabold">Kamera am TV</span>{' '}
              oder sofort im{' '}
              <span className="text-[#15803d] font-extrabold">
                Demo-Modus (Tastatur &amp; Touch)
              </span>
              .
            </p>
            <span className="adv-stamp adv-stamp-emerald shrink-0 hidden sm:inline-flex mt-0.5">
              BEREIT!
            </span>
          </div>

          {/* Giant Chunky 3D Arcade Action Buttons */}
          <div className="relative z-10 flex flex-row flex-wrap items-stretch gap-2 sm:gap-3">
            <button
              type="button"
              onClick={handleStartCamera}
              disabled={!!loadingMsg}
              className="adv-btn adv-btn-gold px-4 sm:px-6 py-2 sm:py-3.5 flex-1 min-w-[170px]"
              style={{ fontSize: 'clamp(0.9rem, 2.5vh, 1.4rem)' }}
            >
              <Camera className="w-4 h-4 sm:w-6 sm:h-6 shrink-0" />
              <span className="truncate">
                {loadingMsg ?? 'KAMERA STARTEN'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleStartDemo}
              disabled={!!loadingMsg}
              className="adv-btn adv-btn-sky px-4 sm:px-5 py-2 sm:py-3.5"
              style={{ fontSize: 'clamp(0.85rem, 2.2vh, 1.2rem)' }}
            >
              <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-white shrink-0" />
              <span>DEMO-MODUS</span>
            </button>
          </div>

          {/* Compact Camera Facing Switch + Badges */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 pt-1.5 sm:pt-2 border-t-2 border-dashed border-[#c99d62]/55">
            <button
              type="button"
              onClick={() =>
                setFacing((prev) => (prev === 'user' ? 'environment' : 'user'))
              }
              disabled={!!loadingMsg}
              className="adv-btn adv-btn-parchment px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11px] sm:text-xs"
              title="Kamera wechseln"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#7a441f]" />
              <span>
                {facing === 'user'
                  ? 'Frontkamera'
                  : 'Rückkamera (Weitwinkel)'}
              </span>
            </button>

            <div className="flex items-center gap-2.5 text-[11px] sm:text-xs font-extrabold text-[#6f4627]">
              <span className="inline-flex items-center gap-1">
                <Tv className="w-3.5 h-3.5 text-[#e88c14]" />
                AirPlay / TV
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-[#15803d]" />
                100% Lokal
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="relative z-10 flex items-start gap-2 p-2 sm:p-3 rounded-xl bg-[#f05a28]/15 border-2 border-[#cc3a10] text-[#5e1502] text-xs font-bold">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#cc3a10]" />
              <div className="leading-tight">
                <span className="font-extrabold">Kamera-Hinweis: </span>
                <span className="font-semibold">{errorMsg}</span>{' '}
                <span className="text-[#7a441f]">
                  — Tipp: „DEMO-MODUS“ startet sofort!
                </span>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Expedition Sign Strip */}
      <footer className="adv-short-hide relative z-10 shrink-0 flex items-center justify-start">
        <div className="adv-wood-panel rounded-xl px-4 sm:px-6 py-1 sm:py-1.5 text-[10px] sm:text-xs font-bold text-[#fff8e6]/95 truncate max-w-full">
          Steuerung: Körper per Kamera • Touch-Wischen (← → ↑ ↓) • Tastatur
          (Pfeiltasten / WASD / Space)
        </div>
      </footer>
    </div>
  );
};
