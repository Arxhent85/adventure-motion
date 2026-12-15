import React from 'react';
import {
  Trophy,
  RotateCcw,
  Home,
  Share2,
  Award,
  Flame,
  Coins,
  ShieldCheck,
  Camera,
  Waves,
  Mountain,
} from 'lucide-react';
import {
  DIFFICULTY_LABELS,
  getDisciplineInfo,
  loadHighscore,
  type MedalTier,
  type PlayableDisciplineId,
  type RunResult,
} from '../types/game';
import { highlightEngine } from '../photos/HighlightEngine';

interface SummaryScreenProps {
  result: RunResult;
  discipline?: PlayableDisciplineId;
  onPlayAgain: () => void;
  onBackToHub: () => void;
}

const MEDAL_STYLES: Record<
  MedalTier,
  { label: string; bg: string; text: string; ring: string }
> = {
  platinum: {
    label: 'PLATIN-MEDAILLE',
    bg: 'from-cyan-300 via-white to-indigo-300',
    text: 'text-slate-950',
    ring: 'border-cyan-200',
  },
  gold: {
    label: 'GOLD-MEDAILLE',
    bg: 'from-yellow-300 via-amber-400 to-yellow-500',
    text: 'text-slate-950',
    ring: 'border-yellow-200',
  },
  silver: {
    label: 'SILBER-MEDAILLE',
    bg: 'from-slate-200 via-slate-300 to-slate-400',
    text: 'text-slate-950',
    ring: 'border-slate-100',
  },
  bronze: {
    label: 'BRONZE-MEDAILLE',
    bg: 'from-amber-600 via-orange-500 to-amber-700',
    text: 'text-white',
    ring: 'border-amber-400',
  },
  none: {
    label: 'ABENTEUER ABGESCHLOSSEN',
    bg: 'from-slate-700 to-slate-800',
    text: 'text-white',
    ring: 'border-slate-500',
  },
};

