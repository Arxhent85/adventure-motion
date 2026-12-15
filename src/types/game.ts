export type GameScreen =
  | 'landing'
  | 'calibration'
  | 'hub'
  | 'playing'
  | 'summary';

export type TrackDifficulty = 'basic' | 'intermediate' | 'advanced' | 'endless';

export type Stance = 'standing' | 'ducking' | 'jumping';

export type CameraFacing = 'user' | 'environment';

export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold' | 'platinum';

export interface LandmarkPoint {
  x: number; // 0..1 normalized (mirrored when front cam)
  y: number; // 0..1 normalized (0 = top, 1 = bottom)
  z: number; // relative depth
  visibility: number;
}

export interface CalibrationProfile {
  standingShoulderY: number;
  standingHipY: number;
  standingAnkleY: number;
  torsoHeight: number;
  centerX: number;
  calibratedAt: number;
}

export interface PoseState {
  detected: boolean;
  demoMode: boolean;
  landmarks: LandmarkPoint[]; // 33 MediaPipe Pose landmarks
  leanX: number; // -1 (left) to +1 (right)
  stance: Stance;
  jumpHeight: number; // 0..1
  duckAmount: number; // 0..1
  armsSpread: boolean;
  // Screen-space normalized cursor (0..1) from dominant raised hand
  cursor: {
    active: boolean;
    x: number;
    y: number;
    hand: 'left' | 'right' | 'none';
  };
  // Pause gesture: left hand raised & held out to side
  pauseGestureActive: boolean;
  // Normalized hand positions for coin/target reach (-1..1 X, 0..1 Y)
  leftHand: { x: number; y: number; visible: boolean };
  rightHand: { x: number; y: number; visible: boolean };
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
  },
];

export interface HighlightPhoto {
  id: string;
  dataUrl: string;
  caption: string;
  badgeText: string;
  timestamp: number;
  scoreAtMoment: number;
}

export interface HudSnapshot {
  score: number;
  coins: number;
  combo: number;
  maxCombo: number;
  speedKmh: number;
  progress: number; // 0..1 (for endless, cycles/shows distance)
  distanceMeters: number;
  timeRemaining: number; // seconds
  hits: number;
  dodged: number;
  boostActive: boolean;
  countdown: number; // 3, 2, 1, 0
  callouts: { id: number; text: string; color: string }[];
  renderFps: number;
  paused: boolean;
}

export interface RunResult {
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
}

export interface DisciplineInfo {
  id: string;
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
    id: 'rallyball',
    title: 'Rallyball',
    subtitle: '3D-Treffer-Arena',
    description: 'Schlage Bälle mit Händen, Füßen & Kopf gegen Zielblöcke. (Phase 2)',
    playable: false,
    gradient: 'from-rose-500/20 via-orange-500/15 to-amber-500/15',
    badgeColor: '#f43f5e',
    icon: 'rally',
  },
  {
    id: 'river-rush',
    title: 'River Rush',
    subtitle: 'Wildwasser-Rafting',
    description: 'Steuere dein Floß durch Stromschnellen und springe über Wasserfälle. (Phase 2)',
    playable: false,
    gradient: 'from-cyan-500/20 via-blue-500/15 to-teal-500/15',
    badgeColor: '#06b6d4',
    icon: 'river',
  },
  {
    id: '20000-leaks',
    title: '20,000 Leaks',
    subtitle: 'Tiefsee-Glaskammer',
    description: 'Halte Lecks in der Unterwasser-Kuppel mit Händen und Füßen dicht. (Phase 2)',
    playable: false,
    gradient: 'from-blue-600/20 via-indigo-500/15 to-cyan-500/15',
    badgeColor: '#3b82f6',
    icon: 'leaks',
  },
  {
    id: 'space-pop',
    title: 'Space Pop',
    subtitle: 'Zero-G Blasenjagd',
    description: 'Schwebe durch die Raumstation und lasse Schwerelosigkeits-Blasen platzen. (Phase 2)',
    playable: false,
    gradient: 'from-purple-500/20 via-fuchsia-500/15 to-indigo-500/15',
    badgeColor: '#a855f7',
    icon: 'space',
  },
];
