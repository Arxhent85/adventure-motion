import React, { useEffect, useRef, useState } from 'react';
import {
  Mountain,
  Zap,
  Waves,
  Droplets,
  Sparkles,
  Play,
  Trophy,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  RefreshCw,
  CheckCircle2,
  Compass,
  Glasses,
  Ribbon,
  Shield,
  HardHat,
  Maximize2,
  Minimize2,
  User,
  Users,
} from 'lucide-react';
import {
  AVATAR_PRESETS,
  DIFFICULTY_LABELS,
  DISCIPLINES,
  getDisciplineInfo,
  type AvatarPreset,
  type HighscoreMap,
  type PlayableDisciplineId,
  type PlayerMode,
  type PlayerSlot,
  type TrackDifficulty,
} from '../types/game';
import { CameraPiP } from './CameraPiP';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import {
  isFullscreenActive,
  subscribeFullscreenChange,
  toggleFullscreen,
} from '../utils/fullscreen';

interface HubMenuProps {
  selectedDiscipline: PlayableDisciplineId;
  onSelectDiscipline: (discipline: PlayableDisciplineId) => void;
  playerMode: PlayerMode;
  onSelectPlayerMode: (mode: PlayerMode) => void;
  selectedAvatar: AvatarPreset;
  onSelectAvatar: (avatar: AvatarPreset) => void;
  selectedAvatar2: AvatarPreset;
  onSelectAvatar2: (avatar: AvatarPreset) => void;
  difficulty: TrackDifficulty;
  onSelectDifficulty: (diff: TrackDifficulty) => void;
  highscores: HighscoreMap;
  onStartDiscipline: (discipline: PlayableDisciplineId) => void;
  onRecalibrate: () => void;
  muted: boolean;
  onToggleMute: () => void;
}

const DIFFICULTIES: {
  id: TrackDifficulty;
  label: string;
  sub: string;
  riverSub: string;
}[] = [
  {
    id: 'basic',
    label: 'Basic',
    sub: '60s • Einstieg',
    riverSub: 'Ruhige Rapids',
  },
  {
    id: 'intermediate',
    label: 'Profi',
    sub: '75s • Schneller',
    riverSub: 'Wilde Kurven',
  },
  {
    id: 'advanced',
    label: 'Extrem',
    sub: '90s • Action',
    riverSub: 'Mega-Wasserfälle',
  },
  {
    id: 'endless',
    label: 'Endlos',
    sub: '3 Leben • Rekord',
    riverSub: '3 Leben • Endlos',
  },
];

const ACCESSORY_LABELS: Record<NonNullable<AvatarPreset['accessory']>, string> = {
  goggles: 'Fliegerbrille',
  headband: 'Stirnband',
  visor: 'Explorer-Visier',
  cap: 'Scout-Cap',
};

const CARD_RIBBON_STYLES: Record<
  PlayableDisciplineId,
  { bg: string; iconColor: string; tape: string; stamp: string; stampText: string }
> = {
  'reflex-ridge': {
    bg: 'bg-gradient-to-r from-[#cc3a10] via-[#f05a28] to-[#ffc82c]',
    iconColor: 'text-[#cc3a10]',
    tape: 'adv-tape-coral -top-2 left-6 -rotate-3',
    stamp: 'adv-stamp-coral',
    stampText: 'KLASSIKER',
  },
  'river-rush': {
    bg: 'bg-gradient-to-r from-[#0b6fb8] via-[#1aa7ec] to-[#22b155]',
    iconColor: 'text-[#0b6fb8]',
    tape: 'adv-tape-sky -top-2 right-6 rotate-3',
    stamp: 'adv-stamp-sky',
    stampText: '18M WASSERFALL',
  },
  '20000-leaks': {
    bg: 'bg-gradient-to-r from-[#1d4ed8] via-[#0284c7] to-[#0d9488]',
    iconColor: 'text-[#1d4ed8]',
    tape: 'adv-tape-sky -top-2 left-4 -rotate-2',
    stamp: 'adv-stamp-sky',
    stampText: 'NEU!',
  },
  rallyball: {
    bg: 'bg-gradient-to-r from-[#e11d48] via-[#f97316] to-[#facc15]',
    iconColor: 'text-[#e11d48]',
    tape: 'adv-tape-coral -top-2 right-4 rotate-2',
    stamp: 'adv-stamp-coral',
    stampText: 'NEU!',
  },
  'space-pop': {
    bg: 'bg-gradient-to-r from-[#7e22ce] via-[#a855f7] to-[#06b6d4]',
    iconColor: 'text-[#7e22ce]',
    tape: 'adv-tape-emerald -top-2 left-5 -rotate-2',
    stamp: 'adv-stamp-gold',
    stampText: 'NEU!',
  },
};

