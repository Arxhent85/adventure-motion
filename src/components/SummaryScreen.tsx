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
    <div className="relative z-10 w-full h-[100dvh] overflow-hidden flex flex-col p-2 sm:p-4 lg:p-6 sm:pl-[23%] bg-transparent">
      <div className="flex-1 min-h-0 max-w-4xl w-full mx-auto flex flex-col justify-between gap-2 lg:gap-4">
        {/* Carved Wooden Expedition Logbook Header */}
        <header className="adv-wood-panel shrink-0 rounded-2xl lg:rounded-3xl px-3.5 sm:px-5 py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isRiver ? (
              <Waves className="w-5 h-5 sm:w-6 sm:h-6 text-[#7ed6ff] shrink-0" />
            ) : (
              <Mountain className="w-5 h-5 sm:w-6 sm:h-6 text-[#ffe36e] shrink-0" />
            )}
            <span
              className="adv-title-emboss-sm text-[#fff8e6] truncate"
              style={{ fontSize: 'clamp(0.95rem, 3.2vh, 1.75rem)' }}
            >
              EXPEDITIONS-LOGBUCH • {info.title.toUpperCase()}
            </span>
          </div>

          <span className="px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-[#3a1c08]/75 border border-[#f5c84c]/60 text-[10px] sm:text-xs font-extrabold uppercase text-[#ffe36e] shrink-0">
            {DIFFICULTY_LABELS[result.difficulty]} • {result.distanceMeters} m
          </span>
        </header>

        {/* Main Scrapbook Parchment Podium & Medal Card */}
        <div className="relative adv-parchment-card adv-map-lines adv-stitched shrink-0 rounded-2xl lg:rounded-3xl p-2.5 sm:p-4 lg:p-5 flex flex-row items-center justify-between gap-3 sm:gap-5 -rotate-[0.4deg]">
          <span
            aria-hidden="true"
            className="adv-tape -top-2 left-10 -rotate-2"
          />
          <span
            aria-hidden="true"
            className="adv-pin adv-pin-coral top-2 right-3"
          />

          <div className="relative z-10 flex items-center gap-3 sm:gap-4 min-w-0">
            <div
              className={`w-14 h-14 sm:w-18 sm:h-18 lg:w-22 lg:h-22 rounded-full bg-gradient-to-br ${medalStyle.bg} border-[3px] sm:border-4 ${medalStyle.ring} flex items-center justify-center shadow-xl shrink-0 animate-adv-stamp`}
            >
              <Award
                className={`w-7 h-7 sm:w-9 sm:h-9 lg:w-11 lg:h-11 ${medalStyle.text}`}
              />
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-[#7a441f] border-2 border-[#3a1c08] text-[#fff8e6] text-[10px] sm:text-xs font-extrabold uppercase tracking-wider">
                  {medalStyle.label}
                </span>
                {result.isNewHighscore ? (
                  <span className="adv-wax-seal text-[10px] sm:text-xs animate-adv-stamp">
                    <Trophy className="w-3 h-3" />
                    <span>NEUER REKORD!</span>
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#f5e6c4] border border-[#c99d62] text-[#7a441f] text-[10px] sm:text-xs font-extrabold inline-flex items-center gap-1">
                    <Trophy className="w-3 h-3 text-[#e88c14]" />
                    <span>Bestwert: {storedBest.toLocaleString('de-DE')}</span>
                  </span>
                )}
              </div>

              <h1
                className="adv-title-emboss text-[#ffe36e] leading-none mt-1"
                style={{ fontSize: 'clamp(1.4rem, 5.2vh, 3rem)' }}
              >
                {result.score.toLocaleString('de-DE')}{' '}
                <span
                  className="text-[#fff8e6]"
                  style={{ fontSize: 'clamp(0.8rem, 2.2vh, 1.25rem)' }}
                >
                  PUNKTE
                </span>
              </h1>
              {result.isNewHighscore && result.previousHighscore > 0 && (
                <p className="adv-short-hide text-[11px] font-extrabold text-[#15803d] mt-0.5">
                  Alter Rekord ({result.previousHighscore.toLocaleString('de-DE')}{' '}
                  Pkt.) geknackt!
                </p>
              )}
            </div>
          </div>

          {/* 3 Tactile Expedition Stat Stamps */}
          <div className="relative z-10 grid grid-cols-3 gap-1.5 sm:gap-2.5 shrink-0">
            <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2.5 rounded-xl sm:rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
              <Coins className="w-4 h-4 sm:w-5 sm:h-5 text-[#e88c14] mx-auto" />
              <div className="font-display text-base sm:text-xl lg:text-2xl text-[#3b200c] leading-tight">
                {result.coins}
              </div>
              <div className="text-[9px] sm:text-[11px] font-extrabold text-[#7a441f]">
                Pins
              </div>
            </div>
            <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2.5 rounded-xl sm:rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
              <Flame className="w-4 h-4 sm:w-5 sm:h-5 text-[#f05a28] mx-auto" />
              <div className="font-display text-base sm:text-xl lg:text-2xl text-[#3b200c] leading-tight">
                {result.maxCombo}x
              </div>
              <div className="text-[9px] sm:text-[11px] font-extrabold text-[#7a441f]">
                Combo
              </div>
            </div>
            <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2.5 rounded-xl sm:rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
              <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-[#15803d] mx-auto" />
              <div className="font-display text-base sm:text-xl lg:text-2xl text-[#3b200c] leading-tight">
                {result.dodged}
              </div>
              <div className="text-[9px] sm:text-[11px] font-extrabold text-[#7a441f]">
                {isRiver ? 'Gemeistert' : 'Ausgew.'}
              </div>
            </div>
          </div>
        </div>

        {/* Expedition Polaroid Photo Album — flex-1 min-h-0 so it NEVER scrolls */}
        <div className="relative adv-parchment-card adv-stitched flex-1 min-h-0 rounded-2xl lg:rounded-3xl p-2.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2.5 overflow-hidden">
          <span
            aria-hidden="true"
            className="adv-tape adv-tape-sky -top-2 right-12 rotate-2"
          />

          <div className="relative z-10 shrink-0 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[#3b200c] font-display text-sm sm:text-lg lg:text-xl">
              <Camera className="w-4 h-4 sm:w-5 sm:h-5 text-[#f05a28]" />
              <span>Expeditions-Fotoalbum ({result.photos.length})</span>
            </div>
            <span className="adv-stamp adv-stamp-gold">
              SCHNAPPSCHÜSSE
            </span>
          </div>

          {result.photos.length > 0 ? (
            <div className="relative z-10 flex-1 min-h-0 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 items-center pt-1">
              {result.photos.slice(0, 4).map((photo, idx) => (
                <div
                  key={photo.id}
                  className="adv-polaroid h-full max-h-[195px] flex flex-col justify-between gap-1 min-h-0"
                  style={{
                    transform: `rotate(${idx % 2 === 0 ? -1.4 : 1.4}deg)`,
                  }}
                >
                  <div className="flex-1 min-h-0 overflow-hidden rounded border border-[#dfcca6]">
                    <img
                      src={photo.dataUrl}
                      alt={photo.caption}
                      className="w-full h-full object-cover block"
                    />
                  </div>
                  <div className="text-[10px] sm:text-xs font-extrabold text-[#3b200c] text-center truncate px-0.5 shrink-0">
                    {photo.caption}
                  </div>
                  <button
                    type="button"
                    onClick={() => void highlightEngine.shareOrDownload(photo)}
                    className="adv-btn adv-btn-sky w-full py-1 text-[10px] sm:text-xs shrink-0"
                  >
                    <Share2 className="w-3 h-3" />
                    <span>Teilen</span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center rounded-2xl px-4 py-2 bg-[#f5e6c4]/70 border-2 border-dashed border-[#c99d62] text-center text-[#6f4627] font-bold text-xs sm:text-sm">
              {isRiver
                ? 'In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Wage mutige Sprünge über Rampen & Wasserfälle oder erreiche hohe Combos!'
                : 'In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Springe über blaue Schranken oder erreiche eine 5x-Combo!'}
            </div>
          )}
        </div>

        {/* Footer Physical Arcade Buttons */}
        <div className="shrink-0 flex items-center justify-center gap-2.5 sm:gap-4">
          <button
            type="button"
            data-gesture-target="true"
            onClick={onPlayAgain}
            className="adv-btn adv-btn-gold px-5 sm:px-8 py-2 sm:py-3.5"
            style={{ fontSize: 'clamp(0.95rem, 2.8vh, 1.45rem)' }}
          >
            <RotateCcw className="w-4 h-4 sm:w-6 sm:h-6" />
            <span>NOCHMAL SPIELEN</span>
          </button>

          <button
            type="button"
            data-gesture-target="true"
            onClick={onBackToHub}
            className="adv-btn adv-btn-wood px-4 sm:px-7 py-2 sm:py-3.5"
            style={{ fontSize: 'clamp(0.9rem, 2.5vh, 1.25rem)' }}
          >
            <Home className="w-4 h-4 sm:w-5 sm:h-5 text-[#ffe36e]" />
            <span>ZURÜCK ZUM BASECAMP</span>
          </button>
        </div>
      </div>
    </div>
  );
};
