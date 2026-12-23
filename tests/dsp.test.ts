import { describe, expect, it } from 'vitest';
import { analyzeAudioDsp } from '../src/dsp/analyze';
import { extractF0Summary } from '../src/dsp/f0';
import { fftRadix2, removeDcOffset, resampleLinear } from '../src/dsp/math';

function makeSine(freqHz: number, durationSec: number, sampleRate = 48000, amp = 0.6): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

function makeHarmonicTone(
  f0Hz: number,
  durationSec: number,
  sampleRate = 48000
): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    out[i] =
      0.45 * Math.sin(2 * Math.PI * f0Hz * t) +
      0.3 * Math.sin(2 * Math.PI * f0Hz * 2 * t) +
      0.18 * Math.sin(2 * Math.PI * f0Hz * 3 * t) +
      0.1 * Math.sin(2 * Math.PI * f0Hz * 4 * t);
  }
  return out;
}

function makePseudoNoise(durationSec: number, sampleRate = 48000, amp = 0.35): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  let seed = 123456789;
  for (let i = 0; i < len; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const r = (seed / 0xffffffff) * 2 - 1;
    out[i] = r * amp;
  }
  return out;
}

describe('DSP math helpers', () => {
  it('removes DC offset accurately', () => {
    const input = new Float32Array([0.5, 1.5, 0.5, 1.5]);
    const out = removeDcOffset(input);
    const mean = out.reduce((a, b) => a + b, 0) / out.length;
    expect(Math.abs(mean)).toBeLessThan(1e-6);
  });

  it('resamples linearly to target rate', () => {
    const src = makeSine(160, 0.5, 24000);
    const dst = resampleLinear(src, 24000, 48000);
    expect(dst.length).toBe(src.length * 2);
  });

  it('computes radix-2 FFT peak at expected bin', () => {
    const n = 256;
    const real = new Float64Array(n);
    const imag = new Float64Array(n);
    const kTarget = 8;
    for (let i = 0; i < n; i += 1) {
      real[i] = Math.cos((2 * Math.PI * kTarget * i) / n);
    }
    fftRadix2(real, imag);
    let maxIdx = 0;
    let maxMag = -1;
    for (let i = 0; i < n / 2; i += 1) {
      const mag = Math.hypot(real[i], imag[i]);
      if (mag > maxMag) {
        maxMag = mag;
        maxIdx = i;
      }
    }
    expect(maxIdx).toBe(kTarget);
  });
});

describe('DSP F0 extraction (YIN)', () => {
  it('tracks pure sine at 120Hz, 160Hz, and 220Hz within ±1.5Hz', () => {
    for (const targetHz of [120, 160, 220]) {
      const pcm = makeSine(targetHz, 1.2, 48000);
      const summary = extractF0Summary(pcm, { sampleRate: 48000 });
      expect(summary.f0ValidRatio).toBeGreaterThan(0.9);
      expect(summary.f0MedianHz).not.toBeNull();
      expect(Math.abs(summary.f0MedianHz! - targetHz)).toBeLessThan(1.5);
    }
  });

  it('avoids octave errors on harmonic vowel-like tone (142Hz)', () => {
    const pcm = makeHarmonicTone(142, 1.2, 48000);
    const summary = extractF0Summary(pcm, { sampleRate: 48000 });
    expect(summary.f0ValidRatio).toBeGreaterThan(0.9);
    expect(summary.f0MedianHz).not.toBeNull();
    expect(Math.abs(summary.f0MedianHz! - 142)).toBeLessThan(1.5);
  });

  it('flags silence and noise properly', () => {
    const silence = new Float32Array(48000 * 1.5);
    const sRes = analyzeAudioDsp({ speechPcm: silence, speechSampleRate: 48000 });
    expect(sRes.raw.quality_flags).toContain('mostly_silent');
    expect(sRes.raw.quality_flags).toContain('low_f0_coverage');
    expect(sRes.raw.f0_median_hz).toBeNull();

    const noise = makePseudoNoise(1.5, 48000);
    const nRes = analyzeAudioDsp({ speechPcm: noise, speechSampleRate: 48000 });
    expect(nRes.raw.f0_valid_ratio).toBeLessThan(0.5);
    expect(nRes.raw.quality_flags).toContain('low_f0_coverage');
  });

  it('detects clipping on overdriven signal', () => {
    const clipped = makeSine(150, 1.0, 48000, 1.4);
    for (let i = 0; i < clipped.length; i += 1) {
      clipped[i] = Math.max(-1, Math.min(1, clipped[i]));
    }
    const res = analyzeAudioDsp({ speechPcm: clipped, speechSampleRate: 48000 });
    expect(res.raw.quality_flags).toContain('clipping_detected');
  });

  it('is deterministic for identical input', () => {
    const pcm = makeHarmonicTone(155, 1.2, 48000);
    const a = analyzeAudioDsp({ speechPcm: pcm, speechSampleRate: 48000 });
    const b = analyzeAudioDsp({ speechPcm: pcm, speechSampleRate: 48000 });
    expect(a.raw).toEqual(b.raw);
  });
});
