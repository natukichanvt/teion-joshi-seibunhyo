export function removeDcOffset(pcm: Float32Array): Float32Array {
  if (pcm.length === 0) return new Float32Array(0);
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 1) {
    sum += pcm[i];
  }
  const mean = sum / pcm.length;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) {
    out[i] = pcm[i] - mean;
  }
  return out;
}

export function normalizePeakCopy(pcm: Float32Array, targetPeak = 0.9): Float32Array {
  if (pcm.length === 0) return new Float32Array(0);
  let peak = 0;
  for (let i = 0; i < pcm.length; i += 1) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
  }
  const out = new Float32Array(pcm.length);
  if (peak < 1e-6) return out;
  const gain = targetPeak / peak;
  for (let i = 0; i < pcm.length; i += 1) {
    out[i] = pcm[i] * gain;
  }
  return out;
}

export function resampleLinear(
  pcm: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (pcm.length === 0 || fromRate === toRate) return pcm.slice();
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(pcm.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = pcm[Math.min(idx, pcm.length - 1)];
    const s1 = pcm[Math.min(idx + 1, pcm.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

export function hannWindow(length: number): Float32Array {
  const w = new Float32Array(length);
  if (length <= 1) {
    w.fill(1);
    return w;
  }
  for (let i = 0; i < length; i += 1) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (length - 1)));
  }
  return w;
}

export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function fftRadix2(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  if (n <= 1) return;

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  // Iterative Cooley-Tukey butterflies
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepR = Math.cos(angle);
    const wStepI = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k += 1) {
        const i1 = start + k;
        const i2 = i1 + half;
        const tr = wr * real[i2] - wi * imag[i2];
        const ti = wr * imag[i2] + wi * real[i2];
        real[i2] = real[i1] - tr;
        imag[i2] = imag[i1] - ti;
        real[i1] += tr;
        imag[i1] += ti;
        const nextWr = wr * wStepR - wi * wStepI;
        wi = wr * wStepI + wi * wStepR;
        wr = nextWr;
      }
    }
  }
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const clamped = Math.max(0, Math.min(1, p));
  const idx = clamped * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
}

export function rmsOfSlice(pcm: Float32Array, start: number, length: number): number {
  const end = Math.min(pcm.length, start + length);
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i += 1) {
    sum += pcm[i] * pcm[i];
  }
  return Math.sqrt(sum / (end - start));
}
