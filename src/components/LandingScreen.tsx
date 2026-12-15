import React, { useState } from 'react';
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
} from 'lucide-react';
import type { CameraFacing } from '../types/game';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';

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
    <div className="relative z-10 w-full h-full flex flex-col justify-between p-5 sm:p-8 lg:p-10 overflow-y-auto bg-transparent">
      {/* Subtle warm left readability scrim so right 3D Avatar + sunlit dock stay crystal clear */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-gradient-to-r from-[#0b4f82]/45 via-[#0b4f82]/15 to-transparent"
      />

      {/* Top Wooden Bar */}
      <header className="relative z-10 flex items-center justify-between gap-4">
        <div className="adv-wood-panel rounded-2xl px-7 py-2.5 flex items-center gap-2.5">
          <Compass className="w-5 h-5 text-[#ffe36e] animate-adv-wave" />
          <span className="font-display text-sm sm:text-base tracking-wider uppercase text-[#fff8e6]">
            Expedition Basecamp
          </span>
        </div>

        <button
          onClick={onToggleMute}
          className="adv-btn adv-btn-wood px-4 py-2 text-sm"
        >
          {muted ? (
            <>
              <VolumeX className="w-4 h-4 text-[#ff8552]" />
              <span>Ton aus</span>
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4 text-[#ffe36e]" />
              <span>Ton an</span>
            </>
          )}
        </button>
      </header>

      {/* Main Hero Area — Left/Center-Left (leaving right ~30% open for live waving 3D Avatar!) */}
      <main className="relative z-10 w-full max-w-2xl my-auto py-4 space-y-5">
        {/* Iconic Kinect Adventures!-Style Tilted Expedition Crest */}
        <div className="space-y-3">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#ffc82c] border-[3px] border-[#522b11] shadow-lg -rotate-1">
            <Sparkles className="w-4 h-4 text-[#522b11]" />
            <span className="font-extrabold text-xs sm:text-sm uppercase tracking-wider text-[#3b200c]">
              Reflex Ridge • River Rush • Bewegungsspiel
            </span>
          </div>

          <div className="relative inline-block -rotate-1 animate-adv-float">
            <h1 className="adv-title-emboss text-5xl sm:text-7xl leading-[0.95] text-[#ffe36e] tracking-wide">
              ADVENTURE
              <span className="block text-[#fff8e6] text-4xl sm:text-6xl mt-0.5">
                MOTION!
              </span>
            </h1>
          </div>
        </div>

        {/* Tactile Parchment Expedition Brief */}
        <div className="adv-parchment-card rounded-3xl p-5 sm:p-6 max-w-xl space-y-4">
          <p className="text-[#3b200c] font-bold text-base sm:text-lg leading-snug">
            Springe, ducke dich und lenke mit deinem ganzen Körper! Spiele per{' '}
            <span className="text-[#0b6fb8] font-extrabold">Kamera am TV</span>{' '}
            oder sofort im{' '}
            <span className="text-[#15803d] font-extrabold">
              Demo-Modus (Tastatur &amp; Touch)
            </span>
            .
          </p>

          {/* Giant Chunky 3D Arcade Action Buttons */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-1">
            <button
              onClick={handleStartCamera}
              disabled={!!loadingMsg}
              className="adv-btn adv-btn-gold px-7 py-4 text-xl sm:text-2xl flex-1 min-w-[220px]"
            >
              <Camera className="w-6 h-6 shrink-0" />
              <span>{loadingMsg ?? 'KAMERA STARTEN'}</span>
            </button>

            <button
              onClick={handleStartDemo}
              disabled={!!loadingMsg}
              className="adv-btn adv-btn-sky px-6 py-4 text-lg sm:text-xl"
            >
              <Play className="w-5 h-5 fill-white shrink-0" />
              <span>DEMO-MODUS</span>
            </button>
          </div>

          {/* Compact Camera Facing Switch */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t-2 border-[#c99d62]/40">
            <button
              onClick={() =>
                setFacing((prev) => (prev === 'user' ? 'environment' : 'user'))
              }
              disabled={!!loadingMsg}
              className="adv-btn adv-btn-parchment px-3.5 py-2 text-xs sm:text-sm"
              title="Kamera wechseln"
            >
              <RefreshCw className="w-4 h-4 text-[#7a441f]" />
              <span>
                {facing === 'user'
                  ? 'Frontkamera'
                  : 'Rückkamera (Weitwinkel)'}
              </span>
            </button>

            <div className="flex items-center gap-3 text-xs font-extrabold text-[#6f4627]">
              <span className="inline-flex items-center gap-1">
                <Tv className="w-4 h-4 text-[#e88c14]" />
                AirPlay / TV-ready
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-4 h-4 text-[#15803d]" />
                100% Lokal
              </span>
            </div>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#f05a28]/15 border-2 border-[#cc3a10] text-[#5e1502] text-sm font-bold">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#cc3a10]" />
              <div>
                <div className="font-extrabold">Kamera-Hinweis</div>
                <div className="font-semibold">{errorMsg}</div>
                <div className="text-xs mt-1 text-[#7a441f]">
                  Tipp: Klicke einfach auf „DEMO-MODUS“, um sofort mit Tastatur
                  oder Touch zu spielen!
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Expedition Sign Strip */}
      <footer className="relative z-10 flex items-center justify-start">
        <div className="adv-wood-panel rounded-xl px-7 py-2 text-xs font-bold text-[#fff8e6]/95">
          Steuerung: Körper per Kamera • Touch-Wischen (← → ↑ ↓) • Tastatur
          (Pfeiltasten / WASD / Space)
        </div>
      </footer>
    </div>
  );
};
