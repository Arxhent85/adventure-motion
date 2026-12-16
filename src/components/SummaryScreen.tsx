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
  Droplets,
  Zap,
  Sparkles,
  Users,
  Crown,
} from 'lucide-react';
import {
  DIFFICULTY_LABELS,
  getDisciplineInfo,
  loadHighscore,
  type AvatarPreset,
  type MedalTier,
  type PlayableDisciplineId,
  type RunResult,
} from '../types/game';
import { highlightEngine } from '../photos/HighlightEngine';

interface SummaryScreenProps {
  result: RunResult;
  discipline?: PlayableDisciplineId;
  player1Avatar?: AvatarPreset;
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

function DisciplineSummaryIcon({
  discipline,
  className = 'w-5 h-5 sm:w-6 sm:h-6 shrink-0',
}: {
  discipline: PlayableDisciplineId;
  className?: string;
}) {
  switch (discipline) {
    case 'river-rush':
      return <Waves className={`${className} text-[#7ed6ff]`} />;
    case '20000-leaks':
      return <Droplets className={`${className} text-[#60a5fa]`} />;
    case 'rallyball':
      return <Zap className={`${className} text-[#fb7185]`} />;
    case 'space-pop':
      return <Sparkles className={`${className} text-[#e879f9]`} />;
    default:
      return <Mountain className={`${className} text-[#ffe36e]`} />;
  }
}

export const SummaryScreen: React.FC<SummaryScreenProps> = ({
  result,
  discipline,
  player1Avatar,
  onPlayAgain,
  onBackToHub,
}) => {
  const activeDiscipline: PlayableDisciplineId =
    result.discipline ?? discipline ?? 'reflex-ridge';
  const info = getDisciplineInfo(activeDiscipline);
  const isRiver = activeDiscipline === 'river-rush';
  const isTwoPlayer = result.playerMode === 2;
  const isCoopBoat = isTwoPlayer && isRiver;
  const medalStyle = MEDAL_STYLES[result.medal];

  const p1Score = result.score;
  const p2Score = result.player2Score ?? 0;
  const teamScore = result.teamScore ?? (isTwoPlayer ? p1Score + p2Score : p1Score);
  const displayMainScore = isTwoPlayer ? teamScore : p1Score;

  const p1Name = result.coopResult?.player1Avatar.name ?? player1Avatar?.name ?? 'Spieler 1';
  const p2Name =
    result.coopResult?.player2Avatar?.name ??
    result.player2Avatar?.name ??
    'Spieler 2';
  const winner =
    result.coopResult?.winner ??
    (isCoopBoat ? 'coop' : p1Score > p2Score ? 0 : p2Score > p1Score ? 1 : 'tie');

  const storedBest = Math.max(
    displayMainScore,
    result.previousHighscore,
    loadHighscore(activeDiscipline, result.difficulty)
  );

  return (
    <div className="relative z-10 w-full h-[100dvh] overflow-hidden flex flex-col p-2 sm:p-4 lg:p-6 sm:pl-[23%] bg-transparent">
      <div className="flex-1 min-h-0 max-w-4xl w-full mx-auto flex flex-col justify-between gap-2 lg:gap-3.5">
        {/* Carved Wooden Expedition Logbook Header */}
        <header className="adv-wood-panel shrink-0 rounded-2xl lg:rounded-3xl px-3.5 sm:px-5 py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <DisciplineSummaryIcon discipline={activeDiscipline} />
            <span
              className="adv-title-emboss-sm text-[#fff8e6] truncate"
              style={{ fontSize: 'clamp(0.9rem, 3vh, 1.7rem)' }}
            >
              EXPEDITIONS-LOGBUCH • {info.title.toUpperCase()}
            </span>
          </div>

          <span className="px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-[#3a1c08]/75 border border-[#f5c84c]/60 text-[10px] sm:text-xs font-extrabold uppercase text-[#ffe36e] shrink-0">
            {isTwoPlayer ? (isCoopBoat ? '2P COOP • ' : '2P DUEL • ') : ''}
            {DIFFICULTY_LABELS[result.difficulty]}
            {result.distanceMeters > 0 ? ` • ${result.distanceMeters} m` : ''}
          </span>
        </header>

        {/* Main Scrapbook Parchment Podium & Medal Card */}
        <div className="relative adv-parchment-card adv-map-lines adv-stitched shrink-0 rounded-2xl lg:rounded-3xl p-2.5 sm:p-4 lg:p-5 flex flex-col gap-2.5 -rotate-[0.35deg]">
          <span
            aria-hidden="true"
            className="adv-tape -top-2 left-10 -rotate-2"
          />
          <span
            aria-hidden="true"
            className="adv-pin adv-pin-coral top-2 right-3"
          />

          <div className="relative z-10 flex flex-row items-center justify-between gap-3 sm:gap-5">
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div
                className={`w-14 h-14 sm:w-18 sm:h-18 lg:w-20 lg:h-20 rounded-full bg-gradient-to-br ${medalStyle.bg} border-[3px] sm:border-4 ${medalStyle.ring} flex items-center justify-center shadow-xl shrink-0 animate-adv-stamp`}
              >
                <Award
                  className={`w-7 h-7 sm:w-9 sm:h-9 lg:w-10 lg:h-10 ${medalStyle.text}`}
                />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#7a441f] border-2 border-[#3a1c08] text-[#fff8e6] text-[10px] sm:text-xs font-extrabold uppercase tracking-wider">
                    {medalStyle.label}
                  </span>
                  {isCoopBoat && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#22b155] border-2 border-[#0c5425] text-white text-[10px] sm:text-xs font-black uppercase inline-flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      <span>2P COOP-TEAM!</span>
                    </span>
                  )}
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
                  style={{ fontSize: 'clamp(1.35rem, 4.8vh, 2.8rem)' }}
                >
                  {displayMainScore.toLocaleString('de-DE')}{' '}
                  <span
                    className="text-[#fff8e6]"
                    style={{ fontSize: 'clamp(0.75rem, 2vh, 1.15rem)' }}
                  >
                    {isTwoPlayer ? 'TEAM-ABENTEUERPUNKTE' : 'PUNKTE'}
                  </span>
                </h1>
              </div>
            </div>

            {/* 3 Tactile Expedition Stat Stamps */}
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5 shrink-0">
              <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
                <Coins className="w-4 h-4 sm:w-5 sm:h-5 text-[#e88c14] mx-auto" />
                <div className="font-display text-base sm:text-xl text-[#3b200c] leading-tight">
                  {result.coins}
                </div>
                <div className="text-[9px] sm:text-[10px] font-extrabold text-[#7a441f]">
                  Pins
                </div>
              </div>
              <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
                <Flame className="w-4 h-4 sm:w-5 sm:h-5 text-[#f05a28] mx-auto" />
                <div className="font-display text-base sm:text-xl text-[#3b200c] leading-tight">
                  {result.maxCombo}x
                </div>
                <div className="text-[9px] sm:text-[10px] font-extrabold text-[#7a441f]">
                  Combo
                </div>
              </div>
              <div className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-[#f5e6c4] border-2 border-[#c99d62] text-center shadow-inner">
                <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-[#15803d] mx-auto" />
                <div className="font-display text-base sm:text-xl text-[#3b200c] leading-tight">
                  {result.dodged}
                </div>
                <div className="text-[9px] sm:text-[10px] font-extrabold text-[#7a441f]">
                  Gemeistert
                </div>
              </div>
            </div>
          </div>

          {/* 2P Splitscreen P1 vs P2 Comparison Bar */}
          {isTwoPlayer && !isCoopBoat && (
            <div className="relative z-10 grid grid-cols-2 gap-2 pt-2 border-t-2 border-dashed border-[#c99d62]/60">
              <div
                className={`rounded-xl px-3 py-1.5 border-2 flex items-center justify-between gap-2 ${
                  winner === 0
                    ? 'bg-[#e0f7ff] border-[#0284c7] ring-2 ring-[#ffc82c]'
                    : 'bg-[#f5e6c4]/80 border-[#c99d62]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#0284c7] text-white font-display text-[10px]">
                    P1
                  </span>
                  <span className="font-display text-xs sm:text-sm text-[#3b200c] truncate">
                    {p1Name}
                  </span>
                  {winner === 0 && (
                    <Crown className="w-4 h-4 text-[#e88c14] shrink-0" />
                  )}
                </div>
                <span className="font-display text-sm sm:text-lg text-[#0b6fb8]">
                  {p1Score.toLocaleString('de-DE')}
                </span>
              </div>

              <div
                className={`rounded-xl px-3 py-1.5 border-2 flex items-center justify-between gap-2 ${
                  winner === 1
                    ? 'bg-[#fff0e0] border-[#ea580c] ring-2 ring-[#ffc82c]'
                    : 'bg-[#f5e6c4]/80 border-[#c99d62]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#ea580c] text-white font-display text-[10px]">
                    P2
                  </span>
                  <span className="font-display text-xs sm:text-sm text-[#3b200c] truncate">
                    {p2Name}
                  </span>
                  {winner === 1 && (
                    <Crown className="w-4 h-4 text-[#e88c14] shrink-0" />
                  )}
                </div>
                <span className="font-display text-sm sm:text-lg text-[#c93a10]">
                  {p2Score.toLocaleString('de-DE')}
                </span>
              </div>
            </div>
          )}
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
            <span className="adv-stamp adv-stamp-gold">SCHNAPPSCHÜSSE</span>
          </div>

          {result.photos.length > 0 ? (
            <div className="relative z-10 flex-1 min-h-0 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 items-center pt-1">
              {result.photos.slice(0, 4).map((photo, idx) => (
                <div
                  key={photo.id}
                  className="adv-polaroid h-full max-h-[185px] flex flex-col justify-between gap-1 min-h-0"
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
              In diesem Lauf wurden noch keine Action-Fotos ausgelöst. Erreiche
              hohe Combos oder meistere epische Momente für automatische
              Schnappschüsse!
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
