import { SCORING_CONFIG_V0_1_0 } from '../config/scoring-v0.1.0';
import { interpolateAnchor } from '../scoring/score';
import type { AnalysisProgress, AudioQuality, RawMetrics } from '../types/domain';
import { extractF0Summary } from './f0';
import { estimateFormantDispersionHz, extractSpectralMetrics } from './features';
import { normalizePeakCopy, removeDcOffset, resampleLinear } from './math';

export interface DspAnalyzeInput {
  speechPcm: Float32Array;
  speechSampleRate: number;
  vowelPcm?: Float32Array | null;
  vowelSampleRate?: number;
  sentencePcm?: Float32Array | null;
  sentenceSampleRate?: number;
  qualityFlagsFromInput?: string[];
}

export interface DspAnalyzeOutput {
  raw: RawMetrics;
  speechQuality: AudioQuality;
  vowelDurationSeconds: number;
  sentenceDurationSeconds: number;
}

function computeQuality(pcm: Float32Array, sampleRate: number): AudioQuality {
  if (pcm.length === 0) {
    return {
      clippingRatio: 0,
      silenceRatio: 1,
      estimatedSnrDb: null,
      durationSeconds: 0,
      peakAbs: 0,
      rms: 0
    };
  }
  let peakAbs = 0;
  let clipCount = 0;
  let sumSq = 0;
  for (let i = 0; i < pcm.length; i += 1) {
    const a = Math.abs(pcm[i]);
    if (a > peakAbs) peakAbs = a;
    if (a >= 0.99) clipCount += 1;
    sumSq += pcm[i] * pcm[i];
  }
  const frameSize = Math.max(1, Math.round(sampleRate * 0.025));
  const frameRms: number[] = [];
  let silentFrames = 0;
  for (let start = 0; start < pcm.length; start += frameSize) {
    const end = Math.min(pcm.length, start + frameSize);
    let fSum = 0;
    for (let i = start; i < end; i += 1) {
      fSum += pcm[i] * pcm[i];
    }
    const r = Math.sqrt(fSum / Math.max(1, end - start));
    frameRms.push(r);
    if (r < 0.01) silentFrames += 1;
  }
  let estimatedSnrDb: number | null = null;
  if (frameRms.length >= 10) {
    const sorted = [...frameRms].sort((a, b) => a - b);
    const noiseFloor = Math.max(1e-5, sorted[Math.floor(sorted.length * 0.1)]);
    const signalLevel = Math.max(noiseFloor, sorted[Math.floor(sorted.length * 0.9)]);
    estimatedSnrDb = 20 * Math.log10(signalLevel / noiseFloor);
  }
  return {
    clippingRatio: clipCount / pcm.length,
    silenceRatio: frameRms.length > 0 ? silentFrames / frameRms.length : 1,
    estimatedSnrDb,
    durationSeconds: pcm.length / sampleRate,
    peakAbs,
    rms: Math.sqrt(sumSq / pcm.length)
  };
}

