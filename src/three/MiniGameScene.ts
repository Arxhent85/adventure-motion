import type {
  AvatarPreset,
  HudSnapshot,
  MedalTier,
  PlayableDisciplineId,
  RunResult,
  TrackDifficulty,
} from '../types/game';

/**
 * Shared initialization options passed to every playable 3D mini-game scene
 * (e.g. ReflexRidgeScene, RiverRushScene).
 */
export interface MiniGameSceneOptions {
  container: HTMLElement;
  avatarPreset: AvatarPreset;
  difficulty: TrackDifficulty;
  onHudUpdate: (hud: HudSnapshot) => void;
  onFinish: (result: RunResult) => void;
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
