import { fftRadix2, hannWindow, median, nextPow2, resampleLinear } from './math';

interface Complex {
  re: number;
  im: number;
}

/**
 * Compute LPC coefficients using Burg's method (stable all-pole reflection recursion).
 * Returns [1, a1, a2, ..., ap].
 */
function lpcBurg(frame: Float64Array, order: number): Float64Array {
  const n = frame.length;
  const a = new Float64Array(order + 1);
  a[0] = 1;
  if (n <= order + 1) return a;

  const ef = new Float64Array(frame);
  const eb = new Float64Array(frame);

  for (let m = 1; m <= order; m += 1) {
    let num = 0;
    let den = 0;
    for (let i = m; i < n; i += 1) {
      num += ef[i] * eb[i - 1];
      den += ef[i] * ef[i] + eb[i - 1] * eb[i - 1];
    }
    if (den < 1e-12) break;
    let k = (-2 * num) / den;
    if (k > 0.999) k = 0.999;
    if (k < -0.999) k = -0.999;

    const aPrev = a.slice();
    a[m] = k;
    for (let j = 1; j < m; j += 1) {
      a[j] = aPrev[j] + k * aPrev[m - j];
    }

    for (let i = n - 1; i >= m; i -= 1) {
      const fOld = ef[i];
      const bOld = eb[i - 1];
      ef[i] = fOld + k * bOld;
      eb[i] = bOld + k * fOld;
    }
  }
  return a;
}

/**
 * Find all complex roots of monic polynomial z^p + a1*z^(p-1) + ... + ap
 * via deterministic Durand-Kerner iteration.
 */
function polyRoots(coeffs: Float64Array): Complex[] {
  const p = coeffs.length - 1;
  if (p <= 0) return [];

  const roots: Complex[] = [];
  const radius = 0.92;
  for (let i = 0; i < p; i += 1) {
    const angle = (2 * Math.PI * i) / p + 0.1234;
    roots.push({ re: radius * Math.cos(angle), im: radius * Math.sin(angle) });
  }

  for (let iter = 0; iter < 50; iter += 1) {
    let maxStep = 0;
    for (let i = 0; i < p; i += 1) {
      const z = roots[i];
      // Evaluate polynomial using Horner's method
      let pRe = 1;
      let pIm = 0;
      for (let k = 1; k <= p; k += 1) {
        const nextRe = pRe * z.re - pIm * z.im + coeffs[k];
        const nextIm = pRe * z.im + pIm * z.re;
        pRe = nextRe;
        pIm = nextIm;
      }

      // Evaluate product of (z - r_j) for j != i
      let dRe = 1;
      let dIm = 0;
      for (let j = 0; j < p; j += 1) {
        if (i === j) continue;
        const diffRe = z.re - roots[j].re;
        const diffIm = z.im - roots[j].im;
        const nextRe = dRe * diffRe - dIm * diffIm;
        const nextIm = dRe * diffIm + dIm * diffRe;
        dRe = nextRe;
        dIm = nextIm;
      }

      const denom = dRe * dRe + dIm * dIm;
      if (denom < 1e-18) continue;
      const stepRe = (pRe * dRe + pIm * dIm) / denom;
      const stepIm = (pIm * dRe - pRe * dIm) / denom;
      roots[i] = { re: z.re - stepRe, im: z.im - stepIm };
      const mag = Math.hypot(stepRe, stepIm);
      if (mag > maxStep) maxStep = mag;
    }
    if (maxStep < 1e-6) break;
  }
  return roots;
}

function estimateFrameDfHz(
  pcmResampled: Float32Array,
  start: number,
  winSize: number,
  sr: number,
  maxFormantHz: number,
  lpcOrder: number
): number | null {
  if (start + winSize > pcmResampled.length) return null;
  const win = hannWindow(winSize);
  const frame = new Float64Array(winSize);
  // Pre-emphasis (alpha = 0.97)
  let prev = pcmResampled[start];
  for (let i = 0; i < winSize; i += 1) {
    const curr = pcmResampled[start + i];
    frame[i] = (curr - 0.97 * prev) * win[i];
    prev = curr;
  }

  const lpc = lpcBurg(frame, lpcOrder);
  const roots = polyRoots(lpc);
  const candidates: number[] = [];

  for (const r of roots) {
    if (r.im <= 1e-5) continue;
    const mag = Math.hypot(r.re, r.im);
    if (mag >= 1.0 || mag < 0.4) continue;
    const freq = (Math.atan2(r.im, r.re) * sr) / (2 * Math.PI);
    const bw = (-Math.log(mag) * sr) / Math.PI;
    if (freq >= 150 && freq <= maxFormantHz - 200 && bw > 0 && bw <= 650) {
      candidates.push(freq);
    }
  }

  candidates.sort((a, b) => a - b);
  if (candidates.length < 4) return null;
  const f1 = candidates[0];
  const f4 = candidates[3];
  const df = (f4 - f1) / 3;
  if (!Number.isFinite(df) || df < 700 || df > 1650) return null;
  return df;
}