export function analyzeAudioDsp(
  input: DspAnalyzeInput,
  onProgress?: (progress: AnalysisProgress) => void
): DspAnalyzeOutput {
  const cfg = SCORING_CONFIG_V0_1_0.analysis;
  const targetRate = cfg.sampleRate;

  onProgress?.({ step: 1, totalSteps: 5, label: '音声を確認しています', ratio: 0.15 });

  const rawSpeechQuality = computeQuality(input.speechPcm, input.speechSampleRate);
  const dcFreeSpeech = removeDcOffset(input.speechPcm);
  const resampledSpeech = resampleLinear(dcFreeSpeech, input.speechSampleRate, targetRate);
  const normSpeech = normalizePeakCopy(resampledSpeech, 0.9);

  const flags: string[] = [...(input.qualityFlagsFromInput ?? [])];
  if (rawSpeechQuality.durationSeconds < 3) flags.push('too_short');
  if (rawSpeechQuality.silenceRatio > 0.85) flags.push('mostly_silent');
  if (rawSpeechQuality.clippingRatio >= 0.001) flags.push('clipping_detected');
  if (rawSpeechQuality.estimatedSnrDb !== null && rawSpeechQuality.estimatedSnrDb < 20) {
    flags.push('low_snr');
  }

  onProgress?.({ step: 2, totalSteps: 5, label: '音の高さを測っています', ratio: 0.45 });

  const f0 = extractF0Summary(normSpeech, {
    sampleRate: targetRate,
    frameMs: cfg.frameMs,
    hopMs: cfg.hopMs,
    minHz: cfg.f0MinHz,
    maxHz: cfg.f0MaxHz
  });

  if (f0.f0ValidRatio < 0.5) {
    flags.push('low_f0_coverage');
  }
  if (f0.voicedSeconds < 10) {
    flags.push('short_voiced_duration');
  }

  const vowelDurationSeconds = input.vowelPcm
    ? input.vowelPcm.length / (input.vowelSampleRate ?? targetRate)
    : 0;
  const sentenceDurationSeconds = input.sentencePcm
    ? input.sentencePcm.length / (input.sentenceSampleRate ?? targetRate)
    : 0;

  if (!input.vowelPcm || vowelDurationSeconds < 2) {
    flags.push('no_long_vowel');
  }

  onProgress?.({ step: 3, totalSteps: 5, label: '響きを測っています', ratio: 0.72 });

  const vowelDfHz =
    input.vowelPcm && vowelDurationSeconds >= 0.5
      ? estimateFormantDispersionHz(
          normalizePeakCopy(resampleLinear(removeDcOffset(input.vowelPcm), input.vowelSampleRate ?? targetRate, targetRate), 0.9),
          targetRate,
          cfg.maxFormantHz,
          cfg.numFormants,
          true
        )
      : null;

  const speechDfHz = estimateFormantDispersionHz(
    normSpeech,
    targetRate,
    cfg.maxFormantHz,
    cfg.numFormants,
    false
  );

  if (vowelDfHz !== null && speechDfHz !== null) {
    const vScore = interpolateAnchor(vowelDfHz, SCORING_CONFIG_V0_1_0.anchors.formantDispersionHz, true);
    const sScore = interpolateAnchor(speechDfHz, SCORING_CONFIG_V0_1_0.anchors.formantDispersionHz, true);
    if (Math.abs(vScore - sScore) > 25) {
      flags.push('formant_mismatch_review');
    }
  }

  let formantDispersionHz: number | null = null;
  if (vowelDfHz !== null && speechDfHz !== null) {
    formantDispersionHz = 0.6 * vowelDfHz + 0.4 * speechDfHz;
  } else {
    formantDispersionHz = vowelDfHz ?? speechDfHz;
  }
  if (formantDispersionHz === null) {
    flags.push('formant_unstable');
  }

  const voicedF0List = f0.frames
    .filter((f) => f.voiced && f.f0Hz !== null)
    .map((f) => f.f0Hz as number);

  const spectral = extractSpectralMetrics(
    normSpeech,
    targetRate,
    f0.f0MedianHz,
    input.vowelPcm
      ? normalizePeakCopy(resampleLinear(removeDcOffset(input.vowelPcm), input.vowelSampleRate ?? targetRate, targetRate), 0.9)
      : null,
    targetRate,
    voicedF0List
  );

  const raw: RawMetrics = {
    f0_median_hz: f0.f0MedianHz,
    f0_p10_hz: f0.f0P10Hz,
    below_150_ratio: f0.below150Ratio,
    formant_dispersion_hz: formantDispersionHz,
    formant_dispersion_vowel_hz: vowelDfHz,
    formant_dispersion_speech_hz: speechDfHz,
    h1_h2_db: spectral.h1H2Db,
    cpp_db: spectral.cppDb,
    spectral_tilt_db_per_octave: spectral.spectralTiltDbPerOctave,
    f0_iqr_semitones: f0.f0IqrSemitones,
    f0_movement_semitones_per_sec: f0.f0MovementSemitonesPerSec,
    low_band_ratio: spectral.lowBandRatio,
    spectral_centroid_hz: spectral.spectralCentroidHz,
    creak_ratio: spectral.creakRatio,
    voiced_seconds: f0.voicedSeconds,
    f0_valid_ratio: f0.f0ValidRatio,
    quality_flags: flags
  };

  onProgress?.({ step: 4, totalSteps: 5, label: '成分を計算しています', ratio: 0.9 });

  return {
    raw,
    speechQuality: rawSpeechQuality,
    vowelDurationSeconds,
    sentenceDurationSeconds
  };
}
