import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  ArrowRight,
  UserCheck,
  ArrowLeft,
} from 'lucide-react';
import { poseEngine } from '../tracking/PoseEngine';
import { soundEngine } from '../audio/SoundEngine';
import { CameraPiP } from './CameraPiP';

interface CalibrationScreenProps {
  onComplete: () => void;
  onBack: () => void;
}

export const CalibrationScreen: React.FC<CalibrationScreenProps> = ({
  onComplete,
  onBack,
}) => {
  const [detected, setDetected] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let stableMs = 0;
    let lastTs = performance.now();

    const unsub = poseEngine.onUpdate((pose) => {
      const now = performance.now();
      const dt = now - lastTs;
      lastTs = now;

      setDetected(pose.detected);

      if (done) return;

      if (pose.detected && pose.stance === 'standing') {
        stableMs += dt;
        const pct = Math.min(1, stableMs / 1800);
        setHoldProgress(pct);
        if (pct >= 1) {
          poseEngine.calibrateFromCurrentPose();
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
  }, [done, onComplete]);

  const handleManualCalibrate = () => {
    poseEngine.calibrateFromCurrentPose();
    soundEngine.playSelect();
    onComplete();
  };

  return (
    <div className="relative z-10 w-full h-[100dvh] flex flex-col items-center justify-center p-2.5 sm:p-5 lg:p-6 overflow-hidden bg-transparent">
      <div className="max-w-3xl w-full max-h-full flex flex-col justify-center gap-2 sm:gap-3.5 min-h-0">
        {/* Carved Wooden Sign Header */}
        <div className="adv-wood-panel shrink-0 rounded-2xl lg:rounded-3xl px-4 sm:px-6 py-2 sm:py-3 text-center">
          <div className="inline-flex items-center gap-1.5 text-[#ffe36e] font-extrabold text-[10px] sm:text-xs uppercase tracking-widest">
            <UserCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Expeditions-Check • 2 Sekunden</span>
          </div>
          <h2
            className="adv-title-emboss-sm text-[#fff8e6] leading-tight mt-0.5"
            style={{ fontSize: 'clamp(1.15rem, 4.2vh, 2.25rem)' }}
          >
            {done
              ? 'Perfekt erkannt!'
              : detected
                ? 'Kurz gerade stehen bleiben...'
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

          {/* Live Camera + Skeleton Guide */}
          <div className="relative z-10 flex justify-center items-center shrink-0">
            <div className="p-1.5 sm:p-2 rounded-2xl bg-[#522b11] border-[3px] border-[#3a1c08] shadow-xl">
              <CameraPiP
                visible
                size="lg"
                className="!w-[240px] sm:!w-[340px] lg:!w-[460px] [@media(max-height:520px)]:!w-[250px]"
              />
            </div>
            {done && (
              <div className="absolute inset-0 flex items-center justify-center">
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
                KAMERA-CHECK
              </span>
              <p
                className="text-[#3b200c] font-bold leading-snug"
                style={{ fontSize: 'clamp(0.74rem, 2vh, 0.98rem)' }}
              >
                Kopf und Beine sollten sichtbar sein, damit Ducken &amp; Springen
                exakt erkannt werden.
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
                  : detected
                    ? `Haltung wird gespeichert (${Math.round(holdProgress * 100)}%)`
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