function AccessoryIcon({
  accessory,
  className = 'w-4 h-4',
}: {
  accessory?: AvatarPreset['accessory'];
  className?: string;
}) {
  switch (accessory) {
    case 'headband':
      return <Ribbon className={className} />;
    case 'visor':
      return <Shield className={className} />;
    case 'cap':
      return <HardHat className={className} />;
    default:
      return <Glasses className={className} />;
  }
}

function DisciplineIcon({
  icon,
  className = 'w-5 h-5',
}: {
  icon: string;
  className?: string;
}) {
  switch (icon) {
    case 'ridge':
      return <Mountain className={className} />;
    case 'rally':
      return <Zap className={className} />;
    case 'river':
      return <Waves className={className} />;
    case 'leaks':
      return <Droplets className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

function ReflexRidgeVignette() {
  return (
    <svg viewBox="0 0 180 56" className="w-full h-full object-cover block" aria-hidden="true">
      <defs>
        <linearGradient id="rr-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff9f43" />
          <stop offset="60%" stopColor="#ffd36e" />
          <stop offset="100%" stopColor="#fff3c4" />
        </linearGradient>
      </defs>
      <rect width="180" height="56" fill="url(#rr-sky)" />
      <circle cx="136" cy="16" r="10" fill="#fff7b2" />
      <circle cx="136" cy="16" r="6.5" fill="#ffe047" />
      <path d="M0 40 L22 18 L48 18 L60 32 L86 22 L112 22 L126 34 L155 16 L180 26 L180 56 L0 56 Z" fill="#d35424" opacity="0.72" />
      <path d="M0 46 L28 30 L54 40 L94 31 L128 42 L160 28 L180 38 L180 56 L0 56 Z" fill="#a83912" />
      <path d="M52 56 L85 33 L95 33 L128 56 Z" fill="#5b2e12" />
      <path d="M62 56 L87 33" stroke="#ffe36e" strokeWidth="2.6" />
      <path d="M118 56 L93 33" stroke="#ffe36e" strokeWidth="2.6" />
      <circle cx="90" cy="24" r="3.8" fill="#ffe36e" stroke="#7c3f02" strokeWidth="1.4" />
    </svg>
  );
}

function RiverRushVignette() {
  return (
    <svg viewBox="0 0 180 56" className="w-full h-full object-cover block" aria-hidden="true">
      <defs>
        <linearGradient id="riv-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1aa7ec" />
          <stop offset="100%" stopColor="#8ce3ff" />
        </linearGradient>
        <linearGradient id="riv-fall" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e0faff" />
          <stop offset="45%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
      </defs>
      <rect width="180" height="56" fill="url(#riv-sky)" />
      <path d="M0 14 L54 14 L62 56 L0 56 Z" fill="#1b7a43" />
      <path d="M126 12 L180 12 L180 56 L118 56 Z" fill="#156536" />
      <path d="M54 14 Q90 10 126 12 L118 46 L62 46 Z" fill="url(#riv-fall)" />
      <line x1="72" y1="16" x2="69" y2="43" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
      <line x1="90" y1="14" x2="90" y2="45" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" opacity="0.9" />
      <line x1="108" y1="15" x2="111" y2="42" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
      <rect x="0" y="43" width="180" height="13" fill="#0b7cc2" />
      <ellipse cx="90" cy="45" rx="32" ry="4.5" fill="#e6fbff" opacity="0.92" />
      <ellipse cx="90" cy="49" rx="13" ry="4" fill="#ff8533" stroke="#5e1502" strokeWidth="1.5" />
    </svg>
  );
}

export const HubMenu: React.FC<HubMenuProps> = ({
  selectedDiscipline,
  onSelectDiscipline,
  playerMode,
  onSelectPlayerMode,
  selectedAvatar,
  onSelectAvatar,
  selectedAvatar2,
  onSelectAvatar2,
  difficulty,
  onSelectDifficulty,
  highscores,
  onStartDiscipline,
  onRecalibrate,
  muted,
  onToggleMute,
}) => {
  const [editingSlot, setEditingSlot] = useState<PlayerSlot>(0);
  const [fsActive, setFsActive] = useState<boolean>(isFullscreenActive);
  const [fsToast, setFsToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (playerMode === 1 && editingSlot !== 0) {
      setEditingSlot(0);
    }
  }, [playerMode, editingSlot]);

  useEffect(() => {
    const unsub = subscribeFullscreenChange((active) => setFsActive(active));
    return () => {
      unsub();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    setFsToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setFsToast(null);
      toastTimerRef.current = null;
    }, 4200);
  };

  const handleToggleFullscreen = () => {
    soundEngine.unlock();
    soundEngine.playHoverTick();
    void toggleFullscreen().then((res) => {
      setFsActive(res.active);
      if ((res.unsupported || !res.ok) && res.message) {
        showToast(res.message);
      }
    });
  };

  const playableDisciplines = DISCIPLINES.filter(
    (d): d is typeof d & { id: PlayableDisciplineId } => d.playable
  );
  const featuredTop = playableDisciplines.slice(0, 2); // Reflex Ridge, River Rush
  const arenaBottom = playableDisciplines.slice(2, 5); // 1000 Lecks, Rally Ball, Raumknall

  const activeInfo = getDisciplineInfo(selectedDiscipline);
  const isRiver = selectedDiscipline === 'river-rush';
  const activeScores = highscores[selectedDiscipline];
  const currentRecord = activeScores?.[difficulty] ?? 0;

  const activeEditingAvatar = editingSlot === 0 ? selectedAvatar : selectedAvatar2;
  const handlePickAvatar = (av: AvatarPreset) => {
    soundEngine.unlock();
    soundEngine.playSelect();
    if (editingSlot === 0) onSelectAvatar(av);
    else onSelectAvatar2(av);
  };

  const launchModeSuffix =
    playerMode === 2 ? (isRiver ? ' (2P COOP)' : ' (2P SPLIT)') : '';

  return (
    <div className="relative z-10 w-full h-[100dvh] flex flex-col p-2 sm:p-3 lg:p-4 [@media(max-height:480px)]:p-1.5 overflow-hidden bg-transparent">
      {/* Non-blocking German Fullscreen Toast */}
      {fsToast && (
        <div
          role="status"
          className="fixed top-14 sm:top-16 right-3 sm:right-6 z-50 max-w-xs sm:max-w-sm adv-parchment-card adv-stitched rounded-2xl px-3.5 py-2 text-xs sm:text-sm font-extrabold text-[#3b200c] shadow-2xl animate-adv-stamp"
        >
          {fsToast}
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-12 gap-2 sm:gap-3 lg:gap-4 items-stretch max-w-[1440px] w-full mx-auto">
        {/* LEFT (~33%): OPEN 3D HERO STAGE — live 3D Avatar unobstructed! */}
        <div className="col-span-4 flex flex-col justify-between min-h-0 pointer-events-none">
          {/* Compact Carved-Wood Hero Nameplate (top-left) */}
          <div className="pointer-events-auto self-start relative adv-wood-panel rounded-2xl px-2.5 sm:px-3.5 py-1.5 flex items-center gap-2 max-w-full">
            <span aria-hidden="true" className="adv-pin adv-pin-gold -top-1.5 -right-1.5" />
            <div
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 border-[#ffe36e] flex items-center justify-center shadow-inner shrink-0"
              style={{ backgroundColor: selectedAvatar.shirtColor }}
            >
              <AccessoryIcon
                accessory={selectedAvatar.accessory}
                className="w-4 h-4 text-[#3b200c]"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="adv-title-emboss-sm text-sm sm:text-base lg:text-lg text-[#ffe36e] leading-none truncate">
                  {playerMode === 2
                    ? `${selectedAvatar.name} & ${selectedAvatar2.name}`
                    : selectedAvatar.name}
                </span>
              </div>
              <div className="text-[10px] sm:text-xs font-bold text-[#f5e6c4] leading-tight mt-0.5">
                {!poseEngine.isDemoMode()
                  ? playerMode === 2
                    ? 'P1 (Links) steuert Menü mit rechter Hand'
                    : 'Rechte Hand heben zum Steuern'
                  : playerMode === 2
                    ? '2-Spieler-Team bereit!'
                    : selectedAvatar.tagline}
              </div>
            </div>
          </div>

          {/* Open transparent middle space for the 3D Avatar + wooden dock */}
          <div className="flex-1 min-h-0" />

          {/* Bottom-left: Avatar Selector (with P1/P2 tab when playerMode === 2) + optional PiP */}
          <div className="pointer-events-auto space-y-1 sm:space-y-1.5 shrink-0">
            <div className="flex items-center justify-between gap-1.5">
              {playerMode === 2 ? (
                <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-[#522b11]/95 border-2 border-[#3a1c08] shadow">
                  <button
                    type="button"
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.playHoverTick();
                      setEditingSlot(0);
                    }}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase cursor-pointer transition ${
                      editingSlot === 0
                        ? 'bg-[#22d3ee] text-[#083344]'
                        : 'text-[#fff8e6]/80 hover:text-white'
                    }`}
                  >
                    P1: {selectedAvatar.name}
                  </button>
                  <button
                    type="button"
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.playHoverTick();
                      setEditingSlot(1);
                    }}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase cursor-pointer transition ${
                      editingSlot === 1
                        ? 'bg-[#fb923c] text-[#431407]'
                        : 'text-[#fff8e6]/80 hover:text-white'
                    }`}
                  >
                    P2: {selectedAvatar2.name}
                  </button>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#522b11]/90 border-2 border-[#3a1c08] text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider text-[#ffe36e] shadow">
                  <span>Abenteurer</span>
                </div>
              )}

              {!poseEngine.isDemoMode() && (
                <div className="adv-short-hide p-0.5 rounded-lg bg-[#522b11] border-2 border-[#3a1c08] shadow shrink-0">
                  <CameraPiP
                    visible
                    size="sm"
                    playerMode={playerMode}
                    className="!w-20 lg:!w-28"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1 sm:gap-1.5">
              {AVATAR_PRESETS.map((av) => {
                const active = activeEditingAvatar.id === av.id;
                return (
                  <button
                    type="button"
                    key={av.id}
                    data-gesture-target="true"
                    onClick={() => handlePickAvatar(av)}
                    className={`adv-btn px-2 py-1 sm:py-1.5 text-left justify-start ${
                      active
                        ? editingSlot === 1
                          ? 'adv-btn-coral'
                          : 'adv-btn-gold'
                        : 'adv-btn-parchment'
                    }`}
                  >
                    <span
                      className="w-5 h-5 sm:w-6 sm:h-6 rounded-md border-2 border-[#3a1c08] shrink-0 flex items-center justify-center"
                      style={{ backgroundColor: av.shirtColor }}
                    >
                      <span
                        className="w-2 h-2 rounded-full border border-white/80"
                        style={{ backgroundColor: av.scarfColor ?? av.accentColor }}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-xs sm:text-sm leading-none truncate">
                        {av.name}
                      </span>
                      <span className="adv-short-hide block font-sans text-[9px] font-extrabold opacity-75 truncate mt-0.5">
                        {ACCESSORY_LABELS[av.accessory ?? 'goggles']}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* CENTER-RIGHT (~67%): 5-GAME SCRAPBOOK / COLLAGE EXPEDITION TRAIL BOARD */}
        <div className="col-span-8 flex flex-col justify-between gap-1.5 sm:gap-2 lg:gap-2.5 [@media(max-height:480px)]:gap-1.5 min-h-0">
          {/* Carved Wooden Basecamp Header Signboard + 1P/2P Toggle */}
          <header className="adv-wood-panel shrink-0 rounded-2xl px-2.5 sm:px-3.5 py-1.5 sm:py-2 [@media(max-height:480px)]:py-1 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#ffc82c] border-2 border-[#3a1c08] flex items-center justify-center shadow shrink-0">
                <Compass className="w-4 h-4 text-[#3b200c]" />
              </div>
              <h1
                className="adv-title-emboss-sm text-[#fff8e6] leading-none truncate"
                style={{ fontSize: 'clamp(0.85rem, 2.7vh, 1.45rem)' }}
              >
                BASECAMP
              </h1>
            </div>

            {/* Prominent 1 SPIELER / 2 SPIELER Toggle */}
            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#3a1c08]/80 border-2 border-[#f5c84c]/40 shrink-0">
              <button
                type="button"
                data-gesture-target="true"
                onClick={() => {
                  soundEngine.unlock();
                  soundEngine.playSelect();
                  onSelectPlayerMode(1);
                }}
                className={`adv-btn px-2 sm:px-2.5 py-1 text-[10px] sm:text-xs !border-b-[3px] ${
                  playerMode === 1 ? 'adv-btn-gold' : 'adv-btn-wood'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span>1P</span>
                <span className="hidden lg:inline">SPIELER</span>
              </button>
              <button
                type="button"
                data-gesture-target="true"
                onClick={() => {
                  soundEngine.unlock();
                  soundEngine.playSelect();
                  onSelectPlayerMode(2);
                }}
                className={`adv-btn px-2 sm:px-2.5 py-1 text-[10px] sm:text-xs !border-b-[3px] ${
                  playerMode === 2 ? 'adv-btn-emerald' : 'adv-btn-wood'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>2P</span>
                <span className="hidden lg:inline">SPIELER</span>
              </button>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {!poseEngine.isDemoMode() && (
                <button
                  type="button"
                  data-gesture-target="true"
                  onClick={() => void poseEngine.switchCamera()}
                  className="adv-btn adv-btn-parchment px-2 py-1 text-[11px]"
                  title="Kamera wechseln"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#7a441f]" />
                </button>
              )}

              <button
                type="button"
                data-gesture-target="true"
                onClick={onRecalibrate}
                className="adv-btn adv-btn-parchment px-2 py-1 text-[11px]"
                title="Neu kalibrieren"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#e88c14]" />
              </button>

              <button
                type="button"
                data-gesture-target="true"
                onClick={handleToggleFullscreen}
                className={`adv-btn px-2 sm:px-2.5 py-1 text-[10px] sm:text-xs ${
                  fsActive ? 'adv-btn-emerald' : 'adv-btn-gold'
                }`}
                title={fsActive ? 'Vollbild beenden' : 'Vollbild aktivieren'}
              >
                {fsActive ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">VOLLBILD AUS</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">VOLLBILD</span>
                  </>
                )}
              </button>

              <button
                type="button"
                data-gesture-target="true"
                onClick={onToggleMute}
                className="adv-btn adv-btn-parchment px-2 py-1 text-xs"
                title={muted ? 'Ton einschalten' : 'Ton ausschalten'}
              >
                {muted ? (
                  <VolumeX className="w-3.5 h-3.5 text-[#cc3a10]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[#15803d]" />
                )}
              </button>
            </div>
          </header>

          {/* ALL 5 PLAYABLE SCRAPBOOK DISCIPLINE CARDS (2 featured top + 3 arena bottom) */}
          <div className="flex-1 min-h-0 flex flex-col gap-1.5 sm:gap-2 lg:gap-2.5">
            {/* Row 1: Reflex Ridge & River Rush */}
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2.5 lg:gap-3 [@media(min-height:501px)]:flex-[1.15] shrink-0 min-h-0">
              {featuredTop.map((d) => {
                const selected = selectedDiscipline === d.id;
                const style = CARD_RIBBON_STYLES[d.id];
                const isCardRiver = d.id === 'river-rush';
                const cardBest = highscores[d.id]?.[difficulty] ?? 0;

                return (
                  <button
                    type="button"
                    key={d.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playSelect();
                      onSelectDiscipline(d.id);
                    }}
                    className={`relative adv-parchment-card adv-map-lines adv-stitched adv-parchment-card-interactive rounded-2xl text-left flex flex-col cursor-pointer min-h-0 overflow-visible ${
                      isCardRiver ? 'rotate-[0.45deg]' : '-rotate-[0.45deg]'
                    } ${
                      selected
                        ? 'ring-3 lg:ring-4 ring-[#ffc82c] !border-[#e88c14] z-10'
                        : 'opacity-95'
                    }`}
                  >
                    <span aria-hidden="true" className={`adv-tape ${style.tape}`} />
                    <div
                      className={`relative z-10 shrink-0 px-2.5 sm:px-3 py-1.5 [@media(max-height:480px)]:py-1 rounded-t-[13px] flex items-center justify-between gap-1 border-b-2 border-[#3a1c08]/25 ${style.bg}`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#fff8e6] border-2 border-[#3a1c08] flex items-center justify-center shadow shrink-0">
                          <DisciplineIcon icon={d.icon} className={`w-4 h-4 ${style.iconColor}`} />
                        </div>
                        <div className="min-w-0">
                          <div
                            className="adv-title-emboss-sm text-[#fff8e6] leading-none truncate"
                            style={{ fontSize: 'clamp(0.8rem, 2.3vh, 1.15rem)' }}
                          >
                            {d.title}
                          </div>
                          <div className="text-[9px] font-extrabold uppercase tracking-wider text-[#fff8e6]/90 truncate">
                            {d.subtitle}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#ffc82c] border-2 border-[#3a1c08] text-[#3b200c] text-[9px] font-black uppercase flex items-center gap-0.5 shrink-0">
                          <CheckCircle2 className="w-3 h-3" />
                        </span>
                      )}
                    </div>

                    <div className="relative z-10 px-2.5 py-1.5 [@media(max-height:480px)]:py-1 flex-1 min-h-0 flex flex-col justify-between gap-1">
                      <div className="adv-short-hide relative flex-1 min-h-[30px] max-h-[58px] rounded-lg overflow-hidden border-2 border-[#fffdf5] shadow-sm ring-1 ring-[#b88950]/50">
                        {isCardRiver ? <RiverRushVignette /> : <ReflexRidgeVignette />}
                        <span className={`adv-stamp absolute bottom-0.5 right-1 bg-[#fff8e6]/92 ${style.stamp}`}>
                          {playerMode === 2
                            ? isCardRiver
                              ? '2P COOP!'
                              : '2P SPLIT'
                            : style.stampText}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-1 shrink-0">
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#7a441f] truncate">
                          <Trophy className="w-3 h-3 text-[#e88c14] shrink-0" />
                          <span className="truncate">{DIFFICULTY_LABELS[difficulty]}</span>
                        </span>
                        <span className="adv-wax-seal text-[10px] px-1.5 py-0.5 shrink-0">
                          {cardBest > 0 ? cardBest.toLocaleString('de-DE') : '—'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Row 2: 1000 Lecks, Rally Ball & Raumknall (ALL 3 PLAYABLE!) */}
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5 [@media(min-height:501px)]:flex-[0.85] shrink-0 min-h-0">
              {arenaBottom.map((d, idx) => {
                const selected = selectedDiscipline === d.id;
                const style = CARD_RIBBON_STYLES[d.id];
                const cardBest = highscores[d.id]?.[difficulty] ?? 0;

                return (
                  <button
                    type="button"
                    key={d.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playSelect();
                      onSelectDiscipline(d.id);
                    }}
                    className={`relative adv-parchment-card adv-map-lines adv-stitched adv-parchment-card-interactive rounded-2xl text-left flex flex-col cursor-pointer min-h-0 overflow-visible ${
                      idx === 1 ? 'rotate-[0.35deg]' : '-rotate-[0.35deg]'
                    } ${
                      selected
                        ? 'ring-3 lg:ring-4 ring-[#ffc82c] !border-[#e88c14] z-10'
                        : 'opacity-95'
                    }`}
                  >
                    <span aria-hidden="true" className={`adv-tape ${style.tape}`} />
                    <div
                      className={`relative z-10 shrink-0 px-2 sm:px-2.5 py-1.5 [@media(max-height:480px)]:py-1 rounded-t-[13px] flex items-center justify-between gap-1 border-b-2 border-[#3a1c08]/25 ${style.bg}`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <div className="w-6 h-6 rounded-lg bg-[#fff8e6] border-2 border-[#3a1c08] flex items-center justify-center shadow shrink-0">
                          <DisciplineIcon icon={d.icon} className={`w-3.5 h-3.5 ${style.iconColor}`} />
                        </div>
                        <div className="min-w-0">
                          <div
                            className="adv-title-emboss-sm text-[#fff8e6] leading-none truncate"
                            style={{ fontSize: 'clamp(0.75rem, 2.1vh, 1.05rem)' }}
                          >
                            {d.title}
                          </div>
                          <div className="adv-short-hide text-[8px] sm:text-[9px] font-extrabold uppercase tracking-wider text-[#fff8e6]/90 truncate">
                            {d.subtitle}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <CheckCircle2 className="w-4 h-4 text-[#ffe36e] shrink-0 drop-shadow" />
                      )}
                    </div>

                    <div className="relative z-10 px-2 sm:px-2.5 py-1 sm:py-1.5 flex-1 min-h-0 flex flex-col justify-between gap-1">
                      <p className="adv-short-hide text-[10px] lg:text-[11px] font-bold text-[#5c3618] leading-snug line-clamp-2">
                        {d.description}
                      </p>
                      <div className="flex items-center justify-between gap-1 shrink-0">
                        <span className={`adv-stamp !text-[8px] !px-1.5 !py-0 ${style.stamp}`}>
                          {playerMode === 2 ? '2P SPLIT' : style.stampText}
                        </span>
                        <span className="adv-wax-seal text-[10px] px-1.5 py-0.5 shrink-0">
                          {cardBest > 0 ? cardBest.toLocaleString('de-DE') : '—'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expedition Difficulty & Giant Launch Panel */}
          <div className="relative adv-parchment-card adv-stitched shrink-0 rounded-2xl p-2 sm:p-2.5 lg:p-3 [@media(max-height:480px)]:p-1.5 space-y-1.5 lg:space-y-2">
            <div className="relative z-10 flex items-center justify-between gap-2">
              <div className="text-[10px] sm:text-xs font-extrabold uppercase tracking-wider text-[#7a441f] truncate">
                Route für <span className="text-[#3b200c]">{activeInfo.title}</span>
              </div>
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ffc82c]/35 border border-[#c99d62] text-[10px] font-extrabold text-[#3b200c] shrink-0">
                <Trophy className="w-3 h-3 text-[#b86600]" />
                <span>Bestwert: {currentRecord.toLocaleString('de-DE')} Pkt.</span>
              </div>
            </div>

            <div className="relative z-10 grid grid-cols-4 gap-1.5 lg:gap-2">
              {DIFFICULTIES.map((d) => {
                const active = difficulty === d.id;
                const diffScore = activeScores?.[d.id] ?? 0;
                return (
                  <button
                    type="button"
                    key={d.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playHoverTick();
                      onSelectDifficulty(d.id);
                    }}
                    className={`adv-btn flex-col items-start justify-between px-2 py-1 sm:p-1.5 lg:p-2 text-left ${
                      active
                        ? isRiver
                          ? 'adv-btn-sky'
                          : 'adv-btn-gold'
                        : 'adv-btn-parchment'
                    }`}
                  >
                    <div className="w-full min-w-0">
                      <div className="font-display text-xs sm:text-sm leading-tight truncate">
                        {d.label}
                      </div>
                      <div className="adv-short-hide font-sans text-[9px] font-bold opacity-85 leading-tight truncate">
                        {isRiver ? d.riverSub : d.sub}
                      </div>
                    </div>
                    <div className="adv-short-hide font-sans text-[9px] font-black flex items-center gap-1 opacity-90">
                      <Trophy className="w-2.5 h-2.5 shrink-0" />
                      <span>{diffScore > 0 ? diffScore.toLocaleString('de-DE') : '—'}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              data-gesture-target="true"
              onClick={() => onStartDiscipline(selectedDiscipline)}
              className={`relative z-10 w-full py-1.5 sm:py-2.5 lg:py-3 adv-btn ${
                isRiver ? 'adv-btn-emerald' : 'adv-btn-gold'
              }`}
              style={{ fontSize: 'clamp(0.95rem, 3vh, 1.55rem)' }}
            >
              <Play
                className={`w-5 h-5 shrink-0 ${
                  isRiver ? 'fill-white' : 'fill-[#3a1b07]'
                }`}
              />
              <span className="truncate">
                {activeInfo.title.toUpperCase()}
                {launchModeSuffix} STARTEN!
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
