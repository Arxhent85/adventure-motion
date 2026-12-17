import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Home,
  Video,
  VideoOff,
  Flame,
  Heart,
  Coins,
  Maximize2,
  Minimize2,
  Users,
} from 'lucide-react';
import {
  DIFFICULTY_LABELS,
  getDisciplineInfo,
  saveHighscore,
  type AvatarPreset,
  type HudSnapshot,
  type MedalTier,
  type PlayableDisciplineId,
  type RunResult,
  type TrackDifficulty,
} from '../types/game';
import type { MiniGameScene, MiniGameSceneOptions } from '../three/MiniGameScene';
import { ReflexRidgeScene } from '../three/ReflexRidgeScene';
import { ThousandLeaksScene } from '../three/ThousandLeaksScene';
import { RallyBallScene } from '../three/RallyBallScene';
import { SpacePopScene } from '../three/SpacePopScene';
import { soundEngine } from '../audio/SoundEngine';
import { highlightEngine } from '../photos/HighlightEngine';
import {
  isFullscreenActive,
  subscribeFullscreenChange,
  toggleFullscreen,
} from '../utils/fullscreen';
import { CameraPiP } from './CameraPiP';

export type SplitscreenDisciplineId = Exclude<PlayableDisciplineId, 'river-rush'>;

export interface SplitscreenArenaProps {
  discipline: SplitscreenDisciplineId;
  difficulty: TrackDifficulty;
  avatar1: AvatarPreset;
  avatar2: AvatarPreset;
  runNonce: number;
  showPiP: boolean;
  onTogglePiP: () => void;
  onRestart: () => void;
  onExitToHub: () => void;
  onFinish: (result: RunResult) => void;
  onPausedChange?: (paused: boolean) => void;
}

const HIT_TEXT_PATTERN =
  /autsch|treffer|kollision|schaden|aua|hit|crash|bump|ouch/i;

const MEDAL_RANK: Record<MedalTier, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  platinum: 4,
};

function makeInitialHud(discipline: SplitscreenDisciplineId): HudSnapshot {
  return {
    discipline,
    score: 0,
    coins: 0,
    combo: 0,
    maxCombo: 0,
    speedKmh: 0,
    progress: 0,
    distanceMeters: 0,
    timeRemaining: 60,
    hits: 0,
    dodged: 0,
    boostActive: false,
    hitFlash: 0,
    hitNonce: 0,
    countdown: 3,
    callouts: [],
    renderFps: 60,
    paused: false,
  };
}

function createSplitScene(
  discipline: SplitscreenDisciplineId,
  options: MiniGameSceneOptions
): MiniGameScene {
  switch (discipline) {
    case '20000-leaks':
      return new ThousandLeaksScene(options);
    case 'rallyball':
      return new RallyBallScene(options);
    case 'space-pop':
      return new SpacePopScene(options);
    default:
      return new ReflexRidgeScene(options);
  }
}

interface HalfOverlayProps {
  slot: 0 | 1;
  avatar: AvatarPreset;
  hud: HudSnapshot;
  isEndless: boolean;
}

