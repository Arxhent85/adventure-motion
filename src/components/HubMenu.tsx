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
} from 'lucide-react';
import {
  AVATAR_PRESETS,
  DISCIPLINES,
  type AvatarPreset,
  type TrackDifficulty,
} from '../types/game';
import { CameraPiP } from './CameraPiP';
import { poseEngine } from '../tracking/PoseEngine';

interface HubMenuProps {
  selectedAvatar: AvatarPreset;
  onSelectAvatar: (avatar: AvatarPreset) => void;
  difficulty: TrackDifficulty;
  onSelectDifficulty: (diff: TrackDifficulty) => void;
  highscores: Record<TrackDifficulty, number>;
  onStartReflexRidge: () => void;
  onRecalibrate: () => void;
  muted: boolean;
  onToggleMute: () => void;
}

const DIFFICULTIES: {
  id: TrackDifficulty;
  label: string;
  sub: string;
  accent: string;
}[] = [
  { id: 'basic', label: 'Basic', sub: '60 Sek • Einstieg', accent: 'from-lime-400 to-emerald-400' },
  { id: 'intermediate', label: 'Profi', sub: '75 Sek • Schneller', accent: 'from-amber-400 to-orange-400' },
  { id: 'advanced', label: 'Extrem', sub: '90 Sek • Volle Action', accent: 'from-rose-400 to-red-500' },
  { id: 'endless', label: 'Endlos', sub: '3 Leben • Highscore-Jagd', accent: 'from-sky-400 to-indigo-400' },
];

function DisciplineIcon({ icon }: { icon: string }) {
  switch (icon) {
    case 'ridge':
      return <Mountain className="w-7 h-7 text-lime-300" />;
    case 'rally':
      return <Zap className="w-6 h-6 text-rose-300" />;
    case 'river':
      return <Waves className="w-6 h-6 text-cyan-300" />;
    case 'leaks':
      return <Droplets className="w-6 h-6 text-blue-300" />;
    default:
      return <Sparkles className="w-6 h-6 text-purple-300" />;
  }
}

export const HubMenu: React.FC<HubMenuProps> = ({
  selectedAvatar,
  onSelectAvatar,
  difficulty,
  onSelectDifficulty,
  highscores,
  onStartReflexRidge,
  onRecalibrate,
  muted,
  onToggleMute,
}) => {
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
        {/* Left: Featured Playable Game (Reflex Ridge) + Difficulty */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          <div className="adventure-card rounded-3xl p-6 flex flex-col justify-between gap-5 relative overflow-hidden">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-lime-400 text-slate-950 text-xs font-black uppercase tracking-wider">
                  <span>★ Spielbar in v1</span>
                </div>
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
                  Reflex Ridge
                </h2>
                <p className="text-slate-300 text-sm sm:text-base max-w-lg">
                  Rase auf der Lore durch den Canyon! Springe über blaue
                  Schranken, ducke dich unter rote Balken, weiche seitlich aus
                  und sammle goldene Adventure-Pins.
                </p>
              </div>
              <div className="hidden sm:flex flex-col items-end shrink-0 px-4 py-2.5 rounded-2xl bg-slate-950/60 border border-amber-400/30">
                <div className="flex items-center gap-1.5 text-amber-300 text-xs font-bold uppercase">
                  <Trophy className="w-4 h-4" />
                  <span>Rekord ({difficulty})</span>
                </div>
                <div className="font-display text-2xl font-bold text-white">
                  {(highscores[difficulty] ?? 0).toLocaleString('de-DE')}
                </div>
              </div>
            </div>

            {/* Difficulty selector */}
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Modus & Schwierigkeit wählen
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {DIFFICULTIES.map((d) => {
                  const active = difficulty === d.id;
                  return (
                    <button
                      key={d.id}
                      data-gesture-target="true"
                      onClick={() => onSelectDifficulty(d.id)}
                      className={`p-3 rounded-2xl text-left border-2 transition cursor-pointer ${
                        active
                          ? 'bg-lime-400/20 border-lime-400 shadow-lg shadow-lime-500/15'
                          : 'bg-slate-900/70 border-white/10 hover:border-white/30'
                      }`}
                    >
                      <div className="font-display font-bold text-base text-white">
                        {d.label}
                      </div>
                      <div className="text-[11px] text-slate-300 leading-tight mt-0.5">
                        {d.sub}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Giant Play CTA */}
            <button
              data-gesture-target="true"
              onClick={onStartReflexRidge}
              className="w-full py-4 sm:py-5 rounded-2xl bg-gradient-to-r from-lime-400 via-emerald-400 to-lime-300 hover:brightness-110 text-slate-950 font-display font-bold text-2xl tracking-wide flex items-center justify-center gap-3 shadow-xl shadow-lime-500/25 transition active:scale-[0.98] cursor-pointer"
            >
              <Play className="w-7 h-7 fill-slate-950" />
              <span>REFLEX RIDGE STARTEN</span>
            </button>
          </div>

          {/* Other 4 Kinect Adventures Disciplines (Phase 2 Preview) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {DISCIPLINES.filter((d) => !d.playable).map((d) => (
              <div
                key={d.id}
                className={`rounded-2xl p-3.5 bg-gradient-to-br ${d.gradient} border border-white/10 flex flex-col justify-between gap-2 opacity-80`}
              >
                <div className="flex items-center justify-between">
                  <DisciplineIcon icon={d.icon} />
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
                    onClick={() => onSelectAvatar(av)}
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
                Hebe eine Hand zum Zeigen & Halten (0,8 s)
              </div>
              <div className="text-xs text-slate-400">
                {poseEngine.isDemoMode()
                  ? 'Demo-Modus aktiv (Maus + Pfeiltasten)'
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
