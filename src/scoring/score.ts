import { SCORING_CONFIG_V0_1_0 } from '../config/scoring-v0.1.0';
import type {
  AnchorPoint,
  ComponentScores,
  ConfidenceLevel,
  MeasurementCondition,
  RawMetrics,
  ScoringConfig
} from '../types/domain';

function clampScore(v: number): number {
  if (!Number.isFinite(v)) return 50;
  return Math.max(0, Math.min(100, v));
}

/**
 * Piecewise linear interpolation across an anchor table.
 * Works for both ascending and descending anchor x-values.
 * Uses log2(x) when useLog2 = true (recommended for Hz metrics).
 */
export function interpolateAnchor(
  value: number,
  anchors: AnchorPoint[],
  useLog2 = false
): number {
  if (anchors.length === 0) return 50;
  const mapX = (x: number) => (useLog2 ? Math.log2(Math.max(1e-6, x)) : x);
  const xv = mapX(value);

  const pairs = anchors
    .map((a) => ({ x: mapX(a.x), score: a.score }))
    .sort((a, b) => a.x - b.x);

  if (xv <= pairs[0].x) return clampScore(pairs[0].score);
  if (xv >= pairs[pairs.length - 1].x) return clampScore(pairs[pairs.length - 1].score);

  for (let i = 0; i < pairs.length - 1; i += 1) {
    const a = pairs[i];
    const b = pairs[i + 1];
    if (xv >= a.x && xv <= b.x) {
      const span = b.x - a.x;
      if (Math.abs(span) < 1e-12) return clampScore(a.score);
      const t = (xv - a.x) / span;
      return clampScore(a.score + (b.score - a.score) * t);
    }
  }
  return clampScore(pairs[pairs.length - 1].score);
}

export function computeScoresFromRaw(
  raw: RawMetrics,
  config: ScoringConfig = SCORING_CONFIG_V0_1_0
): ComponentScores {
  const { anchors, weights } = config;

  // 1. 低音度
  const sF0Med =
    raw.f0_median_hz !== null
      ? interpolateAnchor(raw.f0_median_hz, anchors.f0MedianHz, true)
      : 0;
  const sF0P10 =
    raw.f0_p10_hz !== null
      ? interpolateAnchor(raw.f0_p10_hz, anchors.f0P10Hz, true)
      : 0;
  const sBelow150 =
    raw.below_150_ratio !== null
      ? interpolateAnchor(raw.below_150_ratio, anchors.below150Ratio, false)
      : 0;
  const low_voice = clampScore(
    weights.lowVoice.f0Median * sF0Med +
      weights.lowVoice.f0P10 * sF0P10 +
      weights.lowVoice.below150 * sBelow150
  );

  // 2. 女性共鳴 (log2 on Df Hz)
  const vowelDfScore =
    raw.formant_dispersion_vowel_hz !== null
      ? interpolateAnchor(raw.formant_dispersion_vowel_hz, anchors.formantDispersionHz, true)
      : null;
  const speechDfScore =
    raw.formant_dispersion_speech_hz !== null
      ? interpolateAnchor(raw.formant_dispersion_speech_hz, anchors.formantDispersionHz, true)
      : null;

  let feminine_resonance = 50;
  if (vowelDfScore !== null && speechDfScore !== null) {
    feminine_resonance =
      weights.feminineResonance.vowel * vowelDfScore +
      weights.feminineResonance.speech * speechDfScore;
  } else if (vowelDfScore !== null) {
    feminine_resonance = vowelDfScore;
  } else if (speechDfScore !== null) {
    feminine_resonance = speechDfScore;
  } else if (raw.formant_dispersion_hz !== null) {
    feminine_resonance = interpolateAnchor(raw.formant_dispersion_hz, anchors.formantDispersionHz, true);
  }
  feminine_resonance = clampScore(feminine_resonance);

  // 3. 柔らかさ
  const sH1H2 =
    raw.h1_h2_db !== null
      ? interpolateAnchor(raw.h1_h2_db, anchors.h1h2Db, false)
      : 50;
  const sCpp =
    raw.cpp_db !== null
      ? interpolateAnchor(raw.cpp_db, anchors.cppDb, false)
      : 50;
  const sTilt =
    raw.spectral_tilt_db_per_octave !== null
      ? interpolateAnchor(raw.spectral_tilt_db_per_octave, anchors.spectralTiltDbPerOctave, false)
      : 50;
  const softness = clampScore(
    weights.softness.h1h2 * sH1H2 +
      weights.softness.cpp * sCpp +
      weights.softness.tilt * sTilt
  );

  // 4. 抑揚
  const sIqr =
    raw.f0_iqr_semitones !== null
      ? interpolateAnchor(raw.f0_iqr_semitones, anchors.f0IqrSemitones, false)
      : 50;
  const sMove =
    raw.f0_movement_semitones_per_sec !== null
      ? interpolateAnchor(raw.f0_movement_semitones_per_sec, anchors.f0MovementSemitonesPerSec, false)
      : 50;
  const intonation = clampScore(
    weights.intonation.iqr * sIqr + weights.intonation.movement * sMove
  );

  // 5. 重厚さ
  const sLowBand =
    raw.low_band_ratio !== null
      ? interpolateAnchor(raw.low_band_ratio, anchors.lowBandRatio, false)
      : 50;
  const sCentroid =
    raw.spectral_centroid_hz !== null
      ? interpolateAnchor(raw.spectral_centroid_hz, anchors.spectralCentroidHz, true)
      : 50;
  const sCreak =
    raw.creak_ratio !== null
      ? interpolateAnchor(raw.creak_ratio, anchors.creakRatio, false)
      : 35;
  const heaviness = clampScore(
    weights.heaviness.lowBand * sLowBand +
      weights.heaviness.centroid * sCentroid +
      weights.heaviness.creak * sCreak
  );

  // 6. 女性らしさ成分 (MUST NEVER include F0 directly!)
  const feminine_component = clampScore(
    weights.feminineComponent.resonance * feminine_resonance +
      weights.feminineComponent.softness * softness +
      weights.feminineComponent.intonation * intonation
  );

  return {
    low_voice,
    feminine_component,
    feminine_resonance,
    softness,
    intonation,
    heaviness
  };
}

