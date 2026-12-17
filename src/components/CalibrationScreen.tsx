import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  ArrowRight,
  UserCheck,
  Users,
  ArrowLeft,
  AlertTriangle,
} from 'lucide-react';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import type { PlayerMode, Stance, ZoneStatus } from '../types/game';
import { CameraPiP } from './CameraPiP';

interface CalibrationScreenProps {
  onComplete: () => void;
  onBack: () => void;
  playerMode?: PlayerMode;
}

function isZoneSafe(status?: ZoneStatus): boolean {
  return !status || status === 'ok';
}

function isZoneViolation(status?: ZoneStatus): boolean {
  return status === 'too-center' || status === 'too-edge';
}

const PlayerSilhouetteSvg: React.FC<{ active: boolean; color: string }> = ({
  active,
  color,
}) => (
  <svg
    viewBox="0 0 80 120"
    className={`w-9 h-12 sm:w-12 sm:h-16 transition-opacity duration-200 ${
      active ? 'opacity-90' : 'opacity-50'
    }`}
    fill="none"
    aria-hidden="true"
  >
    <circle
      cx="40"
      cy="22"
      r="12"
      stroke={color}
      strokeWidth="3.5"
      strokeDasharray={active ? undefined : '5 4'}
    />
    <path
      d="M16 58 C16 42 64 42 64 58 L58 76 L54 112 M26 112 L22 76 L16 58"
      stroke={color}
      strokeWidth="3.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={active ? undefined : '6 4'}
    />
  </svg>
);