export function estimateFormantDispersionHz(
  pcm: Float32Array,
  sampleRate: number,
  maxFormantHz = 5500,
  numFormants = 5,
  trimEnds = false
): number | null {
  if (pcm.length < sampleRate * 0.25) return null;
  let working = pcm;
  if (trimEnds && pcm.length > sampleRate * 3) {
    const trim = Math.floor(sampleRate * 1.0);
    working = pcm.slice(trim, pcm.length - trim);
  }

  const targetSr = maxFormantHz * 2; // 11,000 Hz
  const resampled = resampleLinear(working, sampleRate, targetSr);
  const winSize = Math.max(64, Math.round(targetSr * 0.025));
  const hopSize = Math.max(32, Math.round(targetSr * 0.02));
  const lpcOrder = numFormants * 2 + 2;

  const dfs: number[] = [];
  // Cap number of frames analyzed for deterministic speed on long audio
  const maxFrames = 60;
  const totalPossible = Math.max(1, Math.floor((resampled.length - winSize) / hopSize));
  const stride = Math.max(1, Math.ceil(totalPossible / maxFrames));

  for (
    let start = 0;
    start + winSize <= resampled.length;
    start += hopSize * stride
  ) {
    let e = 0;
    for (let i = 0; i < winSize; i += 1) {
      e += resampled[start + i] * resampled[start + i];
    }
    const rms = Math.sqrt(e / winSize);
    if (rms < 0.02) continue;

    const df = estimateFrameDfHz(resampled, start, winSize, targetSr, maxFormantHz, lpcOrder);
    if (df !== null) dfs.push(df);
  }

  return median(dfs);
}

export interface SpectralAcousticMetrics {
  h1H2Db: number | null;
  cppDb: number | null;
  spectralTiltDbPerOctave: number | null;
  lowBandRatio: number | null;
  spectralCentroidHz: number | null;
  creakRatio: number | null;
}

function linearRegressionSlope(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) return null;
  return (n * sxy - sx * sy) / denom;
}

