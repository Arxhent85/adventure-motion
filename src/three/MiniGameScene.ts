import type {
  AvatarPreset,
  HudSnapshot,
  MedalTier,
  PlayableDisciplineId,
  PlayerMode,
  PlayerSlot,
  RunResult,
  TrackDifficulty,
} from '../types/game';

/**
 * Shared initialization options passed to every playable 3D mini-game scene
 * (ReflexRidgeScene, RiverRushScene, ThousandLeaksScene, RallyBallScene, SpacePopScene).
 */
export interface MiniGameSceneOptions {
  container: HTMLElement;
  avatarPreset: AvatarPreset;
  difficulty: TrackDifficulty;
  onHudUpdate: (hud: HudSnapshot) => void;
  onFinish: (result: RunResult) => void;
  /** Player slot (0 = P1, 1 = P2) read from poseEngine.getPlayerPose(playerIndex) in splitscreen */
  playerIndex?: PlayerSlot;
  /** 1 = solo, 2 = 2-player (used by RiverRushScene for 2P Coop Boat!) */
  playerMode?: PlayerMode;
  /** Second player's avatar preset (used by RiverRushScene in 2P Coop Boat mode) */
  avatarPreset2?: AvatarPreset;
  /** True when mounted side-by-side in 2P Splitscreen so scenes can tune FOV/DPR for 60 FPS */
  isSplitscreen?: boolean;
}

/**
 * Unified lifecycle interface implemented by all 3D mini-game scenes
 * so App.tsx can mount, pause, resume, and dispose any discipline uniformly.
 */
export interface MiniGameScene {
  readonly discipline: PlayableDisciplineId;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
  dispose(): void;
}

/**
 * Constructor signature for playable mini-game scenes.
 */
export type MiniGameSceneConstructor = new (
  options: MiniGameSceneOptions
) => MiniGameScene;

/**
 * Standard per-difficulty tuning structure shared across disciplines.
 */
export interface DifficultyTuning {
  durationSec: number;
  baseSpeed: number;
  maxSpeed: number;
  spawnIntervalZ: number;
  medalThresholds: [number, number, number, number];
}

/**
 * Fairer body-tracking-friendly (~30% slower) baseline pacing shared by
 * Reflex Ridge and River Rush so players have comfortable reaction time
 * to jump, duck, and lean cleanly.
 */
export const FAIR_DIFFICULTY_TUNING: Record<TrackDifficulty, DifficultyTuning> = {
  basic: {
    durationSec: 60,
    baseSpeed: 11.5,
    maxSpeed: 18.5,
    spawnIntervalZ: 30,
    medalThresholds: [800, 1600, 2600, 3800],
  },
  intermediate: {
    durationSec: 75,
    baseSpeed: 14.5,
    maxSpeed: 22.0,
    spawnIntervalZ: 27,
    medalThresholds: [1200, 2400, 3800, 5200],
  },
  advanced: {
    durationSec: 90,
    baseSpeed: 17.5,
    maxSpeed: 26.5,
    spawnIntervalZ: 24,
    medalThresholds: [1600, 3200, 5000, 7000],
  },
  endless: {
    durationSec: 9999,
    baseSpeed: 13.0,
    maxSpeed: 28.0,
    spawnIntervalZ: 26,
    medalThresholds: [1000, 2200, 4000, 6500],
  },
};

/**
 * Computes the MedalTier given a score and [bronze, silver, gold, platinum] thresholds.
 */
export function computeMedalFromThresholds(
  score: number,
  thresholds: readonly [number, number, number, number]
): MedalTier {
  const [bronze, silver, gold, platinum] = thresholds;
  if (score >= platinum) return 'platinum';
  if (score >= gold) return 'gold';
  if (score >= silver) return 'silver';
  if (score >= bronze) return 'bronze';
  return 'none';
}
