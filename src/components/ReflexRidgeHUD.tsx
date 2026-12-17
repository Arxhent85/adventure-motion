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
  Droplets,
  Sparkles,
  Maximize2,
  Minimize2,
  Users,
} from 'lucide-react';
import {
  getDisciplineInfo,
  DIFFICULTY_LABELS,
  type HudSnapshot,
  type PlayableDisciplineId,
  type PlayerMode,
  type TrackDifficulty,
} from '../types/game';
import {
  isFullscreenActive,
  subscribeFullscreenChange,
  toggleFullscreen,
} from '../utils/fullscreen';
import { soundEngine } from '../audio/SoundEngine';
import { poseEngine } from '../tracking/PoseEngine';
import { CameraPiP } from './CameraPiP';
import { CameraLensOverlay } from './CameraLensOverlay';

interface ReflexRidgeHUDProps {
  hud: HudSnapshot;
  discipline?: PlayableDisciplineId;
  difficulty: TrackDifficulty;
  playerMode?: PlayerMode;
  showPiP: boolean;
  onTogglePiP: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onExitToHub: () => void;
}

const HIT_TEXT_PATTERN =
  /autsch|treffer|kollision|schaden|aua|hit|crash|bump|ouch/i;

function DisciplineHudIcon({
  discipline,
  className = 'w-4 h-4',
}: {
  discipline: PlayableDisciplineId;
  className?: string;
}) {
  switch (discipline) {
    case 'river-rush':
      return <Waves className={className} />;
    case '20000-leaks':
      return <Droplets className={className} />;
    case 'rallyball':
      return <Zap className={className} />;
    case 'space-pop':
      return <Sparkles className={className} />;
    default:
      return <Mountain className={className} />;
  }
}

const PROGRESS_GRADIENTS: Record<PlayableDisciplineId, string> = {
  'reflex-ridge': 'from-[#ffc82c] via-[#f05a28] to-[#ffe36e]',
  'river-rush': 'from-[#52ccff] via-[#1aa7ec] to-[#43db74]',
  '20000-leaks': 'from-[#38bdf8] via-[#2563eb] to-[#2dd4bf]',
  rallyball: 'from-[#fb7185] via-[#f97316] to-[#facc15]',
  'space-pop': 'from-[#c084fc] via-[#e879f9] to-[#38bdf8]',
};

const RESUME_LABELS: Record<PlayableDisciplineId, string> = {
  'reflex-ridge': 'WEITERFAHREN',
  'river-rush': 'WEITERRAFTEN',
  '20000-leaks': 'WEITERABDICHTEN',
  rallyball: 'WEITERSPIELEN',
  'space-pop': 'WEITERSCHWEBEN',
};

