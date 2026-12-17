import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  ArrowRight,
  UserCheck,
  Users,
  ArrowLeft,
} from 'lucide-react';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import type { PlayerMode } from '../types/game';
import { CameraPiP } from './CameraPiP';

interface CalibrationScreenProps {
  onComplete: () => void;
  onBack: () => void;
  playerMode?: PlayerMode;
}

const PlayerSilhouetteSvg: React.FC<{ active: boolean; color: string }> = ({
  active,
  color,
}) => (
  <svg
    viewBox="0 0 80 120"
    className={`w-10 h-14 sm:w-12 sm:h-16 transition-opacity duration-200 ${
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
      setP2Detected(Boolean(p2Pose?.detected));
      if (!p1Pose.demoMode && p1Pose.cursorSynced) {
        setHandSynced(true);
      }

      if (done) return;

      const p1Ready = p1Pose.detected && p1Pose.stance === 'standing';
      const p2Ready = !is2P || Boolean(p2Pose?.detected && p2Pose?.stance === 'standing');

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

  const allDetected = is2P ? p1Detected && p2Detected : p1Detected;

  return (
    <div className="relative z-10 w-full h-[100dvh] flex flex-col items-center justify-center p-2.5 sm:p-5 lg:p-6 overflow-hidden bg-transparent">
      <div className="max-w-3xl w-full max-h-full flex flex-col justify-center gap-2 sm:gap-3.5 min-h-0">
        {/* Carved Wooden Sign Header */}
        <div className="adv-wood-panel shrink-0 rounded-2xl lg:rounded-3xl px-4 sm:px-6 py-2 sm:py-3 text-center">
          <div className="inline-flex items-center gap-1.5 text-[#ffe36e] font-extrabold text-[10px] sm:text-xs uppercase tracking-widest">
            {is2P ? (
              <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            ) : (
              <UserCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            )}
            <span>
              {is2P
                ? '2-Spieler Expeditions-Check • 2 Sekunden'
                : 'Expeditions-Check • 2 Sekunden'}
            </span>
          </div>
          <h2
            className="adv-title-emboss-sm text-[#fff8e6] leading-tight mt-0.5"
            style={{ fontSize: 'clamp(1.15rem, 4.2vh, 2.25rem)' }}
          >
            {done
              ? is2P
                ? 'Beide perfekt erkannt!'
                : 'Perfekt erkannt!'
              : allDetected
                ? 'Kurz gerade stehen bleiben...'
                : is2P
                  ? 'Stellt euch nebeneinander ins Bild'
                  : 'Stell dich ins Kamerabild'}
          </h2>
        </div>

        {/* Warm Scrapbook Parchment Calibration Card — switches to 2-column horizontal row on short landscape (<=520px height) */}
        <div className="relative adv-parchment-card adv-map-lines adv-stitched flex-1 min-h-0 rounded-2xl lg:rounded-3xl p-3 sm:p-5 lg:p-6 flex flex-col [@media(max-height:520px)]:flex-row items-center justify-center gap-3 sm:gap-5 text-center [@media(max-height:520px)]:text-left">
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
                  className="!w-[240px] sm:!w-[340px] lg:!w-[460px] [@media(max-height:520px)]:!w-[250px]"
                />

                {/* Silhouette Zone Guides */}
                {is2P ? (
                  <div className="pointer-events-none absolute inset-1.5 z-20 grid grid-cols-2 gap-1.5">
                    {/* P1 Left Zone */}
                    <div
                      className={`rounded-xl border-2 border-dashed flex flex-col items-center justify-between py-1.5 px-1 transition-colors ${
                        p1Detected
                          ? 'border-lime-400 bg-lime-500/10'
                          : 'border-lime-300/60 bg-black/15'
                      }`}
                    >
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wide ${
                          p1Detected
                            ? 'bg-lime-400 text-[#102408]'
                            : 'bg-black/65 text-lime-200'
                        }`}
                      >
                        Spieler 1 Links
                      </span>
                      <PlayerSilhouetteSvg
                        active={p1Detected}
                        color={p1Detected ? '#a3e635' : '#d9f99d'}
                      />
                      <span className="text-[9px] font-extrabold text-white drop-shadow">
                        {p1Detected ? 'Bereit ✓' : 'Warte...'}
                      </span>
                    </div>

                    {/* P2 Right Zone */}
                    <div
                      className={`rounded-xl border-2 border-dashed flex flex-col items-center justify-between py-1.5 px-1 transition-colors ${
                        p2Detected
                          ? 'border-orange-400 bg-orange-500/10'
                          : 'border-orange-300/60 bg-black/15'
                      }`}
                    >
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wide ${
                          p2Detected
                            ? 'bg-orange-400 text-[#2b1002]'
                            : 'bg-black/65 text-orange-200'
                        }`}
                      >
                        Spieler 2 Rechts
                      </span>
                      <PlayerSilhouetteSvg
                        active={p2Detected}
                        color={p2Detected ? '#fb923c' : '#fed7aa'}
                      />
                      <span className="text-[9px] font-extrabold text-white drop-shadow">
                        {p2Detected ? 'Bereit ✓' : 'Warte...'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center">
                    <div
                      className={`w-[58%] h-[88%] rounded-2xl border-2 border-dashed flex flex-col items-center justify-between py-1.5 transition-colors ${
                        p1Detected
                          ? 'border-emerald-400/85 bg-emerald-500/5'
                          : 'border-amber-200/55 bg-black/10'
                      }`}
                    >
                      <span className="px-2 py-0.5 rounded-full bg-black/55 text-[9px] sm:text-[10px] font-extrabold text-amber-100 uppercase tracking-wider">
                        {p1Detected ? 'Abenteurer erkannt' : 'Mitte'}
                      </span>
                      <PlayerSilhouetteSvg
                        active={p1Detected}
                        color={p1Detected ? '#4ade80' : '#fde68a'}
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

          {/* Right / Bottom column: Guidance + Progress Bar + Actions */}
          <div className="relative z-10 flex-1 min-w-0 flex flex-col items-center [@media(max-height:520px)]:items-start justify-center gap-2.5 sm:gap-4 w-full max-w-lg">
            <div className="flex items-center gap-2 flex-wrap justify-center [@media(max-height:520px)]:justify-start">
              <span className="adv-stamp adv-stamp-sky">
                {is2P ? '2P KAMERA-CHECK' : 'KAMERA-CHECK'}
              </span>
              {handSynced && !poseEngine.isDemoMode() && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] sm:text-xs font-black tracking-wide shadow">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Rechte Hand synchronisiert!</span>
                </span>
              )}
              <p
                className="text-[#3b200c] font-bold leading-snug"
                style={{ fontSize: 'clamp(0.74rem, 2vh, 0.98rem)' }}
              >
                {is2P
                  ? 'Spieler 1 steht links, Spieler 2 rechts — rechte Hand kurz heben für Menü-Steuerung.'
                  : 'Kopf & Beine sichtbar halten — rechte Hand kurz nach vorn heben synchronisiert den Menü-Cursor.'}
              </p>
            </div>

            {/* Chunky Wooden Progress Bar */}
            <div className="w-full space-y-1">
              <div className="h-4 sm:h-5 w-full rounded-full bg-[#522b11] overflow-hidden border-2 sm:border-[3px] border-[#3a1c08] p-0.5 shadow-inner">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#ffc82c] via-[#43db74] to-[#22b155] transition-all duration-100"
                  style={{ width: `${Math.round(holdProgress * 100)}%` }}
                />
              </div>
              <div className="text-[11px] sm:text-xs font-extrabold text-[#6f4627]">
                {done
                  ? 'Weiter zum Expedition Basecamp...'
                  : allDetected
                    ? `Haltung wird gespeichert (${Math.round(holdProgress * 100)}%)`
                    : is2P
                      ? `P1 Links: ${p1Detected ? 'Erkannt' : 'Warte'} • P2 Rechts: ${p2Detected ? 'Erkannt' : 'Warte'}`
                      : 'Warte auf Abenteurer im Bild...'}
              </div>
            </div>

            {/* Physical Arcade Actions */}
            <div className="flex flex-wrap items-center justify-center [@media(max-height:520px)]:justify-start gap-2 sm:gap-3">
              <button
                type="button"
                onClick={onBack}
                className="adv-btn adv-btn-wood px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Zurück</span>
              </button>

              {!poseEngine.isDemoMode() && (
                <button
                  type="button"
                  onClick={() => void poseEngine.switchCamera()}
                  className="adv-btn adv-btn-parchment px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm"
                >
                  <RefreshCw className="w-4 h-4 text-[#7a441f]" />
                  <span>Kamera</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleManualCalibrate}
                className="adv-btn adv-btn-emerald px-4 sm:px-6 py-1.5 sm:py-2 text-xs sm:text-base"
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
