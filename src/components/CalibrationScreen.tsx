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
    <div className="relative z-10 w-full h-full flex flex-col items-center justify-center p-5 sm:p-8 overflow-y-auto bg-transparent">
      <div className="max-w-2xl w-full space-y-4">
        {/* Carved Wooden Sign Header */}
        <div className="adv-wood-panel rounded-3xl px-6 py-4 text-center">
          <div className="inline-flex items-center gap-2 text-[#ffe36e] font-extrabold text-xs uppercase tracking-widest">
            <UserCheck className="w-4 h-4" />
            <span>Expeditions-Check • 2 Sekunden</span>
          </div>
          <h2 className="adv-title-emboss-sm text-3xl sm:text-4xl text-[#fff8e6] mt-1">
            {done
              ? 'Perfekt erkannt!'
              : detected
                ? 'Kurz gerade stehen bleiben...'
                : 'Stell dich ins Kamerabild'}
          </h2>
        </div>

        {/* Warm Parchment Calibration Card */}
        <div className="adv-parchment-card rounded-3xl p-5 sm:p-7 flex flex-col items-center text-center gap-5">
          <p className="text-[#3b200c] font-bold text-sm sm:text-base max-w-lg">
            Achte darauf, dass dein Kopf und deine Beine im Rahmen sichtbar
            sind. So erkennt das Spiel deine genaue Stehhöhe für Ducken &amp;
            Springen.
          </p>

          {/* Live Camera + Skeleton Guide */}
          <div className="relative w-full flex justify-center">
            <div className="p-2 rounded-2xl bg-[#522b11] border-[3px] border-[#3a1c08] shadow-xl">
              <CameraPiP visible size="lg" />
            </div>
            {done && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="adv-btn adv-btn-emerald px-6 py-3 text-2xl animate-adv-stamp pointer-events-none">
                  <CheckCircle2 className="w-7 h-7" />
                  <span>KALIBRIERT!</span>
                </div>
              </div>
            )}
          </div>

          {/* Chunky Wooden Progress Bar */}
          <div className="w-full max-w-md space-y-1.5">
            <div className="h-5 w-full rounded-full bg-[#522b11] overflow-hidden border-[3px] border-[#3a1c08] p-0.5 shadow-inner">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#ffc82c] via-[#43db74] to-[#22b155] transition-all duration-100"
                style={{ width: `${Math.round(holdProgress * 100)}%` }}
              />
            </div>
            <div className="text-xs font-extrabold text-[#6f4627]">
              {done
                ? 'Weiter zum Expedition Basecamp...'
                : detected
                  ? `Haltung wird gespeichert (${Math.round(holdProgress * 100)}%)`
                  : 'Warte auf Abenteurer im Bild...'}
            </div>
          </div>

          {/* Physical Arcade Actions */}
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              onClick={onBack}
              className="adv-btn adv-btn-wood px-4 py-2.5 text-sm"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Zurück</span>
            </button>

            {!poseEngine.isDemoMode() && (
              <button
                onClick={() => void poseEngine.switchCamera()}
                className="adv-btn adv-btn-parchment px-4 py-2.5 text-sm"
              >
                <RefreshCw className="w-4 h-4 text-[#7a441f]" />
                <span>Kamera wechseln</span>
              </button>
            )}

            <button
              onClick={handleManualCalibrate}
              className="adv-btn adv-btn-emerald px-6 py-2.5 text-base"
            >
              <span>JETZT ÜBERNEHMEN</span>
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