export const SummaryScreen: React.FC<SummaryScreenProps> = ({
  result,
  discipline,
  onPlayAgain,
  onBackToHub,
}) => {
  const activeDiscipline: PlayableDisciplineId =
    result.discipline ?? discipline ?? 'reflex-ridge';
  const info = getDisciplineInfo(activeDiscipline);
  const isRiver = activeDiscipline === 'river-rush';
  const medalStyle = MEDAL_STYLES[result.medal];

  const storedBest = Math.max(
    result.score,
    result.previousHighscore,
    loadHighscore(activeDiscipline, result.difficulty)
  );

  const bgGradient = isRiver
    ? 'bg-[radial-gradient(ellipse_at_top,_#0e4a5e_0%,_#091b28_58%,_#060d14_100%)]'
    : 'bg-[radial-gradient(ellipse_at_top,_#1b4332_0%,_#0b1a24_58%,_#060d14_100%)]';
  const accentText = isRiver ? 'text-cyan-300' : 'text-lime-300';
  const accentPill = isRiver
    ? 'bg-cyan-400/20 border-cyan-400/40 text-cyan-200'
    : 'bg-lime-400/20 border-lime-400/40 text-lime-300';
  const ctaGradient = isRiver
    ? 'from-cyan-400 to-teal-400 shadow-cyan-500/25'
    : 'from-lime-400 to-emerald-400 shadow-lime-500/25';

  return (
    <div className={`w-full h-full overflow-y-auto p-5 sm:p-8 ${bgGradient}`}>
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header / Podium */}
        <div className="adventure-card rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
            <div
              className={`w-24 h-24 rounded-full bg-gradient-to-br ${medalStyle.bg} border-4 ${medalStyle.ring} flex items-center justify-center shadow-2xl shrink-0`}
            >
              <Award className={`w-12 h-12 ${medalStyle.text}`} />
            </div>
            <div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-extrabold uppercase tracking-wider ${accentPill}`}
                >
                  {isRiver ? (
                    <Waves className="w-3.5 h-3.5" />
                  ) : (
                    <Mountain className="w-3.5 h-3.5" />
                  )}
                  <span>{info.title}</span>
                </span>
                <span className="px-3 py-1 rounded-full bg-white/10 border border-white/20 text-white text-xs font-extrabold uppercase tracking-wider">
                  {medalStyle.label}
                </span>
                {result.isNewHighscore ? (
                  <span className="px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider flex items-center gap-1 shadow-lg shadow-amber-400/25">
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Neuer Rekord!</span>
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-full bg-slate-900/80 border border-amber-400/35 text-amber-300 text-xs font-bold flex items-center gap-1">
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Bestwert: {storedBest.toLocaleString('de-DE')}</span>
                  </span>
                )}
              </div>

              <h1 className="font-display text-4xl sm:text-5xl font-bold text-white mt-2">
                {result.score.toLocaleString('de-DE')}{' '}
                <span className="text-xl text-amber-300">Punkte</span>
              </h1>
              <p className="text-slate-300 text-sm mt-1">
                {info.title} ({info.subtitle}) • Modus:{' '}
                <strong className="text-white">
                  {DIFFICULTY_LABELS[result.difficulty]}
                </strong>{' '}
                • {result.distanceMeters} m zurückgelegt
                {result.isNewHighscore && result.previousHighscore > 0 && (
                  <span className="text-amber-300">
                    {' '}
                    • Alter Rekord: {result.previousHighscore.toLocaleString('de-DE')}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Quick Stats */}
          <div className="grid grid-cols-3 gap-3 w-full lg:w-auto">
            <div className="px-4 py-3 rounded-2xl bg-slate-950/60 border border-white/10 text-center">
              <Coins className="w-5 h-5 text-amber-300 mx-auto mb-1" />
              <div className="font-display text-2xl font-bold text-white">
                {result.coins}
              </div>
              <div className="text-[11px] text-slate-400">Pins</div>
            </div>
            <div className="px-4 py-3 rounded-2xl bg-slate-950/60 border border-white/10 text-center">
              <Flame className="w-5 h-5 text-orange-400 mx-auto mb-1" />
              <div className="font-display text-2xl font-bold text-white">
                {result.maxCombo}x
              </div>
              <div className="text-[11px] text-slate-400">Max Combo</div>
            </div>
            <div className="px-4 py-3 rounded-2xl bg-slate-950/60 border border-white/10 text-center">
              <ShieldCheck className={`w-5 h-5 ${accentText} mx-auto mb-1`} />
              <div className="font-display text-2xl font-bold text-white">
                {result.dodged}
              </div>
              <div className="text-[11px] text-slate-400">
                {isRiver ? 'Gemeistert' : 'Ausgewichen'}
              </div>
            </div>
          </div>
        </div>

        {/* Highlight Polaroid Gallery */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div
              className={`flex items-center gap-2 ${accentText} font-bold text-sm uppercase tracking-wider`}
            >
              <Camera className="w-5 h-5" />
              <span>Deine Action-Highlight-Fotos ({result.photos.length})</span>
            </div>
            <span className="text-xs text-slate-400">
              Tippen zum Speichern oder Teilen
            </span>
          </div>

          {result.photos.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {result.photos.map((photo, idx) => (
                <div
                  key={photo.id}
                  className="group relative bg-white rounded-2xl p-2 shadow-2xl transition hover:-translate-y-1.5"
                  style={{
                    transform: `rotate(${idx % 2 === 0 ? -1.2 : 1.2}deg)`,
                  }}
                >
                  <img
                    src={photo.dataUrl}
                    alt={photo.caption}
                    className="w-full rounded-xl block"
                  />
                  <button
                    onClick={() => void highlightEngine.shareOrDownload(photo)}
                    className="mt-2 w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Share2 className={`w-4 h-4 ${accentText}`} />
                    <span>Foto speichern / teilen</span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="adventure-card rounded-2xl p-6 text-center text-slate-400 text-sm">
              {isRiver
                ? 'In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Wage mutige Sprünge über Rampen & Wasserfälle oder erreiche hohe Combos für automatische Schnappschüsse!'
                : 'In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Springe über blaue Schranken oder erreiche eine 5x-Combo für automatische Schnappschüsse!'}
            </div>
          )}
        </div>

        {/* Footer Actions (Gesture & Touch) */}
        <div className="flex flex-wrap items-center justify-center gap-4 pt-2 pb-6">
          <button
            data-gesture-target="true"
            onClick={onPlayAgain}
            className={`px-8 py-4 rounded-2xl bg-gradient-to-r ${ctaGradient} hover:brightness-110 text-slate-950 font-display font-bold text-2xl flex items-center gap-3 shadow-xl cursor-pointer`}
          >
            <RotateCcw className="w-6 h-6" />
            <span>Nochmal spielen</span>
          </button>

          <button
            data-gesture-target="true"
            onClick={onBackToHub}
            className="px-7 py-4 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/20 text-white font-display font-bold text-xl flex items-center gap-3 cursor-pointer"
          >
            <Home className="w-6 h-6 text-sky-300" />
            <span>Zurück zum Hub</span>
          </button>
        </div>
      </div>
    </div>
  );
};
