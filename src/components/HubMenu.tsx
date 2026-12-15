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

const ACCESSORY_LABELS: Record<NonNullable<AvatarPreset['accessory']>, string> = {
  goggles: 'Fliegerbrille',
  headband: 'Stirnband',
  visor: 'Explorer-Visier',
  cap: 'Scout-Cap',
};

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

/**
 * Stylized vector hero bust preview showcasing each explorer's tunic,
 * wind-swept scarf, hair, face, and signature headgear accessory.
 */
function AvatarPortrait({ avatar }: { avatar: AvatarPreset }) {
  const scarf = avatar.scarfColor ?? avatar.accentColor;
  const accessory = avatar.accessory ?? 'goggles';

  return (
    <div
      className="relative w-14 h-14 rounded-2xl overflow-hidden shrink-0 border-2 border-white/30 shadow-inner"
      style={{
        background: `radial-gradient(circle at 30% 25%, ${avatar.shirtColor}55, #0f172a 85%)`,
      }}
    >
      <svg viewBox="0 0 64 64" className="w-full h-full">
        {/* Flowing scarf tail behind shoulder */}
        <path
          d="M 40 42 Q 52 38 61 44 L 58 51 Q 49 46 39 48 Z"
          fill={scarf}
          opacity="0.95"
        />
        <path
          d="M 52 41 L 56 43 L 54 48 L 50 46 Z"
          fill="#fde047"
          opacity="0.85"
        />

        {/* Hero Tunic & Shoulders */}
        <path
          d="M 10 64 C 12 48 21 44 32 44 C 43 44 52 48 54 64 Z"
          fill={avatar.shirtColor}
        />
        {/* Backpack straps */}
        <rect x="20" y="45" width="4" height="19" rx="2" fill="#6b3f24" opacity="0.85" />
        <rect x="40" y="45" width="4" height="19" rx="2" fill="#6b3f24" opacity="0.85" />
        {/* Scarf collar */}
        <rect x="21" y="41" width="22" height="7" rx="3.5" fill={scarf} />

        {/* Back hair tufts */}
        <path
          d="M 15 26 L 10 22 L 16 20 L 14 14 L 22 15 L 42 15 L 50 14 L 48 20 L 54 22 L 49 26 Z"
          fill={avatar.hairColor}
        />

        {/* Head */}
        <ellipse cx="32" cy="28" rx="13.5" ry="14" fill={avatar.skinColor} />

        {/* Hair crown */}
        <path
          d="M 18 27 C 18 14 25 11 32 11 C 39 11 46 14 46 27 C 43 21 38 19 32 19 C 26 19 21 21 18 27 Z"
          fill={avatar.hairColor}
        />

        {/* Eyes & cheerful smile */}
        <circle cx="27" cy="29.5" r="2.1" fill="#0f172a" />
        <circle cx="37" cy="29.5" r="2.1" fill="#0f172a" />
        <circle cx="27.7" cy="28.8" r="0.7" fill="#ffffff" />
        <circle cx="37.7" cy="28.8" r="0.7" fill="#ffffff" />
        <path
          d="M 28.5 35 Q 32 37.8 35.5 35"
          fill="none"
          stroke="#7c2d12"
          strokeWidth="1.6"
          strokeLinecap="round"
        />

        {/* Signature Accessory */}
        {accessory === 'goggles' && (
          <g>
            <rect x="18" y="18.5" width="28" height="3.5" rx="1.5" fill="#6b3f24" />
            <circle cx="26.5" cy="20.2" r="4.8" fill="#38bdf8" stroke={avatar.accentColor} strokeWidth="2.2" />
            <circle cx="37.5" cy="20.2" r="4.8" fill="#38bdf8" stroke={avatar.accentColor} strokeWidth="2.2" />
            <circle cx="25.2" cy="18.8" r="1.2" fill="#e0f2fe" />
            <circle cx="36.2" cy="18.8" r="1.2" fill="#e0f2fe" />
          </g>
        )}

        {accessory === 'headband' && (
          <g>
            <rect x="18" y="18.5" width="28" height="4.8" rx="2.4" fill={avatar.accentColor} />
            <rect x="28.5" y="19" width="7" height="3.8" rx="1" fill="#f8fafc" opacity="0.9" />
            <path d="M 45 20 L 55 17 L 53 23 Z" fill={avatar.accentColor} />
          </g>
        )}

        {accessory === 'visor' && (
          <g>
            <path
              d="M 19 25 Q 32 22 45 25 L 44 31.5 Q 32 33 20 31.5 Z"
              fill="#38bdf8"
              fillOpacity="0.82"
              stroke="#0f172a"
              strokeWidth="1.4"
            />
            <line x1="23" y1="27" x2="31" y2="26.5" stroke="#e0f2fe" strokeWidth="1.3" strokeLinecap="round" />
            <circle cx="19" cy="27.5" r="2" fill={avatar.accentColor} />
            <circle cx="45" cy="27.5" r="2" fill={avatar.accentColor} />
          </g>
        )}

        {accessory === 'cap' && (
          <g>
            <path
              d="M 18 21 C 18 11 25 8.5 32 8.5 C 39 8.5 46 11 46 21 Z"
              fill={avatar.accentColor}
            />
            <path d="M 16 20.5 Q 32 17.5 48 20.5 L 45 23.5 Q 32 21 19 23.5 Z" fill="#1e293b" />
            <polygon points="32,12 34.5,15.5 32,18 29.5,15.5" fill="#fef08a" />
          </g>
        )}
      </svg>
    </div>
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
                  <span>
                    ★{' '}
                    {isRiver
                      ? 'Neu • Wildwasser-Action'
                      : 'Klassiker • Canyon-Action'}
                  </span>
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

        {/* Right: Hero Avatar Selector + Live Camera Preview */}
        <div className="lg:col-span-5 flex flex-col gap-5 justify-between">
          <div className="adventure-card rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-lime-300">
                  Dein 3D-Abenteurer
                </div>
                <h3 className="font-display text-2xl font-bold text-white">
                  Held wählen
                </h3>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold text-slate-200">
                Schal &amp; Ausrüstung
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {AVATAR_PRESETS.map((av) => {
                const active = selectedAvatar.id === av.id;
                const accessoryLabel =
                  ACCESSORY_LABELS[av.accessory ?? 'goggles'];
                return (
                  <button
                    key={av.id}
                    data-gesture-target="true"
                    onClick={() => {
                      soundEngine.unlock();
                      soundEngine.playHoverTick();
                      onSelectAvatar(av);
                    }}
                    className={`p-3 rounded-2xl border-2 text-left transition flex items-center gap-3 cursor-pointer ${
                      active
                        ? 'bg-lime-400/20 border-lime-400 shadow-lg shadow-lime-500/15 scale-[1.01]'
                        : 'bg-slate-900/75 border-white/10 hover:border-white/30'
                    }`}
                  >
                    <AvatarPortrait avatar={av} />

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <div className="font-display font-bold text-white truncate">
                          {av.name}
                        </div>
                        {active && (
                          <CheckCircle2 className="w-4 h-4 text-lime-300 shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">
                        {av.tagline}
                      </div>
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/40 shrink-0"
                          style={{ backgroundColor: av.scarfColor ?? av.accentColor }}
                          title="Schal-Farbe"
                        />
                        <span className="text-[10px] font-semibold text-slate-300/90 truncate">
                          {accessoryLabel}
                        </span>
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