export const ReflexRidgeHUD: React.FC<ReflexRidgeHUDProps> = ({
  hud,
  discipline,
  difficulty,
  playerMode = 1,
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
  const isLeaks = activeDiscipline === '20000-leaks';
  const isRunner = activeDiscipline === 'reflex-ridge' || activeDiscipline === 'river-rush';
  const isEndless = difficulty === 'endless';

  // Fullscreen toggle state + auto-dismissing iOS tip toast
  const [fullscreenActive, setFullscreenActive] =
    useState<boolean>(isFullscreenActive);
  const [fsToast, setFsToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = subscribeFullscreenChange((active) => {
      setFullscreenActive(active);
    });
    return () => {
      unsub();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleToggleFullscreen = () => {
    soundEngine.unlock();
    soundEngine.playSelect();
    void toggleFullscreen().then((res) => {
      setFullscreenActive(res.active);
      if (res.message && (!res.ok || res.unsupported)) {
        setFsToast(res.message);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
        }
        toastTimerRef.current = window.setTimeout(() => {
          setFsToast(null);
          toastTimerRef.current = null;
        }, 4200);
      }
    });
  };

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

  // Filter out any hit/damage text callouts — damage is conveyed via red vignette + shake + SFX only
  const positiveCallouts = hud.callouts.filter(
    (c) => !HIT_TEXT_PATTERN.test(c.text)
  );

  const progressGradient = PROGRESS_GRADIENTS[activeDiscipline];
  const metricLabel =
    activeDiscipline === '20000-leaks'
      ? 'Lecks'
      : activeDiscipline === 'rallyball'
        ? 'Blöcke'
        : activeDiscipline === 'space-pop'
          ? 'Blasen'
          : 'Pins';

  return (
    <>
      {/* Realistic Refractive Dripping Water Droplets on Camera Lens (River Rush & 1000 Lecks) */}
      <CameraLensOverlay
        active={isRiver || isLeaks}
        splashNonce={hud.lensSplashNonce ?? 0}
        splashIntensity={hud.lensSplashIntensity ?? 0}
        sprayRate={hud.lensSprayRate ?? 0}
        waterfallPhase={hud.waterfallPhase}
        paused={hud.paused}
      />

      {/* Full-Screen Red Damage Vignette & Edge Pulse (zero center occlusion) */}
      {redDamageIntensity > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-20 overflow-hidden"
          style={{
            opacity: redDamageIntensity,
            background:
              'radial-gradient(ellipse at center, rgba(220,38,38,0) 46%, rgba(220,38,38,0.34) 76%, rgba(185,28,28,0.82) 100%)',
            boxShadow: `inset 0 0 ${Math.round(52 + redDamageIntensity * 48)}px rgba(239, 68, 68, 0.78)`,
          }}
        />
      )}

      <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden flex flex-col justify-between p-2.5 sm:p-4 lg:p-5">
        {/* Top Kinect Adventures Arcade HUD Bar */}
        <div className="flex items-start justify-between gap-2 sm:gap-4">
          {/* Left: Wooden Timer / Lives Plaque + Speed/Boost Medallion */}
          <div className="flex items-center gap-2">
            <div className="adv-wood-panel rounded-2xl px-3.5 py-2 sm:px-4 sm:py-2.5 min-w-[78px] sm:min-w-[92px]">
              <div className="text-[9px] sm:text-[10px] font-extrabold uppercase tracking-widest text-[#ffe36e]">
                {isEndless ? 'Leben' : 'Zeit'}
              </div>
              {isEndless ? (
                <div className="flex items-center gap-1 mt-0.5 sm:mt-1">
                  {[0, 1, 2].map((i) => (
                    <Heart
                      key={i}
                      className={`w-5 h-5 sm:w-6 sm:h-6 ${
                        i < hud.timeRemaining
                          ? 'text-[#ff5252] fill-[#ff5252] drop-shadow'
                          : 'text-[#3a1c08]'
                      }`}
                    />
                  ))}
                </div>
              ) : (
                <div className="adv-title-emboss-sm text-2xl sm:text-4xl text-[#fff8e6] leading-none mt-0.5">
                  {Math.max(0, Math.ceil(hud.timeRemaining))}s
                </div>
              )}
            </div>

            {/* Speed & Boost Badge (for runners) or Combo/Coop Badge */}
            {isRunner ? (
              <div
                className={`hidden sm:flex flex-col px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-2xl border-[3px] border-b-[5px] shadow-xl transition ${
                  hud.boostActive
                    ? isRiver
                      ? 'bg-gradient-to-b from-[#52ccff] to-[#0b6fb8] border-[#05355b] scale-105'
                      : 'bg-gradient-to-b from-[#ffe36e] to-[#e88c14] border-[#6b3402] scale-105'
                    : 'adv-wood-panel'
                }`}
              >
                <div
                  className={`flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-widest ${
                    hud.boostActive && !isRiver
                      ? 'text-[#3b200c]'
                      : 'text-[#ffe36e]'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {hud.boostActive
                      ? isRiver
                        ? 'STROM-BOOST!'
                        : 'BOOST!'
                      : 'Tempo'}
                  </span>
                </div>
                <div
                  className={`font-display text-xl sm:text-2xl leading-none mt-0.5 sm:mt-1 ${
                    hud.boostActive && !isRiver
                      ? 'text-[#3b200c]'
                      : 'text-[#fff8e6]'
                  }`}
                >
                  {hud.speedKmh}{' '}
                  <span className="text-xs font-sans font-extrabold opacity-80">
                    km/h
                  </span>
                </div>
              </div>
            ) : (
              <div className="hidden sm:flex flex-col px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-2xl adv-wood-panel">
                <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-widest text-[#ffe36e]">
                  <DisciplineHudIcon
                    discipline={activeDiscipline}
                    className="w-3.5 h-3.5"
                  />
                  <span>{info.title}</span>
                </div>
                <div className="font-display text-lg sm:text-xl text-[#fff8e6] leading-none mt-1">
                  {hud.dodged}{' '}
                  <span className="text-xs font-sans font-extrabold opacity-80">
                    {isLeaks ? 'gestopft' : 'Treffer'}
                  </span>
                </div>
              </div>
            )}

            {playerMode === 2 && isRiver && (
              <div className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-gradient-to-b from-[#43db74] to-[#15803d] border-[3px] border-[#0c5425] text-white font-display text-sm shadow-lg">
                <Users className="w-4 h-4" />
                <span>2P COOP-FLOSS</span>
              </div>
            )}
          </div>

          {/* Center: Wooden-Framed Progress Track + Optional Status Pill */}
          <div className="hidden md:flex flex-col items-center gap-1 w-64 lg:w-72 pt-0.5">
            {!isEndless ? (
              <>
                <div className="w-full h-3.5 rounded-full bg-[#522b11] border-[3px] border-[#3a1c08] overflow-hidden p-0.5 shadow-lg">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${progressGradient} transition-all duration-150`}
                    style={{
                      width: `${Math.min(100, Math.max(0, Math.round(hud.progress * 100)))}%`,
                    }}
                  />
                </div>
                <div className="px-3 py-0.5 rounded-full bg-[#522b11]/90 border-2 border-[#3a1c08] flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#fff8e6] shadow">
                  <DisciplineHudIcon
                    discipline={activeDiscipline}
                    className="w-3.5 h-3.5 text-[#ffe36e]"
                  />
                  <span>
                    {isRunner ? `${hud.distanceMeters} m • ` : `${info.title} • `}
                    {Math.min(100, Math.max(0, Math.round(hud.progress * 100)))}%
                  </span>
                </div>
              </>
            ) : (
              <div className="px-4 py-1 rounded-full bg-[#522b11]/90 border-2 border-[#3a1c08] text-xs font-extrabold uppercase tracking-wider text-[#fff8e6] flex items-center gap-2 shadow">
                <DisciplineHudIcon
                  discipline={activeDiscipline}
                  className="w-3.5 h-3.5 text-[#ffe36e]"
                />
                <span>
                  {info.title}
                  {isRunner ? ` • ${hud.distanceMeters} m` : ' • ENDLOS'}
                </span>
              </div>
            )}

            {hud.statusLabel && (
              <div className="mt-0.5 inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[#ffc82c] border-2 border-[#3a1c08] text-[#3b200c] text-[11px] font-black uppercase tracking-wider shadow-lg">
                <Sparkles className="w-3 h-3" />
                <span>{hud.statusLabel}</span>
              </div>
            )}
          </div>

          {/* Right: Chunky Golden Adventure Score Plaque + Fullscreen / Pause / PiP Buttons */}
          <div className="flex items-start gap-2">
            <div className="rounded-2xl px-3.5 py-2 sm:px-4 sm:py-2.5 bg-gradient-to-b from-[#ffe36e] via-[#ffc82c] to-[#e88c14] border-[3px] border-[#6b3402] border-b-[5px] sm:border-b-[6px] shadow-xl text-right">
              <div className="flex items-center justify-end gap-1.5 sm:gap-2 text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-[#522b11]">
                <Coins className="w-3.5 h-3.5 text-[#7a441f]" />
                <span>
                  {hud.coins} {metricLabel}
                </span>
                {hud.combo > 1 && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#f05a28] border border-[#5e1502] text-white font-black shadow-sm">
                    <Flame className="w-3 h-3" />
                    {hud.combo}x
                  </span>
                )}
              </div>
              <div className="adv-title-emboss-sm text-2xl sm:text-4xl text-[#fff8e6] leading-none mt-0.5">
                {hud.score.toLocaleString('de-DE')}
              </div>
            </div>

            <div className="pointer-events-auto flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleToggleFullscreen}
                  className="adv-btn adv-btn-wood p-2 sm:p-2.5"
                  title={
                    fullscreenActive ? 'Vollbild beenden' : 'Vollbild aktivieren'
                  }
                >
                  {fullscreenActive ? (
                    <Minimize2 className="w-4 h-4 sm:w-5 sm:h-5 text-[#7ed6ff]" />
                  ) : (
                    <Maximize2 className="w-4 h-4 sm:w-5 sm:h-5 text-[#ffe36e]" />
                  )}
                </button>
                <button
                  onClick={onTogglePause}
                  className="adv-btn adv-btn-wood p-2 sm:p-2.5"
                  title="Pause"
                >
                  <Pause className="w-4 h-4 sm:w-5 sm:h-5 text-[#ffe36e]" />
                </button>
              </div>
              <button
                onClick={onTogglePiP}
                className="adv-btn adv-btn-wood p-2 sm:p-2.5 self-end"
                title="Kamera-Vorschau ein/aus"
              >
                {showPiP ? (
                  <Video className="w-4 h-4 sm:w-5 sm:h-5 text-[#43db74]" />
                ) : (
                  <VideoOff className="w-4 h-4 sm:w-5 sm:h-5 text-[#f5e6c4]/60" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Non-blocking German iOS Fullscreen Tip Toast */}
        {fsToast && (
          <div className="fixed top-[14%] left-1/2 -translate-x-1/2 z-30 max-w-md px-4">
            <div className="adv-parchment-card rounded-2xl px-4 py-2 text-xs font-extrabold text-[#3b200c] text-center shadow-2xl">
              {fsToast}
            </div>
          </div>
        )}

        {/* Upper-Band Positive Callouts (keeps central 60% sightline 100% clear!) */}
        {!fsToast &&
          (positiveCallouts.length > 0 ||
            (hud.statusLabel && hud.countdown <= 0)) && (
            <div className="fixed top-[13%] left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1 max-w-[80vw]">
              {hud.statusLabel && (
                <div className="md:hidden inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[#ffc82c] border-2 border-[#3a1c08] text-[#3b200c] text-[10px] font-black uppercase tracking-wider shadow-md">
                  <Sparkles className="w-3 h-3" />
                  <span>{hud.statusLabel}</span>
                </div>
              )}

              {positiveCallouts.slice(-2).map((c) => (
                <div
                  key={c.id}
                  className="px-3.5 py-0.5 sm:px-4 sm:py-1 rounded-full bg-[#522b11]/85 border-2 border-[#ffe36e]/70 font-display text-sm sm:text-xl tracking-wide shadow-lg whitespace-nowrap"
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
            <div className="adv-title-emboss text-7xl sm:text-9xl text-[#ffe36e] animate-bounce">
              {hud.countdown}
            </div>
          )}
        </div>

        {/* Bottom Bar: Compact Wooden Controls Strip + Optional PiP */}
        <div className="flex items-end justify-between gap-3">
          <div className="px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-xl bg-[#522b11]/85 border-2 border-[#3a1c08] text-[10px] sm:text-xs font-bold text-[#fff8e6] flex flex-wrap items-center gap-2 shadow-lg">
            {activeDiscipline === 'river-rush' ? (
              <>
                <span>
                  <strong className="text-[#7ed6ff]">Lehnen:</strong> Steuern
                </span>
                <span>•</span>
                <span>
                  <strong className="text-[#ffe36e]">Springen / Hände hoch:</strong>{' '}
                  Rampen &amp; Felsen
                </span>
                <span>•</span>
                <span>
                  <strong className="text-[#ff8552]">Ducken:</strong> Brücken
                </span>
              </>
            ) : activeDiscipline === '20000-leaks' ? (
              <>
                <span>
                  <strong className="text-[#7ed6ff]">Twister-Modus:</strong>{' '}
                  Alle Lecks gleichzeitig zuhalten!
                </span>
                <span>•</span>
                <span>
                  <strong className="text-[#ffe36e]">Hände, Füße &amp; Kopf:</strong>{' '}
                  Bis zum Druck-Siegel halten
                </span>
              </>
            ) : activeDiscipline === 'rallyball' ? (
              <>
                <span>
                  <strong className="text-[#fb7185]">Aufschlag &amp; Power-Smash:</strong>{' '}
                  Hände, Füße &amp; Kopf
                </span>
                <span>•</span>
                <span>
                  <strong className="text-[#ffe36e]">Fässer &amp; Multi-Ball:</strong>{' '}
                  Kettenreaktionen!
                </span>
              </>
            ) : activeDiscipline === 'space-pop' ? (
              poseEngine.isDemoMode() ? (
                <>
                  <span>
                    <strong className="text-[#c084fc]">W/S:</strong> Vor/Zurück
                  </span>
                  <span>•</span>
                  <span>
                    <strong className="text-[#7ed6ff]">Space:</strong> Hoch
                  </span>
                  <span>•</span>
                  <span>
                    <strong className="text-[#ffe36e]">Shift:</strong> Schweben
                  </span>
                </>
              ) : (
                <>
                  <span>
                    <strong className="text-[#c084fc]">Schwingen:</strong> Hoch
                  </span>
                  <span>•</span>
                  <span>
                    <strong className="text-[#7ed6ff]">Brustschwimmen:</strong> Vor
                  </span>
                  <span>•</span>
                  <span>
                    <strong className="text-[#ffe36e]">Zurückrudern:</strong> Zurück
                  </span>
                  <span>•</span>
                  <span>
                    <strong className="text-[#f5e6c4]">Still:</strong> Sinken
                  </span>
                </>
              )
            ) : (
              <>
                <span>
                  <strong className="text-[#ff8552]">Rot:</strong> Ducken
                </span>
                <span>•</span>
                <span>
                  <strong className="text-[#7ed6ff]">Blau:</strong> Springen / Hände hoch
                </span>
                <span>•</span>
                <span>
                  <strong className="text-[#ffe36e]">Violett:</strong> Ausweichen
                </span>
              </>
            )}
            <span className="hidden sm:inline text-[#f5e6c4]/75">
              ({hud.renderFps} FPS)
            </span>
          </div>

          <CameraPiP visible={showPiP} size="sm" playerMode={playerMode} />
        </div>

        {/* Carved Wooden Pause Signboard Modal (supports Gesture Cursor + Touch!) */}
        {hud.paused && (
          <div className="pointer-events-auto fixed inset-0 z-30 bg-[#1a0e05]/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-hidden">
            <div className="adv-wood-panel rounded-3xl p-5 sm:p-8 max-w-md w-full text-center space-y-4 sm:space-y-6">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-widest text-[#ffe36e]">
                  <DisciplineHudIcon
                    discipline={activeDiscipline}
                    className="w-4 h-4"
                  />
                  <span>
                    {info.title} • {DIFFICULTY_LABELS[difficulty]}
                  </span>
                </div>
                <h2 className="adv-title-emboss text-3xl sm:text-4xl text-[#fff8e6] mt-0.5">
                  PAUSE
                </h2>
                {!poseEngine.isDemoMode() && (
                  <p className="text-[11px] font-extrabold text-[#ffe36e]/90 mt-1">
                    Rechte Hand heben zum Steuern
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2.5 sm:gap-3">
                <button
                  data-gesture-target="true"
                  onClick={onTogglePause}
                  className="adv-btn adv-btn-emerald w-full py-3 sm:py-4 text-lg sm:text-xl"
                >
                  <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-white" />
                  <span>{RESUME_LABELS[activeDiscipline]}</span>
                </button>

                <button
                  data-gesture-target="true"
                  onClick={onRestart}
                  className="adv-btn adv-btn-gold w-full py-2.5 sm:py-3.5 text-base sm:text-lg"
                >
                  <RotateCcw className="w-5 h-5" />
                  <span>NEU STARTEN</span>
                </button>

                <button
                  data-gesture-target="true"
                  onClick={onExitToHub}
                  className="adv-btn adv-btn-parchment w-full py-2.5 sm:py-3.5 text-base sm:text-lg"
                >
                  <Home className="w-5 h-5 text-[#7a441f]" />
                  <span>ZURÜCK ZUM BASECAMP</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
};
