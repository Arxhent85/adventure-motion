import React, { useState } from 'react';
import {
  Camera,
  Play,
  Sparkles,
  Tv,
  Smartphone,
  Volume2,
  VolumeX,
  RefreshCw,
  AlertTriangle,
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
    <div className="relative w-full h-full flex flex-col justify-between p-6 sm:p-10 overflow-y-auto bg-[radial-gradient(ellipse_at_top,_#173a4c_0%,_#0b1a24_52%,_#060d14_100%)]">
      {/* Decorative atmospheric glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/4 w-[32rem] h-[32rem] rounded-full bg-lime-400/15 blur-[110px]" />
        <div className="absolute -bottom-32 right-1/4 w-[28rem] h-[28rem] rounded-full bg-amber-400/15 blur-[110px]" />
      </div>

      {/* Top Bar */}
      <header className="relative z-10 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-lime-400 to-emerald-600 flex items-center justify-center shadow-lg shadow-lime-500/25">
            <Sparkles className="w-6 h-6 text-slate-950" />
          </div>
          <div>
            <div className="font-display text-xl sm:text-2xl font-bold tracking-wide text-white leading-none">
              ADVENTURE MOTION
            </div>
            <div className="text-xs font-semibold tracking-widest uppercase text-lime-300/90 mt-0.5">
              Browser Motion Party • v1.0
            </div>
          </div>
        </div>

        <button
          onClick={onToggleMute}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold transition cursor-pointer"
        >
          {muted ? (
            <>
              <VolumeX className="w-4 h-4 text-rose-400" />
              <span>Ton aus</span>
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4 text-lime-300" />
              <span>Ton an</span>
            </>
          )}
        </button>
      </header>

      {/* Main Hero */}
      <main className="relative z-10 max-w-5xl w-full mx-auto my-auto py-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-7 space-y-5">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-lime-400/15 border border-lime-400/35 text-lime-300 text-xs sm:text-sm font-bold tracking-wide uppercase">
            <span>100 % Browser • Keine App • Smartphone + TV</span>
          </div>

          <h1 className="font-display text-4xl sm:text-6xl font-bold leading-[1.06] text-white">
            Dein Wohnzimmer wird zur{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-lime-300 via-emerald-300 to-amber-300">
              Abenteuer-Arena.
            </span>
          </h1>

          <p className="text-slate-300 text-base sm:text-lg max-w-xl leading-relaxed">
            Spiegele dein iPad, iPhone oder Android-Handy auf den TV, stell es
            vor dich hin und steuere <strong className="text-white">Reflex Ridge</strong>{' '}
            mit deinem ganzen Körper — inklusive automatischer Action-Highlight-Fotos!
          </p>

          {/* Camera Facing Toggle + CTA Buttons */}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={handleStartCamera}
              disabled={!!loadingMsg}
              className="flex items-center gap-3 px-7 py-4 rounded-2xl bg-gradient-to-r from-lime-400 to-emerald-400 hover:from-lime-300 hover:to-emerald-300 text-slate-950 font-extrabold text-lg shadow-xl shadow-lime-500/25 transition active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              <Camera className="w-6 h-6" />
              <span>{loadingMsg ?? 'Mit Kamera starten'}</span>
            </button>

            <button
              onClick={() =>
                setFacing((prev) => (prev === 'user' ? 'environment' : 'user'))
              }
              disabled={!!loadingMsg}
              className="flex items-center gap-2 px-5 py-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold transition cursor-pointer"
              title="Kamera wechseln"
            >
              <RefreshCw className="w-5 h-5 text-lime-300" />
              <span>{facing === 'user' ? 'Frontkamera' : 'Rückkamera (Weitwinkel)'}</span>
            </button>

            <button
              onClick={handleStartDemo}
              disabled={!!loadingMsg}
              className="flex items-center gap-2 px-5 py-4 rounded-2xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-600/60 text-slate-200 font-semibold transition cursor-pointer"
            >
              <Play className="w-5 h-5 text-amber-300" />
              <span>Demo-Modus (Tastatur)</span>
            </button>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-3 p-4 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-rose-200 text-sm">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
              <div>
                <div className="font-bold">Kamera-Hinweis</div>
                <div>{errorMsg}</div>
                <div className="text-xs text-rose-300/80 mt-1">
                  Tipp: Du kannst jederzeit oben auf „Demo-Modus (Tastatur)“
                  klicken, um das Spiel sofort zu testen.
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Side: TV Mirroring Quick-Setup Card */}
        <div className="lg:col-span-5">
          <div className="adventure-card rounded-3xl p-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center">
                <Tv className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  So spielst du am TV
                </h2>
                <p className="text-xs text-slate-400">
                  In 30 Sekunden startklar
                </p>
              </div>
            </div>

            <ol className="space-y-3.5 text-sm text-slate-200">
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-lime-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  Spiegele dein <strong>iPad / Handy im Querformat</strong> per
                  AirPlay, Cast oder HDMI auf den Fernseher.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-lime-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  Stelle das Gerät unter den TV (ca. <strong>2–2,5 m</strong>{' '}
                  Abstand), sodass dein ganzer Körper sichtbar ist.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-lime-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  Hebe eine Hand zum <strong>Gesten-Menü</strong> (0,8 s halten
                  = Klick) — oder tippe direkt am Bildschirm.
                </span>
              </li>
            </ol>

            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-sky-400/10 border border-sky-400/25 text-xs text-sky-200">
              <Smartphone className="w-4 h-4 shrink-0 text-sky-300" />
              <span>
                100 % lokal auf deinem Gerät — kein Kamera-Video verlässt jemals
                deinen Browser.
              </span>
            </div>
          </div>
        </div>
      </main>

      <footer className="relative z-10 text-center text-xs text-slate-500">
        Tipp für Demo-Modus: Pfeiltasten / WASD zum Lehnen, Springen & Ducken • Maus für Gesten-Cursor
      </footer>
    </div>
  );
};
