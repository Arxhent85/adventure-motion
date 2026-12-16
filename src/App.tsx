import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AVATAR_PRESETS,
  getDisciplineInfo,
  loadAllHighscores,
  type AvatarPreset,
  type GameScreen,
  type HighscoreMap,
  type HudSnapshot,
  type PlayableDisciplineId,
  type PlayerMode,
  type RunResult,
  type TrackDifficulty,
} from './types/game';
import { soundEngine } from './audio/SoundEngine';
import { poseEngine } from './tracking/PoseEngine';
import { highlightEngine } from './photos/HighlightEngine';
import type { MiniGameScene, MiniGameSceneOptions } from './three/MiniGameScene';
import { ReflexRidgeScene } from './three/ReflexRidgeScene';
import { RiverRushScene } from './three/RiverRushScene';
import { ThousandLeaksScene } from './three/ThousandLeaksScene';
import { RallyBallScene } from './three/RallyBallScene';
import { SpacePopScene } from './three/SpacePopScene';
import { MenuBackdrop3D } from './components/MenuBackdrop3D';
import { GestureCursor } from './components/GestureCursor';
import { LandingScreen } from './components/LandingScreen';
import { CalibrationScreen } from './components/CalibrationScreen';
import { HubMenu } from './components/HubMenu';
import { ReflexRidgeHUD } from './components/ReflexRidgeHUD';
import {
  SplitscreenArena,
  type SplitscreenDisciplineId,
} from './components/SplitscreenArena';
import { SummaryScreen } from './components/SummaryScreen';
import { LandscapeFullscreenGate } from './components/LandscapeFullscreenGate';
import {
  enterLandscapeFullscreen,
  isLandscapeViewport,
} from './utils/fullscreen';

function createInitialHud(discipline: PlayableDisciplineId): HudSnapshot {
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
    lensSplashNonce: 0,
    lensSplashIntensity: 0,
    lensSprayRate: 0,
    waterfallPhase: 'none',
    statusLabel: undefined,
    countdown: 3,
    callouts: [],
    renderFps: 60,
    paused: false,
  };
}