const SplitHalfOverlay: React.FC<HalfOverlayProps> = ({
  slot,
  avatar,
  hud,
  isEndless,
}) => {
  const [pulse, setPulse] = useState(0);
  const lastNonceRef = useRef<number>(hud.hitNonce ?? 0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const incoming = hud.hitNonce ?? 0;
    if (incoming > lastNonceRef.current) {
      lastNonceRef.current = incoming;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      const start = performance.now();
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / 420);
        setPulse(Math.pow(1 - p, 1.8));
        if (p < 1) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
          setPulse(0);
        }
      };
      setPulse(1);
      rafRef.current = requestAnimationFrame(tick);
    } else if (incoming < lastNonceRef.current) {
      lastNonceRef.current = incoming;
      setPulse(0);
    }
  }, [hud.hitNonce]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const hitIntensity = Math.min(1, Math.max(hud.hitFlash ?? 0, pulse));
  const positiveCallouts = hud.callouts.filter(
    (c) => !HIT_TEXT_PATTERN.test(c.text)
  );
  const isP1 = slot === 0;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden flex flex-col justify-between p-2 sm:p-3">
      {/* Per-half red damage edge vignette (zero center hit text!) */}
      {hitIntensity > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            opacity: hitIntensity,
            background:
              'radial-gradient(ellipse at center, rgba(220,38,38,0) 44%, rgba(220,38,38,0.34) 76%, rgba(185,28,28,0.82) 100%)',
            boxShadow: `inset 0 0 ${Math.round(38 + hitIntensity * 36)}px rgba(239,68,68,0.75)`,
          }}
        />
      )}

      {/* Top corner P1 / P2 plaque */}
      <div
        className={`relative z-20 flex items-start ${
          isP1 ? 'justify-start' : 'justify-end'
        } gap-1.5`}
      >
        <div
          className={`rounded-2xl px-2.5 sm:px-3.5 py-1.5 border-[3px] border-b-[5px] shadow-xl flex items-center gap-2 ${
            isP1
              ? 'bg-gradient-to-b from-[#38bdf8] to-[#0284c7] border-[#083344]'
              : 'bg-gradient-to-b from-[#fb923c] to-[#ea580c] border-[#431407]'
          }`}
        >
          <span className="px-1.5 py-0.5 rounded-lg bg-[#fff8e6] border-2 border-[#3a1c08] font-display text-[11px] sm:text-xs text-[#3b200c] leading-none">
            {isP1 ? 'P1' : 'P2'}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase text-[#fff8e6]/95 leading-none">
              <span className="truncate max-w-[68px]">{avatar.name}</span>
              {hud.combo > 1 && (
                <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-[#ffc82c] text-[#3b200c] text-[9px] font-black">
                  <Flame className="w-2.5 h-2.5" />
                  {hud.combo}x
                </span>
              )}
            </div>
            <div className="adv-title-emboss-sm text-lg sm:text-2xl text-[#fff8e6] leading-tight">
              {hud.score.toLocaleString('de-DE')}
            </div>
          </div>
          <div className="hidden sm:flex flex-col items-end pl-1.5 border-l border-white/30 text-[10px] font-extrabold text-[#fff8e6]">
            {isEndless ? (
              <div className="flex items-center gap-0.5">
                {[0, 1, 2].map((i) => (
                  <Heart
                    key={i}
                    className={`w-3.5 h-3.5 ${
                      i < hud.timeRemaining
                        ? 'text-[#ffe36e] fill-[#ffe36e]'
                        : 'text-black/40'
                    }`}
                  />
                ))}
              </div>
            ) : (
              <span>{Math.max(0, Math.ceil(hud.timeRemaining))}s</span>
            )}
            <span className="inline-flex items-center gap-0.5 text-[#ffe36e]">
              <Coins className="w-3 h-3" />
              {hud.coins}
            </span>
          </div>
        </div>
      </div>

      {/* Upper-band status & positive callouts (central 60% stays 100% clear) */}
      {(positiveCallouts.length > 0 || hud.statusLabel) && hud.countdown <= 0 && (
        <div className="absolute top-[15%] left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1 max-w-[90%]">
          {hud.statusLabel && (
            <div className="px-2.5 py-0.5 rounded-full bg-[#ffc82c] border-2 border-[#3a1c08] text-[#3b200c] text-[10px] font-black uppercase tracking-wider shadow whitespace-nowrap">
              {hud.statusLabel}
            </div>
          )}
          {positiveCallouts.slice(-1).map((c) => (
            <div
              key={c.id}
              className="px-3 py-0.5 rounded-full bg-[#522b11]/85 border-2 border-[#ffe36e]/70 font-display text-xs sm:text-base shadow-lg whitespace-nowrap"
              style={{ color: c.color }}
            >
              {c.text}
            </div>
          ))}
        </div>
      )}

      {/* Pre-start countdown */}
      <div className="relative z-20 flex items-center justify-center my-auto">
        {hud.countdown > 0 && (
          <div className="adv-title-emboss text-6xl sm:text-8xl text-[#ffe36e] animate-bounce">
            {hud.countdown}
          </div>
        )}
      </div>

      <div className="h-2" />
    </div>
  );
};

