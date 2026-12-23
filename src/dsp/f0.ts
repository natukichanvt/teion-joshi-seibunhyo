import { median, percentile, resampleLinear, rmsOfSlice } from './math';

export interface F0Frame {
  timeSec: number;
  rms: number;
  isSpeechEnergy: boolean;
  voiced: boolean;
  f0Hz: number | null;
  confidence: number;
}

export interface F0Summary {
  frames: F0Frame[];
  f0MedianHz: number | null;
  f0P10Hz: number | null;
  below150Ratio: number | null;
  f0IqrSemitones: number | null;
  f0MovementSemitonesPerSec: number | null;
  voicedSeconds: number;
  speechSeconds: number;
  f0ValidRatio: number;
}

export interface F0Options {
  sampleRate: number;
  frameMs?: number;
  hopMs?: number;
  minHz?: number;
  maxHz?: number;
  yinThreshold?: number;
  minConfidence?: number;
}

/**
 * YIN pitch estimator for a single frame (cumulative mean normalized difference).
 */
export function estimateFrameF0Yin(
  pcm: Float32Array,
  start: number,
  windowSize: number,
  sampleRate: number,
  minHz: number,
  maxHz: number,
  yinThreshold: number
): { f0Hz: number | null; confidence: number } {
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const tauMax = Math.min(Math.floor(windowSize / 2) - 1, Math.ceil(sampleRate / minHz));
  if (tauMax <= tauMin || start + windowSize > pcm.length) {
    return { f0Hz: null, confidence: 0 };
  }

  const diff = new Float64Array(tauMax + 1);
  const integrateLen = windowSize - tauMax;
  if (integrateLen <= 0) {
    return { f0Hz: null, confidence: 0 };
  }

  for (let tau = 1; tau <= tauMax; tau += 1) {
    let sum = 0;
    for (let j = 0; j < integrateLen; j += 1) {
      const delta = pcm[start + j] - pcm[start + j + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float64Array(tauMax + 1);
  cmnd[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau += 1) {
    runningSum += diff[tau];
    cmnd[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = tauMin; tau <= tauMax; tau += 1) {
    if (cmnd[tau] < yinThreshold) {
      while (tau + 1 <= tauMax && cmnd[tau + 1] < cmnd[tau]) {
        tau += 1;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) {
    let minVal = 1;
    for (let tau = tauMin; tau <= tauMax; tau += 1) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        tauEstimate = tau;
      }
    }
  }

  if (tauEstimate <= 0) {
    return { f0Hz: null, confidence: 0 };
  }

  // Parabolic interpolation around tauEstimate
  let betterTau = tauEstimate;
  if (tauEstimate > tauMin && tauEstimate < tauMax) {
    const s0 = cmnd[tauEstimate - 1];
    const s1 = cmnd[tauEstimate];
    const s2 = cmnd[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) {
        betterTau = tauEstimate + shift;
      }
    }
  }

  const f0Hz = sampleRate / betterTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmnd[tauEstimate]));
  if (f0Hz < minHz || f0Hz > maxHz || !Number.isFinite(f0Hz)) {
    return { f0Hz: null, confidence: 0 };
  }
  return { f0Hz, confidence };
}

/**
 * Extract F0 track using YIN with energy gating and octave-jump outlier filtering.
 */
export function extractF0Summary(pcm: Float32Array, options: F0Options): F0Summary {
  const inputRate = options.sampleRate;
  const f0TargetRate = inputRate > 20000 ? 16000 : inputRate;
  const workingPcm =
    f0TargetRate !== inputRate ? resampleLinear(pcm, inputRate, f0TargetRate) : pcm;
  const sampleRate = f0TargetRate;
  const frameMs = options.frameMs ?? 25;
  const hopMs = options.hopMs ?? 10;
  const minHz = options.minHz ?? 60;
  const maxHz = options.maxHz ?? 400;
  const yinThreshold = options.yinThreshold ?? 0.15;
  const minConfidence = options.minConfidence ?? 0.65;

  // Use a slightly longer window for YIN so 60Hz (16.6ms period) always fits >= 2 periods.
  const energyFrameSize = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const yinWindowSize = Math.max(
    energyFrameSize,
    Math.ceil((sampleRate / minHz) * 2.4)
  );
  const hopSize = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
  const hopSec = hopSize / sampleRate;

  const rmsList: number[] = [];
  for (let start = 0; start + yinWindowSize <= workingPcm.length; start += hopSize) {
    rmsList.push(rmsOfSlice(workingPcm, start, energyFrameSize));
  }

  if (rmsList.length === 0) {
    return {
      frames: [],
      f0MedianHz: null,
      f0P10Hz: null,
      below150Ratio: null,
      f0IqrSemitones: null,
      f0MovementSemitonesPerSec: null,
      voicedSeconds: 0,
      speechSeconds: 0,
      f0ValidRatio: 0
    };
  }

  const p90Rms = percentile(rmsList, 0.9) ?? 0;
  const speechThreshold = Math.max(0.012, p90Rms * 0.14);

  const frames: F0Frame[] = [];
  let frameIdx = 0;
  for (let start = 0; start + yinWindowSize <= workingPcm.length; start += hopSize) {
    const rms = rmsList[frameIdx];
    const timeSec = (start + energyFrameSize / 2) / sampleRate;
    const isSpeechEnergy = rms >= speechThreshold;

    if (!isSpeechEnergy) {
      frames.push({
        timeSec,
        rms,
        isSpeechEnergy: false,
        voiced: false,
        f0Hz: null,
        confidence: 0
      });
    } else {
      const est = estimateFrameF0Yin(
        workingPcm,
        start,
        yinWindowSize,
        sampleRate,
        minHz,
        maxHz,
        yinThreshold
      );
      const voiced = est.f0Hz !== null && est.confidence >= minConfidence;
      frames.push({
        timeSec,
        rms,
        isSpeechEnergy: true,
        voiced,
        f0Hz: voiced ? est.f0Hz : null,
        confidence: est.confidence
      });
    }
    frameIdx += 1;
  }

  // Log-F0 median filter (5-frame neighborhood) for octave-jump suppression
  const rawLogF0 = frames.map((f) => (f.voiced && f.f0Hz ? Math.log2(f.f0Hz) : null));
  const filteredF0: Array<number | null> = rawLogF0.map((val, i) => {
    if (val === null) return null;
    const neighbors: number[] = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(rawLogF0.length - 1, i + 2); k += 1) {
      const nv = rawLogF0[k];
      if (nv !== null) neighbors.push(nv);
    }
    if (neighbors.length < 3) return Math.pow(2, val);
    const localMed = median(neighbors)!;
    // Reject sudden octave jumps (>= 0.85 octave = ~10.2 semitones from local median)
    if (Math.abs(val - localMed) >= 0.85) {
      return null;
    }
    return Math.pow(2, localMed);
  });

  const validF0s: number[] = [];
  for (let i = 0; i < frames.length; i += 1) {
    const f0 = filteredF0[i];
    if (f0 !== null) {
      frames[i].f0Hz = f0;
      frames[i].voiced = true;
      validF0s.push(f0);
    } else if (frames[i].voiced) {
      frames[i].f0Hz = null;
      frames[i].voiced = false;
    }
  }

  const speechFrames = frames.filter((f) => f.isSpeechEnergy).length;
  const voicedFrames = validF0s.length;
  const speechSeconds = speechFrames * hopSec;
  const voicedSeconds = voicedFrames * hopSec;
  const f0ValidRatio = speechFrames > 0 ? voicedFrames / speechFrames : 0;

  if (validF0s.length === 0) {
    return {
      frames,
      f0MedianHz: null,
      f0P10Hz: null,
      below150Ratio: null,
      f0IqrSemitones: null,
      f0MovementSemitonesPerSec: null,
      voicedSeconds: 0,
      speechSeconds,
      f0ValidRatio: 0
    };
  }

  const f0MedianHz = median(validF0s);
  const f0P10Hz = percentile(validF0s, 0.1);
  const f0P25Hz = percentile(validF0s, 0.25);
  const f0P75Hz = percentile(validF0s, 0.75);
  const below150Count = validF0s.filter((f) => f < 150).length;
  const below150Ratio = below150Count / validF0s.length;
  const f0IqrSemitones =
    f0P25Hz && f0P75Hz ? 12 * Math.log2(f0P75Hz / f0P25Hz) : null;

  // F0 movement across consecutive voiced frames only (never bridges silence)
  const movements: number[] = [];
  for (let i = 1; i < frames.length; i += 1) {
    const prev = frames[i - 1];
    const curr = frames[i];
    if (prev.voiced && curr.voiced && prev.f0Hz && curr.f0Hz) {
      const semi = Math.abs(12 * Math.log2(curr.f0Hz / prev.f0Hz));
      const rate = semi / hopSec;
      // Ignore extreme glitch steps
      if (rate <= 60) {
        movements.push(rate);
      }
    }
  }
  const f0MovementSemitonesPerSec = median(movements);

  return {
    frames,
    f0MedianHz,
    f0P10Hz,
    below150Ratio,
    f0IqrSemitones,
    f0MovementSemitonesPerSec,
    voicedSeconds,
    speechSeconds,
    f0ValidRatio
  };
}
