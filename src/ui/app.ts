import {
  MicRecorder,
  decodeAudioFile,
  revokeSegmentUrl,
  slicePcm
} from '../audio/capture';
import { renderResultCard } from '../card/renderer';
import { DEMO_SAMPLE_RESULT, SCORING_CONFIG_V0_1_0 } from '../config/scoring-v0.1.0';
import type { DspWorkerResponse } from '../dsp/worker';
import {
  classifyVoiceType,
  computeScoresFromRaw,
  determineConfidence,
  generateCommentAndStrength,
  selectTags
} from '../scoring/score';
import type {
  AnalysisProgress,
  AppScreen,
  AudioSegment,
  CaptureMode,
  ProfileInput,
  ResultCardData,
  SegmentKind
} from '../types/domain';

interface AppState {
  screen: AppScreen;
  mode: CaptureMode;
  segments: {
    speech: AudioSegment | null;
    vowel: AudioSegment | null;
    sentence: AudioSegment | null;
    clip: AudioSegment | null;
  };
  recordingKind: SegmentKind | null;
  recordingElapsed: number;
  level: number;
  clipping: boolean;
  bgm: boolean;
  voiceChanger: boolean;
  profile: ProfileInput;
  errorMessage: string | null;
  toast: string;
  progress: AnalysisProgress;
  result: ResultCardData | null;
  analysisCancelled: boolean;
}

