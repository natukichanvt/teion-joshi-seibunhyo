import { describe, expect, it } from 'vitest';
import { SCORING_CONFIG_V0_1_0 } from '../src/config/scoring-v0.1.0';
import {
  classifyVoiceType,
  computeScoresFromRaw,
  determineConfidence,
  interpolateAnchor,
  selectTags
} from '../src/scoring/score';
import type { RawMetrics } from '../src/types/domain';

function baseRaw(overrides: Partial<RawMetrics> = {}): RawMetrics {
  return {
    f0_median_hz: 142.0,
    f0_p10_hz: 126.0,
    below_150_ratio: 0.63,
    formant_dispersion_hz: 1210.0,
    formant_dispersion_vowel_hz: null,
    formant_dispersion_speech_hz: null,
    h1_h2_db: 7.8,
    cpp_db: 11.4,
    spectral_tilt_db_per_octave: -10.2,
    f0_iqr_semitones: 3.8,
    f0_movement_semitones_per_sec: 2.3,
    low_band_ratio: 0.56,
    spectral_centroid_hz: 1580,
    creak_ratio: 0.08,
    voiced_seconds: 22.0,
    f0_valid_ratio: 0.85,
    quality_flags: [],
    ...overrides
  };
}

describe('interpolateAnchor', () => {
  it('clamps out-of-range values to boundary scores', () => {
    const f0Anchors = SCORING_CONFIG_V0_1_0.anchors.f0MedianHz;
    expect(interpolateAnchor(320, f0Anchors, true)).toBe(0);
    expect(interpolateAnchor(70, f0Anchors, true)).toBe(100);
    expect(interpolateAnchor(145, f0Anchors, true)).toBe(85);
  });
});

describe('scoring formulas & mock sample verification', () => {
  it('matches mock low_voice = 84 for 142Hz / 126Hz / 63%', () => {
    const scores = computeScoresFromRaw(baseRaw());
    expect(Math.round(scores.low_voice)).toBe(84);
  });

  it('matches mock feminine_component = 76 for R=82, S=74, I=68', () => {
    const w = SCORING_CONFIG_V0_1_0.weights.feminineComponent;
    const fem = w.resonance * 82 + w.softness * 74 + w.intonation * 68;
    expect(Math.round(fem)).toBe(76);
  });

  it('classifies mock sample as 低音お姉さん型', () => {
    const type = classifyVoiceType({
      low_voice: 84,
      feminine_component: 76,
      feminine_resonance: 82,
      softness: 74,
      intonation: 68,
      heaviness: 57
    });
    expect(type).toBe('低音お姉さん型');
  });

  it('documents §14 JSON example Df=1210Hz interpolates to ~81 (not hardcoded 82)', () => {
    const rScore = interpolateAnchor(1210, SCORING_CONFIG_V0_1_0.anchors.formantDispersionHz, true);
    expect(Math.round(rScore)).toBe(81);
  });

  it('NEVER includes F0 directly in feminine_component', () => {
    const lowPitch = computeScoresFromRaw(
      baseRaw({ f0_median_hz: 105, f0_p10_hz: 92, below_150_ratio: 0.95 })
    );
    const highPitch = computeScoresFromRaw(
      baseRaw({ f0_median_hz: 240, f0_p10_hz: 195, below_150_ratio: 0.0 })
    );
    expect(lowPitch.feminine_component).toBeCloseTo(highPitch.feminine_component, 8);
    expect(lowPitch.feminine_resonance).toBeCloseTo(highPitch.feminine_resonance, 8);
    expect(lowPitch.softness).toBeCloseTo(highPitch.softness, 8);
  });
});

describe('type classification priority order & tags', () => {
  const s = (L: number, F: number, R: number, S: number, I: number, H: number) => ({
    low_voice: L,
    feminine_component: F,
    feminine_resonance: R,
    softness: S,
    intonation: I,
    heaviness: H
  });

  it('evaluates all 9 priority rules in order', () => {
    expect(classifyVoiceType(s(85, 70, 70, 86, 60, 70))).toBe('低音ASMR型');
    expect(classifyVoiceType(s(84, 76, 82, 74, 68, 57))).toBe('低音お姉さん型');
    expect(classifyVoiceType(s(80, 60, 60, 60, 60, 75))).toBe('王子様・イケボ型');
    expect(classifyVoiceType(s(88, 50, 50, 50, 50, 60))).toBe('重低音クール型');
    expect(classifyVoiceType(s(70, 50, 50, 50, 80, 50))).toBe('表情豊かな低音型');
    expect(classifyVoiceType(s(65, 70, 70, 70, 70, 50))).toBe('落ち着きお姉さん型');
    expect(classifyVoiceType(s(40, 75, 75, 75, 75, 40))).toBe('透明感ボイス型');
    expect(classifyVoiceType(s(70, 60, 60, 60, 60, 50))).toBe('バランス低音型');
    expect(classifyVoiceType(s(40, 40, 40, 40, 40, 40))).toBe('ナチュラルボイス型');
  });

  it('caps tags at maximum of 2', () => {
    const tags = selectTags(
      s(90, 85, 85, 85, 85, 85),
      baseRaw({ f0_median_hz: 130, below_150_ratio: 0.8 })
    );
    expect(tags.length).toBe(2);
    expect(tags).toEqual(['女性共鳴高め', '息感のある柔らかさ']);
  });
});

describe('confidence level rules', () => {
  it('assigns A for clean standard input, B for clip/no vowel, C for short/voice_changer', () => {
    expect(
      determineConfidence(
        { mode: 'standard', speech_seconds: 30, vowel_seconds: 5, sentence_seconds: 10, bgm: false, voice_changer: false },
        baseRaw({ voiced_seconds: 22, quality_flags: [] })
      )
    ).toBe('A');

    expect(
      determineConfidence(
        { mode: 'clip', speech_seconds: 30, vowel_seconds: 0, sentence_seconds: 0, bgm: false, voice_changer: false },
        baseRaw({ voiced_seconds: 18, quality_flags: ['no_long_vowel'] })
      )
    ).toBe('B');

    expect(
      determineConfidence(
        { mode: 'standard', speech_seconds: 30, vowel_seconds: 5, sentence_seconds: 0, bgm: false, voice_changer: true },
        baseRaw({ voiced_seconds: 22, quality_flags: ['voice_changer'] })
      )
    ).toBe('C');
  });
});