/**
 * Determine primary type using exact §12 priority order.
 */
export function classifyVoiceType(scores: ComponentScores): string {
  const L = scores.low_voice;
  const F = scores.feminine_component;
  const S = scores.softness;
  const I = scores.intonation;
  const H = scores.heaviness;

  if (L >= 80 && S >= 85 && H < 75) return '低音ASMR型';
  if (L >= 75 && F >= 65 && H < 72) return '低音お姉さん型';
  if (L >= 75 && H >= 72 && F < 68) return '王子様・イケボ型';
  if (L >= 85 && F < 55) return '重低音クール型';
  if (L >= 65 && I >= 78) return '表情豊かな低音型';
  if (L >= 55 && L < 75 && F >= 65) return '落ち着きお姉さん型';
  if (L < 55 && F >= 70) return '透明感ボイス型';
  if (L >= 65 && F >= 55) return 'バランス低音型';
  return 'ナチュラルボイス型';
}

/**
 * Select up to 2 highlight tags per §12.
 */
export function selectTags(scores: ComponentScores, raw: RawMetrics): string[] {
  const tags: string[] = [];
  if (scores.feminine_resonance >= 80) tags.push('女性共鳴高め');
  if (scores.softness >= 80) tags.push('息感のある柔らかさ');
  if (scores.intonation >= 80) tags.push('抑揚豊か');
  if (scores.heaviness >= 80) tags.push('重厚な響き');
  if (raw.below_150_ratio !== null && raw.below_150_ratio >= 0.6) {
    tags.push('低音域に長く滞在');
  }
  if (raw.f0_median_hz !== null && raw.f0_median_hz < 140) {
    tags.push('中央値140Hz未満');
  }
  return tags.slice(0, 2);
}

/**
 * Template-based comment generator (§13).
 */
export function generateCommentAndStrength(
  scores: ComponentScores
): { comment: string; strengthLabel: string } {
  const L = scores.low_voice;
  const F = scores.feminine_component;
  const R = scores.feminine_resonance;
  const S = scores.softness;
  const I = scores.intonation;
  const H = scores.heaviness;

  if (L >= 75 && F >= 70) {
    return {
      comment: '低いのに、響きは軽くて柔らかい。\n落ち着いたお姉さん感の中に、\n女性らしい余韻がちゃんと残る声。',
      strengthLabel: '強み：低音 × 女性共鳴'
    };
  }
  if (L >= 75 && H >= 72) {
    return {
      comment: '低く重い響きが前に出る、\n王子様のような存在感の声。\n低域の厚みがしっかり活きています。',
      strengthLabel: '強み：低音 × 重厚さ'
    };
  }
  if (L >= 55 && S >= 75) {
    return {
      comment: '落ち着いた低さに、\n息の柔らかさが重なる\n耳あたりのいい声。',
      strengthLabel: '強み：落ち着き × 柔らかさ'
    };
  }
  if (L >= 65 && I >= 75) {
    return {
      comment: '低音の土台に表情の動きが乗る、\n聞いていて飽きない声。\n抑揚のコントラストが魅力です。',
      strengthLabel: '強み：低音 × 抑揚'
    };
  }
  if (R >= 75) {
    return {
      comment: '音高は低くても、共鳴の軽さが\n女性らしい印象を支えている声。\nバランスのよい聴こえ方です。',
      strengthLabel: '強み：女性共鳴'
    };
  }
  return {
    comment: '無理に作り込まない、\n自然で聞き取りやすいバランスの声。\nマイクや話し方で表情も変わります。',
    strengthLabel: '強み：ナチュラルバランス'
  };
}

export function determineConfidence(
  input: MeasurementCondition,
  raw: RawMetrics
): ConfidenceLevel {
  const flags = new Set(raw.quality_flags);
  if (
    flags.has('voice_changer') ||
    flags.has('low_f0_coverage') ||
    raw.voiced_seconds < 10
  ) {
    return 'C';
  }
  if (
    input.mode === 'clip' ||
    input.bgm ||
    flags.has('no_long_vowel') ||
    flags.has('low_snr') ||
    flags.has('clipping_detected') ||
    flags.has('formant_mismatch_review') ||
    raw.voiced_seconds < 20 ||
    input.vowel_seconds < 2
  ) {
    return 'B';
  }
  return 'A';
}
