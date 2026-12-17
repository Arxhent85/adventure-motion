/**
 * Zero-asset Web Audio API Adventure Sound Synthesizer.
 * Unlocks cleanly on first user tap (required on iOS / iPadOS Safari).
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private musicTimer: number | null = null;
  private musicStep = 0;

  // Cached white-noise buffer for splashes, waterfalls, and whitewater ambience
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous whitewater ambience nodes
  private waterSource: AudioBufferSourceNode | null = null;
  private waterBandpass: BiquadFilterNode | null = null;
  private waterLowpass: BiquadFilterNode | null = null;
  private waterGain: GainNode | null = null;
  private waterIntensity = 0.4;

  public unlock(): void {
    try {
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
        void this.ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore AudioContext initialization errors in restricted environments
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (m) {
      this.stopMusic();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') {
      return null;
    }
    return this.ctx;
  }

  private ensureNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const durationSec = 2.5;
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Slightly smoothed pink-ish / white noise for richer water character
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.099;
      b1 = 0.985 * b1 + white * 0.296;
      b2 = 0.95 * b2 + white * 0.57;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.45) * 0.42));
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.14,
    slideTo?: number,
    delay = 0
  ): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), now);
      if (slideTo && slideTo > 0) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(20, slideTo),
          now + duration
        );
      }

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore transient scheduling errors
    }
  }

  private playNoiseBurst(
    duration: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    volume: number,
    attack = 0.015,
    delay = 0
  ): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = this.ensureNoiseBuffer(ctx);
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.setValueAtTime(q, now);
      filter.frequency.setValueAtTime(Math.max(40, startFreq), now);
      if (endFreq !== startFreq) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(40, endFreq),
          now + duration
        );
      }

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.0002, volume),
        now + Math.min(attack, duration * 0.4)
      );
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      const offset = Math.random() * 1.2;
      src.start(now, offset, duration + 0.04);
      src.stop(now + duration + 0.04);
    } catch {
      // Ignore transient scheduling errors
    }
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
    const pitchBoost = Math.min(1.55, 1 + combo * 0.045);
    this.playTone(880 * pitchBoost, 0.09, 'sine', 0.13, 1320 * pitchBoost);
    this.playTone(1320 * pitchBoost, 0.12, 'triangle', 0.095, undefined, 0.055);
    // Rewarding sparkling harmonic chime on high combos
    if (combo >= 4) {
      this.playTone(1760 * Math.min(1.35, pitchBoost), 0.16, 'sine', 0.075, undefined, 0.1);
    }
  }

  public playJump(): void {
    this.playTone(260, 0.22, 'sine', 0.15, 640);
    // Crisp upward wind-whoosh
    this.playNoiseBurst(0.18, 'bandpass', 700, 2100, 1.1, 0.075, 0.02);
  }

  public playBoost(): void {
    this.playTone(440, 0.16, 'sawtooth', 0.09, 880, 0);
    this.playTone(660, 0.22, 'triangle', 0.12, 1320, 0.08);
  }

  public playDodge(): void {
    this.playTone(392, 0.08, 'sine', 0.08, 523.25);
  }

  public playHit(): void {
    // Punchy low-end sub-thump + mid-grit crunch for unmistakable visceral impact
    this.playTone(115, 0.26, 'sine', 0.26, 36);
    this.playTone(145, 0.22, 'sawtooth', 0.16, 52);
    this.playTone(95, 0.18, 'square', 0.09, 42, 0.03);
    this.playNoiseBurst(0.17, 'bandpass', 780, 190, 1.1, 0.2, 0.008);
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

  // --- River Rush & Water SFX ---

  /**
   * Punchy multi-layer splash sound (plunge thump + filtered water spray + bright droplets).
   * High-intensity waterfall landings (intensity >= 0.9) add a massive deep bass boom
   * and frothy bubbling/dripping tail!
   */
  public playSplash(intensity = 0.8): void {
    const level = Math.max(0.2, Math.min(1.5, intensity));
    const isMegaPlunge = level >= 0.9;

    // Layer 1: Low water plunge impact (deep sub-boom on waterfall landings!)
    if (isMegaPlunge) {
      this.playTone(95, 0.36, 'sine', 0.28, 28, 0);
      this.playTone(58, 0.42, 'triangle', 0.22, 24, 0.02);
      this.playNoiseBurst(0.65, 'lowpass', 420, 120, 0.9, 0.26, 0.015);
    } else {
      this.playTone(165, 0.16 * level, 'sine', 0.15 * Math.min(1.2, level), 62);
    }

    // Layer 2: Mid-band whitewater splash body
    this.playNoiseBurst(
      0.38 + level * 0.22,
      'bandpass',
      isMegaPlunge ? 1850 : 1500,
      420,
      0.8,
      0.24 * Math.min(1.3, level),
      0.012
    );

    // Layer 3: High sparkling frothy spray hiss
    this.playNoiseBurst(
      0.28 + level * 0.2,
      'highpass',
      3100,
      1300,
      0.7,
      0.13 * Math.min(1.3, level),
      0.018,
      0.025
    );

    // Layer 4: Delicate bubbling / dripping tail on big splashes
    if (isMegaPlunge) {
      this.playTone(680, 0.08, 'sine', 0.055, 1180, 0.26);
      this.playTone(920, 0.07, 'sine', 0.048, 1480, 0.36);
      this.playTone(760, 0.09, 'sine', 0.04, 1240, 0.48);
    }
  }

  /**
   * Dramatic waterfall plunge: approaching low-end roar + whistling fall-wind sweep + mist surge.
   */
  public playWaterfallDrop(): void {
    // Deep building waterfall roar & cavern sub-rumble
    this.playNoiseBurst(1.35, 'lowpass', 460, 130, 0.95, 0.26, 0.12);
    this.playNoiseBurst(1.15, 'bandpass', 2100, 340, 0.68, 0.25, 0.08);
    // Sub-bass vertigo drop sweep
    this.playTone(125, 0.72, 'sine', 0.18, 42, 0.04);
    // Whistling air-drop fall wind
    this.playTone(640, 0.62, 'sine', 0.085, 165, 0.02);
    this.playNoiseBurst(0.75, 'bandpass', 1400, 2800, 2.2, 0.09, 0.1, 0.06);
    // Cascading mist surge at plunge bottom
    this.playNoiseBurst(0.55, 'highpass', 2400, 880, 0.7, 0.16, 0.03, 0.42);
  }

  /**
   * Hollow inflatable-raft vs canyon rock thud + brief water jolt.
   */
  public playRockBump(): void {
    // Deep visceral sub-thump + hollow rubbery raft jolt + rock crunch
    this.playTone(110, 0.25, 'sine', 0.25, 36);
    this.playTone(140, 0.21, 'triangle', 0.21, 48, 0.015);
    this.playNoiseBurst(0.16, 'bandpass', 680, 210, 1.35, 0.19, 0.008);
  }

  /**
   * Sparkling turquoise rapid-boost shimmer + rushing water surge.
   */
  public playRapidBoost(): void {
    this.playTone(523.25, 0.12, 'triangle', 0.11, 783.99, 0);
    this.playTone(659.25, 0.14, 'sine', 0.11, 1046.5, 0.05);
    this.playTone(783.99, 0.2, 'triangle', 0.12, 1567.98, 0.11);
    this.playNoiseBurst(0.42, 'bandpass', 1200, 3200, 1.1, 0.12, 0.04);
  }

  // --- 1000 Lecks (20,000 Leaks) Underwater SFX ---

  /**
   * Crisp high-frequency glass fracture crack + brief pressurized water hiss.
   */
  public playGlassCrack(): void {
    // Sharp crystalline fracture snap
    this.playTone(2900, 0.045, 'sawtooth', 0.12, 1150, 0);
    this.playTone(4200, 0.06, 'triangle', 0.11, 1800, 0.012);
    this.playTone(1950, 0.07, 'square', 0.06, 620, 0.028);
    // High-frequency splinter crackle
    this.playNoiseBurst(0.09, 'highpass', 3600, 5800, 1.4, 0.18, 0.004, 0);
    // Pressurized water hiss immediately after crack
    this.playNoiseBurst(0.32, 'bandpass', 2400, 1300, 1.2, 0.13, 0.025, 0.045);
  }

  /**
   * Juicy suction pop + rising harmonic chime when plugging a glass leak.
   */
  public playLeakPlug(): void {
    // Satisfying rubbery suction pop
    this.playTone(180, 0.085, 'sine', 0.18, 560, 0);
    this.playTone(340, 0.07, 'triangle', 0.12, 720, 0.02);
    // Rising aqua harmonic chime
    this.playTone(587.33, 0.12, 'sine', 0.11, undefined, 0.055);
    this.playTone(880.0, 0.16, 'triangle', 0.11, undefined, 0.11);
    this.playTone(1174.66, 0.2, 'sine', 0.09, undefined, 0.16);
  }

  /**
   * Short pressurized underwater spray jet burst.
   */
  public playWaterSpray(): void {
    this.playNoiseBurst(0.24, 'bandpass', 2800, 1450, 1.5, 0.14, 0.012, 0);
    this.playNoiseBurst(0.2, 'highpass', 3800, 2200, 0.9, 0.09, 0.015, 0.02);
    this.playTone(620, 0.11, 'sine', 0.045, 980, 0.03);
  }

  // --- Rally Ball Arena SFX ---

  /**
   * Punchy arcade deflection thwack scaled by hit power (0..1).
   */
  public playBallHit(power = 0.7): void {
    const p = Math.max(0.15, Math.min(1.2, power));
    // Punchy low-mid body thwack
    this.playTone(185 + p * 75, 0.12, 'triangle', 0.18 * Math.min(1.15, p), 72, 0);
    // Crisp arcade energy ping
    this.playTone(460 + p * 260, 0.09, 'sine', 0.13 * Math.min(1.15, p), 740 + p * 340, 0.008);
    // Percussive snap transient
    this.playNoiseBurst(0.065, 'bandpass', 1600, 650, 1.1, 0.11 * Math.min(1.15, p), 0.004, 0);
  }

  /**
   * Crystalline target block shatter pitching up with combo.
   */
  public playBlockBreak(combo = 1): void {
    const boost = Math.min(1.75, 1 + Math.max(0, combo - 1) * 0.065);
    // Crisp glass-crystal shatter tones
    this.playTone(660 * boost, 0.095, 'triangle', 0.14, 990 * boost, 0);
    this.playTone(1046.5 * boost, 0.13, 'sine', 0.12, 1318.5 * boost, 0.035);
    // Percussive block pop
    this.playNoiseBurst(0.085, 'highpass', 2800, 4600, 1.2, 0.11, 0.005, 0);
    if (combo >= 3) {
      this.playTone(1567.98 * Math.min(1.4, boost), 0.16, 'sine', 0.085, undefined, 0.075);
    }
  }

  /**
   * Exciting multi-ball splitter fanfare arpeggio.
   */
  public playMultiball(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((n, i) => {
      this.playTone(n, 0.14, 'triangle', 0.13, undefined, i * 0.055);
      this.playTone(n * 1.5, 0.11, 'sine', 0.06, undefined, i * 0.055 + 0.02);
    });
    this.playNoiseBurst(0.28, 'bandpass', 1800, 4200, 1.1, 0.08, 0.02, 0.08);
  }

  // --- Raumknall (Space Pop) Zero-G SFX ---

  /**
   * Glossy zero-G soap bubble pop pitching up cleanly with combo.
   */
  public playBubblePop(combo = 1): void {
    const boost = Math.min(1.8, 1 + Math.max(0, combo - 1) * 0.055);
    // Classic liquid-glossy upward bubble chirp
    this.playTone(360 * boost, 0.075, 'sine', 0.17, 1180 * boost, 0);
    // Resonant overtone pop blip
    this.playTone(760 * boost, 0.09, 'triangle', 0.095, 1520 * boost, 0.022);
    // Tiny airy film-snap transient
    this.playNoiseBurst(0.04, 'highpass', 3200, 5200, 1.3, 0.065, 0.003, 0.01);
    if (combo >= 4) {
      // Zero-G crystalline sparkle chime on streak
      this.playTone(1760 * Math.min(1.35, boost), 0.15, 'sine', 0.075, 2093 * Math.min(1.3, boost), 0.055);
    }
  }

  /**
   * Soft airy zero-G arm-flap upward thrust whoosh.
   */
  public playWingFlap(): void {
    this.playNoiseBurst(0.19, 'bandpass', 420, 1450, 1.25, 0.095, 0.028, 0);
    this.playTone(210, 0.14, 'sine', 0.075, 390, 0.01);
  }

  /**
   * Musical ascending major/pentatonic scale bubble pop for Raumknall bubble chains!
   */
  public playScaleBubblePop(step: number): void {
    // Bright C-major pentatonic / major ascending scale (C5 -> C7)
    const scale = [
      523.25, 587.33, 659.25, 783.99, 880.0,
      1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0,
    ];
    const idx = Math.max(0, Math.min(scale.length - 1, Math.floor(step)));
    const freq = scale[idx];
    // Glossy upward soap-bubble chirp landing right on the musical scale pitch
    this.playTone(freq * 0.52, 0.07, 'sine', 0.17, freq, 0);
    this.playTone(freq, 0.14, 'triangle', 0.13, freq * 1.03, 0.025);
    this.playTone(freq * 1.5, 0.16, 'sine', 0.065, undefined, 0.055);
    this.playNoiseBurst(0.038, 'highpass', 3400, 5600, 1.35, 0.06, 0.003, 0.008);
  }

  /**
   * Juicy bass-pop + sparkling 4-note scatter burst when a Mega-Bubble splits!
   */
  public playMegaBubbleSplit(): void {
    // Deep elastic mega-bubble pop
    this.playTone(170, 0.14, 'sine', 0.24, 520, 0);
    this.playTone(110, 0.18, 'triangle', 0.18, 48, 0.01);
    this.playNoiseBurst(0.12, 'bandpass', 1900, 4800, 1.1, 0.14, 0.006, 0.01);
    // 4-note golden mini-bubble scatter burst
    const scatter = [783.99, 987.77, 1174.66, 1567.98];
    scatter.forEach((n, i) => {
      this.playTone(n * 0.72, 0.085, 'sine', 0.11, n, 0.045 + i * 0.042);
      this.playTone(n, 0.13, 'triangle', 0.075, undefined, 0.065 + i * 0.042);
    });
  }

  /**
   * Bright triumphant chord arpeggio when clearing a full bubble formation (100% PERFEKT!).
   */
  public playFormationClear(): void {
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    chord.forEach((n, i) => {
      this.playTone(n, 0.18, 'triangle', 0.13, undefined, i * 0.055);
      this.playTone(n * 2, 0.22, 'sine', 0.055, undefined, i * 0.055 + 0.03);
    });
    this.playNoiseBurst(0.24, 'highpass', 3800, 6800, 0.9, 0.06, 0.015, 0.12);
  }

  /**
   * Heavy punchy smash + rising flame whoosh for Rally Ball Power-Smash!
   */
  public playPowerSmash(): void {
    // Massive sub-impact thump
    this.playTone(150, 0.22, 'sine', 0.27, 42, 0);
    this.playTone(280, 0.16, 'sawtooth', 0.16, 95, 0.008);
    // Rising blazing flame whoosh
    this.playNoiseBurst(0.32, 'bandpass', 650, 3200, 1.0, 0.2, 0.01, 0.015);
    this.playTone(520, 0.22, 'triangle', 0.14, 1480, 0.02);
  }

  /**
   * Booming arcade TNT/powder barrel explosion for Rally Ball chain reactions!
   */
  public playBarrelExplode(): void {
    // Deep bass boom
    this.playTone(92, 0.42, 'sine', 0.3, 26, 0);
    this.playTone(135, 0.34, 'sawtooth', 0.18, 34, 0.015);
    // Fiery lowpass + mid-crunch detonation blast
    this.playNoiseBurst(0.48, 'lowpass', 720, 110, 0.85, 0.28, 0.008, 0);
    this.playNoiseBurst(0.36, 'bandpass', 1650, 320, 0.9, 0.2, 0.01, 0.02);
    // Flying wood-splinter crackle tail
    this.playNoiseBurst(0.22, 'highpass', 2600, 1400, 1.1, 0.11, 0.02, 0.09);
  }

  /**
   * Crisp ascending bonus tally tick for Rally Ball rattling Time Bonus.
   */
  public playTimeBonusTick(): void {
    this.playTone(880, 0.055, 'triangle', 0.11, 1174.66, 0);
    this.playTone(1318.51, 0.065, 'sine', 0.075, undefined, 0.022);
  }

  /**
   * Low dramatic two-note underwater shark tension sting for 1000 Lecks.
   */
  public playSharkTension(): void {
    // Iconic deep underwater ominous two-note pulse (E2 -> F2)
    this.playTone(82.41, 0.28, 'sawtooth', 0.12, 79.0, 0);
    this.playTone(82.41, 0.3, 'sine', 0.18, undefined, 0);
    this.playTone(87.31, 0.34, 'sawtooth', 0.14, 84.0, 0.32);
    this.playTone(87.31, 0.36, 'sine', 0.2, undefined, 0.32);
    // Low underwater pressure swell
    this.playNoiseBurst(0.65, 'lowpass', 280, 140, 1.2, 0.14, 0.08, 0);
  }

  /**
   * Hydraulic KA-PLOPP lock + shimmering water-drain chime when all Twister leaks seal!
   */
  public playPressureSeal(): void {
    // Heavy hydraulic KA-PLOPP suction lock
    this.playTone(145, 0.12, 'sine', 0.24, 480, 0);
    this.playTone(260, 0.1, 'triangle', 0.16, 680, 0.03);
    this.playNoiseBurst(0.18, 'bandpass', 1400, 420, 1.0, 0.16, 0.01, 0.02);
    // Shimmering aqua victory chime + draining swirl
    const chime = [587.33, 880.0, 1174.66, 1760.0];
    chime.forEach((n, i) => {
      this.playTone(n, 0.2, 'sine', 0.11, undefined, 0.09 + i * 0.055);
    });
    this.playNoiseBurst(0.38, 'highpass', 2400, 1100, 0.9, 0.08, 0.04, 0.12);
  }

  /**
   * Continuous whitewater rushing ambience using bandpass-filtered noise.
   * Safe to call even if AudioContext is suspended (silently no-ops).
   */
  public startWaterAmbience(intensity = 0.45): void {
    this.waterIntensity = Math.max(0, Math.min(1.5, intensity));
    if (this.muted || this.waterSource) return;

    const ctx = this.getReadyContext();
    if (!ctx) return;

    try {
      const src = ctx.createBufferSource();
      src.buffer = this.ensureNoiseBuffer(ctx);
      src.loop = true;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.Q.value = 0.75;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.Q.value = 0.6;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);

      src.connect(bandpass);
      bandpass.connect(lowpass);
      lowpass.connect(gain);
      gain.connect(ctx.destination);

      src.start();

      this.waterSource = src;
      this.waterBandpass = bandpass;
      this.waterLowpass = lowpass;
      this.waterGain = gain;

      this.updateWaterAmbience(this.waterIntensity);
    } catch {
      this.stopWaterAmbience();
    }
  }

  /**
   * Smoothly modulates whitewater filter cutoff and gain based on raft speed / rapids intensity (0..1.5).
   */
  public updateWaterAmbience(intensity: number): void {
    const clamped = Math.max(0, Math.min(1.5, intensity));
    this.waterIntensity = clamped;

    if (this.muted) {
      this.stopWaterAmbience();
      return;
    }

    // Lazily start ambience once AudioContext becomes running after unlock
    if (!this.waterSource) {
      if (this.ctx && this.ctx.state === 'running' && clamped > 0.02) {
        this.startWaterAmbience(clamped);
      }
      return;
    }

    const ctx = this.getReadyContext();
    if (!ctx || !this.waterBandpass || !this.waterLowpass || !this.waterGain) {
      return;
    }

    try {
      const now = ctx.currentTime;
      const targetCenterFreq = 440 + clamped * 920; // 440 Hz calm -> 1820 Hz raging rapids
      const targetLowpassFreq = 1400 + clamped * 2200;
      const targetGain = 0.022 + clamped * 0.052; // Crisp presence without overpowering SFX

      this.waterBandpass.frequency.setTargetAtTime(targetCenterFreq, now, 0.12);
      this.waterLowpass.frequency.setTargetAtTime(targetLowpassFreq, now, 0.12);
      this.waterGain.gain.setTargetAtTime(targetGain, now, 0.12);
    } catch {
      // Ignore transient param errors
    }
  }

  public stopWaterAmbience(): void {
    const src = this.waterSource;
    const gain = this.waterGain;
    const bp = this.waterBandpass;
    const lp = this.waterLowpass;

    this.waterSource = null;
    this.waterGain = null;
    this.waterBandpass = null;
    this.waterLowpass = null;

    if (!src) return;

    try {
      if (this.ctx && gain && this.ctx.state === 'running') {
        const now = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
        src.stop(now + 0.14);
      } else {
        src.stop();
      }
    } catch {
      // Ignore already-stopped errors
    }

    window.setTimeout(() => {
      try {
        src.disconnect();
        bp?.disconnect();
        lp?.disconnect();
        gain?.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }, 180);
  }

  // --- Music Loops ---

  public startAdventureMusic(): void {
    if (this.muted) return;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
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

  /**
   * Upbeat tropical-adventure arcade groove for River Rush.
   */
  public startRiverMusic(): void {
    if (this.muted) return;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicStep = 0;

    // Bright C-major / G-mixolydian marimba-style bass + sunny lead
    const bass = [
      130.81, 196.0, 146.83, 196.0,
      164.81, 196.0, 174.61, 196.0,
    ];
    const marimba = [
      523.25, 659.25, 783.99, 659.25,
      880.0, 783.99, 659.25, 587.33,
      523.25, 0, 783.99, 1046.5,
      880.0, 783.99, 659.25, 0,
    ];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const bassIdx = this.musicStep % bass.length;
      const leadIdx = this.musicStep % marimba.length;

      // Bouncy syncopated bass
      this.playTone(bass[bassIdx], 0.14, 'triangle', 0.052);

      // Sunny marimba pluck
      const note = marimba[leadIdx];
      if (note > 0) {
        this.playTone(note, 0.11, 'sine', 0.042);
      }

      // Soft off-beat shaker tick
      if (this.musicStep % 2 === 1) {
        this.playNoiseBurst(0.035, 'highpass', 5500, 6500, 0.8, 0.018, 0.004);
      }

      this.musicStep++;
    }, 205);
  }

  /**
   * Dreamy upbeat zero-G synth loop for Raumknall (Space Pop).
   */
  public startSpaceMusic(): void {
    if (this.muted) return;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicStep = 0;

    // Lush F-Lydian / D-minor-9 floating synth arpeggio + warm sub-bass
    const bass = [
      174.61, 0, 174.61, 220.0,
      146.83, 0, 146.83, 196.0,
      130.81, 0, 130.81, 164.81,
      196.0, 0, 220.0, 0,
    ];
    const arp = [
      523.25, 659.25, 783.99, 987.77,
      880.0, 783.99, 659.25, 587.33,
      523.25, 659.25, 880.0, 1046.5,
      987.77, 880.0, 783.99, 659.25,
    ];
    const shimmer = [
      1318.51, 0, 0, 0,
      1174.66, 0, 0, 0,
      1046.5, 0, 0, 0,
      1567.98, 0, 0, 0,
    ];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const idx = this.musicStep % arp.length;
      const b = bass[idx];
      if (b > 0) {
        this.playTone(b, 0.24, 'sine', 0.052);
      }
      this.playTone(arp[idx], 0.17, 'triangle', 0.036);
      const s = shimmer[idx];
      if (s > 0) {
        this.playTone(s, 0.34, 'sine', 0.022);
      }
      if (this.musicStep % 4 === 2) {
        this.playNoiseBurst(0.03, 'highpass', 6200, 7600, 0.9, 0.014, 0.004);
      }
      this.musicStep++;
    }, 185);
  }

  /**
   * Deep bubbly aquatic adventure groove for 1000 Lecks (20,000 Leaks).
   */
  public startUnderwaterMusic(): void {
    if (this.muted) return;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicStep = 0;

    // Warm aquatic Dorian groove + liquid steel-drum plucks + rising bubble blips
    const bass = [
      110.0, 0, 164.81, 146.83,
      130.81, 0, 146.83, 164.81,
    ];
    const pluck = [
      440.0, 523.25, 0, 659.25,
      587.33, 523.25, 493.88, 0,
      440.0, 659.25, 783.99, 0,
      659.25, 587.33, 523.25, 493.88,
    ];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const bIdx = this.musicStep % bass.length;
      const pIdx = this.musicStep % pluck.length;

      if (bass[bIdx] > 0) {
        this.playTone(bass[bIdx], 0.22, 'sine', 0.058);
      }
      if (pluck[pIdx] > 0) {
        this.playTone(pluck[pIdx], 0.14, 'triangle', 0.038);
      }
      // Subtle underwater bubble blip on off-beats
      if (this.musicStep % 4 === 3) {
        const bubbleStart = 320 + ((this.musicStep * 73) % 240);
        this.playTone(bubbleStart, 0.065, 'sine', 0.022, bubbleStart * 1.9);
      }
      this.musicStep++;
    }, 215);
  }

  /**
   * Energetic arcade synth-bass rally groove for Rally Ball.
   */
  public startArenaMusic(): void {
    if (this.muted) return;
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.musicStep = 0;

    // Driving E-minor / G-major arcade synth bass + punchy chord stabs
    const bass = [
      164.81, 164.81, 196.0, 164.81,
      146.83, 146.83, 196.0, 220.0,
      130.81, 130.81, 164.81, 196.0,
      146.83, 164.81, 196.0, 246.94,
    ];
    const lead = [
      659.25, 0, 783.99, 0,
      880.0, 783.99, 659.25, 587.33,
      523.25, 0, 659.25, 783.99,
      880.0, 0, 987.77, 783.99,
    ];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const idx = this.musicStep % bass.length;
      // Punchy sawtooth/triangle synth bass
      this.playTone(bass[idx], 0.12, 'sawtooth', 0.038);
      this.playTone(bass[idx] * 0.5, 0.13, 'triangle', 0.042);

      if (lead[idx] > 0) {
        this.playTone(lead[idx], 0.11, 'square', 0.024);
      }

      // Crisp arcade kick / hi-hat pulse
      if (this.musicStep % 4 === 0) {
        this.playTone(120, 0.09, 'sine', 0.07, 42);
      } else if (this.musicStep % 2 === 1) {
        this.playNoiseBurst(0.03, 'highpass', 5800, 7200, 0.8, 0.018, 0.003);
      }

      this.musicStep++;
    }, 165);
  }

  public stopMusic(): void {
    try {
      if (this.musicTimer !== null) {
        clearInterval(this.musicTimer);
        this.musicTimer = null;
      }
      this.stopWaterAmbience();
    } catch {
      // Never throw when stopping music, even if AudioContext is suspended/closed
    }
  }
}

export const soundEngine = new SoundEngine();
