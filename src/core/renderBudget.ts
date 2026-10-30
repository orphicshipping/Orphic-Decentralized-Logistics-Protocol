/** Presentation-only frame budget. It never changes data, selection, or time. */
export type RenderQualityTier = 'quality' | 'balanced' | 'performance';

const TIERS: readonly RenderQualityTier[] = ['performance', 'balanced', 'quality'];

export class AdaptiveRenderBudget {
  private lowSeconds = 0;
  private highSeconds = 0;
  tier: RenderQualityTier;

  constructor(initial: RenderQualityTier = 'quality') {
    this.tier = initial;
  }

  pixelRatioCap(): number {
    return this.tier === 'quality' ? 2 : this.tier === 'balanced' ? 1.5 : 1;
  }

  /** Bloom is presentation cost only. It does not change geometry or evidence. */
  bloomStrength(): number {
    return this.tier === 'quality' ? 0.55 : this.tier === 'balanced' ? 0.32 : 0.12;
  }

  /** Returns the new tier only when sustained evidence crosses a threshold. */
  observe(fps: number, windowSeconds: number): RenderQualityTier | null {
    if (!Number.isFinite(fps) || !Number.isFinite(windowSeconds) || windowSeconds <= 0) return null;
    if (fps < 42) {
      this.lowSeconds += windowSeconds;
      this.highSeconds = 0;
    } else if (fps > 57) {
      this.highSeconds += windowSeconds;
      this.lowSeconds = 0;
    } else {
      this.lowSeconds = Math.max(0, this.lowSeconds - windowSeconds);
      this.highSeconds = 0;
    }
    const index = TIERS.indexOf(this.tier);
    if (this.lowSeconds >= 3 && index > 0) {
      this.tier = TIERS[index - 1];
      this.lowSeconds = 0;
      return this.tier;
    }
    if (this.highSeconds >= 8 && index < TIERS.length - 1) {
      this.tier = TIERS[index + 1];
      this.highSeconds = 0;
      return this.tier;
    }
    return null;
  }
}

/** How much of the unit-sphere presentation is meaningful at this camera altitude.
 * This does not stream terrain, imagery, or a live feed. */
export type DetailHorizon = 'global' | 'regional' | 'local';

export function detailHorizon(altitudeKm: number): DetailHorizon {
  if (!Number.isFinite(altitudeKm) || altitudeKm < 0) throw new Error('Altitude must be finite kilometres above the presentation sphere.');
  if (altitudeKm > 8_000) return 'global';
  if (altitudeKm > 400) return 'regional';
  return 'local';
}