function createSingleScene(
  discipline: PlayableDisciplineId,
  options: MiniGameSceneOptions
): MiniGameScene {
  switch (discipline) {
    case 'river-rush':
      return new RiverRushScene(options);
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

export const App: React.FC = () => {
  const [screen, setScreen] = useState<GameScreen>('landing');
  const [selectedDiscipline, setSelectedDiscipline] =
    useState<PlayableDisciplineId>('reflex-ridge');
  const [playerMode, setPlayerMode] = useState<PlayerMode>(1);
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarPreset>(
    AVATAR_PRESETS[0]
  );
  const [selectedAvatar2, setSelectedAvatar2] = useState<AvatarPreset>(
    AVATAR_PRESETS[1]
  );
  const [difficulty, setDifficulty] = useState<TrackDifficulty>('basic');
  const [highscores, setHighscores] = useState<HighscoreMap>(loadAllHighscores);
  const [muted, setMuted] = useState(false);
  const [showPiP, setShowPiP] = useState(true);
  const [hud, setHud] = useState<HudSnapshot>(() =>
    createInitialHud('reflex-ridge')
  );
  const [splitPaused, setSplitPaused] = useState(false);
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [runNonce, setRunNonce] = useState(0);

  // Landscape + Fullscreen launch gate state
  const [pendingStart, setPendingStart] = useState(false);
  const [isPortraitDuringPlay, setIsPortraitDuringPlay] = useState(false);

  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<MiniGameScene | null>(null);

  const isSplitscreenPlay =
    screen === 'playing' &&
    playerMode === 2 &&
    selectedDiscipline !== 'river-rush';

  // Sync 1P / 2P tracking mode with PoseEngine
  useEffect(() => {
    poseEngine.setPlayerMode?.(playerMode);
  }, [playerMode]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleFinishRun = useCallback(
    (result: RunResult) => {
      const normalized: RunResult = {
        ...result,
        discipline: result.discipline ?? selectedDiscipline,
        playerMode: result.playerMode ?? playerMode,
      };
      setRunResult(normalized);
      setHighscores(loadAllHighscores());
      setScreen('summary');
    },
    [selectedDiscipline, playerMode]
  );

  const launchDisciplineNow = useCallback(
    (disciplineOverride?: PlayableDisciplineId) => {
      const target = disciplineOverride ?? selectedDiscipline;
      if (disciplineOverride) {
        setSelectedDiscipline(disciplineOverride);
      }
      poseEngine.resetTouchLane();
      setPendingStart(false);
      setSplitPaused(false);
      setHud(createInitialHud(target));
      setRunNonce((n) => n + 1);
      setScreen('playing');
    },
    [selectedDiscipline]
  );

  const requestStartDiscipline = useCallback(
    (disciplineOverride?: PlayableDisciplineId) => {
      const target = disciplineOverride ?? selectedDiscipline;
      if (disciplineOverride) {
        setSelectedDiscipline(disciplineOverride);
      }
      soundEngine.unlock();
      if (isLandscapeViewport()) {
        void enterLandscapeFullscreen();
        launchDisciplineNow(target);
      } else {
        setPendingStart(true);
      }
    },
    [selectedDiscipline, launchDisciplineNow]
  );

  // Auto-pause if user rotates back to portrait during active gameplay
  useEffect(() => {
    if (screen !== 'playing') {
      setIsPortraitDuringPlay(false);
      return;
    }

    const checkOrientation = () => {
      const portrait = !isLandscapeViewport();
      setIsPortraitDuringPlay(portrait);
      if (portrait && sceneRef.current && !sceneRef.current.isPaused()) {
        sceneRef.current.setPaused(true);
      }
    };

    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, [screen]);

  // Mount & cleanly dispose single-canvas 3D scene (1P all 5 games OR 2P River Rush Coop Boat!)
  useEffect(() => {
    if (screen !== 'playing' || isSplitscreenPlay || !canvasContainerRef.current) {
      return;
    }

    const container = canvasContainerRef.current;
    highlightEngine.setDiscipline(selectedDiscipline);

    const options: MiniGameSceneOptions = {
      container,
      avatarPreset: selectedAvatar,
      avatarPreset2: selectedAvatar2,
      difficulty,
      playerIndex: 0,
      playerMode,
      isSplitscreen: false,
      onHudUpdate: (snapshot: HudSnapshot) => setHud(snapshot),
      onFinish: handleFinishRun,
    };

    const scene = createSingleScene(selectedDiscipline, options);
    sceneRef.current = scene;

    return () => {
      scene.dispose();
      soundEngine.stopMusic();
      sceneRef.current = null;
    };
  }, [
    screen,
    isSplitscreenPlay,
    selectedDiscipline,
    selectedAvatar,
    selectedAvatar2,
    playerMode,
    difficulty,
    runNonce,
    handleFinishRun,
  ]);

  const handleExitToHub = useCallback(() => {
    soundEngine.stopMusic();
    setHighscores(loadAllHighscores());
    setScreen('hub');
  }, []);

  const handleRestart = useCallback(() => {
    soundEngine.stopMusic();
    setSplitPaused(false);
    setHud(createInitialHud(selectedDiscipline));
    setRunNonce((n) => n + 1);
  }, [selectedDiscipline]);

  // Enable gesture hand cursor on menus & pause overlay (disabled while rotate gate is up)
  const gestureCursorEnabled =
    !pendingStart &&
    !isPortraitDuringPlay &&
    (screen === 'hub' ||
      screen === 'summary' ||
      (screen === 'playing' && (hud.paused || splitPaused)));

  const activeDisciplineInfo = getDisciplineInfo(selectedDiscipline);

  return (
    <div className="fixed inset-0 w-full h-[100dvh] max-w-full max-h-[100dvh] overflow-hidden bg-[#1aa7ec]">
      {/* Live 3D Sunlit Expedition Basecamp + Real 3D Hero Avatar behind all menus */}
      {screen !== 'playing' && (
        <MenuBackdrop3D
          mode={screen}
          avatarPreset={selectedAvatar}
          selectedDiscipline={
            selectedDiscipline === 'river-rush' ? 'river-rush' : 'reflex-ridge'
          }
          celebrating={screen === 'summary'}
        />
      )}

      <GestureCursor enabled={gestureCursorEnabled} />

      {/* Landscape + Fullscreen Gate before starting OR if rotated to portrait mid-game */}
      <LandscapeFullscreenGate
        active={pendingStart || isPortraitDuringPlay}
        activityTitle={activeDisciplineInfo.title}
        discipline={selectedDiscipline}
        onReady={() => {
          if (pendingStart) {
            launchDisciplineNow(selectedDiscipline);
          } else if (isPortraitDuringPlay) {
            setIsPortraitDuringPlay(false);
          }
        }}
        onCancel={pendingStart ? () => setPendingStart(false) : undefined}
      />

      {screen === 'landing' && (
        <LandingScreen
          muted={muted}
          onToggleMute={handleToggleMute}
          onReady={(isDemo) => setScreen(isDemo ? 'hub' : 'calibration')}
        />
      )}

      {screen === 'calibration' && (
        <CalibrationScreen
          playerMode={playerMode}
          onComplete={() => setScreen('hub')}
          onBack={() => setScreen('landing')}
        />
      )}

      {screen === 'hub' && (
        <HubMenu
          selectedDiscipline={selectedDiscipline}
          onSelectDiscipline={setSelectedDiscipline}
          playerMode={playerMode}
          onSelectPlayerMode={setPlayerMode}
          selectedAvatar={selectedAvatar}
          onSelectAvatar={setSelectedAvatar}
          selectedAvatar2={selectedAvatar2}
          onSelectAvatar2={setSelectedAvatar2}
          difficulty={difficulty}
          onSelectDifficulty={setDifficulty}
          highscores={highscores}
          muted={muted}
          onToggleMute={handleToggleMute}
          onRecalibrate={() => setScreen('calibration')}
          onStartDiscipline={(disc) => requestStartDiscipline(disc)}
        />
      )}

      {screen === 'playing' &&
        (isSplitscreenPlay ? (
          <SplitscreenArena
            discipline={selectedDiscipline as SplitscreenDisciplineId}
            difficulty={difficulty}
            avatar1={selectedAvatar}
            avatar2={selectedAvatar2}
            runNonce={runNonce}
            showPiP={showPiP}
            onTogglePiP={() => setShowPiP((v) => !v)}
            onRestart={handleRestart}
            onExitToHub={handleExitToHub}
            onFinish={handleFinishRun}
            onPausedChange={setSplitPaused}
          />
        ) : (
          <div className="relative z-10 w-full h-full">
            <div ref={canvasContainerRef} className="w-full h-full" />
            <ReflexRidgeHUD
              hud={hud}
              discipline={selectedDiscipline}
              difficulty={difficulty}
              playerMode={playerMode}
              showPiP={showPiP}
              onTogglePiP={() => setShowPiP((v) => !v)}
              onTogglePause={() => {
                if (sceneRef.current) {
                  sceneRef.current.setPaused(!sceneRef.current.isPaused());
                }
              }}
              onRestart={handleRestart}
              onExitToHub={handleExitToHub}
            />
          </div>
        ))}

      {screen === 'summary' && runResult && (
        <SummaryScreen
          result={runResult}
          discipline={runResult.discipline ?? selectedDiscipline}
          player1Avatar={selectedAvatar}
          onPlayAgain={() =>
            requestStartDiscipline(runResult.discipline ?? selectedDiscipline)
          }
          onBackToHub={handleExitToHub}
        />
      )}
    </div>
  );
};

export default App;