export const SplitscreenArena: React.FC<SplitscreenArenaProps> = ({
  discipline,
  difficulty,
  avatar1,
  avatar2,
  runNonce,
  showPiP,
  onTogglePiP,
  onRestart,
  onExitToHub,
  onFinish,
  onPausedChange,
}) => {
  const leftRef = useRef<HTMLDivElement | null>(null);
  const rightRef = useRef<HTMLDivElement | null>(null);
  const scene1Ref = useRef<MiniGameScene | null>(null);
  const scene2Ref = useRef<MiniGameScene | null>(null);

  const [hud1, setHud1] = useState<HudSnapshot>(() => makeInitialHud(discipline));
  const [hud2, setHud2] = useState<HudSnapshot>(() => makeInitialHud(discipline));
  const [paused, setPaused] = useState(false);
  const [fsActive, setFsActive] = useState<boolean>(isFullscreenActive);
  const [fsToast, setFsToast] = useState<string | null>(null);

  const res1Ref = useRef<RunResult | null>(null);
  const res2Ref = useRef<RunResult | null>(null);
  const mergedEmittedRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hud1LatestRef = useRef<HudSnapshot>(hud1);
  const hud2LatestRef = useRef<HudSnapshot>(hud2);

  useEffect(() => {
    hud1LatestRef.current = hud1;
  }, [hud1]);

  useEffect(() => {
    hud2LatestRef.current = hud2;
  }, [hud2]);

  useEffect(() => {
    const unsub = subscribeFullscreenChange((active) => setFsActive(active));
    return () => {
      unsub();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const emitMergedResult = useCallback(() => {
    if (mergedEmittedRef.current) return;
    mergedEmittedRef.current = true;
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }

    const r1 = res1Ref.current;
    const r2 = res2Ref.current;
    const p1Score = r1?.score ?? hud1LatestRef.current.score;
    const p2Score = r2?.score ?? hud2LatestRef.current.score;
    const teamScore = p1Score + p2Score;
    const bestSingleScore = Math.max(p1Score, p2Score);
    const hs = saveHighscore(discipline, difficulty, bestSingleScore);

    const m1 = r1?.medal ?? 'none';
    const m2 = r2?.medal ?? 'none';
    const medal: MedalTier = MEDAL_RANK[m1] >= MEDAL_RANK[m2] ? m1 : m2;

    const mergedPhotos = [
      ...(r1?.photos ?? []),
      ...(r2?.photos ?? []),
    ].slice(0, 4);

    const merged: RunResult = {
      discipline,
      difficulty,
      score: p1Score,
      player2Score: p2Score,
      teamScore,
      playerMode: 2,
      player2Avatar: avatar2,
      coins: (r1?.coins ?? hud1LatestRef.current.coins) + (r2?.coins ?? hud2LatestRef.current.coins),
      maxCombo: Math.max(
        r1?.maxCombo ?? hud1LatestRef.current.maxCombo,
        r2?.maxCombo ?? hud2LatestRef.current.maxCombo
      ),
      dodged: (r1?.dodged ?? hud1LatestRef.current.dodged) + (r2?.dodged ?? hud2LatestRef.current.dodged),
      hits: (r1?.hits ?? hud1LatestRef.current.hits) + (r2?.hits ?? hud2LatestRef.current.hits),
      distanceMeters: Math.max(
        r1?.distanceMeters ?? hud1LatestRef.current.distanceMeters,
        r2?.distanceMeters ?? hud2LatestRef.current.distanceMeters
      ),
      medal,
      isNewHighscore: Boolean(r1?.isNewHighscore || r2?.isNewHighscore || hs.isNewHighscore),
      previousHighscore: hs.previousHighscore,
      photos: mergedPhotos,
      coopResult: {
        playerMode: 2,
        teamScore,
        player1Score: p1Score,
        player2Score: p2Score,
        player1Avatar: avatar1,
        player2Avatar: avatar2,
        winner: p1Score > p2Score ? 0 : p2Score > p1Score ? 1 : 'tie',
      },
    };

    onFinish(merged);
  }, [discipline, difficulty, avatar1, avatar2, onFinish]);

  // Mount & cleanly dispose BOTH splitscreen scenes
  useEffect(() => {
    const c1 = leftRef.current;
    const c2 = rightRef.current;
    if (!c1 || !c2) return;

    res1Ref.current = null;
    res2Ref.current = null;
    mergedEmittedRef.current = false;
    setPaused(false);
    onPausedChange?.(false);
    setHud1(makeInitialHud(discipline));
    setHud2(makeInitialHud(discipline));
    highlightEngine.setDiscipline(discipline);

    const handleSlotFinish = (slot: 0 | 1, res: RunResult) => {
      if (slot === 0) res1Ref.current = res;
      else res2Ref.current = res;

      if (res1Ref.current && res2Ref.current) {
        emitMergedResult();
      } else if (fallbackTimerRef.current === null) {
        // If one player finishes early (e.g. Endless 3-hit KO), give the other 2.2s then wrap up
        fallbackTimerRef.current = window.setTimeout(() => {
          emitMergedResult();
        }, 2200);
      }
    };

    const s1 = createSplitScene(discipline, {
      container: c1,
      avatarPreset: avatar1,
      difficulty,
      playerIndex: 0,
      playerMode: 2,
      isSplitscreen: true,
      onHudUpdate: (snap) => setHud1(snap),
      onFinish: (res) => handleSlotFinish(0, res),
    });

    const s2 = createSplitScene(discipline, {
      container: c2,
      avatarPreset: avatar2,
      difficulty,
      playerIndex: 1,
      playerMode: 2,
      isSplitscreen: true,
      onHudUpdate: (snap) => setHud2(snap),
      onFinish: (res) => handleSlotFinish(1, res),
    });

    scene1Ref.current = s1;
    scene2Ref.current = s2;

    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      s1.dispose();
      s2.dispose();
      soundEngine.stopMusic();
      scene1Ref.current = null;
      scene2Ref.current = null;
    };
  }, [
    discipline,
    difficulty,
    avatar1,
    avatar2,
    runNonce,
    emitMergedResult,
    onPausedChange,
  ]);

  const handleTogglePause = useCallback(() => {
    setPaused((prev) => {
      const next = !prev;
      scene1Ref.current?.setPaused(next);
      scene2Ref.current?.setPaused(next);
      onPausedChange?.(next);
      return next;
    });
  }, [onPausedChange]);

  const handleToggleFullscreen = () => {
    soundEngine.unlock();
    soundEngine.playSelect();
    void toggleFullscreen().then((res) => {
      setFsActive(res.active);
      if (res.message && (!res.ok || res.unsupported)) {
        setFsToast(res.message);
        if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = window.setTimeout(() => {
          setFsToast(null);
          toastTimerRef.current = null;
        }, 4200);
      }
    });
  };

  const info = getDisciplineInfo(discipline);
  const isEndless = difficulty === 'endless';

  return (
    <div className="relative z-10 w-full h-[100dvh] overflow-hidden bg-slate-950">
      {/* Dedicated 2-column, 1-row grid so BOTH 3D viewports always occupy 50% x 100% height */}
      <div className="grid grid-cols-2 grid-rows-1 w-full h-full overflow-hidden">
        {/* LEFT 50%: Player 1 */}
        <div className="relative w-full h-full min-h-0 overflow-hidden">
          <div ref={leftRef} className="w-full h-full" />
          <SplitHalfOverlay
            slot={0}
            avatar={avatar1}
            hud={hud1}
            isEndless={isEndless}
          />
        </div>

        {/* RIGHT 50%: Player 2 */}
        <div className="relative w-full h-full min-h-0 overflow-hidden">
          <div ref={rightRef} className="w-full h-full" />
          <SplitHalfOverlay
            slot={1}
            avatar={avatar2}
            hud={hud2}
            isEndless={isEndless}
          />
        </div>
      </div>

      {/* Center wooden split divider */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-0 bottom-0 left-1/2 -translate-x-1/2 w-[4px] bg-gradient-to-b from-[#ffe36e] via-[#7a441f] to-[#3a1c08] z-20 shadow-lg"
      />

      {/* Shared Top-Center Floating Control Pill (outer wrapper owns position:fixed so adv-wood-panel never overrides it) */}
      <div className="fixed top-2.5 left-1/2 -translate-x-1/2 z-30 pointer-events-auto">
        <div className="adv-wood-panel rounded-2xl px-2.5 py-1.5 inline-flex items-center gap-1.5 w-auto h-auto whitespace-nowrap">
          <span className="hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ffc82c] border border-[#3a1c08] text-[#3b200c] text-[10px] font-black uppercase">
            <Users className="w-3 h-3" />
            <span>2P • {info.title}</span>
          </span>
          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="adv-btn adv-btn-parchment p-1.5"
            title={fsActive ? 'Vollbild beenden' : 'Vollbild aktivieren'}
          >
            {fsActive ? (
              <Minimize2 className="w-4 h-4 text-[#0b6fb8]" />
            ) : (
              <Maximize2 className="w-4 h-4 text-[#7a441f]" />
            )}
          </button>
          <button
            type="button"
            onClick={handleTogglePause}
            className="adv-btn adv-btn-gold p-1.5"
            title="Pause"
          >
            <Pause className="w-4 h-4 text-[#3b200c]" />
          </button>
          <button
            type="button"
            onClick={onTogglePiP}
            className="adv-btn adv-btn-parchment p-1.5"
            title="Kamera-Vorschau ein/aus"
          >
            {showPiP ? (
              <Video className="w-4 h-4 text-[#15803d]" />
            ) : (
              <VideoOff className="w-4 h-4 text-[#7a441f]/60" />
            )}
          </button>
        </div>
      </div>

      {/* Non-blocking Fullscreen Toast */}
      {fsToast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 max-w-md px-4">
          <div className="adv-parchment-card rounded-2xl px-4 py-2 text-xs font-extrabold text-[#3b200c] text-center shadow-2xl">
            {fsToast}
          </div>
        </div>
      )}

      {/* Bottom-center dual-skeleton CameraPiP */}
      {showPiP && (
        <div className="pointer-events-none fixed bottom-2.5 left-1/2 -translate-x-1/2 z-20">
          <CameraPiP
            visible
            size="sm"
            playerMode={2}
            className="!w-36 sm:!w-44"
          />
        </div>
      )}

      {/* Shared Pause Signboard Modal */}
      {paused && (
        <div className="pointer-events-auto fixed inset-0 z-40 bg-[#1a0e05]/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-hidden">
          <div className="adv-wood-panel rounded-3xl p-5 sm:p-8 max-w-md w-full text-center space-y-4 sm:space-y-5">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-widest text-[#ffe36e]">
                <Users className="w-4 h-4" />
                <span>
                  2P Splitscreen • {info.title} • {DIFFICULTY_LABELS[difficulty]}
                </span>
              </div>
              <h2 className="adv-title-emboss text-3xl sm:text-4xl text-[#fff8e6] mt-0.5">
                PAUSE
              </h2>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                data-gesture-target="true"
                onClick={handleTogglePause}
                className="adv-btn adv-btn-emerald w-full py-3 sm:py-3.5 text-lg"
              >
                <Play className="w-5 h-5 fill-white" />
                <span>WEITERSPIELEN</span>
              </button>

              <button
                type="button"
                data-gesture-target="true"
                onClick={onRestart}
                className="adv-btn adv-btn-gold w-full py-2.5 sm:py-3 text-base"
              >
                <RotateCcw className="w-5 h-5" />
                <span>NEU STARTEN</span>
              </button>

              <button
                type="button"
                data-gesture-target="true"
                onClick={onExitToHub}
                className="adv-btn adv-btn-parchment w-full py-2.5 sm:py-3 text-base"
              >
                <Home className="w-5 h-5 text-[#7a441f]" />
                <span>ZURÜCK ZUM BASECAMP</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
