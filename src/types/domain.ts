export type SegmentKind = 'speech' | 'vowel' | 'sentence' | 'clip';
export type InputSource = 'mic' | 'file';
export type ConfidenceLevel = 'A' | 'B' | 'C';
export type CaptureMode = 'standard' | 'clip';

export type AppScreen =
  | 'top'
  | 'select-input'
  | 'record-standard'
  | 'upload-clip'
  | 'profile'
  | 'analyzing'
  | 'result';

export interface AudioQuality {
  clippingRatio: number;
  silenceRatio: number;
  estimatedSnrDb: number | null;
  durationSeconds: number;
  peakAbs: number;
  rms: number;
}

export interface AudioSegment {
  kind: SegmentKind;
  source: InputSource;
  pcm: Float32Array;
  sampleRate: number;
  durationSeconds: number;
  quality: AudioQuality;
  previewUrl?: string;
  trimStartSec?: number;
  trimEndSec?: number;
  trackSettings?: MediaTrackSettings;
}

export interface RawMetrics {
  f0_median_hz: number | null;
  f0_p10_hz: number | null;
  below_150_ratio: number | null;
  formant_dispersion_hz: number | null;
  formant_dispersion_vowel_hz: number | null;
  formant_dispersion_speech_hz: number | null;
  h1_h2_db: number | null;
  cpp_db: number | null;
  spectral_tilt_db_per_octave: number | null;
  f0_iqr_semitones: number | null;
  f0_movement_semitones_per_sec: number | null;
  low_band_ratio: number | null;
  spectral_centroid_hz: number | null;
  creak_ratio: number | null;
  voiced_seconds: number;
  f0_valid_ratio: number;
  quality_flags: string[];
}

export interface ComponentScores {
  low_voice: number;
  feminine_component: number;
  feminine_resonance: number;
  softness: number;
  intonation: number;
  heaviness: number;
}

export interface MeasurementCondition {
  mode: CaptureMode;
  speech_seconds: number;
  vowel_seconds: number;
  sentence_seconds: number;
  bgm: boolean;
  voice_changer: boolean;
  note?: string;
}

export interface ProfileInput {
  displayName: string;
  handle: string;
  iconDataUrl: string | null;
}

export interface ResultCardData {
  scoring_version: string;
  confidence: ConfidenceLevel;
  input: MeasurementCondition;
  profile: ProfileInput;
  scores: ComponentScores;
  raw: RawMetrics;
  type: string;
  tags: string[];
  comment: string;
  strengthLabel: string;
  isPreviewDemo?: boolean;
}

export interface AnchorPoint {
  x: number;
  score: number;
}

export interface ScoringConfig {
  scoring_version: string;
  defaultSentence: string;
  hashtag: string;
  disclaimerShort: string;
  disclaimerFull: string;
  cardSize: { width: number; height: number };
  analysis: {
    sampleRate: number;
    frameMs: number;
    hopMs: number;
    f0MinHz: number;
    f0MaxHz: number;
    maxFormantHz: number;
    numFormants: number;
  };
  weights: {
    lowVoice: { f0Median: number; f0P10: number; below150: number };
    feminineResonance: { vowel: number; speech: number };
    softness: { h1h2: number; cpp: number; tilt: number };
    intonation: { iqr: number; movement: number };
    heaviness: { lowBand: number; centroid: number; creak: number };
    feminineComponent: { resonance: number; softness: number; intonation: number };
  };
  anchors: {
    f0MedianHz: AnchorPoint[];
    f0P10Hz: AnchorPoint[];
    below150Ratio: AnchorPoint[];
    formantDispersionHz: AnchorPoint[];
    h1h2Db: AnchorPoint[];
    cppDb: AnchorPoint[];
    spectralTiltDbPerOctave: AnchorPoint[];
    f0IqrSemitones: AnchorPoint[];
    f0MovementSemitonesPerSec: AnchorPoint[];
    lowBandRatio: AnchorPoint[];
    spectralCentroidHz: AnchorPoint[];
    creakRatio: AnchorPoint[];
  };
}

export interface AnalysisProgress {
  step: number;
  totalSteps: number;
  label: string;
  ratio: number;
}
