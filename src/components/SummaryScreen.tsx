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
    bg: 'from-[#7ed6ff] via-[#fff8e6] to-[#38bdf8]',
    text: 'text-[#0b4f82]',
    ring: 'border-[#0b6fb8]',
  },
  gold: {
    label: 'GOLD-MEDAILLE',
    bg: 'from-[#ffe36e] via-[#ffc82c] to-[#e88c14]',
    text: 'text-[#3b200c]',
    ring: 'border-[#8f4904]',
  },
  silver: {
    label: 'SILBER-MEDAILLE',
    bg: 'from-[#f8fafc] via-[#cbd5e1] to-[#94a3b8]',
    text: 'text-[#1e293b]',
    ring: 'border-[#475569]',
  },
  bronze: {
    label: 'BRONZE-MEDAILLE',
    bg: 'from-[#f59e0b] via-[#c26120] to-[#7c2d12]',
    text: 'text-[#fff8e6]',
    ring: 'border-[#522b11]',
  },
  none: {
    label: 'ABENTEUER ABGESCHLOSSEN',
    bg: 'from-[#9b5a2a] to-[#522b11]',
    text: 'text-[#ffe36e]',
    ring: 'border-[#3a1c08]',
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

  return (
    <div className="relative z-10 w-full h-full overflow-y-auto p-4 sm:p-6 lg:pl-[23%] bg-transparent">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Carved Wooden Expedition Logbook Header */}
        <div className="adv-wood-panel rounded-3xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {isRiver ? (
              <Waves className="w-6 h-6 text-[#7ed6ff]" />
            ) : (
              <Mountain className="w-6 h-6 text-[#ffe36e]" />
            )}
            <span className="adv-title-emboss-sm text-2xl sm:text-3xl text-[#fff8e6]">
              EXPEDITIONS-LOGBUCH • {info.title.toUpperCase()}
            </span>
          </div>

          <span className="px-3 py-1 rounded-full bg-[#3a1c08]/75 border border-[#f5c84c]/60 text-xs font-extrabold uppercase text-[#ffe36e]">
            {DIFFICULTY_LABELS[result.difficulty]} • {result.distanceMeters} m
          </span>
        </div>

        {/* Main Parchment Podium & Medal Card */}
        <div className="adv-parchment-card rounded-3xl p-5 sm:p-7 flex flex-col lg:flex-row items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-center gap-5 text-center sm:text-left">
            <div
              className={`w-24 h-24 rounded-full bg-gradient-to-br ${medalStyle.bg} border-4 ${medalStyle.ring} flex items-center justify-center shadow-2xl shrink-0 animate-adv-stamp`}
            >
              <Award className={`w-12 h-12 ${medalStyle.text}`} />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <span className="px-3 py-1 rounded-full bg-[#7a441f] border-2 border-[#3a1c08] text-[#fff8e6] text-xs font-extrabold uppercase tracking-wider">
                  {medalStyle.label}
                </span>
                {result.isNewHighscore ? (
                  <span className="px-3 py-1 rounded-full bg-[#ffc82c] border-2 border-[#8f4904] text-[#3b200c] text-xs font-black uppercase tracking-wider flex items-center gap-1 shadow animate-adv-stamp">
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Neuer Rekord!</span>
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-full bg-[#f5e6c4] border-2 border-[#c99d62] text-[#7a441f] text-xs font-extrabold flex items-center gap-1">
                    <Trophy className="w-3.5 h-3.5 text-[#e88c14]" />
                    <span>Bestwert: {storedBest.toLocaleString('de-DE')}</span>
                  </span>
                )}
              </div>

              <h1 className="adv-title-emboss text-4xl sm:text-5xl text-[#ffe36e] mt-2">
                {result.score.toLocaleString('de-DE')}{' '}
                <span className="text-xl text-[#fff8e6]">PUNKTE</span>
              </h1>
              {result.isNewHighscore && result.previousHighscore > 0 && (
                <p className="text-xs font-extrabold text-[#15803d] mt-1">
                  Alter Rekord ({result.previousHighscore.toLocaleString('de-DE')}{' '}
                  Pkt.) geknackt!
                </p>
              )}
            </div>
          </div>

          {/* 3 Tactile Expedition Stat Stamps */}
          <div className="grid grid-cols-3 gap-2.5 w-full lg:w-auto">
            <div className="px-4 py-3 rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
              <Coins className="w-5 h-5 text-[#e88c14] mx-auto mb-1" />
              <div className="font-display text-2xl text-[#3b200c]">
                {result.coins}
              </div>
              <div className="text-[11px] font-extrabold text-[#7a441f]">
                Pins
              </div>
            </div>
            <div className="px-4 py-3 rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
              <Flame className="w-5 h-5 text-[#f05a28] mx-auto mb-1" />
              <div className="font-display text-2xl text-[#3b200c]">
                {result.maxCombo}x
              </div>
              <div className="text-[11px] font-extrabold text-[#7a441f]">
                Max Combo
              </div>
            </div>
            <div className="px-4 py-3 rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
              <ShieldCheck className="w-5 h-5 text-[#15803d] mx-auto mb-1" />
              <div className="font-display text-2xl text-[#3b200c]">
                {result.dodged}
              </div>
              <div className="text-[11px] font-extrabold text-[#7a441f]">
                {isRiver ? 'Gemeistert' : 'Ausgewichen'}
              </div>
            </div>
          </div>
        </div>

        {/* Expedition Polaroid Photo Album */}
        <div className="adv-parchment-card rounded-3xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#3b200c] font-display text-xl">
              <Camera className="w-5 h-5 text-[#f05a28]" />
              <span>Expeditions-Fotoalbum ({result.photos.length})</span>
            </div>
            <span className="text-xs font-extrabold text-[#7a441f]">
              Tippen zum Speichern oder Teilen
            </span>
          </div>

          {result.photos.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-2">
              {result.photos.map((photo, idx) => (
                <div
                  key={photo.id}
                  className="adv-polaroid flex flex-col justify-between gap-2"
                  style={{
                    transform: `rotate(${idx % 2 === 0 ? -1.8 : 1.8}deg)`,
                  }}
                >
                  <img
                    src={photo.dataUrl}
                    alt={photo.caption}
                    className="w-full rounded-md block border border-[#dfcca6]"
                  />
                  <div className="text-xs font-extrabold text-[#3b200c] text-center truncate px-1">
                    {photo.caption}
                  </div>
                  <button
                    onClick={() => void highlightEngine.shareOrDownload(photo)}
                    className="adv-btn adv-btn-sky w-full py-2 text-xs"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Speichern / Teilen</span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl p-5 bg-[#f5e6c4]/70 border-2 border-dashed border-[#c99d62] text-center text-[#6f4627] font-bold text-sm">
              {isRiver
                ? 'In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Wage mutige Sprünge über Rampen & Wasserfälle oder erreiche hohe Combos für automatische Schnappschüsse!'
                : 'In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Springe über blaue Schranken oder erreiche eine 5x-Combo für automatische Schnappschüsse!'}
            </div>
          )}
        </div>

        {/* Footer Physical Arcade Buttons */}
        <div className="flex flex-wrap items-center justify-center gap-4 pt-1 pb-6">
          <button
            data-gesture-target="true"
            onClick={onPlayAgain}
            className="adv-btn adv-btn-gold px-8 py-4 text-2xl"
          >
            <RotateCcw className="w-6 h-6" />
            <span>NOCHMAL SPIELEN</span>
          </button>

          <button
            data-gesture-target="true"
            onClick={onBackToHub}
            className="adv-btn adv-btn-wood px-7 py-4 text-xl"
          >
            <Home className="w-6 h-6 text-[#ffe36e]" />
            <span>ZURÜCK ZUM BASECAMP</span>
          </button>
        </div>
      </div>
    </div>
  );
};