export const CalibrationScreen: React.FC<CalibrationScreenProps> = ({
  onComplete,
  onBack,
  playerMode = 1,
}) => {
  const is2P = playerMode === 2;
  const [p1Detected, setP1Detected] = useState(false);
  const [p2Detected, setP2Detected] = useState(false);
  const [p1Stance, setP1Stance] = useState<Stance>('standing');
  const [p2Stance, setP2Stance] = useState<Stance>('standing');
  const [p1ZoneStatus, setP1ZoneStatus] = useState<ZoneStatus | undefined>(undefined);
  const [p2ZoneStatus, setP2ZoneStatus] = useState<ZoneStatus | undefined>(undefined);
  const [p1ZoneMessage, setP1ZoneMessage] = useState<string | undefined>(undefined);
  const [p2ZoneMessage, setP2ZoneMessage] = useState<string | undefined>(undefined);
  const [handSynced, setHandSynced] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    poseEngine.setPlayerMode(playerMode);
  }, [playerMode]);

  useEffect(() => {
    let stableMs = 0;
    let lastTs = performance.now();

    const unsub = poseEngine.onUpdate((p1Pose) => {
      const now = performance.now();
      const dt = now - lastTs;
      lastTs = now;

      const p2Pose = is2P ? poseEngine.getPlayerPose(1) : null;

      setP1Detected(p1Pose.detected);
      setP1Stance(p1Pose.stance);
      setP1ZoneStatus(p1Pose.zoneStatus);
      setP1ZoneMessage(p1Pose.zoneMessage);

      setP2Detected(Boolean(p2Pose?.detected));
      setP2Stance(p2Pose?.stance ?? 'standing');
      setP2ZoneStatus(p2Pose?.zoneStatus);
      setP2ZoneMessage(p2Pose?.zoneMessage);

      if (!p1Pose.demoMode && p1Pose.cursorSynced) {
        setHandSynced(true);
      }

      if (done) return;

      // Pre-start play-area check: both players must be detected, standing, and inside their safe zone
      const p1Ready =
        p1Pose.detected &&
        p1Pose.stance === 'standing' &&
        isZoneSafe(p1Pose.zoneStatus);
      const p2Ready =
        !is2P ||
        Boolean(
          p2Pose?.detected &&
            p2Pose?.stance === 'standing' &&
            isZoneSafe(p2Pose?.zoneStatus)
        );

      if (p1Ready && p2Ready) {
        stableMs += dt;
        const pct = Math.min(1, stableMs / 1800);
        setHoldProgress(pct);
        if (pct >= 1) {
          poseEngine.calibrate();
          poseEngine.syncHandAnchor(0);
          soundEngine.playSelect();
          setDone(true);
          window.setTimeout(() => {
            onComplete();
          }, 550);
        }
      } else {
        stableMs = Math.max(0, stableMs - dt * 1.5);
        setHoldProgress(Math.min(1, stableMs / 1800));
      }
    });

    return () => unsub();
  }, [done, is2P, onComplete]);

  const handleManualCalibrate = () => {
    poseEngine.calibrate();
    poseEngine.syncHandAnchor(0);
    soundEngine.playSelect();
    onComplete();
  };

  const p1ZoneOk = isZoneSafe(p1ZoneStatus);
  const p2ZoneOk = isZoneSafe(p2ZoneStatus);
  const p1Bad = p1Detected && isZoneViolation(p1ZoneStatus);
  const p2Bad = is2P && p2Detected && isZoneViolation(p2ZoneStatus);
  const anyZoneIssue = p1Bad || p2Bad;
  const anyCenterIntrusion =
    (p1Detected && p1ZoneStatus === 'too-center') ||
    (is2P && p2Detected && p2ZoneStatus === 'too-center');

  const p1Ready = p1Detected && p1Stance === 'standing' && p1ZoneOk;
  const p2Ready = !is2P || (p2Detected && p2Stance === 'standing' && p2ZoneOk);
  const allReady = p1Ready && p2Ready;
  const allDetected = is2P ? p1Detected && p2Detected : p1Detected;

  const coachingBanner = (() => {
    if (done) {
      return is2P ? 'Beide perfekt erkannt!' : 'Perfekt erkannt!';
    }
    if (anyZoneIssue) {
      const msgs: string[] = [];
      if (p1Bad) {
        msgs.push(
          p1ZoneMessage ||
            (p1ZoneStatus === 'too-center'
              ? 'Spieler 1 etwas nach links'
              : 'Spieler 1 etwas weiter ins Bild')
        );
      }
      if (p2Bad) {
        msgs.push(
          p2ZoneMessage ||
            (p2ZoneStatus === 'too-center'
              ? 'Spieler 2 etwas nach rechts'
              : 'Spieler 2 etwas weiter ins Bild')
        );
      }
      return msgs.join(' • ');
    }
    if (is2P) {
      if (!p1Detected && !p2Detected) {
        return 'Beide Spieler links & rechts ins Bild stellen';
      }
      if (!p1Detected) return 'Spieler 1 bitte in die linke Zone stellen';
      if (!p2Detected) return 'Spieler 2 bitte in die rechte Zone stellen';
      if (p1Stance !== 'standing' || p2Stance !== 'standing') {
        return 'Beide bitte aufrecht hinstellen';
      }
      return 'Beide im Bild – ruhig stehen, wir messen ein!';
    }
    if (!p1Detected) return 'Stell dich mittig ins Kamerabild';
    if (p1Stance !== 'standing') return 'Bitte aufrecht hinstellen';
    return 'Super im Bild – ruhig stehen, wir messen ein!';
  })();

  const p1BoxBadge = p1Bad
    ? p1ZoneStatus === 'too-center'
      ? '← Nach links'
      : '→ Weiter rein'
    : p1Ready
      ? 'Bereit ✓'
      : p1Detected
        ? 'Aufrecht stehen'
        : 'Warte...';

  const p2BoxBadge = p2Bad
    ? p2ZoneStatus === 'too-center'
      ? 'Nach rechts →'
      : 'Weiter rein ←'
    : p2Ready
      ? 'Bereit ✓'
      : p2Detected
        ? 'Aufrecht stehen'
        : 'Warte...';

  return (
    <div className="relative z-10 w-full h-[100dvh] flex flex-col items-center justify-center p-2 sm:p-4 lg:p-5 overflow-hidden bg-transparent">
      <div className="max-w-3xl w-full max-h-full flex flex-col justify-center gap-1.5 sm:gap-3 min-h-0">
        {/* Carved Wooden Sign Header */}
        <div className="adv-wood-panel shrink-0 rounded-2xl lg:rounded-3xl px-3.5 sm:px-6 py-1.5 sm:py-2.5 text-center">
          <div className="inline-flex items-center gap-1.5 text-[#ffe36e] font-extrabold text-[10px] sm:text-xs uppercase tracking-widest">
            {is2P ? (
              <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            ) : (
              <UserCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            )}
            <span>
              {is2P
                ? '2-Spieler Play-Area Check • 2 Sekunden'
                : 'Expeditions-Check • 2 Sekunden'}
            </span>
          </div>
          <h2
            className="adv-title-emboss-sm text-[#fff8e6] leading-tight mt-0.5 truncate"
            style={{ fontSize: 'clamp(1.05rem, 3.9vh, 2.15rem)' }}
          >
            {done
              ? is2P
                ? 'Beide perfekt erkannt!'
                : 'Perfekt erkannt!'
              : anyZoneIssue
                ? 'Play-Area kurz korrigieren!'
                : allReady
                  ? 'Ruhig stehen bleiben...'
                  : is2P
                    ? 'Stellt euch nebeneinander ins Bild'
                    : 'Stell dich ins Kamerabild'}
          </h2>
        </div>

        {/* Warm Scrapbook Parchment Calibration Card — switches to 2-column horizontal row on short landscape (<=520px height) */}
        <div className="relative adv-parchment-card adv-map-lines adv-stitched flex-1 min-h-0 rounded-2xl lg:rounded-3xl p-2.5 sm:p-4 lg:p-5 flex flex-col [@media(max-height:520px)]:flex-row items-center justify-center gap-2.5 sm:gap-4 text-center [@media(max-height:520px)]:text-left">
          <span
            aria-hidden="true"
            className="adv-tape adv-tape-emerald -top-2.5 left-12 -rotate-2"
          />
          <span
            aria-hidden="true"
            className="adv-pin adv-pin-gold top-2.5 right-3"
          />

          {/* Live Camera + 1P / 2P Silhouette Guide Overlay */}
          <div className="relative z-10 flex justify-center items-center shrink-0">
            <div className="relative p-1.5 sm:p-2 rounded-2xl bg-[#522b11] border-[3px] border-[#3a1c08] shadow-xl">
              <div className="relative">
                <CameraPiP
                  visible
                  size="lg"
                  playerMode={playerMode}
                  className="!w-[240px] sm:!w-[340px] lg:!w-[460px] [@media(max-height:520px)]:!w-[255px]"
                />

                {/* Silhouette Zone Guides aligned with 0.02..0.47 (center 0.26) / 0.47..0.53 / 0.53..0.98 (center 0.74) */}
                {is2P ? (
                  <div className="pointer-events-none absolute inset-0 z-20">
                    {/* P1 Left Zone Box (0.02..0.47) */}
                    <div
                      className={`absolute left-[2%] w-[45%] top-[8%] bottom-[9%] rounded-xl border-2 border-dashed transition-colors ${
                        p1Bad
                          ? 'border-rose-400 bg-rose-500/15 animate-pulse'
                          : p1Ready
                            ? 'border-cyan-300 bg-cyan-400/10'
                            : 'border-lime-300/60 bg-black/10'
                      }`}
                    />
                    {/* P1 Target Center Alignment Guide at exact 26% (0.26) */}
                    <div className="absolute left-[26%] -translate-x-1/2 top-[8%] bottom-[9%] w-[40%] flex flex-col items-center justify-between py-1 px-1">
                      <div
                        aria-hidden="true"
                        className={`absolute inset-y-4 left-1/2 -translate-x-1/2 border-l-2 border-dashed ${
                          p1Bad
                            ? 'border-rose-400/75'
                            : p1Ready
                              ? 'border-cyan-300/80'
                              : 'border-cyan-200/50'
                        }`}
                      />
                      <span
                        className={`relative z-10 px-1.5 py-0.5 rounded-full text-[8px] sm:text-[10px] font-black uppercase tracking-wide whitespace-nowrap ${
                          p1Bad
                            ? 'bg-rose-600 text-white'
                            : p1Ready
                              ? 'bg-cyan-400 text-[#083344]'
                              : 'bg-black/65 text-lime-200'
                        }`}
                      >
                        Spieler 1 Links
                      </span>
                      <div className="relative z-10 flex flex-col items-center">
                        <PlayerSilhouetteSvg
                          active={p1Ready}
                          color={p1Bad ? '#fda4af' : p1Ready ? '#22d3ee' : '#bef264'}
                        />
                        <div
                          className={`-mt-1 w-9 sm:w-12 h-2 rounded-full border border-dashed ${
                            p1Bad
                              ? 'border-rose-300 bg-rose-500/30'
                              : p1Ready
                                ? 'border-cyan-300 bg-cyan-400/25'
                                : 'border-cyan-200/60 bg-cyan-300/10'
                          }`}
                        />
                      </div>
                      <span
                        className={`relative z-10 text-[8px] sm:text-[9px] font-extrabold drop-shadow px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                          p1Bad
                            ? 'bg-rose-700/90 text-yellow-200'
                            : p1Ready
                              ? 'bg-emerald-700/80 text-white'
                              : 'bg-black/55 text-white'
                        }`}
                      >
                        {p1BoxBadge}
                      </span>
                    </div>

                    {/* 6% Center Safety Buffer Highlight (0.47..0.53) */}
                    <div
                      className={`absolute left-[47%] w-[6%] top-[7%] bottom-[8%] border-x border-dashed transition-colors ${
                        anyCenterIntrusion
                          ? 'border-yellow-300 bg-red-500/35 animate-pulse'
                          : 'border-amber-300/55 bg-red-500/10'
                      }`}
                    />

                    {/* P2 Right Zone Box (0.53..0.98) */}
                    <div
                      className={`absolute left-[53%] w-[45%] top-[8%] bottom-[9%] rounded-xl border-2 border-dashed transition-colors ${
                        p2Bad
                          ? 'border-rose-400 bg-rose-500/15 animate-pulse'
                          : p2Ready
                            ? 'border-orange-400 bg-orange-500/10'
                            : 'border-orange-300/60 bg-black/10'
                      }`}
                    />
                    {/* P2 Target Center Alignment Guide at exact 74% (0.74) */}
                    <div className="absolute left-[74%] -translate-x-1/2 top-[8%] bottom-[9%] w-[40%] flex flex-col items-center justify-between py-1 px-1">
                      <div
                        aria-hidden="true"
                        className={`absolute inset-y-4 left-1/2 -translate-x-1/2 border-l-2 border-dashed ${
                          p2Bad
                            ? 'border-rose-400/75'
                            : p2Ready
                              ? 'border-orange-300/80'
                              : 'border-orange-200/50'
                        }`}
                      />
                      <span
                        className={`relative z-10 px-1.5 py-0.5 rounded-full text-[8px] sm:text-[10px] font-black uppercase tracking-wide whitespace-nowrap ${
                          p2Bad
                            ? 'bg-rose-600 text-white'
                            : p2Ready
                              ? 'bg-orange-400 text-[#2b1002]'
                              : 'bg-black/65 text-orange-200'
                        }`}
                      >
                        Spieler 2 Rechts
                      </span>
                      <div className="relative z-10 flex flex-col items-center">
                        <PlayerSilhouetteSvg
                          active={p2Ready}
                          color={p2Bad ? '#fda4af' : p2Ready ? '#fb923c' : '#fed7aa'}
                        />
                        <div
                          className={`-mt-1 w-9 sm:w-12 h-2 rounded-full border border-dashed ${
                            p2Bad
                              ? 'border-rose-300 bg-rose-500/30'
                              : p2Ready
                                ? 'border-orange-300 bg-orange-400/25'
                                : 'border-orange-200/60 bg-orange-300/10'
                          }`}
                        />
                      </div>
                      <span
                        className={`relative z-10 text-[8px] sm:text-[9px] font-extrabold drop-shadow px-1.5 py-0.5 rounded-full whitespace-nowrap ${
                          p2Bad
                            ? 'bg-rose-700/90 text-yellow-200'
                            : p2Ready
                              ? 'bg-emerald-700/80 text-white'
                              : 'bg-black/55 text-white'
                        }`}
                      >
                        {p2BoxBadge}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    <div
                      className={`w-[58%] h-[82%] rounded-2xl border-2 border-dashed flex flex-col items-center justify-between py-1.5 transition-colors ${
                        p1Bad
                          ? 'border-rose-400 bg-rose-500/15 animate-pulse'
                          : p1Ready
                            ? 'border-emerald-400/85 bg-emerald-500/5'
                            : 'border-amber-200/55 bg-black/10'
                      }`}
                    >
                      <span className="px-2 py-0.5 rounded-full bg-black/55 text-[9px] sm:text-[10px] font-extrabold text-amber-100 uppercase tracking-wider">
                        {p1Bad
                          ? 'Bitte mittig stellen'
                          : p1Ready
                            ? 'Abenteurer erkannt'
                            : 'Mitte'}
                      </span>
                      <PlayerSilhouetteSvg
                        active={p1Ready}
                        color={p1Bad ? '#fda4af' : p1Ready ? '#4ade80' : '#fde68a'}
                      />
                      <span className="h-2" />
                    </div>
                  </div>
                )}
              </div>
            </div>
            {done && (
              <div className="absolute inset-0 z-30 flex items-center justify-center">
                <div className="adv-btn adv-btn-emerald px-5 py-2.5 text-lg sm:text-2xl animate-adv-stamp pointer-events-none">
                  <CheckCircle2 className="w-6 h-6" />
                  <span>KALIBRIERT!</span>
                </div>
              </div>
            )}
          </div>

          {/* Right / Bottom column: Coaching Banner + Guidance + Progress Bar + Actions */}
          <div className="relative z-10 flex-1 min-w-0 flex flex-col items-center [@media(max-height:520px)]:items-start justify-center gap-2 sm:gap-3 w-full max-w-lg">
            {/* Real-time German Play-Area Coaching Banner */}
            <div
              role="status"
              aria-live="polite"
              className={`w-full rounded-xl border-2 px-3 py-1.5 sm:py-2 flex items-center justify-center [@media(max-height:520px)]:justify-start gap-2 shadow-md transition-colors ${
                done || allReady
                  ? 'bg-emerald-600 border-emerald-900 text-white'
                  : anyZoneIssue
                    ? 'bg-rose-600 border-rose-950 text-white animate-pulse'
                    : 'bg-[#522b11] border-[#3a1c08] text-[#ffe36e]'
              }`}
            >
              {anyZoneIssue ? (
                <AlertTriangle className="w-4 h-4 shrink-0 text-yellow-200" />
              ) : (
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    done || allReady ? 'text-lime-200' : 'text-[#ffe36e]/75'
                  }`}
                />
              )}
              <span
                className="font-black leading-tight"
                style={{ fontSize: 'clamp(0.75rem, 2.1vh, 0.98rem)' }}
              >
                {coachingBanner}
              </span>
            </div>

            <div className="adv-short-hide flex items-center gap-2 flex-wrap justify-center [@media(max-height:520px)]:justify-start">
              <span className="adv-stamp adv-stamp-sky">
                {is2P ? '2P PLAY-AREA' : 'KAMERA-CHECK'}
              </span>
              {handSynced && !poseEngine.isDemoMode() && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] sm:text-xs font-black tracking-wide shadow">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Rechte Hand synchronisiert!</span>
                </span>
              )}
              <p
                className="text-[#3b200c] font-bold leading-snug"
                style={{ fontSize: 'clamp(0.72rem, 1.9vh, 0.92rem)' }}
              >
                {is2P
                  ? 'Spieler 1 links, Spieler 2 rechts — rote Mittellinie nicht übertreten!'
                  : 'Kopf & Beine sichtbar halten — rechte Hand heben steuert das Menü.'}
              </p>
            </div>

            {/* Chunky Wooden Progress Bar */}
            <div className="w-full space-y-1">
              <div className="h-3.5 sm:h-5 w-full rounded-full bg-[#522b11] overflow-hidden border-2 sm:border-[3px] border-[#3a1c08] p-0.5 shadow-inner">
                <div
                  className={`h-full rounded-full transition-all duration-100 ${
                    anyZoneIssue
                      ? 'bg-gradient-to-r from-rose-500 to-amber-400'
                      : 'bg-gradient-to-r from-[#ffc82c] via-[#43db74] to-[#22b155]'
                  }`}
                  style={{ width: `${Math.round(holdProgress * 100)}%` }}
                />
              </div>
              <div className="text-[10px] sm:text-xs font-extrabold text-[#6f4627]">
                {done
                  ? 'Weiter zum Expedition Basecamp...'
                  : anyZoneIssue
                    ? 'Countdown pausiert — bitte kurz in die eigene Zone treten'
                    : allReady
                      ? `Haltung wird gespeichert (${Math.round(holdProgress * 100)}%)`
                      : allDetected
                        ? 'Kurz aufrecht stehen bleiben...'
                        : is2P
                          ? `P1 Links: ${p1Ready ? 'Bereit' : p1Detected ? 'Zone/Stand' : 'Warte'} • P2 Rechts: ${p2Ready ? 'Bereit' : p2Detected ? 'Zone/Stand' : 'Warte'}`
                          : 'Warte auf Abenteurer im Bild...'}
              </div>
            </div>

            {/* Physical Arcade Actions */}
            <div className="flex flex-wrap items-center justify-center [@media(max-height:520px)]:justify-start gap-2 sm:gap-2.5">
              <button
                type="button"
                onClick={onBack}
                className="adv-btn adv-btn-wood px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Zurück</span>
              </button>

              {!poseEngine.isDemoMode() && (
                <button
                  type="button"
                  onClick={() => void poseEngine.switchCamera()}
                  className="adv-btn adv-btn-parchment px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm"
                >
                  <RefreshCw className="w-4 h-4 text-[#7a441f]" />
                  <span>Kamera</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleManualCalibrate}
                className="adv-btn adv-btn-emerald px-3.5 sm:px-5 py-1.5 sm:py-2 text-xs sm:text-sm"
              >
                <span>JETZT ÜBERNEHMEN</span>
                <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
