import React, { useEffect, useRef, useState } from 'react';
import {
  Mountain,
  Zap,
  Waves,
  Droplets,
  Sparkles,
  Play,
  Lock,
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
} from 'lucide-react';
import {
  AVATAR_PRESETS,
  DIFFICULTY_LABELS,
  DISCIPLINES,
  getDisciplineInfo,
  type AvatarPreset,
  type HighscoreMap,
  type PlayableDisciplineId,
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
  selectedAvatar: AvatarPreset;
  onSelectAvatar: (avatar: AvatarPreset) => void;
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

/** Crisp illustrated mini-postcard vignette for Reflex Ridge (sunlit canyon rails + sun) */
function ReflexRidgeVignette() {
  return (
    <svg
      viewBox="0 0 180 62"
      className="w-full h-full object-cover block"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="rr-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff9f43" />
          <stop offset="60%" stopColor="#ffd36e" />
          <stop offset="100%" stopColor="#fff3c4" />
        </linearGradient>
      </defs>
      <rect width="180" height="62" fill="url(#rr-sky)" />
      {/* Sun */}
      <circle cx="136" cy="18" r="11" fill="#fff7b2" />
      <circle cx="136" cy="18" r="7.5" fill="#ffe047" />
      {/* Distant Canyon Mesas */}
      <path
        d="M0 44 L22 20 L48 20 L60 36 L86 24 L112 24 L126 38 L155 18 L180 28 L180 62 L0 62 Z"
        fill="#d35424"
        opacity="0.72"
      />
      <path
        d="M0 50 L28 32 L54 44 L94 34 L128 46 L160 30 L180 42 L180 62 L0 62 Z"
        fill="#a83912"
      />
      {/* Perspective Wooden Trestle & Golden Rails */}
      <path d="M52 62 L85 36 L95 36 L128 62 Z" fill="#5b2e12" />
      <path d="M62 62 L87 36" stroke="#ffe36e" strokeWidth="2.8" />
      <path d="M118 62 L93 36" stroke="#ffe36e" strokeWidth="2.8" />
      {/* Railroad Ties */}
      <line x1="66" y1="56" x2="114" y2="56" stroke="#3a1c08" strokeWidth="2.5" />
      <line x1="73" y1="49" x2="107" y2="49" stroke="#3a1c08" strokeWidth="2" />
      <line x1="80" y1="43" x2="100" y2="43" stroke="#3a1c08" strokeWidth="1.6" />
      {/* Gleaming Gold Pin */}
      <circle cx="90" cy="27" r="4" fill="#ffe36e" stroke="#7c3f02" strokeWidth="1.5" />
    </svg>
  );
}

/** Crisp illustrated mini-postcard vignette for River Rush (plunging waterfall + raft + rainbow) */
function RiverRushVignette() {
  return (
    <svg
      viewBox="0 0 180 62"
      className="w-full h-full object-cover block"
      aria-hidden="true"
    >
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
      <rect width="180" height="62" fill="url(#riv-sky)" />
      {/* Lush Jungle Canyon Cliffs */}
      <path d="M0 16 L54 16 L62 62 L0 62 Z" fill="#1b7a43" />
      <path d="M126 14 L180 14 L180 62 L118 62 Z" fill="#156536" />
      <path d="M0 16 L54 16 L50 24 L0 24 Z" fill="#32c268" />
      <path d="M126 14 L180 14 L180 22 L124 22 Z" fill="#2ab85e" />
      {/* Plunging Parabolic Waterfall */}
      <path
        d="M54 16 Q90 12 126 14 L118 52 L62 52 Z"
        fill="url(#riv-fall)"
      />
      {/* Vertical Whitewater Streaks */}
      <line x1="72" y1="18" x2="69" y2="48" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity="0.85" />
      <line x1="90" y1="16" x2="90" y2="50" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" opacity="0.9" />
      <line x1="108" y1="17" x2="111" y2="47" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
      {/* Subtle Rainbow Mist Arc */}
      <path
        d="M68 48 Q90 30 112 48"
        fill="none"
        stroke="#ffe36e"
        strokeWidth="2"
        opacity="0.7"
      />
      {/* Turquoise Basin & Foam */}
      <rect x="0" y="48" width="180" height="14" fill="#0b7cc2" />
      <ellipse cx="90" cy="50" rx="34" ry="5" fill="#e6fbff" opacity="0.92" />
      {/* Yellow/Orange Expedition Raft */}
      <ellipse cx="90" cy="54" rx="14" ry="4.5" fill="#ff8533" stroke="#5e1502" strokeWidth="1.6" />
      <ellipse cx="90" cy="53.2" rx="8.5" ry="2.2" fill="#ffd447" />
    </svg>
  );
}

export const HubMenu: React.FC<HubMenuProps> = ({
  selectedDiscipline,
  onSelectDiscipline,
  selectedAvatar,
  onSelectAvatar,
  difficulty,
  onSelectDifficulty,
  highscores,
  onStartDiscipline,
  onRecalibrate,
  muted,
  onToggleMute,
}) => {
  const [fsActive, setFsActive] = useState<boolean>(isFullscreenActive);
  const [fsToast, setFsToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = subscribeFullscreenChange((active) => {
      setFsActive(active);
    });
    return () => {
      unsub();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    setFsToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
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
  const upcomingDisciplines = DISCIPLINES.filter((d) => !d.playable);

  const activeInfo = getDisciplineInfo(selectedDiscipline);
  const isRiver = selectedDiscipline === 'river-rush';
  const activeScores = highscores[selectedDiscipline];
  const currentRecord = activeScores?.[difficulty] ?? 0;

  return (
    <div className="relative z-10 w-full h-[100dvh] flex flex-col p-2 sm:p-3 lg:p-5 [@media(max-height:480px)]:p-2 overflow-hidden bg-transparent">
      {/* Non-blocking German Fullscreen Toast */}
      {fsToast && (
        <div
          role="status"
          className="fixed top-14 sm:top-16 right-3 sm:right-6 z-50 max-w-xs sm:max-w-sm adv-parchment-card adv-stitched rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm font-extrabold text-[#3b200c] shadow-2xl animate-adv-stamp"
        >
          {fsToast}
        </div>
      )}

      {/* Side-by-side 12-col layout from sm (640px) upward so 844x390 AND 1280x720 keep the 3D Avatar unobstructed on the left! */}
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-2 sm:gap-3 lg:gap-5 items-stretch max-w-[1440px] w-full mx-auto">
        {/* LEFT (~33%): OPEN 3D HERO STAGE — live 3D Avatar stands unobstructed! */}
        <div className="col-span-4 flex flex-col justify-between min-h-0 pointer-events-none">
          {/* Compact Carved-Wood Hero Nameplate (top-left) */}
          <div className="pointer-events-auto self-start relative adv-wood-panel rounded-2xl px-2.5 sm:px-3.5 py-1.5 sm:py-2 flex items-center gap-2 max-w-full">
            <span
              aria-hidden="true"
              className="adv-pin adv-pin-gold -top-1.5 -right-1.5"
            />
            <div
              className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl border-2 border-[#ffe36e] flex items-center justify-center shadow-inner shrink-0"
              style={{ backgroundColor: selectedAvatar.shirtColor }}
            >
              <AccessoryIcon
                accessory={selectedAvatar.accessory}
                className="w-4 h-4 sm:w-5 sm:h-5 text-[#3b200c]"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="adv-title-emboss-sm text-sm sm:text-lg lg:text-xl text-[#ffe36e] leading-none truncate">
                  {selectedAvatar.name}
                </span>
                <span className="hidden lg:inline-block px-1.5 py-0.5 rounded-full bg-[#3a1c08]/75 border border-[#f5c84c]/50 text-[9px] font-extrabold uppercase text-[#fff8e6] shrink-0">
                  {ACCESSORY_LABELS[selectedAvatar.accessory ?? 'goggles']}
                </span>
              </div>
              <div className="text-[10px] sm:text-xs font-bold text-[#f5e6c4] truncate mt-0.5">
                {selectedAvatar.tagline}
              </div>
            </div>
          </div>

          {/* Open transparent middle space for the 3D Avatar + wooden dock */}
          <div className="flex-1 min-h-0" />

          {/* Bottom-left: 4 Chunky Tactile Hero Selector Pills neatly below avatar boots */}
          <div className="pointer-events-auto space-y-1 sm:space-y-1.5 shrink-0">
            <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#522b11]/90 border-2 border-[#3a1c08] text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider text-[#ffe36e] shadow">
              <span>Abenteurer</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
              {AVATAR_PRESETS.map((av) => {
                const active = selectedAvatar.id === av.id;
                return (
                  <button
                    type="button"
                    key={av.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playSelect();
                      onSelectAvatar(av);
                    }}
                    className={`adv-btn px-2 sm:px-2.5 py-1 sm:py-1.5 lg:py-2 text-left justify-start ${
                      active ? 'adv-btn-gold' : 'adv-btn-parchment'
                    }`}
                  >
                    <span
                      className="w-5 h-5 sm:w-6 sm:h-6 rounded-md sm:rounded-lg border-2 border-[#3a1c08] shrink-0 flex items-center justify-center relative"
                      style={{ backgroundColor: av.shirtColor }}
                    >
                      <span
                        className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full border border-white/80"
                        style={{
                          backgroundColor: av.scarfColor ?? av.accentColor,
                        }}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-xs sm:text-sm leading-none truncate">
                        {av.name}
                      </span>
                      <span className="adv-short-hide block font-sans text-[9px] sm:text-[10px] font-extrabold opacity-75 truncate mt-0.5">
                        {ACCESSORY_LABELS[av.accessory ?? 'goggles']}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* CENTER-RIGHT (~67%): SCRAPBOOK / COLLAGE EXPEDITION TRAIL BOARD */}
        <div className="col-span-8 flex flex-col justify-between gap-1.5 sm:gap-2 lg:gap-3.5 [@media(max-height:480px)]:gap-2 min-h-0">
          {/* Carved Wooden Basecamp Header Signboard */}
          <header className="adv-wood-panel shrink-0 rounded-2xl lg:rounded-3xl px-3 sm:px-4 py-1.5 sm:py-2.5 [@media(max-height:480px)]:py-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 sm:w-9 sm:h-9 lg:w-10 lg:h-10 rounded-xl bg-[#ffc82c] border-2 sm:border-[3px] border-[#3a1c08] flex items-center justify-center shadow-md shrink-0">
                <Compass className="w-4 h-4 sm:w-5 sm:h-5 text-[#3b200c]" />
              </div>
              <div className="min-w-0">
                <div className="adv-short-hide text-[9px] sm:text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#ffe36e] truncate">
                  {poseEngine.isDemoMode()
                    ? 'Demo-Modus • Tastatur & Touch'
                    : 'Kamera-Tracking • Gesten-Menü'}
                </div>
                <h1
                  className="adv-title-emboss-sm text-[#fff8e6] leading-none truncate"
                  style={{ fontSize: 'clamp(0.95rem, 3.2vh, 1.8rem)' }}
                >
                  EXPEDITION BASECAMP
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!poseEngine.isDemoMode() && (
                <button
                  type="button"
                  data-gesture-target="true"
                  onClick={() => void poseEngine.switchCamera()}
                  className="adv-btn adv-btn-parchment px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs"
                  title="Kamera wechseln"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#7a441f]" />
                  <span className="hidden lg:inline">Kamera</span>
                </button>
              )}

              <button
                type="button"
                data-gesture-target="true"
                onClick={onRecalibrate}
                className="adv-btn adv-btn-parchment px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs"
                title="Neu kalibrieren"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#e88c14]" />
                <span className="hidden md:inline">Kalibrieren</span>
              </button>

              <button
                type="button"
                data-gesture-target="true"
                onClick={handleToggleFullscreen}
                className={`adv-btn px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs ${
                  fsActive ? 'adv-btn-emerald' : 'adv-btn-gold'
                }`}
                title={fsActive ? 'Vollbild beenden' : 'Vollbild aktivieren'}
              >
                {fsActive ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                    <span>VOLLBILD AUS</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                    <span>VOLLBILD</span>
                  </>
                )}
              </button>

              <button
                type="button"
                data-gesture-target="true"
                onClick={onToggleMute}
                className="adv-btn adv-btn-parchment px-2 sm:px-2.5 py-1 sm:py-1.5 text-xs"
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

          {/* 2 Bold Scrapbook Postcard Discipline Cards */}
          <div className="grid grid-cols-2 gap-2 lg:gap-4 [@media(min-height:501px)]:flex-1 shrink-0 min-h-0">
            {playableDisciplines.map((d) => {
              const selected = selectedDiscipline === d.id;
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
                  className={`relative adv-parchment-card adv-map-lines adv-stitched adv-parchment-card-interactive rounded-2xl lg:rounded-3xl text-left flex flex-col cursor-pointer min-h-0 overflow-visible ${
                    isCardRiver ? 'rotate-[0.65deg]' : '-rotate-[0.65deg]'
                  } ${
                    selected
                      ? 'ring-3 lg:ring-4 ring-[#ffc82c] !border-[#e88c14] z-10'
                      : 'opacity-95'
                  }`}
                >
                  {/* Washi-Tape & Push-Pin Collage Decorations */}
                  <span
                    aria-hidden="true"
                    className={`adv-tape ${
                      isCardRiver
                        ? 'adv-tape-sky -top-2 right-6 rotate-3'
                        : 'adv-tape-coral -top-2 left-6 -rotate-3'
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className={`adv-pin ${
                      isCardRiver
                        ? 'adv-pin-sky top-2 left-2.5'
                        : 'adv-pin-gold top-2 right-2.5'
                    }`}
                  />

                  {/* Illustrated Sunlit Ribbon Header */}
                  <div
                    className={`relative z-10 shrink-0 px-2.5 sm:px-3.5 py-1.5 sm:py-2 lg:py-2.5 [@media(max-height:480px)]:py-1.5 rounded-t-[14px] lg:rounded-t-[20px] flex items-center justify-between gap-1.5 border-b-2 border-[#3a1c08]/25 ${
                      isCardRiver
                        ? 'bg-gradient-to-r from-[#0b6fb8] via-[#1aa7ec] to-[#22b155]'
                        : 'bg-gradient-to-r from-[#cc3a10] via-[#f05a28] to-[#ffc82c]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 lg:w-9 lg:h-9 rounded-lg sm:rounded-xl bg-[#fff8e6] border-2 border-[#3a1c08] flex items-center justify-center shadow shrink-0">
                        <DisciplineIcon
                          icon={d.icon}
                          className={`w-4 h-4 sm:w-5 sm:h-5 ${
                            isCardRiver ? 'text-[#0b6fb8]' : 'text-[#cc3a10]'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div
                          className="adv-title-emboss-sm text-[#fff8e6] leading-none truncate"
                          style={{ fontSize: 'clamp(0.85rem, 2.7vh, 1.35rem)' }}
                        >
                          {d.title}
                        </div>
                        <div className="text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider text-[#fff8e6]/90 truncate mt-0.5">
                          {d.subtitle}
                        </div>
                      </div>
                    </div>

                    {selected ? (
                      <span className="px-2 py-0.5 rounded-full bg-[#ffc82c] border-2 border-[#3a1c08] text-[#3b200c] text-[9px] sm:text-[10px] font-black uppercase flex items-center gap-0.5 shadow shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Aktiv</span>
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-[#fff8e6]/90 border border-[#3a1c08]/30 text-[#3b200c] text-[9px] sm:text-[10px] font-extrabold uppercase shrink-0">
                        Wählen
                      </span>
                    )}
                  </div>

                  {/* Postcard Body with Mini-Illustration Vignette + Rubber Stamp */}
                  <div className="relative z-10 p-2 sm:p-3 lg:p-3.5 [@media(max-height:480px)]:p-2 flex-1 min-h-0 flex flex-col justify-between gap-1.5 lg:gap-2.5">
                    {/* Mini-Polaroid / Postcard Vignette + Rubber Stamp (hidden on short <=500px mobile landscape) */}
                    <div className="adv-short-hide relative flex-1 min-h-[38px] max-h-[86px] rounded-xl overflow-hidden border-2 border-[#fffdf5] shadow-md ring-1 ring-[#b88950]/50">
                      {isCardRiver ? (
                        <RiverRushVignette />
                      ) : (
                        <ReflexRidgeVignette />
                      )}
                      <span
                        className={`adv-stamp absolute bottom-1 right-1.5 bg-[#fff8e6]/92 ${
                          isCardRiver ? 'adv-stamp-sky' : 'adv-stamp-coral'
                        }`}
                      >
                        {isCardRiver ? 'NEU: WASSERFÄLLE' : 'SPIELBAR'}
                      </span>
                    </div>

                    <p className="adv-short-hide text-[11px] lg:text-xs font-bold text-[#5c3618] leading-snug line-clamp-2">
                      {d.description}
                    </p>

                    <div className="pt-1 [@media(max-height:480px)]:pt-0 [@media(max-height:480px)]:border-t-0 border-t-2 border-dashed border-[#c99d62]/50 flex items-center justify-between gap-1 shrink-0">
                      <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-extrabold text-[#7a441f] truncate">
                        <Trophy className="w-3.5 h-3.5 text-[#e88c14] shrink-0" />
                        <span className="truncate">
                          Rekord ({DIFFICULTY_LABELS[difficulty]})
                        </span>
                      </span>
                      <span className="adv-wax-seal text-[11px] sm:text-xs px-2 py-0.5 shrink-0">
                        {cardBest > 0 ? cardBest.toLocaleString('de-DE') : '—'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Expedition Difficulty & Giant Launch Panel */}
          <div className="relative adv-parchment-card adv-stitched shrink-0 rounded-2xl lg:rounded-3xl p-2 sm:p-3 lg:p-4 [@media(max-height:480px)]:p-2 space-y-1.5 sm:space-y-2.5 lg:space-y-3 [@media(max-height:480px)]:space-y-1.5">
            <span
              aria-hidden="true"
              className="adv-tape adv-tape-emerald -top-2 left-1/2 -translate-x-1/2 rotate-1"
            />

            <div className="relative z-10 flex items-center justify-between gap-2">
              <div className="text-[10px] sm:text-xs font-extrabold uppercase tracking-wider text-[#7a441f] truncate">
                Route für{' '}
                <span className="text-[#3b200c]">{activeInfo.title}</span>
              </div>
              <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#ffc82c]/35 border border-[#c99d62] text-[10px] sm:text-xs font-extrabold text-[#3b200c] shrink-0">
                <Trophy className="w-3 h-3 text-[#b86600]" />
                <span>
                  Bestwert: {currentRecord.toLocaleString('de-DE')} Pkt.
                </span>
              </div>
            </div>

            {/* 4 Tactile Difficulty Trail Tabs */}
            <div className="relative z-10 grid grid-cols-4 gap-1.5 lg:gap-2.5">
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
                    className={`adv-btn flex-col items-start justify-between px-2 py-1 sm:p-2 lg:p-2.5 text-left ${
                      active
                        ? isRiver
                          ? 'adv-btn-sky'
                          : 'adv-btn-gold'
                        : 'adv-btn-parchment'
                    }`}
                  >
                    <div className="w-full min-w-0">
                      <div className="font-display text-xs sm:text-sm lg:text-base leading-tight truncate">
                        {d.label}
                      </div>
                      <div className="font-sans text-[9px] sm:text-[10px] font-bold opacity-85 leading-tight truncate">
                        {isRiver ? d.riverSub : d.sub}
                      </div>
                    </div>
                    <div className="adv-short-hide font-sans text-[10px] font-black flex items-center gap-1 pt-0.5 opacity-90">
                      <Trophy className="w-3 h-3 shrink-0" />
                      <span>
                        {diffScore > 0
                          ? diffScore.toLocaleString('de-DE')
                          : '—'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Giant Physical Launch CTA */}
            <button
              type="button"
              data-gesture-target="true"
              onClick={() => onStartDiscipline(selectedDiscipline)}
              className={`relative z-10 w-full py-2 sm:py-3 lg:py-4 adv-btn ${
                isRiver ? 'adv-btn-emerald' : 'adv-btn-gold'
              }`}
              style={{ fontSize: 'clamp(1rem, 3.2vh, 1.75rem)' }}
            >
              <Play
                className={`w-5 h-5 sm:w-6 sm:h-6 shrink-0 ${
                  isRiver ? 'fill-white' : 'fill-[#3a1b07]'
                }`}
              />
              <span className="truncate">
                {activeInfo.title.toUpperCase()} STARTEN!
              </span>
            </button>
          </div>

          {/* Compact Bottom Wooden Signposts for Upcoming Disciplines + Live PiP */}
          <div className="shrink-0 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-hidden">
              {upcomingDisciplines.map((d) => (
                <div
                  key={d.id}
                  className="adv-wood-panel rounded-xl px-2.5 py-1 flex items-center gap-1.5 opacity-90 shrink-0"
                  title={`${d.title} — Bald verfügbar`}
                >
                  <DisciplineIcon
                    icon={d.icon}
                    className="w-3.5 h-3.5 text-[#ffe36e]"
                  />
                  <span className="font-display text-[11px] sm:text-xs text-[#fff8e6]">
                    {d.title}
                  </span>
                  <Lock className="w-3 h-3 text-[#f5e6c4]/70" />
                </div>
              ))}
            </div>

            {!poseEngine.isDemoMode() && (
              <div className="p-1 rounded-xl bg-[#522b11] border-2 border-[#3a1c08] shadow-lg shrink-0">
                <CameraPiP
                  visible
                  size="sm"
                  className="!w-24 sm:!w-36 lg:!w-44"
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
