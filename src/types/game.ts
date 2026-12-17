export type GameScreen =
  | 'landing'
  | 'calibration'
  | 'hub'
  | 'playing'
  | 'summary';

export type TrackDifficulty = 'basic' | 'intermediate' | 'advanced' | 'endless';

export type DisciplineId =
  | 'reflex-ridge'
  | 'river-rush'
  | 'rallyball'
  | '20000-leaks'
  | 'space-pop';

export type PlayableDisciplineId =
  | 'reflex-ridge'
  | 'river-rush'
  | '20000-leaks'
  | 'rallyball'
  | 'space-pop';

export type PlayerMode = 1 | 2;
export type PlayerSlot = 0 | 1;

export interface BodyPoint {
  x: number; // -1 (left) to +1 (right), mirrored
  y: number; // 0 (bottom) to 1 (top)
  visible: boolean;
}

export type DifficultyHighscores = Record<TrackDifficulty, number>;

export type HighscoreMap = Record<PlayableDisciplineId, DifficultyHighscores>;

export const DIFFICULTY_LABELS: Record<TrackDifficulty, string> = {
  basic: 'Basic',
  intermediate: 'Profi',
  advanced: 'Extrem',
  endless: 'Endlos',
};

export type Stance = 'standing' | 'ducking' | 'jumping';

export type SwimState = 'sinking' | 'swimming' | 'hovering' | 'diving';

export type ZoneStatus = 'ok' | 'too-center' | 'too-edge' | 'missing';

export type CameraFacing = 'user' | 'environment';

export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold' | 'platinum';

export type SkyTimeOfDay = 'morning' | 'golden' | 'sunset' | 'twilight';

export const DIFFICULTY_SKY_MOOD: Record<TrackDifficulty, SkyTimeOfDay> = {
  basic: 'morning',
  intermediate: 'golden',
  advanced: 'sunset',
  endless: 'golden',
};

export interface LandmarkPoint {
  x: number; // 0..1 normalized (mirrored when front cam)
  y: number; // 0..1 normalized (0 = top, 1 = bottom)
  z: number; // relative depth
  visibility: number;
}

export interface CalibrationProfile {
  standingNoseY?: number;
  standingShoulderY: number;
  standingHipY: number;
  standingAnkleY: number;
  torsoHeight: number;
  centerX: number;
  calibratedAt: number;
  /** Play-area horizontal zone boundaries (0..1 mirrored camera space) */
  zoneMinX?: number;
  zoneMaxX?: number;
  /** True once player's play-area bounds are verified inside their zone */
  ready?: boolean;
}

export interface PoseState {
  playerIndex?: PlayerSlot;
  detected: boolean;
  demoMode: boolean;
  landmarks: LandmarkPoint[]; // 33 MediaPipe Pose landmarks
  leanX: number; // -1 (left) to +1 (right)
  stance: Stance;
  jumpHeight: number; // 0..1
  duckAmount: number; // 0..1
  armsSpread: boolean;
  /** Both hands clearly raised above shoulder/head level */
  handsRaised?: boolean;
  /** Debounced rising-edge jump impulse triggered by raising both hands */
  handsRaisedJump?: boolean;
  // Screen-space normalized cursor (0..1) from dominant raised hand
  cursor: {
    active: boolean;
    x: number;
    y: number;
    hand: 'left' | 'right' | 'none';
  };
  /** True once the right-hand menu cursor anchor is calibrated/synced */
  cursorSynced?: boolean;
  /** Relative offset from right-hand cursor anchor */
  cursorAnchor?: { dx: number; dy: number } | null;
  // Pause gesture: left hand raised & held out to side
  pauseGestureActive: boolean;
  // Normalized 5-point body hit positions (-1..1 X, 0..1 Y)
  head?: BodyPoint;
  leftHand: BodyPoint;
  rightHand: BodyPoint;
  leftFoot?: BodyPoint;
  rightFoot?: BodyPoint;
  /** Forward/back depth relative to standing calibration (-1 back .. +1 forward) */
  depthZ?: number;
  /** Arm-flap upward lift impulse (0..1) for Zero-G Raumknall */
  flapImpulse?: number;
  /** Arms held out to sides for Zero-G hover in Raumknall */
  hoverSpread?: boolean;
  /** Zero-G swim forward/backward thrust (-1..+1: < 0 forward deeper into room, > 0 backward toward camera) */
  swimThrustZ?: number;
  /** Zero-G upward swim lift (0..1) from alternating/sync arm swings */
  swimLiftY?: number;
  /** Current Zero-G swimming state */
  swimState?: SwimState;
  /** Real-time 1P/2P play-area boundary status for CalibrationScreen & CameraPiP */
  zoneStatus?: ZoneStatus;
  /** Localized German guidance message when player drifts near center buffer or frame edge */
  zoneMessage?: string;
  trackingFps: number;
}