const TARGET_SECONDS: Record<SegmentKind, number> = {
  speech: 30,
  vowel: 5,
  sentence: 10,
  clip: 30
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export class LowVoiceApp {
  private root: HTMLElement;
  private recorder = new MicRecorder();
  private recTimer: number | null = null;
  private activeWorker: Worker | null = null;
  private state: AppState = {
    screen: 'top',
    mode: 'standard',
    segments: { speech: null, vowel: null, sentence: null, clip: null },
    recordingKind: null,
    recordingElapsed: 0,
    level: 0,
    clipping: false,
    bgm: false,
    voiceChanger: false,
    profile: { displayName: '', handle: '', iconDataUrl: null },
    errorMessage: null,
    toast: '',
    progress: { step: 0, totalSteps: 5, label: '', ratio: 0 },
    result: null,
    analysisCancelled: false
  };

  constructor(root: HTMLElement) {
    this.root = root;
    this.render();
  }

  private setScreen(screen: AppScreen): void {
    this.state.errorMessage = null;
    this.state.toast = '';
    this.state.screen = screen;
    this.render();
  }

  private showToast(msg: string): void {
    this.state.toast = msg;
    const el = this.root.querySelector<HTMLElement>('#toast');
    if (el) el.textContent = msg;
  }

  private buildShareText(result: ResultCardData): string {
    const low = Math.round(result.scores.low_voice);
    const fem = Math.round(result.scores.feminine_component);
    return [
      `【低音女子 成分表】${result.type}`,
      `低音度 ${low} / 女性らしさ成分 ${fem}`,
      result.tags.length > 0 ? result.tags.join(' ・ ') : '',
      `（β版・お遊び判定です。測定条件で結果は変わります）`,
      SCORING_CONFIG_V0_1_0.hashtag
    ]
      .filter(Boolean)
      .join('\n');
  }

  private async startRecording(kind: SegmentKind): Promise<void> {
    this.state.errorMessage = null;
    try {
      await this.recorder.start((level, clipping) => {
        this.state.level = level;
        this.state.clipping = clipping;
        const bar = this.root.querySelector<HTMLElement>('#level-bar');
        const clipWarn = this.root.querySelector<HTMLElement>('#clip-warn');
        if (bar) {
          bar.style.width = `${Math.round(level * 100)}%`;
          bar.classList.toggle('clip', clipping);
        }
        if (clipWarn) {
          clipWarn.textContent = clipping ? '音割れしています。少し離れて話してください。' : '';
        }
      });
    } catch (err) {
      this.state.errorMessage = err instanceof Error ? err.message : '録音を開始できませんでした。';
      this.render();
      return;
    }

    this.state.recordingKind = kind;
    this.state.recordingElapsed = 0;
    this.render();

    this.recTimer = window.setInterval(() => {
      this.state.recordingElapsed += 0.2;
      const timerEl = this.root.querySelector<HTMLElement>('#rec-timer');
      if (timerEl) {
        const target = TARGET_SECONDS[kind];
        const remain = Math.max(0, target - this.state.recordingElapsed);
        timerEl.textContent = `経過 ${this.state.recordingElapsed.toFixed(1)}秒 / 目安残り ${remain.toFixed(1)}秒`;
      }
    }, 200);
  }

  private async stopRecording(): Promise<void> {
    const kind = this.state.recordingKind;
    if (!kind) return;
    if (this.recTimer !== null) {
      clearInterval(this.recTimer);
      this.recTimer = null;
    }
    this.state.recordingKind = null;
    try {
      const seg = await this.recorder.stop(kind);
      revokeSegmentUrl(this.state.segments[kind]);
      this.state.segments[kind] = seg;
      if (seg.durationSeconds < 1.5) {
        this.state.errorMessage = '録音が短すぎます。もう少し長く話して録り直してください。';
      } else if (seg.quality.clippingRatio > 0.02) {
        this.state.errorMessage = '音割れが多めです。マイクから少し離れて録り直すと安定します。';
      }
    } catch (err) {
      this.state.errorMessage = err instanceof Error ? err.message : '録音の停止に失敗しました。';
    }
    this.render();
  }

  private resetSegment(kind: SegmentKind): void {
    revokeSegmentUrl(this.state.segments[kind]);
    this.state.segments[kind] = null;
    this.render();
  }

  private async handleClipFile(file: File): Promise<void> {
    this.state.errorMessage = null;
    try {
      const seg = await decodeAudioFile(file, 'clip');
      if (seg.durationSeconds < 5) {
        revokeSegmentUrl(seg);
        this.state.errorMessage = '音声が短すぎます（5秒以上を推奨、目安20〜60秒）。';
        this.render();
        return;
      }
      revokeSegmentUrl(this.state.segments.clip);
      this.state.segments.clip = seg;
      this.render();
    } catch (err) {
      this.state.errorMessage = err instanceof Error ? err.message : 'ファイルを読み込めませんでした。';
      this.render();
    }
  }

  private async handleIconFile(file: File): Promise<void> {
    if (!file.type.startsWith('image/')) {
      this.state.errorMessage = '画像ファイル（PNG / JPG / WebP など）を選んでください。';
      this.render();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.state.profile.iconDataUrl = reader.result;
        this.render();
      }
    };
    reader.readAsDataURL(file);
  }

  private async runStage1PreviewAnalysis(): Promise<void> {
    this.state.analysisCancelled = false;
    this.state.progress = { step: 1, totalSteps: 5, label: '音声を確認しています', ratio: 0.05 };
    this.setScreen('analyzing');

    const speechSeg = this.state.mode === 'standard' ? this.state.segments.speech : this.state.segments.clip;
    const vowelSeg = this.state.mode === 'standard' ? this.state.segments.vowel : null;
    const sentenceSeg = this.state.mode === 'standard' ? this.state.segments.sentence : null;

    if (!speechSeg) {
      this.state.errorMessage = '解析する音声がありません。録音またはファイルを読み込んでください。';
      this.setScreen('profile');
      return;
    }

    const speechPcm =
      speechSeg.trimStartSec !== undefined && speechSeg.trimEndSec !== undefined
        ? slicePcm(speechSeg.pcm, speechSeg.sampleRate, speechSeg.trimStartSec, speechSeg.trimEndSec)
        : speechSeg.pcm.slice();

    const flags: string[] = [];
    if (this.state.bgm) flags.push('bgm_present');
    if (this.state.voiceChanger) flags.push('voice_changer');

    const worker = new Worker(new URL('../dsp/worker.ts', import.meta.url), { type: 'module' });
    this.activeWorker = worker;

    try {
      const output = await new Promise<import('../dsp/analyze').DspAnalyzeOutput>((resolve, reject) => {
        worker.onmessage = (ev: MessageEvent<DspWorkerResponse>) => {
          const msg = ev.data;
          if (msg.type === 'progress') {
            this.state.progress = msg.progress;
            this.updateProgressDom();
          } else if (msg.type === 'done') {
            resolve(msg.output);
          } else if (msg.type === 'error') {
            reject(new Error(msg.message));
          }
        };
        worker.onerror = () => {
          reject(new Error('音声解析Workerの起動に失敗しました。'));
        };
        worker.postMessage({
          type: 'analyze',
          payload: {
            speechPcm,
            speechSampleRate: speechSeg.sampleRate,
            vowelPcm: vowelSeg ? vowelSeg.pcm : null,
            vowelSampleRate: vowelSeg?.sampleRate,
            sentencePcm: sentenceSeg ? sentenceSeg.pcm : null,
            sentenceSampleRate: sentenceSeg?.sampleRate,
            qualityFlagsFromInput: flags
          }
        });
      });

      if (this.state.analysisCancelled) {
        this.state.errorMessage = '解析をキャンセルしました。';
        this.setScreen('profile');
        return;
      }

      if (output.raw.quality_flags.includes('low_f0_coverage')) {
        this.state.errorMessage =
          '音の高さ（F0）を十分に取得できませんでした（発話の50%未満）。静かな環境で話し声を録り直してください。';
        this.setScreen('profile');
        return;
      }

      this.state.progress = { step: 5, totalSteps: 5, label: 'カードを作っています', ratio: 1 };
      this.updateProgressDom();

      const inputCondition = {
        mode: this.state.mode,
        speech_seconds: Number((speechPcm.length / speechSeg.sampleRate).toFixed(1)),
        vowel_seconds: Number(output.vowelDurationSeconds.toFixed(1)),
        sentence_seconds: Number(output.sentenceDurationSeconds.toFixed(1)),
        bgm: this.state.bgm,
        voice_changer: this.state.voiceChanger
      };
      const scores = computeScoresFromRaw(output.raw, SCORING_CONFIG_V0_1_0);
      const voiceType = classifyVoiceType(scores);
      const tags = selectTags(scores, output.raw);
      const { comment, strengthLabel } = generateCommentAndStrength(scores);
      const confidence = determineConfidence(inputCondition, output.raw);

      this.state.result = {
        scoring_version: SCORING_CONFIG_V0_1_0.scoring_version,
        confidence,
        input: inputCondition,
        profile: {
          displayName: this.state.profile.displayName || 'ななしさん',
          handle: this.state.profile.handle || '',
          iconDataUrl: this.state.profile.iconDataUrl
        },
        scores,
        raw: output.raw,
        type: voiceType,
        tags,
        comment,
        strengthLabel,
        isPreviewDemo: false
      };

      this.setScreen('result');
    } catch (err) {
      if (this.state.analysisCancelled) {
        this.state.errorMessage = '解析をキャンセルしました。';
      } else {
        this.state.errorMessage = err instanceof Error ? err.message : '音声解析に失敗しました。';
      }
      this.setScreen('profile');
    } finally {
      worker.terminate();
      if (this.activeWorker === worker) this.activeWorker = null;
    }
  }

  private updateProgressDom(): void {
    const label = this.root.querySelector<HTMLElement>('#progress-label');
    const stepText = this.root.querySelector<HTMLElement>('#progress-step');
    const fill = this.root.querySelector<HTMLElement>('#progress-fill');
    if (label) label.textContent = this.state.progress.label;
    if (stepText) {
      stepText.textContent = `${this.state.progress.step} / ${this.state.progress.totalSteps}`;
    }
    if (fill) fill.style.width = `${Math.round(this.state.progress.ratio * 100)}%`;
  }

  private resetAll(): void {
    this.recorder.cancel();
    if (this.recTimer !== null) {
      clearInterval(this.recTimer);
      this.recTimer = null;
    }
    revokeSegmentUrl(this.state.segments.speech);
    revokeSegmentUrl(this.state.segments.vowel);
    revokeSegmentUrl(this.state.segments.sentence);
    revokeSegmentUrl(this.state.segments.clip);
    this.state.segments = { speech: null, vowel: null, sentence: null, clip: null };
    this.state.recordingKind = null;
    this.state.result = null;
    this.setScreen('top');
  }

  private renderTop(): string {
    return `
      <section class="panel">
        <p class="hero-lead">低いのに、響きは女性らしい。その成分を見える化するカード</p>
        <div class="card-preview-wrap">
          <canvas id="sample-card-canvas" class="card-canvas sample" aria-label="サンプル成分表カード"></canvas>
        </div>
        <div class="privacy-box">音声・名前・アイコン・結果はこの端末の外へ送信されません（ブラウザ内完結）。</div>
        <div class="btn-stack">
          <button id="btn-start" class="btn btn-primary">測定をはじめる</button>
          <button id="btn-demo-result" class="btn btn-secondary btn-sm">サンプル結果カードだけ見る</button>
        </div>
      </section>
      <section class="panel">
        <h2>測定の流れ</h2>
        <ol class="steps-list">
          <li><span class="step-num">1</span><span>その場で録音（自由雑談30秒＋「あー」5秒＋任意固定文）、または既存クリップを読み込みます。</span></li>
          <li><span class="step-num">2</span><span>カードに表示する名前・ID・アイコン（すべて任意）を入力します。</span></li>
          <li><span class="step-num">3</span><span>端末内で解析し、1200×1500px の成分表カード画像を保存・共有できます。</span></li>
        </ol>
      </section>
      <div class="disclaimer-box">${escapeHtml(SCORING_CONFIG_V0_1_0.disclaimerFull)}</div>
    `;
  }

  private renderSelectInput(): string {
    return `
      <section class="panel">
        <h2>入力方法を選ぶ</h2>
        <p>どちらの方法でも、音声はブラウザのメモリ内だけで扱います。</p>
        <button id="btn-choose-mic" class="choice-card">
          <strong>その場で録音する（推奨）</strong>
          <span>自由雑談30秒 ＋ 長母音「あー」5秒 ＋ 固定文10秒（任意）。信頼度Aを狙えます。</span>
        </button>
        <button id="btn-choose-file" class="choice-card">
          <strong>音声ファイルを読み込む</strong>
          <span>配信クリップなど20〜60秒の音声を使います。長母音がないため原則 信頼度B以下です。</span>
        </button>
        <button id="btn-back-top" class="btn btn-secondary btn-sm">トップへ戻る</button>
      </section>
    `;
  }

  private renderSegmentBlock(
    kind: SegmentKind,
    title: string,
    guide: string,
    extraHtml = ''
  ): string {
    const seg = this.state.segments[kind];
    const isRecordingThis = this.state.recordingKind === kind;
    const otherRecording = this.state.recordingKind !== null && !isRecordingThis;
    const statusClass = isRecordingThis ? 'rec' : seg ? 'done' : '';
    const statusText = isRecordingThis
      ? '録音中'
      : seg
        ? `録音済み（${seg.durationSeconds.toFixed(1)}秒）`
        : '未録音';

    return `
      <section class="panel">
        <span class="segment-status ${statusClass}">${statusText}</span>
        <h2>${title}</h2>
        <p>${guide}</p>
        ${extraHtml}
        ${
          isRecordingThis
            ? `
          <div class="level-meter-wrap"><div id="level-bar" class="level-meter-bar"></div></div>
          <div class="timer-row">
            <span id="rec-timer">経過 0.0秒 / 目安残り ${TARGET_SECONDS[kind].toFixed(1)}秒</span>
            <span id="clip-warn" style="color: var(--danger); font-weight: 700;"></span>
          </div>
          <button data-stop="${kind}" class="btn btn-danger">録音を停止する</button>
        `
            : `
          ${seg?.previewUrl ? `<audio controls src="${seg.previewUrl}"></audio>` : ''}
          <div class="btn-row">
            <button data-record="${kind}" class="btn btn-primary" ${otherRecording ? 'disabled' : ''}>
              ${seg ? '録り直す' : '録音を開始'}
            </button>
            ${
              seg
                ? `<button data-reset="${kind}" class="btn btn-secondary btn-sm">取り消す</button>`
                : ''
            }
          </div>
        `
        }
      </section>
    `;
  }

  private renderRecordStandard(): string {
    const canProceed =
      this.state.segments.speech !== null &&
      this.state.segments.vowel !== null &&
      this.state.recordingKind === null;

    return `
      ${this.state.errorMessage ? `<div class="error-box">${escapeHtml(this.state.errorMessage)}</div>` : ''}
      ${this.renderSegmentBlock(
        'speech',
        '1. 自由雑談（目安 30秒）',
        '普段の配信に近い話し声で話してください。笑い声・絶叫・囁き・歌唱・BGMは含めないでください。'
      )}
      ${this.renderSegmentBlock(
        'vowel',
        '2. 長母音「あー」（目安 5秒）',
        '普段の話し声に近い高さで、無理に低くせず「あー」と伸ばしてください。'
      )}
      ${this.renderSegmentBlock(
        'sentence',
        '3. 固定文（任意・目安 10秒）',
        '省略できますが、録音すると信頼度と再現性が上がります。',
        `<div class="sentence-card">${escapeHtml(SCORING_CONFIG_V0_1_0.defaultSentence)}</div>`
      )}
      <div class="btn-stack">
        <button id="btn-to-profile" class="btn btn-primary" ${canProceed ? '' : 'disabled'}>
          表示情報の入力へ進む
        </button>
        <button id="btn-back-select" class="btn btn-secondary btn-sm">入力方法を選び直す</button>
      </div>
    `;
  }

  private renderUploadClip(): string {
    const seg = this.state.segments.clip;
    const maxSec = seg ? Math.max(1, Math.floor(seg.durationSeconds * 10) / 10) : 60;
    const startSec = seg?.trimStartSec ?? 0;
    const endSec = seg?.trimEndSec ?? maxSec;

    return `
      ${this.state.errorMessage ? `<div class="error-box">${escapeHtml(this.state.errorMessage)}</div>` : ''}
      <section class="panel">
        <h2>音声ファイルを読み込む</h2>
        <p>20〜60秒程度の話し声を選んでください。BGM・他の話者・笑い声・絶叫・歌唱が入っていない区間が望ましいです。</p>
        <div class="field">
          <label for="clip-file">音声ファイル（MP3 / WAV / M4A など）</label>
          <input id="clip-file" type="file" accept="audio/*" />
        </div>
        ${
          seg
            ? `
          <p>長さ: ${seg.durationSeconds.toFixed(1)}秒 / 音割れ率: ${(seg.quality.clippingRatio * 100).toFixed(2)}%</p>
          ${seg.previewUrl ? `<audio controls src="${seg.previewUrl}"></audio>` : ''}
          <div class="field">
            <label for="trim-start">開始位置: ${startSec.toFixed(1)}秒</label>
            <input id="trim-start" type="range" min="0" max="${maxSec}" step="0.5" value="${startSec}" />
          </div>
          <div class="field">
            <label for="trim-end">終了位置: ${endSec.toFixed(1)}秒</label>
            <input id="trim-end" type="range" min="0" max="${maxSec}" step="0.5" value="${endSec}" />
          </div>
          <button id="btn-to-profile" class="btn btn-primary">表示情報の入力へ進む</button>
        `
            : ''
        }
        <div style="margin-top: 10px;">
          <button id="btn-back-select" class="btn btn-secondary btn-sm">入力方法を選び直す</button>
        </div>
      </section>
    `;
  }

  private renderProfile(): string {
    return `
      ${this.state.errorMessage ? `<div class="error-box">${escapeHtml(this.state.errorMessage)}</div>` : ''}
      <section class="panel">
        <h2>カードの表示情報（すべて任意）</h2>
        <p>入力内容はブラウザ内でのカード生成にだけ使われます。本人の同意なく他人の名前や画像を使わないでください。</p>
        <div class="field">
          <label for="input-name">名前（最大20文字）</label>
          <input id="input-name" type="text" maxlength="20" placeholder="例: サンプルさん" value="${escapeHtml(this.state.profile.displayName)}" />
        </div>
        <div class="field">
          <label for="input-handle">ID / ハンドル（最大28文字）</label>
          <input id="input-handle" type="text" maxlength="28" placeholder="例: @sample_voice" value="${escapeHtml(this.state.profile.handle)}" />
        </div>
        <div class="field">
          <label for="input-icon">アイコン画像（任意）</label>
          <input id="input-icon" type="file" accept="image/*" />
          ${
            this.state.profile.iconDataUrl
              ? `<div><img src="${this.state.profile.iconDataUrl}" alt="アイコンプレビュー" class="icon-preview" /> <button id="btn-clear-icon" class="btn btn-secondary btn-sm" style="width:auto;margin-left:8px;">外す</button></div>`
              : ''
          }
        </div>
        <label class="checkbox-row">
          <input id="chk-bgm" type="checkbox" ${this.state.bgm ? 'checked' : ''} />
          <span>BGM・軽いノイズが入っている</span>
        </label>
        <label class="checkbox-row">
          <input id="chk-vc" type="checkbox" ${this.state.voiceChanger ? 'checked' : ''} />
          <span>ボイスチェンジャー・強い加工あり</span>
        </label>
        <div class="btn-stack" style="margin-top: 12px;">
          <button id="btn-analyze" class="btn btn-pink">成分表カードをつくる</button>
          <button id="btn-back-input" class="btn btn-secondary btn-sm">入力画面へ戻る</button>
        </div>
      </section>
    `;
  }

  private renderAnalyzing(): string {
    return `
      <section class="panel" style="text-align: center; padding: 32px 18px;">
        <h2 id="progress-label">${escapeHtml(this.state.progress.label || '準備しています')}</h2>
        <p id="progress-step">${this.state.progress.step} / ${this.state.progress.totalSteps}</p>
        <div class="progress-bar-wrap">
          <div id="progress-fill" class="progress-bar-fill" style="width:${Math.round(this.state.progress.ratio * 100)}%;"></div>
        </div>
        <p>音声はこの端末内で処理しています。外部へ送信しません。</p>
        <button id="btn-cancel-analysis" class="btn btn-secondary btn-sm" style="max-width: 200px; margin: 12px auto 0;">キャンセル</button>
      </section>
    `;
  }

  private renderResult(): string {
    const r = this.state.result ?? DEMO_SAMPLE_RESULT;
    return `
      ${
        r.isPreviewDemo
          ? `<div class="privacy-box">Stage 1 プレビュー表示：UI〜カード生成パイプライン確認用のサンプル値です（実音声解析は Stage 2〜3 で接続）。</div>`
          : ''
      }
      <section class="panel">
        <div class="card-preview-wrap">
          <canvas id="result-card-canvas" class="card-canvas" aria-label="低音女子 成分表カード"></canvas>
        </div>
        <div class="metrics-grid">
          <div class="metric-chip"><div class="k">低音度</div><div class="v">${Math.round(r.scores.low_voice)}</div></div>
          <div class="metric-chip"><div class="k">女性らしさ成分</div><div class="v">${Math.round(r.scores.feminine_component)}</div></div>
          <div class="metric-chip"><div class="k">F0中央値</div><div class="v">${r.raw.f0_median_hz ? `${Math.round(r.raw.f0_median_hz)} Hz` : '-'}</div></div>
          <div class="metric-chip"><div class="k">信頼度 / 版</div><div class="v">${r.confidence} / v${r.scoring_version}</div></div>
        </div>
        <div class="btn-stack">
          <button id="btn-download-png" class="btn btn-primary">カード画像を保存（PNG 1200×1500）</button>
          <div class="btn-row">
            <button id="btn-copy-share" class="btn btn-secondary">共有文をコピー</button>
            <button id="btn-share-native" class="btn btn-secondary">画像付き共有</button>
          </div>
          <div class="btn-row">
            <button id="btn-download-json" class="btn btn-secondary btn-sm">結果JSONを保存</button>
            <button id="btn-restart" class="btn btn-secondary btn-sm">もう一度測る</button>
          </div>
        </div>
        <div id="toast" class="notice-toast">${escapeHtml(this.state.toast)}</div>
      </section>
      <div class="disclaimer-box">${escapeHtml(SCORING_CONFIG_V0_1_0.disclaimerFull)}</div>
    `;
  }

  private render(): void {
    let body = '';
    switch (this.state.screen) {
      case 'top':
        body = this.renderTop();
        break;
      case 'select-input':
        body = this.renderSelectInput();
        break;
      case 'record-standard':
        body = this.renderRecordStandard();
        break;
      case 'upload-clip':
        body = this.renderUploadClip();
        break;
      case 'profile':
        body = this.renderProfile();
        break;
      case 'analyzing':
        body = this.renderAnalyzing();
        break;
      case 'result':
        body = this.renderResult();
        break;
    }

    this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand">
            <span class="brand-eyebrow">VOICE COMPONENT LAB</span>
            <h1 class="brand-title">低音女子 成分表</h1>
          </div>
          <span class="badge-beta">β版・お遊び判定</span>
        </header>
        <main>${body}</main>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector<T>(sel);

    if (this.state.screen === 'top') {
      const sampleCanvas = q<HTMLCanvasElement>('#sample-card-canvas');
      if (sampleCanvas) void renderResultCard(sampleCanvas, DEMO_SAMPLE_RESULT);
      q('#btn-start')?.addEventListener('click', () => this.setScreen('select-input'));
      q('#btn-demo-result')?.addEventListener('click', () => {
        this.state.result = { ...DEMO_SAMPLE_RESULT, isPreviewDemo: true };
        this.setScreen('result');
      });
      return;
    }

    if (this.state.screen === 'select-input') {
      q('#btn-choose-mic')?.addEventListener('click', () => {
        this.state.mode = 'standard';
        this.setScreen('record-standard');
      });
      q('#btn-choose-file')?.addEventListener('click', () => {
        this.state.mode = 'clip';
        this.setScreen('upload-clip');
      });
      q('#btn-back-top')?.addEventListener('click', () => this.setScreen('top'));
      return;
    }

    if (this.state.screen === 'record-standard') {
      this.root.querySelectorAll<HTMLButtonElement>('[data-record]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.record as SegmentKind;
          void this.startRecording(kind);
        });
      });
      this.root.querySelectorAll<HTMLButtonElement>('[data-stop]').forEach((btn) => {
        btn.addEventListener('click', () => void this.stopRecording());
      });
      this.root.querySelectorAll<HTMLButtonElement>('[data-reset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.reset as SegmentKind;
          this.resetSegment(kind);
        });
      });
      q('#btn-to-profile')?.addEventListener('click', () => this.setScreen('profile'));
      q('#btn-back-select')?.addEventListener('click', () => {
        this.recorder.cancel();
        if (this.recTimer !== null) {
          clearInterval(this.recTimer);
          this.recTimer = null;
        }
        this.state.recordingKind = null;
        this.setScreen('select-input');
      });
      return;
    }

    if (this.state.screen === 'upload-clip') {
      q<HTMLInputElement>('#clip-file')?.addEventListener('change', (ev) => {
        const input = ev.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (file) void this.handleClipFile(file);
      });
      const seg = this.state.segments.clip;
      q<HTMLInputElement>('#trim-start')?.addEventListener('input', (ev) => {
        if (!seg) return;
        const val = Number((ev.currentTarget as HTMLInputElement).value);
        seg.trimStartSec = Math.min(val, Math.max(0, (seg.trimEndSec ?? seg.durationSeconds) - 1));
        this.render();
      });
      q<HTMLInputElement>('#trim-end')?.addEventListener('input', (ev) => {
        if (!seg) return;
        const val = Number((ev.currentTarget as HTMLInputElement).value);
        seg.trimEndSec = Math.max(val, Math.min(seg.durationSeconds, (seg.trimStartSec ?? 0) + 1));
        this.render();
      });
      q('#btn-to-profile')?.addEventListener('click', () => this.setScreen('profile'));
      q('#btn-back-select')?.addEventListener('click', () => this.setScreen('select-input'));
      return;
    }

    if (this.state.screen === 'profile') {
      q<HTMLInputElement>('#input-name')?.addEventListener('input', (ev) => {
        this.state.profile.displayName = (ev.currentTarget as HTMLInputElement).value;
      });
      q<HTMLInputElement>('#input-handle')?.addEventListener('input', (ev) => {
        this.state.profile.handle = (ev.currentTarget as HTMLInputElement).value;
      });
      q<HTMLInputElement>('#input-icon')?.addEventListener('change', (ev) => {
        const file = (ev.currentTarget as HTMLInputElement).files?.[0];
        if (file) void this.handleIconFile(file);
      });
      q('#btn-clear-icon')?.addEventListener('click', () => {
        this.state.profile.iconDataUrl = null;
        this.render();
      });
      q<HTMLInputElement>('#chk-bgm')?.addEventListener('change', (ev) => {
        this.state.bgm = (ev.currentTarget as HTMLInputElement).checked;
      });
      q<HTMLInputElement>('#chk-vc')?.addEventListener('change', (ev) => {
        this.state.voiceChanger = (ev.currentTarget as HTMLInputElement).checked;
      });
      q('#btn-analyze')?.addEventListener('click', () => void this.runStage1PreviewAnalysis());
      q('#btn-back-input')?.addEventListener('click', () =>
        this.setScreen(this.state.mode === 'standard' ? 'record-standard' : 'upload-clip')
      );
      return;
    }

    if (this.state.screen === 'analyzing') {
      q('#btn-cancel-analysis')?.addEventListener('click', () => {
        this.state.analysisCancelled = true;
        if (this.activeWorker) {
          this.activeWorker.terminate();
          this.activeWorker = null;
        }
        this.state.errorMessage = '解析をキャンセルしました。';
        this.setScreen('profile');
      });
      return;
    }

    if (this.state.screen === 'result') {
      const result = this.state.result ?? DEMO_SAMPLE_RESULT;
      const canvas = q<HTMLCanvasElement>('#result-card-canvas');
      if (canvas) void renderResultCard(canvas, result);

      q('#btn-download-png')?.addEventListener('click', () => {
        if (!canvas) return;
        canvas.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `low-voice-card-v${result.scoring_version}.png`;
          a.click();
          URL.revokeObjectURL(url);
          this.showToast('PNG画像を保存しました。');
        }, 'image/png');
      });

      q('#btn-copy-share')?.addEventListener('click', async () => {
        const text = this.buildShareText(result);
        try {
          await navigator.clipboard.writeText(text);
          this.showToast('共有文をコピーしました。');
        } catch {
          this.showToast('コピーに失敗しました。手動で選択してコピーしてください。');
        }
      });

      q('#btn-share-native')?.addEventListener('click', async () => {
        if (!canvas || typeof navigator.share !== 'function') {
          this.showToast('このブラウザは画像付き共有に対応していません。PNG保存をお使いください。');
          return;
        }
        canvas.toBlob(async (blob) => {
          if (!blob) return;
          const file = new File([blob], 'low-voice-card.png', { type: 'image/png' });
          const text = this.buildShareText(result);
          try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
              await navigator.share({ files: [file], text });
              this.showToast('共有シートを開きました。');
            } else {
              await navigator.share({ text });
            }
          } catch {
            // user cancelled
          }
        }, 'image/png');
      });

      q('#btn-download-json')?.addEventListener('click', () => {
        const exportObj = {
          ...result,
          profile: {
            displayName: result.profile.displayName,
            handle: result.profile.handle
          }
        };
        const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `low-voice-result-v${result.scoring_version}.json`;
        a.click();
        URL.revokeObjectURL(url);
        this.showToast('結果JSONを保存しました。');
      });

      q('#btn-restart')?.addEventListener('click', () => this.resetAll());
    }
  }
}