export function extractSpectralMetrics(
  speechPcm: Float32Array,
  sampleRate: number,
  f0MedianHz: number | null,
  vowelPcm?: Float32Array | null,
  vowelSampleRate?: number,
  voicedF0List: number[] = []
): SpectralAcousticMetrics {
  const frameSize = Math.max(256, Math.round(sampleRate * 0.025));
  const fftSize = nextPow2(Math.max(frameSize, 1024));
  const win = hannWindow(frameSize);
  const hopSize = Math.max(64, Math.round(sampleRate * 0.02));

  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const mag = new Float64Array(fftSize / 2);

  const tilts: number[] = [];
  const lowRatios: number[] = [];
  const centroids: number[] = [];
  const cpps: number[] = [];

  const maxFrames = 60;
  const totalPossible = Math.max(1, Math.floor((speechPcm.length - frameSize) / hopSize));
  const stride = Math.max(1, Math.ceil(totalPossible / maxFrames));
  const binHz = sampleRate / fftSize;

  for (let start = 0; start + frameSize <= speechPcm.length; start += hopSize * stride) {
    let e = 0;
    for (let i = 0; i < frameSize; i += 1) {
      const s = speechPcm[start + i];
      e += s * s;
      real[i] = s * win[i];
      imag[i] = 0;
    }
    if (Math.sqrt(e / frameSize) < 0.02) continue;

    for (let i = frameSize; i < fftSize; i += 1) {
      real[i] = 0;
      imag[i] = 0;
    }
    fftRadix2(real, imag);

    let lowPower = 0;
    let totalPower4k = 0;
    let centroidNum = 0;
    let centroidDen = 0;
    const tiltX: number[] = [];
    const tiltY: number[] = [];

    for (let k = 1; k < fftSize / 2; k += 1) {
      const m = Math.hypot(real[k], imag[k]) + 1e-12;
      mag[k] = m;
      const freq = k * binHz;
      const pwr = m * m;
      if (freq >= 80 && freq <= 4000) {
        totalPower4k += pwr;
        if (freq <= 400) lowPower += pwr;
      }
      if (freq >= 80 && freq <= 5500) {
        centroidNum += freq * m;
        centroidDen += m;
      }
      if (freq >= 300 && freq <= 5000 && k % 2 === 0) {
        tiltX.push(Math.log2(freq));
        tiltY.push(20 * Math.log10(m));
      }
    }

    if (totalPower4k > 1e-12) {
      lowRatios.push(lowPower / totalPower4k);
    }
    if (centroidDen > 1e-12) {
      centroids.push(centroidNum / centroidDen);
    }
    const slope = linearRegressionSlope(tiltX, tiltY);
    if (slope !== null && Number.isFinite(slope)) {
      tilts.push(slope);
    }

    // Real cepstrum for CPP (within quefrency for 60..400Hz)
    const cRe = new Float64Array(fftSize);
    const cIm = new Float64Array(fftSize);
    cRe[0] = Math.log(Math.hypot(real[0], imag[0]) + 1e-12);
    for (let k = 1; k < fftSize / 2; k += 1) {
      const lv = Math.log(mag[k]);
      cRe[k] = lv;
      cRe[fftSize - k] = lv;
    }
    fftRadix2(cRe, cIm);
    const qMin = Math.max(2, Math.floor(sampleRate / 400));
    const qMax = Math.min(fftSize / 2 - 1, Math.ceil(sampleRate / 60));
    let qPeak = -Infinity;
    let qSum = 0;
    let qCount = 0;
    for (let q = qMin; q <= qMax; q += 1) {
      const val = cRe[q] / fftSize;
      if (val > qPeak) qPeak = val;
      qSum += val;
      qCount += 1;
    }
    if (qCount > 0 && Number.isFinite(qPeak)) {
      const meanFloor = qSum / qCount;
      // Scale to approximate dB CPP prominence range (~6..18 dB)
      const cppDb = Math.max(0, (qPeak - meanFloor) * 80);
      cpps.push(cppDb);
    }
  }

  // H1-H2 on long vowel stable region (fallback: speech)
  let h1H2Db: number | null = null;
  const hSource = vowelPcm && vowelPcm.length >= (vowelSampleRate ?? sampleRate) * 0.5 ? vowelPcm : speechPcm;
  const hSr = vowelPcm && vowelPcm.length >= (vowelSampleRate ?? sampleRate) * 0.5 ? (vowelSampleRate ?? sampleRate) : sampleRate;
  if (f0MedianHz && f0MedianHz >= 60 && f0MedianHz <= 400) {
    const hWinLen = Math.max(512, Math.round(hSr * 0.04));
    const hFftSize = nextPow2(Math.max(hWinLen, 2048));
    const hWin = hannWindow(hWinLen);
    const hRe = new Float64Array(hFftSize);
    const hIm = new Float64Array(hFftSize);
    const hBinHz = hSr / hFftSize;

    const startOffset =
      hSource.length > hSr * 3 ? Math.floor(hSr * 1.0) : Math.max(0, Math.floor((hSource.length - hWinLen) / 2));
    const endOffset = hSource.length > hSr * 3 ? hSource.length - Math.floor(hSr * 1.0) : hSource.length;
    const hHop = Math.max(128, Math.floor((endOffset - startOffset) / 16));
    const hVals: number[] = [];

    for (let s = startOffset; s + hWinLen <= endOffset; s += hHop) {
      for (let i = 0; i < hWinLen; i += 1) {
        hRe[i] = hSource[s + i] * hWin[i];
        hIm[i] = 0;
      }
      for (let i = hWinLen; i < hFftSize; i += 1) {
        hRe[i] = 0;
        hIm[i] = 0;
      }
      fftRadix2(hRe, hIm);

      const peakNear = (freq: number): number => {
        const k0 = Math.round(freq / hBinHz);
        let best = 1e-12;
        for (let k = Math.max(1, k0 - 2); k <= Math.min(hFftSize / 2 - 1, k0 + 2); k += 1) {
          const m = Math.hypot(hRe[k], hIm[k]);
          if (m > best) best = m;
        }
        return best;
      };

      const h1 = peakNear(f0MedianHz);
      const h2 = peakNear(f0MedianHz * 2);
      const diffDb = 20 * Math.log10(h1 / h2);
      if (Number.isFinite(diffDb) && diffDb >= -25 && diffDb <= 30) {
        hVals.push(diffDb);
      }
    }
    h1H2Db = median(hVals);
  }

  // Conservative creak detector: fraction of voiced frames below 105Hz
  let creakRatio: number | null = null;
  if (voicedF0List.length > 0) {
    const lowCount = voicedF0List.filter((f) => f < 105).length;
    creakRatio = lowCount / voicedF0List.length;
  }

  return {
    h1H2Db,
    cppDb: median(cpps),
    spectralTiltDbPerOctave: median(tilts),
    lowBandRatio: median(lowRatios),
    spectralCentroidHz: median(centroids),
    creakRatio
  };
}
