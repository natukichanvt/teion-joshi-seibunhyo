import type { ResultCardData, ScoringConfig } from '../types/domain';

export const SCORING_CONFIG_V0_1_0: ScoringConfig = {
  scoring_version: '0.1.0',
  defaultSentence: '今日はいい天気ですね。帰りに温かいお茶を買って帰りましょう。',
  hashtag: '#低音女子成分表',
  disclaimerShort: 'β版・お遊び判定です ・ 聴感成分の目安です',
  disclaimerFull:
    'β版・お遊び判定です。スコアは声の聴こえ方の目安で、性別・身体・年齢や声の価値を判定するものではありません。マイクや部屋、話し方などの測定条件で結果は変わります。結果の受け取り・公開は自己責任でお願いします。本人の同意なく他人の声を測定・公開しないでください。',
  cardSize: { width: 1200, height: 1500 },
  analysis: {
    sampleRate: 48000,
    frameMs: 25,
    hopMs: 10,
    f0MinHz: 60,
    f0MaxHz: 400,
    maxFormantHz: 5500,
    numFormants: 5
  },
  weights: {
    lowVoice: { f0Median: 0.65, f0P10: 0.2, below150: 0.15 },
    feminineResonance: { vowel: 0.6, speech: 0.4 },
    softness: { h1h2: 0.45, cpp: 0.25, tilt: 0.3 },
    intonation: { iqr: 0.6, movement: 0.4 },
    heaviness: { lowBand: 0.45, centroid: 0.3, creak: 0.25 },
    feminineComponent: { resonance: 0.45, softness: 0.25, intonation: 0.3 }
  },
  anchors: {
    f0MedianHz: [
      { x: 260, score: 0 },
      { x: 230, score: 15 },
      { x: 210, score: 28 },
      { x: 190, score: 44 },
      { x: 175, score: 58 },
      { x: 160, score: 72 },
      { x: 145, score: 85 },
      { x: 130, score: 93 },
      { x: 115, score: 98 },
      { x: 100, score: 100 }
    ],
    f0P10Hz: [
      { x: 200, score: 0 },
      { x: 180, score: 15 },
      { x: 165, score: 30 },
      { x: 150, score: 48 },
      { x: 135, score: 66 },
      { x: 120, score: 82 },
      { x: 105, score: 94 },
      { x: 90, score: 100 }
    ],
    below150Ratio: [
      { x: 0.0, score: 0 },
      { x: 0.1, score: 18 },
      { x: 0.25, score: 38 },
      { x: 0.4, score: 58 },
      { x: 0.55, score: 76 },
      { x: 0.7, score: 90 },
      { x: 0.85, score: 100 }
    ],
    formantDispersionHz: [
      { x: 850, score: 5 },
      { x: 950, score: 25 },
      { x: 1050, score: 48 },
      { x: 1150, score: 70 },
      { x: 1250, score: 88 },
      { x: 1350, score: 100 }
    ],
    h1h2Db: [
      { x: -5, score: 10 },
      { x: 0, score: 35 },
      { x: 5, score: 60 },
      { x: 10, score: 82 },
      { x: 15, score: 100 }
    ],
    cppDb: [
      { x: 18, score: 15 },
      { x: 15, score: 40 },
      { x: 12, score: 65 },
      { x: 9, score: 88 },
      { x: 6, score: 100 }
    ],
    spectralTiltDbPerOctave: [
      { x: -3, score: 15 },
      { x: -6, score: 40 },
      { x: -9, score: 65 },
      { x: -12, score: 88 },
      { x: -15, score: 100 }
    ],
    f0IqrSemitones: [
      { x: 1.0, score: 15 },
      { x: 2.0, score: 35 },
      { x: 3.0, score: 55 },
      { x: 4.5, score: 75 },
      { x: 6.0, score: 92 },
      { x: 8.0, score: 100 }
    ],
    f0MovementSemitonesPerSec: [
      { x: 0.5, score: 15 },
      { x: 1.0, score: 35 },
      { x: 1.8, score: 55 },
      { x: 2.8, score: 75 },
      { x: 4.0, score: 92 },
      { x: 5.5, score: 100 }
    ],
    lowBandRatio: [
      { x: 0.25, score: 10 },
      { x: 0.4, score: 35 },
      { x: 0.55, score: 60 },
      { x: 0.7, score: 82 },
      { x: 0.85, score: 100 }
    ],
    spectralCentroidHz: [
      { x: 2500, score: 10 },
      { x: 2000, score: 35 },
      { x: 1600, score: 60 },
      { x: 1200, score: 82 },
      { x: 900, score: 100 }
    ],
    creakRatio: [
      { x: 0.0, score: 10 },
      { x: 0.05, score: 35 },
      { x: 0.1, score: 60 },
      { x: 0.2, score: 82 },
      { x: 0.3, score: 100 }
    ]
  }
};

export const DEMO_SAMPLE_RESULT: ResultCardData = {
  scoring_version: SCORING_CONFIG_V0_1_0.scoring_version,
  confidence: 'A',
  input: {
    mode: 'standard',
    speech_seconds: 30.0,
    vowel_seconds: 5.0,
    sentence_seconds: 10.0,
    bgm: false,
    voice_changer: false
  },
  profile: {
    displayName: 'サンプルさん',
    handle: '@sample_voice',
    iconDataUrl: null
  },
  scores: {
    low_voice: 83.83,
    feminine_component: 75.8,
    feminine_resonance: 82,
    softness: 74,
    intonation: 68,
    heaviness: 57
  },
  raw: {
    f0_median_hz: 142.0,
    f0_p10_hz: 126.0,
    below_150_ratio: 0.63,
    formant_dispersion_hz: 1210.0,
    formant_dispersion_vowel_hz: 1220.0,
    formant_dispersion_speech_hz: 1195.0,
    h1_h2_db: 7.8,
    cpp_db: 11.4,
    spectral_tilt_db_per_octave: -10.2,
    f0_iqr_semitones: 3.8,
    f0_movement_semitones_per_sec: 2.3,
    low_band_ratio: 0.56,
    spectral_centroid_hz: 1580,
    creak_ratio: 0.08,
    voiced_seconds: 22.4,
    f0_valid_ratio: 0.84,
    quality_flags: []
  },
  type: '低音お姉さん型',
  tags: ['女性共鳴高め', '低音域に長く滞在'],
  comment: '低いのに、響きは軽くて柔らかい。\n落ち着いたお姉さん感の中に、\n女性らしい余韻がちゃんと残る声。',
  strengthLabel: '強み：低音 × 女性共鳴',
  isPreviewDemo: true
};
