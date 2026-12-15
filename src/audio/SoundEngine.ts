/**
 * Zero-asset Web Audio API Adventure Sound Synthesizer.
 * Unlocks cleanly on first user tap (required on iOS / iPadOS Safari).
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private musicTimer: number | null = null;
  private musicStep = 0;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (m) this.stopMusic();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.14,
    slideTo?: number,
    delay = 0
  ): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playHoverTick(): void {
    this.playTone(580, 0.045, 'triangle', 0.05, 660);
  }

  public playSelect(): void {
    this.playTone(523.25, 0.1, 'triangle', 0.14, undefined, 0);
    this.playTone(659.25, 0.1, 'triangle', 0.14, undefined, 0.07);
    this.playTone(783.99, 0.18, 'triangle', 0.16, undefined, 0.14);
  }

  public playCoin(combo = 1): void {
    const pitchBoost = Math.min(1.5, 1 + combo * 0.04);
    this.playTone(880 * pitchBoost, 0.09, 'sine', 0.13, 1320 * pitchBoost);
    this.playTone(1320 * pitchBoost, 0.12, 'triangle', 0.09, undefined, 0.06);
  }

  public playJump(): void {
    this.playTone(260, 0.22, 'sine', 0.15, 620);
  }

  public playBoost(): void {
    this.playTone(440, 0.16, 'sawtooth', 0.09, 880, 0);
    this.playTone(660, 0.22, 'triangle', 0.12, 1320, 0.08);
  }

  public playDodge(): void {
    this.playTone(392, 0.08, 'sine', 0.08, 523.25);
  }

  public playHit(): void {
    this.playTone(140, 0.24, 'sawtooth', 0.18, 55);
    this.playTone(95, 0.2, 'square', 0.1, 45, 0.04);
  }

  public playShutter(): void {
    this.playTone(1200, 0.04, 'square', 0.07, 400);
    this.playTone(900, 0.05, 'triangle', 0.06, 300, 0.05);
  }

  public playCountdown(go = false): void {
    if (go) {
      this.playTone(523.25, 0.12, 'triangle', 0.16, undefined, 0);
      this.playTone(783.99, 0.12, 'triangle', 0.16, undefined, 0.08);
      this.playTone(1046.5, 0.35, 'triangle', 0.18, undefined, 0.16);
    } else {
      this.playTone(440, 0.16, 'triangle', 0.14);
    }
  }

  public playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    const times = [0, 0.11, 0.22, 0.33, 0.5, 0.62];
    const durs = [0.1, 0.1, 0.1, 0.15, 0.1, 0.42];
    notes.forEach((n, i) => {
      this.playTone(n, durs[i], 'triangle', 0.16, undefined, times[i]);
    });
  }

  public startAdventureMusic(): void {
    if (this.muted || this.musicTimer !== null) return;
    this.musicStep = 0;
    const bass = [130.81, 130.81, 164.81, 196.0, 146.83, 146.83, 196.0, 174.61];
    const lead = [523.25, 0, 659.25, 783.99, 659.25, 0, 587.33, 523.25];
    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const idx = this.musicStep % bass.length;
      this.playTone(bass[idx], 0.16, 'triangle', 0.055);
      if (lead[idx] > 0 && this.musicStep % 2 === 0) {
        this.playTone(lead[idx], 0.12, 'sine', 0.035);
      }
      this.musicStep++;
    }, 240);
  }

  public stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}

export const soundEngine = new SoundEngine();
