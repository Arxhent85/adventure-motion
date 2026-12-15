/**
 * One-Euro-Filter: Adaptive low-pass filter that eliminates jitter when still
 * while maintaining ultra-low latency during fast athletic movements.
 * Reference: Géry Casiez, Nicolas Roussel, Daniel Vogel (CHI 2012)
 */
export class OneEuroFilter {
  private freq: number;
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.6, beta = 0.08, dCutoff = 1.0, freq = 30) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.freq = freq;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }

  public filter(x: number, timestampMs: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.tPrev = timestampMs;
      this.dxPrev = 0;
      return x;
    }

    const dt = Math.max((timestampMs - this.tPrev) / 1000, 1 / 120);
    this.freq = 1 / dt;
    this.tPrev = timestampMs;

    const dx = (x - this.xPrev) * this.freq;
    const edAlpha = this.alpha(this.dCutoff, dt);
    const dxHat = edAlpha * dx + (1 - edAlpha) * this.dxPrev;
    this.dxPrev = dxHat;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;

    return xHat;
  }

  public reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}
