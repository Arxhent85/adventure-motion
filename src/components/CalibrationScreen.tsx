import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ArrowRight, UserCheck } from 'lucide-react';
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
    <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-[radial-gradient(ellipse_at_center,_#163747_0%,_#09141d_70%)]">
      <div className="max-w-3xl w-full adventure-card rounded-3xl p-6 sm:p-8 flex flex-col items-center text-center gap-5">
        <div className="flex items-center gap-2.5 text-lime-300 font-bold text-sm uppercase tracking-widest">
          <UserCheck className="w-5 h-5" />
          <span>Schnell-Kalibrierung (2 Sekunden)</span>
        </div>

        <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
          {done
            ? 'Perfekt erkannt!'
            : detected
              ? 'Kurz gerade stehen bleiben...'
              : 'Stell dich ins Kamerabild'}
        </h2>

        <p className="text-slate-300 text-sm sm:text-base max-w-lg">
          Achte darauf, dass dein Kopf und deine Beine im gestrichelten Rahmen
          sind. So erkennen wir deine genaue Stehhöhe für Ducken & Springen.
        </p>

        {/* Live Camera + Skeleton Guide */}
        <div className="relative w-full flex justify-center">
          <CameraPiP visible size="lg" />
          {done && (
            <div className="absolute inset-0 flex items-center justify-center bg-lime-500/25 backdrop-blur-[2px] rounded-2xl">
              <div className="flex items-center gap-3 px-6 py-3 rounded-2xl bg-slate-950/90 border-2 border-lime-400 text-lime-300 font-display text-2xl font-bold shadow-2xl">
                <CheckCircle2 className="w-8 h-8" />
                <span>Kalibriert!</span>
              </div>
            </div>
          )}
        </div>

        {/* Progress Bar */}
        <div className="w-full max-w-md space-y-1.5">
          <div className="h-3.5 w-full rounded-full bg-slate-800 overflow-hidden border border-white/10">
            <div
              className="h-full bg-gradient-to-r from-lime-400 to-emerald-400 transition-all duration-100"
              style={{ width: `${Math.round(holdProgress * 100)}%` }}
            />
          </div>
          <div className="text-xs font-semibold text-slate-400">
            {done
              ? 'Weiter zum Abenteuer-Menü...'
              : detected
                ? `Haltung wird gespeichert (${Math.round(holdProgress * 100)}%)`
                : 'Warte auf Spieler im Bild...'}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          {!poseEngine.isDemoMode() && (
            <button
              onClick={() => void poseEngine.switchCamera()}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-sm font-semibold cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 text-lime-300" />
              <span>Kamera wechseln</span>
            </button>
          )}

          <button
            onClick={handleManualCalibrate}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-lime-400 hover:bg-lime-300 text-slate-950 text-sm font-extrabold cursor-pointer"
          >
            <span>Jetzt übernehmen</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            onClick={onBack}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-semibold cursor-pointer"
          >
            Zurück
          </button>
        </div>
      </div>
    </div>
  );
};
