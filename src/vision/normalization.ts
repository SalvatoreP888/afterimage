/**
 * Depth Anything predicts relative inverse depth, not metric distance. Keep the
 * numeric interval stable over time instead of independently stretching every
 * frame; doing the latter makes a stationary room visibly breathe.
 */
export class RelativeDepthNormalizer {
  private low: number | null = null;
  private high: number | null = null;
  private lastTimestamp = 0;

  reset(): void {
    this.low = this.high = null;
    this.lastTimestamp = 0;
  }

  normalize(input: ArrayLike<number>, timestamp: number): Float32Array {
    const output = new Float32Array(input.length);
    const samples: number[] = [];
    const stride = Math.max(1, Math.floor(input.length / 4096));
    for (let i = 0; i < input.length; i += stride) {
      if (Number.isFinite(input[i])) samples.push(input[i]);
    }
    if (!samples.length) throw new Error('The depth model returned no finite depth values.');
    samples.sort((a, b) => a - b);
    const low = samples[Math.floor((samples.length - 1) * 0.02)];
    const high = samples[Math.floor((samples.length - 1) * 0.98)];
    const dt = Math.max(0, timestamp - this.lastTimestamp);
    if (this.low === null || this.high === null) {
      this.low = low;
      this.high = Math.max(high, low + 1e-6);
    } else {
      const alpha = Math.min(0.25, 1 - Math.exp(-dt / 3));
      this.low += (low - this.low) * alpha;
      this.high += (Math.max(high, low + 1e-6) - this.high) * alpha;
    }
    this.lastTimestamp = timestamp;
    const range = Math.max(1e-6, this.high - this.low);
    for (let i = 0; i < input.length; i++) {
      // Invalid predictions stay invalid: the projection layer can skip them.
      output[i] = Number.isFinite(input[i])
        ? Math.max(0, Math.min(1, (input[i] - this.low) / range))
        : Number.NaN;
    }
    return output;
  }
}

/** Bilinear resize for a confidence mask, preserving its unmirrored alignment. */
export function resizeMask(
  source: ArrayLike<number>, sourceWidth: number, sourceHeight: number,
  width: number, height: number,
): Float32Array {
  if (source.length !== sourceWidth * sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error('Pose mask dimensions do not match its data.');
  }
  const output = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(sourceHeight - 1, (y + 0.5) * sourceHeight / height - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(sourceHeight - 1, y0 + 1), ty = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(sourceWidth - 1, (x + 0.5) * sourceWidth / width - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(sourceWidth - 1, x0 + 1), tx = sx - x0;
      const top = source[y0 * sourceWidth + x0] * (1 - tx) + source[y0 * sourceWidth + x1] * tx;
      const bottom = source[y1 * sourceWidth + x0] * (1 - tx) + source[y1 * sourceWidth + x1] * tx;
      output[y * width + x] = Math.max(0, Math.min(1, top * (1 - ty) + bottom * ty));
    }
  }
  return output;
}
