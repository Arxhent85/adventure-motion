import React, { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Home,
  Video,
  VideoOff,
  Flame,
  Heart,
  Zap,
  Coins,
  Waves,
  Mountain,
  Sparkles,
} from 'lucide-react';
import {
  getDisciplineInfo,
  DIFFICULTY_LABELS,
  type HudSnapshot,
  type PlayableDisciplineId,
  type TrackDifficulty,
} from '../types/game';
import { CameraPiP } from './CameraPiP';

interface ReflexRidgeHUDProps {
  hud: HudSnapshot;
  discipline?: PlayableDisciplineId;
  difficulty: TrackDifficulty;
  showPiP: boolean;
  onTogglePiP: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onExitToHub: () => void;
}

const HIT_TEXT_PATTERN =
  /autsch|treffer|kollision|schaden|aua|hit|crash|bump|ouch/i;

export const ReflexRidgeHUD: React.FC<ReflexRidgeHUDProps> = ({
  hud,
  discipline,
  difficulty,
  showPiP,
  onTogglePiP,
  onTogglePause,
  onRestart,
  onExitToHub,
}) => {
  const activeDiscipline: PlayableDisciplineId =
    discipline ?? hud.discipline ?? 'reflex-ridge';
  const info = getDisciplineInfo(activeDiscipline);
  const isRiver = activeDiscipline === 'river-rush';
  const isEndless = difficulty === 'endless';

  // Smooth 60fps local decay for red damage edge vignette triggered by hitNonce
  const [localHitPulse, setLocalHitPulse] = useState(0);
  const lastHitNonceRef = useRef<number>(hud.hitNonce ?? 0);
  const pulseRafRef = useRef<number | null>(null);

  useEffect(() => {
    const incomingNonce = hud.hitNonce ?? 0;
    if (incomingNonce > lastHitNonceRef.current) {
      lastHitNonceRef.current = incomingNonce;
      if (pulseRafRef.current !== null) {
        cancelAnimationFrame(pulseRafRef.current);
      }
      const startAt = performance.now();
      const durationMs = 460;
      const tick = (now: number) => {
        const elapsed = now - startAt;
        const progress = Math.min(1, elapsed / durationMs);
        // Fast punch-in, smooth exponential decay
        const value = Math.pow(1 - progress, 1.85);
        setLocalHitPulse(value);
        if (progress < 1) {
          pulseRafRef.current = requestAnimationFrame(tick);
        } else {
          pulseRafRef.current = null;
          setLocalHitPulse(0);
        }
      };
      setLocalHitPulse(1);
      pulseRafRef.current = requestAnimationFrame(tick);
    } else if (incomingNonce < lastHitNonceRef.current) {
      // Scene reset / restarted
      lastHitNonceRef.current = incomingNonce;
      setLocalHitPulse(0);
    }
  }, [hud.hitNonce]);

  useEffect(() => {
    return () => {
      if (pulseRafRef.current !== null) {
        cancelAnimationFrame(pulseRafRef.current);
      }
    };
  }, []);

  const redDamageIntensity = Math.min(
    1,
    Math.max(hud.hitFlash ?? 0, localHitPulse)
  );

  // Filter out any hit/damage text callouts — obstacle damage is conveyed via red vignette + screen shake + SFX only
  const positiveCallouts = hud.callouts.filter(
    (c) => !HIT_TEXT_PATTERN.test(c.text)
  );

  const primaryBorder = isRiver ? 'border-cyan-400/50' : 'border-lime-400/45';
  const primaryText = isRiver ? 'text-cyan-300' : 'text-lime-300';
  const progressGradient = isRiver
    ? 'from-cyan-400 via-sky-300 to-teal-300'
    : 'from-lime-400 to-amber-300';
  const countdownColor = isRiver ? 'text-cyan-300' : 'text-lime-300';
  const resumeBtnClass = isRiver
    ? 'bg-cyan-400 hover:bg-cyan-300 text-slate-950'
    : 'bg-lime-400 hover:bg-lime-300 text-slate-950';

  return (
    <>
      {/* Full-Screen Red Damage Vignette & Edge Pulse (zero center occlusion) */}
      {redDamageIntensity > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-20"
          style={{
            opacity: redDamageIntensity,
            background:
              'radial-gradient(ellipse at center, rgba(220,38,38,0) 46%, rgba(220,38,38,0.34) 76%, rgba(185,28,28,0.82) 100%)',
            boxShadow: `inset 0 0 ${Math.round(52 + redDamageIntensity * 48)}px rgba(239, 68, 68, 0.78)`,
          }}
        />
      )}

      <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-6">
        {/* Top HUD Bar */}
        <div className="flex items-start justify-between gap-4">
          {/* Left: Timer / Lives + Speed / Boost */}
          <div className="flex items-center gap-3">
            <div
              className={`px-5 py-3 rounded-2xl bg-slate-950/75 backdrop-blur-md border-2 ${primaryBorder} shadow-xl`}
            >
              <div
                className={`text-[10px] font-extrabold uppercase tracking-widest ${primaryText}`}
              >
                {isEndless ? 'Leben' : 'Zeit'}
              </div>
              {isEndless ? (
                <div className="flex items-center gap-1.5 mt-1">
                  {[0, 1, 2].map((i) => (
                    <Heart
                      key={i}
                      className={`w-6 h-6 ${
                        i < hud.timeRemaining
                          ? 'text-rose-500 fill-rose-500'
                          : 'text-slate-700'
                      }`}
                    />
                  ))}
                </div>
              ) : (
                <div className="font-display text-3xl sm:text-4xl font-bold text-white leading-none mt-0.5">
                  {Math.max(0, Math.ceil(hud.timeRemaining))}s
                </div>
              )}
            </div>

            {/* Speed & Boost */}
            <div
              className={`hidden sm:flex flex-col px-4 py-3 rounded-2xl backdrop-blur-md border-2 shadow-xl transition ${
                hud.boostActive
                  ? isRiver
                    ? 'bg-cyan-500/35 border-cyan-300 scale-105'
                    : 'bg-sky-500/30 border-sky-300 scale-105'
                  : 'bg-slate-950/70 border-white/15'
              }`}
            >
              <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-widest text-sky-300">
                <Zap className="w-3.5 h-3.5" />
                <span>
                  {hud.boostActive
                    ? isRiver
                      ? 'STROM-BOOST!'
                      : 'BOOST!'
                    : 'Tempo'}
                </span>
              </div>
              <div className="font-display text-2xl font-bold text-white leading-none mt-1">
                {hud.speedKmh}{' '}
                <span className="text-xs font-sans text-slate-300">km/h</span>
              </div>
            </div>
          </div>

          {/* Center: Progress bar + Optional Discipline Status Pill */}
          <div className="hidden md:flex flex-col items-center gap-1.5 w-72 pt-1">
            {!isEndless ? (
              <>
                <div className="w-full h-3 rounded-full bg-slate-950/75 border border-white/20 overflow-hidden p-0.5">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${progressGradient} transition-all duration-150`}
                    style={{
                      width: `${Math.min(100, Math.max(0, Math.round(hud.progress * 100)))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-white/90 drop-shadow">
                  {isRiver ? (
                    <Waves className="w-3.5 h-3.5 text-cyan-300" />
                  ) : (
                    <Mountain className="w-3.5 h-3.5 text-lime-300" />
                  )}
                  <span>
                    {hud.distanceMeters} m •{' '}
                    {Math.min(100, Math.max(0, Math.round(hud.progress * 100)))}%
                  </span>
                </div>
              </>
            ) : (
              <div className="px-3.5 py-1 rounded-full bg-slate-950/70 border border-white/15 text-[11px] font-bold uppercase tracking-widest text-white/90 flex items-center gap-2">
                {isRiver ? (
                  <Waves className="w-3.5 h-3.5 text-cyan-300" />
                ) : (
                  <Mountain className="w-3.5 h-3.5 text-lime-300" />
                )}
                <span>
                  {info.title} • {hud.distanceMeters} m
                </span>
              </div>
            )}

            {hud.statusLabel && (
              <div
                className={`mt-0.5 inline-flex items-center gap-1.5 px-3.5 py-0.5 rounded-full border text-xs font-black uppercase tracking-wider shadow-lg ${
                  isRiver
                    ? 'bg-cyan-400/25 border-cyan-300 text-cyan-100'
                    : 'bg-lime-400/25 border-lime-300 text-lime-100'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{hud.statusLabel}</span>
              </div>
            )}
          </div>

          {/* Right: Score, Combo & Controls */}
          <div className="flex items-start gap-2.5">
            <div className="px-5 py-3 rounded-2xl bg-slate-950/75 backdrop-blur-md border-2 border-amber-400/50 shadow-xl text-right">
              <div className="flex items-center justify-end gap-2 text-[10px] font-extrabold uppercase tracking-widest text-amber-300">
                <Coins className="w-3.5 h-3.5" />
                <span>{hud.coins} Pins</span>
                {hud.combo > 1 && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-orange-500 text-slate-950 font-black">
                    <Flame className="w-3 h-3" />
                    {hud.combo}x
                  </span>
                )}
              </div>
              <div className="font-display text-3xl sm:text-4xl font-bold text-white leading-none mt-0.5">
                {hud.score.toLocaleString('de-DE')}
              </div>
            </div>

            <div className="pointer-events-auto flex flex-col gap-2">
              <button
                onClick={onTogglePause}
                className="p-3 rounded-xl bg-slate-950/75 hover:bg-slate-900 border border-white/20 text-white shadow-lg cursor-pointer"
                title="Pause"
              >
                <Pause className="w-5 h-5" />
              </button>
              <button
                onClick={onTogglePiP}
                className={`p-3 rounded-xl bg-slate-950/75 hover:bg-slate-900 border border-white/20 ${primaryText} shadow-lg cursor-pointer`}
                title="Kamera-Vorschau ein/aus"
              >
                {showPiP ? (
                  <Video className="w-5 h-5" />
                ) : (
                  <VideoOff className="w-5 h-5 text-slate-400" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Upper-Band Positive Callouts (keeps central 60% sightline 100% clear!) */}
        {(positiveCallouts.length > 0 || (hud.statusLabel && hud.countdown <= 0)) && (
          <div className="fixed top-[13%] left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 max-w-[80vw]">
            {hud.statusLabel && (
              <div
                className={`md:hidden inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full border text-[11px] font-black uppercase tracking-wider shadow-md backdrop-blur-sm ${
                  isRiver
                    ? 'bg-cyan-500/25 border-cyan-300/80 text-cyan-100'
                    : 'bg-lime-500/25 border-lime-300/80 text-lime-100'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>{hud.statusLabel}</span>
              </div>
            )}

            {positiveCallouts.slice(-2).map((c) => (
              <div
                key={c.id}
                className="px-4 py-1 rounded-full bg-slate-950/60 backdrop-blur-sm border border-white/15 font-display text-base sm:text-xl font-extrabold tracking-wide shadow-lg whitespace-nowrap"
                style={{ color: c.color }}
              >
                {c.text}
              </div>
            ))}
          </div>
        )}

        {/* Pre-Start Countdown Only (disappears before obstacles arrive) */}
        <div className="flex flex-col items-center justify-center my-auto">
          {hud.countdown > 0 && (
            <div
              className={`font-display text-8xl sm:text-9xl font-black ${countdownColor} drop-shadow-[0_10px_30px_rgba(0,0,0,0.8)] animate-bounce`}
            >
              {hud.countdown}
            </div>
          )}
        </div>

        {/* Bottom Bar: Controls Legend + Optional PiP */}
        <div className="flex items-end justify-between gap-4">
          <div className="px-4 py-2 rounded-xl bg-slate-950/65 backdrop-blur-sm border border-white/10 text-xs text-slate-200 flex flex-wrap items-center gap-3">
            {isRiver ? (
              <>
                <span>
                  <strong className="text-cyan-300">Lehnen:</strong> Steuern
                </span>
                <span>•</span>
                <span>
                  <strong className="text-amber-300">Springen:</strong> Rampen &amp; Felsen
                </span>
                <span>•</span>
                <span>
                  <strong className="text-rose-400">Ducken:</strong> Brücken
                </span>
              </>
            ) : (
              <>
                <span>
                  <strong className="text-rose-400">Rot:</strong> Ducken
                </span>
                <span>•</span>
                <span>
                  <strong className="text-sky-400">Blau:</strong> Springen
                </span>
                <span>•</span>
                <span>
                  <strong className="text-purple-400">Violett:</strong> Ausweichen
                </span>
              </>
            )}
            <span className="hidden sm:inline text-slate-400">
              ({hud.renderFps} FPS)
            </span>
          </div>

          <CameraPiP visible={showPiP} size="sm" />
        </div>

        {/* Pause Modal (supports Gesture Cursor + Touch!) */}
        {hud.paused && (
          <div className="pointer-events-auto fixed inset-0 z-30 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-6">
            <div className="adventure-card rounded-3xl p-8 max-w-md w-full text-center space-y-6">
              <div>
                <div
                  className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-widest ${primaryText}`}
                >
                  {isRiver ? (
                    <Waves className="w-4 h-4" />
                  ) : (
                    <Mountain className="w-4 h-4" />
                  )}
                  <span>
                    {info.title} • {DIFFICULTY_LABELS[difficulty]}
                  </span>
                </div>
                <h2 className="font-display text-4xl font-bold text-white mt-1">
                  Spiel pausiert
                </h2>
              </div>

              <div className="flex flex-col gap-3">
                <button
                  data-gesture-target="true"
                  onClick={onTogglePause}
                  className={`w-full py-4 rounded-2xl ${resumeBtnClass} font-display font-bold text-xl flex items-center justify-center gap-2.5 cursor-pointer`}
                >
                  <Play className="w-6 h-6 fill-slate-950" />
                  <span>{isRiver ? 'Weiterraften' : 'Weiterfahren'}</span>
                </button>

                <button
                  data-gesture-target="true"
                  onClick={onRestart}
                  className="w-full py-3.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-lg flex items-center justify-center gap-2.5 cursor-pointer"
                >
                  <RotateCcw className="w-5 h-5 text-amber-300" />
                  <span>Neu starten</span>
                </button>

                <button
                  data-gesture-target="true"
                  onClick={onExitToHub}
                  className="w-full py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-lg flex items-center justify-center gap-2.5 cursor-pointer"
                >
                  <Home className="w-5 h-5 text-sky-300" />
                  <span>Zurück zum Hub</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
};
