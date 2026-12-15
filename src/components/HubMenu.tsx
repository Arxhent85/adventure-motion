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
    sub: '3 Leben • Highscore-Jagd',
    riverSub: '3 Leben • Endlos-Fluss',
  },
];

function DisciplineIcon({
  icon,
  className = 'w-6 h-6',
}: {
  icon: string;
  className?: string;
}) {
  switch (icon) {
    case 'ridge':
      return <Mountain className={`${className} text-lime-300`} />;
    case 'rally':
      return <Zap className={`${className} text-rose-300`} />;
    case 'river':
      return <Waves className={`${className} text-cyan-300`} />;
    case 'leaks':
      return <Droplets className={`${className} text-blue-300`} />;
    default:
      return <Sparkles className={`${className} text-purple-300`} />;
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

  const activeBadgeClass = isRiver
    ? 'bg-cyan-400 text-slate-950'
    : 'bg-lime-400 text-slate-950';
  const activeDiffBorder = isRiver
    ? 'bg-cyan-400/20 border-cyan-400 shadow-lg shadow-cyan-500/15'
    : 'bg-lime-400/20 border-lime-400 shadow-lg shadow-lime-500/15';
  const ctaGradient = isRiver
    ? 'from-cyan-400 via-sky-400 to-teal-300 shadow-cyan-500/25'
    : 'from-lime-400 via-emerald-400 to-lime-300 shadow-lime-500/25';

  return (
    <div className="relative w-full h-full flex flex-col justify-between p-5 sm:p-8 overflow-y-auto bg-[radial-gradient(ellipse_at_top,_#173f4e_0%,_#0b1b26_58%,_#060d14_100%)]">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-extrabold tracking-[0.22em] uppercase text-lime-300">
            Aktivitäts-Auswahl • Gesten oder Touch
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-white">
            Adventure Basecamp
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          {!poseEngine.isDemoMode() && (
            <button
              data-gesture-target="true"
              onClick={() => void poseEngine.switchCamera()}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 text-lime-300" />
              <span className="hidden sm:inline">Kamera</span>
            </button>
          )}
          <button
            data-gesture-target="true"
            onClick={onRecalibrate}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold transition cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-amber-300" />
            <span>Kalibrieren</span>
          </button>
          <button
            data-gesture-target="true"
            onClick={onToggleMute}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold transition cursor-pointer"
          >
            {muted ? (
              <VolumeX className="w-4 h-4 text-rose-400" />
            ) : (
              <Volume2 className="w-4 h-4 text-lime-300" />
            )}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 my-auto py-4 items-stretch">
        {/* Left: Playable Discipline Selector + Active Game Launch Panel */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          {/* Playable Disciplines Cards (Reflex Ridge & River Rush) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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
                  className={`relative rounded-3xl p-4 text-left border-2 transition cursor-pointer bg-gradient-to-br ${d.gradient} ${
                    selected
                      ? isCardRiver
                        ? 'border-cyan-400 shadow-xl shadow-cyan-500/20 scale-[1.01]'
                        : 'border-lime-400 shadow-xl shadow-lime-500/20 scale-[1.01]'
                      : 'border-white/15 hover:border-white/35 opacity-85 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-11 h-11 rounded-2xl bg-slate-950/60 border border-white/15 flex items-center justify-center shrink-0">
                        <DisciplineIcon icon={d.icon} className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="font-display text-xl font-bold text-white leading-tight">
                          {d.title}
                        </div>
                        <div className="text-xs text-slate-300">{d.subtitle}</div>
                      </div>
                    </div>

                    {selected ? (
                      <CheckCircle2
                        className={`w-5 h-5 shrink-0 ${
                          isCardRiver ? 'text-cyan-300' : 'text-lime-300'
                        }`}
                      />
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-bold uppercase text-slate-200">
                        Spielbar
                      </span>
                    )}
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between text-xs">
                    <span className="text-slate-300 flex items-center gap-1">
                      <Trophy className="w-3.5 h-3.5 text-amber-300" />
                      <span>{DIFFICULTY_LABELS[difficulty]}</span>
                    </span>
                    <span className="font-display font-bold text-white text-sm">
                      {cardBest > 0 ? cardBest.toLocaleString('de-DE') : '—'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Discipline Details, Difficulty & Giant Play CTA */}
          <div className="adventure-card rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5 relative overflow-hidden">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider ${activeBadgeClass}`}
                >
                  <span>★ {isRiver ? 'Neu • Wildwasser-Action' : 'Klassiker • Canyon-Action'}</span>
                </div>
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
                  {activeInfo.title}
                </h2>
                <p className="text-slate-300 text-sm sm:text-base max-w-lg">
                  {activeInfo.description}
                </p>
              </div>
              <div className="hidden sm:flex flex-col items-end shrink-0 px-4 py-2.5 rounded-2xl bg-slate-950/60 border border-amber-400/30">
                <div className="flex items-center gap-1.5 text-amber-300 text-xs font-bold uppercase">
                  <Trophy className="w-4 h-4" />
                  <span>Rekord ({DIFFICULTY_LABELS[difficulty]})</span>
                </div>
                <div className="font-display text-2xl font-bold text-white">
                  {currentRecord.toLocaleString('de-DE')}
                </div>
              </div>
            </div>

            {/* Difficulty selector */}
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Modus &amp; Schwierigkeit für {activeInfo.title}
              </div>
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
                      className={`p-3 rounded-2xl text-left border-2 transition cursor-pointer flex flex-col justify-between gap-1 ${
                        active
                          ? activeDiffBorder
                          : 'bg-slate-900/70 border-white/10 hover:border-white/30'
                      }`}
                    >
                      <div>
                        <div className="font-display font-bold text-base text-white">
                          {d.label}
                        </div>
                        <div className="text-[11px] text-slate-300 leading-tight mt-0.5">
                          {isRiver ? d.riverSub : d.sub}
                        </div>
                      </div>
                      <div className="text-[10px] font-bold text-amber-300/90 flex items-center gap-1 pt-1">
                        <Trophy className="w-3 h-3" />
                        <span>
                          {diffScore > 0 ? diffScore.toLocaleString('de-DE') : '—'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Giant Play CTA */}
            <button
              data-gesture-target="true"
              onClick={() => onStartDiscipline(selectedDiscipline)}
              className={`w-full py-4 sm:py-5 rounded-2xl bg-gradient-to-r ${ctaGradient} hover:brightness-110 text-slate-950 font-display font-bold text-2xl tracking-wide flex items-center justify-center gap-3 shadow-xl transition active:scale-[0.98] cursor-pointer`}
            >
              <Play className="w-7 h-7 fill-slate-950" />
              <span>{activeInfo.title.toUpperCase()} STARTEN</span>
            </button>
          </div>

          {/* Upcoming Disciplines (Phase 2 Preview) */}
          <div className="grid grid-cols-3 gap-3">
            {upcomingDisciplines.map((d) => (
              <div
                key={d.id}
                className={`rounded-2xl p-3.5 bg-gradient-to-br ${d.gradient} border border-white/10 flex flex-col justify-between gap-2 opacity-75`}
              >
                <div className="flex items-center justify-between">
                  <DisciplineIcon icon={d.icon} className="w-5 h-5" />
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div>
                  <div className="font-display font-bold text-sm text-white leading-tight">
                    {d.title}
                  </div>
                  <div className="text-[11px] text-slate-300/80">
                    {d.subtitle}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Avatar Selector + Live Camera Preview */}
        <div className="lg:col-span-5 flex flex-col gap-5 justify-between">
          <div className="adventure-card rounded-3xl p-5 space-y-4">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-lime-300">
                Dein 3D-Abenteurer
              </div>
              <h3 className="font-display text-2xl font-bold text-white">
                Avatar wählen
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {AVATAR_PRESETS.map((av) => {
                const active = selectedAvatar.id === av.id;
                return (
                  <button
                    key={av.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playHoverTick();
                      onSelectAvatar(av);
                    }}
                    className={`p-3.5 rounded-2xl border-2 text-left transition flex items-center gap-3 cursor-pointer ${
                      active
                        ? 'bg-lime-400/20 border-lime-400 shadow-md shadow-lime-500/15'
                        : 'bg-slate-900/75 border-white/10 hover:border-white/30'
                    }`}
                  >
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border-2 border-white/30 shadow-inner"
                      style={{
                        background: `linear-gradient(135deg, ${av.shirtColor}, ${av.accentColor})`,
                      }}
                    >
                      <span className="font-display font-bold text-slate-950 text-lg">
                        {av.name[0]}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <div className="font-display font-bold text-white truncate">
                        {av.name}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">
                        {av.tagline}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live PiP Preview */}
          <div className="adventure-card rounded-3xl p-4 flex items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-bold uppercase tracking-wider text-lime-300">
                Live-Tracking
              </div>
              <div className="text-sm text-slate-200 font-medium">
                Hebe eine Hand zum Zeigen &amp; Halten (0,8 s)
              </div>
              <div className="text-xs text-slate-400">
                {poseEngine.isDemoMode()
                  ? 'Demo-Modus aktiv (Maus + Pfeiltasten / WASD)'
                  : 'Kamera-Skelett aktiv'}
              </div>
            </div>
            <CameraPiP visible size="sm" className="shrink-0" />
          </div>
        </div>
      </div>
    </div>
  );
};