export interface AvatarPreset {
  id: string;
  name: string;
  tagline: string;
  shirtColor: string;
  pantsColor: string;
  accentColor: string;
  skinColor: string;
  hairColor: string;
  scarfColor?: string;
  accessory?: 'goggles' | 'headband' | 'visor' | 'cap';
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: 'ranger',
    name: 'Leo',
    tagline: 'Canyon Ranger',
    shirtColor: '#84cc16', // Classic Adventure Lime
    pantsColor: '#334155',
    accentColor: '#f59e0b',
    skinColor: '#f1c29b',
    hairColor: '#3b2416',
    scarfColor: '#ef4444',
    accessory: 'goggles',
  },
  {
    id: 'trailblazer',
    name: 'Maya',
    tagline: 'Peak Explorer',
    shirtColor: '#06b6d4',
    pantsColor: '#1e293b',
    accentColor: '#f43f5e',
    skinColor: '#d99b6c',
    hairColor: '#1f1612',
    scarfColor: '#fbbf24',
    accessory: 'headband',
  },
  {
    id: 'summit',
    name: 'Kai',
    tagline: 'Ridge Runner',
    shirtColor: '#f97316',
    pantsColor: '#292524',
    accentColor: '#38bdf8',
    skinColor: '#8d5524',
    hairColor: '#111827',
    scarfColor: '#38bdf8',
    accessory: 'visor',
  },
  {
    id: 'aurora',
    name: 'Nora',
    tagline: 'Sky Scout',
    shirtColor: '#a855f7',
    pantsColor: '#1e1b4b',
    accentColor: '#bef264',
    skinColor: '#f8d5b8',
    hairColor: '#c2410c',
    scarfColor: '#f472b6',
    accessory: 'cap',
  },
];

export interface HighlightPhoto {
  id: string;
  dataUrl: string;
  caption: string;
  badgeText: string;
  timestamp: number;
  scoreAtMoment: number;
  discipline?: PlayableDisciplineId;
}

export type WaterfallPhase = 'none' | 'approach' | 'drop' | 'splash';

export interface HudSnapshot {
  discipline?: PlayableDisciplineId;
  score: number;
  coins: number;
  combo: number;
  maxCombo: number;
  speedKmh: number;
  progress: number; // 0..1 (for endless, cycles/shows distance)
  distanceMeters: number;
  timeRemaining: number; // seconds (or remaining lives in endless mode)
  hits: number;
  dodged: number;
  boostActive: boolean;
  /** 0..1 red screen-edge damage vignette intensity (decays smoothly after obstacle hit) */
  hitFlash?: number;
  /** Monotonic counter incremented on every obstacle hit so HUD can trigger crisp pulse animations */
  hitNonce?: number;
  /** Monotonic counter incremented on big water splashes / waterfall landings / close rock sprays */
  lensSplashNonce?: number;
  /** 0..1 strength of the latest camera-lens water splash burst */
  lensSplashIntensity?: number;
  /** 0..1 continuous light mist/spray probability on camera lens during rapids */
  lensSprayRate?: number;
  /** Optional River Rush waterfall choreography phase for HUD/audio/lens cues */
  waterfallPhase?: WaterfallPhase;
  statusLabel?: string; // optional discipline-specific status pill (e.g. 'AIR TIME', 'STROM-BOOST')
  countdown: number; // 3, 2, 1, 0
  callouts: { id: number; text: string; color: string }[];
  renderFps: number;
  paused: boolean;
}

export interface CoopResult {
  playerMode: PlayerMode;
  teamScore: number;
  player1Score: number;
  player2Score: number;
  player1Avatar: AvatarPreset;
  player2Avatar?: AvatarPreset;
  winner?: 0 | 1 | 'tie' | 'coop';
}

export interface RunResult {
  discipline?: PlayableDisciplineId;
  difficulty: TrackDifficulty;
  score: number;
  coins: number;
  maxCombo: number;
  dodged: number;
  hits: number;
  distanceMeters: number;
  medal: MedalTier;
  isNewHighscore: boolean;
  previousHighscore: number;
  photos: HighlightPhoto[];
  /** Optional 2-player / coop result fields for SummaryScreen */
  playerMode?: PlayerMode;
  player2Score?: number;
  player2Avatar?: AvatarPreset;
  teamScore?: number;
  coopResult?: CoopResult;
}

export interface DisciplineInfo {
  id: DisciplineId;
  title: string;
  subtitle: string;
  description: string;
  playable: boolean;
  gradient: string;
  badgeColor: string;
  icon: 'ridge' | 'rally' | 'river' | 'leaks' | 'space';
}

