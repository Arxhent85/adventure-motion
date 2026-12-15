import React from 'react';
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
    sub: '60 Sek • Einstieg',
    riverSub: 'Ruhige Stromschnellen',
  },
  {
    id: 'intermediate',
    label: 'Profi',
    sub: '75 Sek • Schneller',
    riverSub: 'Wilde Kurven & Rampen',
  },
  {
    id: 'advanced',
    label: 'Extrem',
    sub: '90 Sek • Volle Action',
    riverSub: 'Mega-Wasserfälle & Tempo',
  },
  {
    id: 'endless',
    label: 'Endlos',
    sub: '3 Leben • Highscore',
    riverSub: '3 Leben • Endlos-Fluss',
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
  className = 'w-6 h-6',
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
  const playableDisciplines = DISCIPLINES.filter(
    (d): d is typeof d & { id: PlayableDisciplineId } => d.playable
  );
  const upcomingDisciplines = DISCIPLINES.filter((d) => !d.playable);

  const activeInfo = getDisciplineInfo(selectedDiscipline);
  const isRiver = selectedDiscipline === 'river-rush';
  const activeScores = highscores[selectedDiscipline];
  const currentRecord = activeScores?.[difficulty] ?? 0;

  return (
    <div className="relative z-10 w-full h-full flex flex-col p-4 sm:p-6 overflow-y-auto bg-transparent">
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch max-w-[1440px] w-full mx-auto">
        {/* LEFT (~32%): OPEN 3D HERO STAGE — live 3D Avatar stands unobstructed at ~18% X! */}
        <div className="lg:col-span-4 flex flex-col justify-between min-h-[210px] lg:min-h-0 pointer-events-none">
          {/* Compact Carved-Wood Hero Nameplate (top-left) */}
          <div className="pointer-events-auto self-start adv-wood-panel rounded-2xl px-4 py-2.5 flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl border-2 border-[#ffe36e] flex items-center justify-center shadow-inner shrink-0"
              style={{ backgroundColor: selectedAvatar.shirtColor }}
            >
              <AccessoryIcon
                accessory={selectedAvatar.accessory}
                className="w-5 h-5 text-[#3b200c]"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="adv-title-emboss-sm text-xl text-[#ffe36e] leading-none">
                  {selectedAvatar.name}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#3a1c08]/75 border border-[#f5c84c]/50 text-[10px] font-extrabold uppercase text-[#fff8e6]">
                  {ACCESSORY_LABELS[selectedAvatar.accessory ?? 'goggles']}
                </span>
              </div>
              <div className="text-xs font-bold text-[#f5e6c4] mt-0.5">
                {selectedAvatar.tagline}
              </div>
            </div>
          </div>

          {/* Open transparent middle space for the 3D Avatar + wooden dock */}
          <div className="flex-1" />

          {/* Bottom-left: 4 Chunky Tactile Hero Selector Pills neatly below avatar boots */}
          <div className="pointer-events-auto space-y-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#522b11]/90 border-2 border-[#3a1c08] text-[11px] font-extrabold uppercase tracking-wider text-[#ffe36e] shadow">
              <span>Abenteurer wechseln</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
              {AVATAR_PRESETS.map((av) => {
                const active = selectedAvatar.id === av.id;
                return (
                  <button
                    key={av.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playSelect();
                      onSelectAvatar(av);
                    }}
                    className={`adv-btn px-3 py-2 text-left justify-start ${
                      active ? 'adv-btn-gold' : 'adv-btn-parchment'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-lg border-2 border-[#3a1c08] shrink-0 flex items-center justify-center relative"
                      style={{ backgroundColor: av.shirtColor }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/80"
                        style={{
                          backgroundColor: av.scarfColor ?? av.accentColor,
                        }}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-sm leading-none truncate">
                        {av.name}
                      </span>
                      <span className="block font-sans text-[10px] font-extrabold opacity-75 truncate mt-0.5">
                        {ACCESSORY_LABELS[av.accessory ?? 'goggles']}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* CENTER-RIGHT (~68%): KINECT ADVENTURES EXPEDITION TRAIL BOARD */}
        <div className="lg:col-span-8 flex flex-col justify-between gap-4">
          {/* Carved Wooden Basecamp Header Signboard */}
          <header className="adv-wood-panel rounded-3xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#ffc82c] border-[3px] border-[#3a1c08] flex items-center justify-center shadow-md shrink-0">
                <Compass className="w-6 h-6 text-[#3b200c]" />
              </div>
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#ffe36e]">
                  {poseEngine.isDemoMode()
                    ? 'Demo-Modus • Tastatur & Touch'
                    : 'Kamera-Tracking Aktiv • Gesten-Menü'}
                </div>
                <h1 className="adv-title-emboss-sm text-2xl sm:text-3xl text-[#fff8e6] leading-tight">
                  EXPEDITION BASECAMP
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!poseEngine.isDemoMode() && (
                <button
                  data-gesture-target="true"
                  onClick={() => void poseEngine.switchCamera()}
                  className="adv-btn adv-btn-parchment px-3 py-2 text-xs sm:text-sm"
                  title="Kamera wechseln"
                >
                  <RefreshCw className="w-4 h-4 text-[#7a441f]" />
                  <span className="hidden sm:inline">Kamera</span>
                </button>
              )}
              <button
                data-gesture-target="true"
                onClick={onRecalibrate}
                className="adv-btn adv-btn-parchment px-3 py-2 text-xs sm:text-sm"
              >
                <SlidersHorizontal className="w-4 h-4 text-[#e88c14]" />
                <span>Kalibrieren</span>
              </button>
              <button
                data-gesture-target="true"
                onClick={onToggleMute}
                className="adv-btn adv-btn-parchment px-3 py-2 text-sm"
                title={muted ? 'Ton einschalten' : 'Ton ausschalten'}
              >
                {muted ? (
                  <VolumeX className="w-4 h-4 text-[#cc3a10]" />
                ) : (
                  <Volume2 className="w-4 h-4 text-[#15803d]" />
                )}
              </button>
            </div>
          </header>

          {/* 2 Bold Expedition Postcard Discipline Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {playableDisciplines.map((d) => {
              const selected = selectedDiscipline === d.id;
              const isCardRiver = d.id === 'river-rush';
              const cardBest = highscores[d.id]?.[difficulty] ?? 0;

              return (
                <button
                  key={d.id}
                  data-gesture-target="true"
                  onClick={() => {
                    soundEngine.unlock();
                    soundEngine.playSelect();
                    onSelectDiscipline(d.id);
                  }}
                  className={`adv-parchment-card adv-parchment-card-interactive rounded-3xl overflow-hidden text-left flex flex-col cursor-pointer ${
                    selected
                      ? 'ring-4 ring-[#ffc82c] !border-[#e88c14]'
                      : 'opacity-95'
                  }`}
                >
                  {/* Illustrated Sunlit Ribbon Header */}
                  <div
                    className={`px-4 py-3 flex items-center justify-between gap-2 border-b-[3px] border-[#3a1c08]/25 ${
                      isCardRiver
                        ? 'bg-gradient-to-r from-[#0b6fb8] via-[#1aa7ec] to-[#22b155]'
                        : 'bg-gradient-to-r from-[#cc3a10] via-[#f05a28] to-[#ffc82c]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[#fff8e6] border-2 border-[#3a1c08] flex items-center justify-center shadow">
                        <DisciplineIcon
                          icon={d.icon}
                          className={`w-6 h-6 ${
                            isCardRiver ? 'text-[#0b6fb8]' : 'text-[#cc3a10]'
                          }`}
                        />
                      </div>
                      <div>
                        <div className="adv-title-emboss-sm text-xl sm:text-2xl text-[#fff8e6] leading-none">
                          {d.title}
                        </div>
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#fff8e6]/90 mt-0.5">
                          {d.subtitle}
                        </div>
                      </div>
                    </div>

                    {selected ? (
                      <span className="px-2.5 py-1 rounded-full bg-[#ffc82c] border-2 border-[#3a1c08] text-[#3b200c] text-[10px] font-black uppercase flex items-center gap-1 shadow">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Aktiv</span>
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-[#fff8e6]/90 border border-[#3a1c08]/30 text-[#3b200c] text-[10px] font-extrabold uppercase">
                        Wählen
                      </span>
                    )}
                  </div>

                  {/* Postcard Body */}
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <p className="text-xs sm:text-sm font-bold text-[#5c3618] leading-snug">
                      {d.description}
                    </p>

                    <div className="pt-2 border-t-2 border-[#c99d62]/45 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#7a441f]">
                        <Trophy className="w-4 h-4 text-[#e88c14]" />
                        <span>Rekord ({DIFFICULTY_LABELS[difficulty]})</span>
                      </span>
                      <span className="font-display text-lg text-[#3b200c]">
                        {cardBest > 0 ? cardBest.toLocaleString('de-DE') : '—'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Expedition Difficulty & Giant Launch Panel */}
          <div className="adv-parchment-card rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#7a441f]">
                Route &amp; Schwierigkeit für{' '}
                <span className="text-[#3b200c]">{activeInfo.title}</span>
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#ffc82c]/35 border-2 border-[#c99d62] text-xs font-extrabold text-[#3b200c]">
                <Trophy className="w-3.5 h-3.5 text-[#b86600]" />
                <span>
                  Bestwert: {currentRecord.toLocaleString('de-DE')} Pkt.
                </span>
              </div>
            </div>

            {/* 4 Tactile Difficulty Trail Tabs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {DIFFICULTIES.map((d) => {
                const active = difficulty === d.id;
                const diffScore = activeScores?.[d.id] ?? 0;
                return (
                  <button
                    key={d.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playHoverTick();
                      onSelectDifficulty(d.id);
                    }}
                    className={`adv-btn flex-col items-start justify-between p-3 text-left ${
                      active
                        ? isRiver
                          ? 'adv-btn-sky'
                          : 'adv-btn-gold'
                        : 'adv-btn-parchment'
                    }`}
                  >
                    <div className="w-full">
                      <div className="font-display text-base leading-tight">
                        {d.label}
                      </div>
                      <div className="font-sans text-[11px] font-bold opacity-85 leading-tight mt-0.5">
                        {isRiver ? d.riverSub : d.sub}
                      </div>
                    </div>
                    <div className="font-sans text-[10px] font-black flex items-center gap-1 pt-1 opacity-90">
                      <Trophy className="w-3 h-3" />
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
              data-gesture-target="true"
              onClick={() => onStartDiscipline(selectedDiscipline)}
              className={`w-full py-4 sm:py-5 text-2xl sm:text-3xl adv-btn ${
                isRiver ? 'adv-btn-emerald' : 'adv-btn-gold'
              }`}
            >
              <Play
                className={`w-7 h-7 ${
                  isRiver ? 'fill-white' : 'fill-[#3a1b07]'
                }`}
              />
              <span>{activeInfo.title.toUpperCase()} STARTEN!</span>
            </button>
          </div>

          {/* Compact Bottom Wooden Signposts for Upcoming Disciplines + Live PiP */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {upcomingDisciplines.map((d) => (
                <div
                  key={d.id}
                  className="adv-wood-panel rounded-xl px-3 py-1.5 flex items-center gap-2 opacity-90"
                  title={`${d.title} — Bald verfügbar`}
                >
                  <DisciplineIcon
                    icon={d.icon}
                    className="w-4 h-4 text-[#ffe36e]"
                  />
                  <span className="font-display text-xs text-[#fff8e6]">
                    {d.title}
                  </span>
                  <Lock className="w-3 h-3 text-[#f5e6c4]/70" />
                </div>
              ))}
            </div>

            {!poseEngine.isDemoMode() && (
              <div className="p-1.5 rounded-2xl bg-[#522b11] border-2 border-[#3a1c08] shadow-lg">
                <CameraPiP visible size="sm" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
