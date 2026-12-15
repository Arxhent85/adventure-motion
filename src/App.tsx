import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AVATAR_PRESETS,
  type AvatarPreset,
  type GameScreen,
  type HudSnapshot,
  type RunResult,
  type TrackDifficulty,
} from './types/game';
import { soundEngine } from './audio/SoundEngine';
import { ReflexRidgeScene } from './three/ReflexRidgeScene';
import { GestureCursor } from './components/GestureCursor';
import { LandingScreen } from './components/LandingScreen';
import { CalibrationScreen } from './components/CalibrationScreen';
import { HubMenu } from './components/HubMenu';
import { ReflexRidgeHUD } from './components/ReflexRidgeHUD';
import { SummaryScreen } from './components/SummaryScreen';
import { LandscapeFullscreenGate } from './components/LandscapeFullscreenGate';
import {
  enterLandscapeFullscreen,
  isLandscapeViewport,
} from './utils/fullscreen';

const INITIAL_HUD: HudSnapshot = {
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
  countdown: 3,
  callouts: [],
  renderFps: 60,
  paused: false,
};

function loadHighscores(): Record<TrackDifficulty, number> {
  return {
    basic: Number(localStorage.getItem('adventure-motion-hs-basic') || '0'),
    intermediate: Number(localStorage.getItem('adventure-motion-hs-intermediate') || '0'),
    advanced: Number(localStorage.getItem('adventure-motion-hs-advanced') || '0'),
    endless: Number(localStorage.getItem('adventure-motion-hs-endless') || '0'),
  };
}

export const App: React.FC = () => {
  const [screen, setScreen] = useState<GameScreen>('landing');
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarPreset>(AVATAR_PRESETS[0]);
  const [difficulty, setDifficulty] = useState<TrackDifficulty>('basic');
  const [highscores, setHighscores] = useState<Record<TrackDifficulty, number>>(loadHighscores);
  const [muted, setMuted] = useState(false);
  const [showPiP, setShowPiP] = useState(true);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [runNonce, setRunNonce] = useState(0);

  // Landscape + Fullscreen launch gate state
  const [pendingStart, setPendingStart] = useState(false);
  const [isPortraitDuringPlay, setIsPortraitDuringPlay] = useState(false);

  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ReflexRidgeScene | null>(null);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleFinishRun = useCallback((result: RunResult) => {
    setRunResult(result);
    setHighscores(loadHighscores());
    setScreen('summary');
  }, []);

  const launchReflexRidgeNow = useCallback(() => {
    setPendingStart(false);
    setHud(INITIAL_HUD);
    setRunNonce((n) => n + 1);
    setScreen('playing');
  }, []);

  /**
   * Called when user picks Reflex Ridge / Play Again.
   * - If already landscape: enters fullscreen immediately on this tap and starts!
   * - If portrait: shows the "Rotate to Landscape" gate, then enters fullscreen and starts!
   */
  const requestStartReflexRidge = useCallback(() => {
    soundEngine.unlock();
    if (isLandscapeViewport()) {
      void enterLandscapeFullscreen().finally(() => {
        launchReflexRidgeNow();
      });
    } else {
      setPendingStart(true);
    }
  }, [launchReflexRidgeNow]);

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

  // Mount & dispose the Three.js Reflex Ridge scene when playing
  useEffect(() => {
    if (screen !== 'playing' || !canvasContainerRef.current) return;

    const scene = new ReflexRidgeScene(
      canvasContainerRef.current,
      selectedAvatar,
      difficulty,
      (snapshot) => setHud(snapshot),
      handleFinishRun
    );
    sceneRef.current = scene;

    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, [screen, selectedAvatar, difficulty, runNonce, handleFinishRun]);

  // Enable gesture hand cursor on menus & pause overlay (disabled while rotate gate is up)
  const gestureCursorEnabled =
    !pendingStart &&
    !isPortraitDuringPlay &&
    (screen === 'hub' ||
      screen === 'summary' ||
      (screen === 'playing' && hud.paused));

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden bg-slate-950">
      <GestureCursor enabled={gestureCursorEnabled} />

      {/* Landscape + Fullscreen Gate before starting OR if rotated to portrait mid-game */}
      <LandscapeFullscreenGate
        active={pendingStart || isPortraitDuringPlay}
        activityTitle="Reflex Ridge"
        onReady={() => {
          if (pendingStart) {
            launchReflexRidgeNow();
          } else if (isPortraitDuringPlay) {
            setIsPortraitDuringPlay(false);
          }
        }}
        onCancel={
          pendingStart
            ? () => setPendingStart(false)
            : undefined
        }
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
          onComplete={() => setScreen('hub')}
          onBack={() => setScreen('landing')}
        />
      )}

      {screen === 'hub' && (
        <HubMenu
          selectedAvatar={selectedAvatar}
          onSelectAvatar={setSelectedAvatar}
          difficulty={difficulty}
          onSelectDifficulty={setDifficulty}
          highscores={highscores}
          muted={muted}
          onToggleMute={handleToggleMute}
          onRecalibrate={() => setScreen('calibration')}
          onStartReflexRidge={requestStartReflexRidge}
        />
      )}

      {screen === 'playing' && (
        <div className="relative w-full h-full">
          <div ref={canvasContainerRef} className="w-full h-full" />
          <ReflexRidgeHUD
            hud={hud}
            difficulty={difficulty}
            showPiP={showPiP}
            onTogglePiP={() => setShowPiP((v) => !v)}
            onTogglePause={() => {
              if (sceneRef.current) {
                sceneRef.current.setPaused(!sceneRef.current.isPaused());
              }
            }}
            onRestart={() => {
              setHud(INITIAL_HUD);
              setRunNonce((n) => n + 1);
            }}
            onExitToHub={() => setScreen('hub')}
          />
        </div>
      )}

      {screen === 'summary' && runResult && (
        <SummaryScreen
          result={runResult}
          onPlayAgain={requestStartReflexRidge}
          onBackToHub={() => setScreen('hub')}
        />
      )}
    </div>
  );
};

export default App;