export const DISCIPLINES: DisciplineInfo[] = [
  {
    id: 'reflex-ridge',
    title: 'Reflex Ridge',
    subtitle: 'Schienen-Achterbahn',
    description: 'Springe über Schranken, ducke dich unter Balken und sammle Adventure-Pins im Canyon!',
    playable: true,
    gradient: 'from-lime-500/30 via-emerald-600/20 to-amber-500/25',
    badgeColor: '#84cc16',
    icon: 'ridge',
  },
  {
    id: 'river-rush',
    title: 'River Rush',
    subtitle: 'Wildwasser-Rafting',
    description: 'Steuere dein Floß durch wilde Stromschnellen, stürze 18m-Wasserfälle hinab und sammle Adventure-Pins!',
    playable: true,
    gradient: 'from-cyan-500/30 via-blue-500/20 to-teal-500/25',
    badgeColor: '#06b6d4',
    icon: 'river',
  },
  {
    id: '20000-leaks',
    title: '1000 Lecks',
    subtitle: 'Tiefsee-Glaskammer',
    description: 'Halte Lecks in der Unterwasser-Kuppel mit Händen, Füßen & Kopf dicht, bevor das Wasser steigt!',
    playable: true,
    gradient: 'from-blue-600/30 via-indigo-500/20 to-cyan-500/25',
    badgeColor: '#3b82f6',
    icon: 'leaks',
  },
  {
    id: 'rallyball',
    title: 'Rally Ball',
    subtitle: '3D-Treffer-Arena',
    description: 'Schlage Energiebälle mit Händen, Füßen & Kopf gegen Zielblöcke und löse Multi-Ball-Ketten aus!',
    playable: true,
    gradient: 'from-rose-500/30 via-orange-500/20 to-amber-500/25',
    badgeColor: '#f43f5e',
    icon: 'rally',
  },
  {
    id: 'space-pop',
    title: 'Raumknall',
    subtitle: 'Zero-G Blasenjagd',
    description: 'Flatter in Schwerelosigkeit durch die Raumstation und lasse schwebende Blasen platzen!',
    playable: true,
    gradient: 'from-purple-500/30 via-fuchsia-500/20 to-indigo-500/25',
    badgeColor: '#a855f7',
    icon: 'space',
  },
];

const DIFFICULTY_LIST: readonly TrackDifficulty[] = [
  'basic',
  'intermediate',
  'advanced',
  'endless',
];

export function getDisciplineInfo(id: DisciplineId): DisciplineInfo {
  return DISCIPLINES.find((d) => d.id === id) ?? DISCIPLINES[0];
}

export function getHighscoreStorageKey(
  discipline: PlayableDisciplineId,
  difficulty: TrackDifficulty
): string {
  return `adventure-motion-hs-${discipline}-${difficulty}`;
}

function readStoredNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    const parsed = Number(raw || '0');
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function loadHighscore(
  discipline: PlayableDisciplineId,
  difficulty: TrackDifficulty
): number {
  const canonical = readStoredNumber(getHighscoreStorageKey(discipline, difficulty));
  if (discipline === 'reflex-ridge') {
    const legacy = readStoredNumber(`adventure-motion-hs-${difficulty}`);
    return Math.max(canonical, legacy);
  }
  return canonical;
}

export function loadDisciplineHighscores(
  discipline: PlayableDisciplineId
): DifficultyHighscores {
  const result = {} as DifficultyHighscores;
  for (const diff of DIFFICULTY_LIST) {
    result[diff] = loadHighscore(discipline, diff);
  }
  return result;
}

export function loadAllHighscores(): HighscoreMap {
  return {
    'reflex-ridge': loadDisciplineHighscores('reflex-ridge'),
    'river-rush': loadDisciplineHighscores('river-rush'),
    '20000-leaks': loadDisciplineHighscores('20000-leaks'),
    rallyball: loadDisciplineHighscores('rallyball'),
    'space-pop': loadDisciplineHighscores('space-pop'),
  };
}

export function saveHighscore(
  discipline: PlayableDisciplineId,
  difficulty: TrackDifficulty,
  score: number
): { isNewHighscore: boolean; previousHighscore: number } {
  const previousHighscore = loadHighscore(discipline, difficulty);
  const isNewHighscore = score > previousHighscore;
  if (isNewHighscore) {
    try {
      localStorage.setItem(getHighscoreStorageKey(discipline, difficulty), String(score));
      if (discipline === 'reflex-ridge') {
        localStorage.setItem(`adventure-motion-hs-${difficulty}`, String(score));
      }
    } catch {
      // Ignore storage quota/privacy errors
    }
  }
  return { isNewHighscore, previousHighscore };
}
