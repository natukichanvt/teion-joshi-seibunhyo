import type { AudioQuality, AudioSegment, SegmentKind } from '../types/domain';

export function computeAudioQuality(pcm: Float32Array, sampleRate: number): AudioQuality {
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

  let sumSq = 0;
  let peakAbs = 0;
  let clipCount = 0;
  const frameSize = Math.max(1, Math.round(sampleRate * 0.025));
  const frameRms: number[] = [];

  for (let i = 0; i < pcm.length; i += 1) {
    const abs = Math.abs(pcm[i]);
    if (abs > peakAbs) peakAbs = abs;
    if (abs >= 0.99) clipCount += 1;
    sumSq += pcm[i] * pcm[i];
  }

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

export function encodeWavBlob(pcm: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, pcm.length * 2, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i += 1) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function mixDownToMono(audioBuffer: AudioBuffer): Float32Array {
  const length = audioBuffer.length;
  const channels = audioBuffer.numberOfChannels;
  const out = new Float32Array(length);
  if (channels === 1) {
    out.set(audioBuffer.getChannelData(0));
    return out;
  }
  for (let c = 0; c < channels; c += 1) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i += 1) {
      out[i] += data[i] / channels;
    }
  }
  return out;
}

export function slicePcm(
  pcm: Float32Array,
  sampleRate: number,
  startSec: number,
  endSec: number
): Float32Array {
  const start = Math.max(0, Math.min(pcm.length, Math.floor(startSec * sampleRate)));
  const end = Math.max(start, Math.min(pcm.length, Math.floor(endSec * sampleRate)));
  return pcm.slice(start, end);
}

export async function decodeAudioFile(
  file: File,
  kind: SegmentKind = 'clip'
): Promise<AudioSegment> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('このブラウザは音声の読み込み（Web Audio API）に対応していません。');
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const pcm = mixDownToMono(audioBuffer);
    const sampleRate = audioBuffer.sampleRate;
    const quality = computeAudioQuality(pcm, sampleRate);
    const previewUrl = URL.createObjectURL(file);
    return {
      kind,
      source: 'file',
      pcm,
      sampleRate,
      durationSeconds: quality.durationSeconds,
      quality,
      previewUrl,
      trimStartSec: 0,
      trimEndSec: quality.durationSeconds
    };
  } catch {
    throw new Error(
      '音声ファイルを読み込めませんでした。MP3 / WAV / M4A などブラウザで再生できる形式をお試しください。'
    );
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaChunks: Blob[] = [];
  private pcmChunks: Float32Array[] = [];
  private sampleRate = 48000;
  private trackSettings: MediaTrackSettings | undefined;
  private rafId: number | null = null;
  private analyser: AnalyserNode | null = null;

  public async start(
    onLevel: (level: number, clipping: boolean) => void
  ): Promise<void> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('このブラウザはマイク録音に対応していません。音声ファイル読み込みをお使いください。');
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error(
          'マイクの使用が許可されませんでした。ブラウザのアドレスバーからマイクを許可するか、音声ファイル読み込みをお使いください。'
        );
      }
      throw new Error('マイクを開始できませんでした。接続や他アプリの使用状況を確認してください。');
    }

    const track = this.stream.getAudioTracks()[0];
    this.trackSettings = track?.getSettings?.();

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioCtx();
    this.sampleRate = this.audioCtx.sampleRate;
    this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);

    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 512;
    this.sourceNode.connect(this.analyser);

    const data = new Float32Array(this.analyser.fftSize);
    const tick = () => {
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(data);
      let peak = 0;
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const a = Math.abs(data[i]);
        if (a > peak) peak = a;
        sum += data[i] * data[i];
      }
      const rms = Math.sqrt(sum / data.length);
      onLevel(Math.min(1, rms * 3.5), peak >= 0.98);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);

    this.pcmChunks = [];
    this.mediaChunks = [];

    if (this.audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const workletCode = `
          class PcmCaptureProcessor extends AudioWorkletProcessor {
            process(inputs) {
              const input = inputs[0];
              if (input && input[0] && input[0].length > 0) {
                this.port.postMessage(new Float32Array(input[0]));
              }
              return true;
            }
          }
          registerProcessor('pcm-capture', PcmCaptureProcessor);
        `;
        const blob = new Blob([workletCode], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await this.audioCtx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        this.workletNode = new AudioWorkletNode(this.audioCtx, 'pcm-capture');
        this.workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
          this.pcmChunks.push(e.data);
        };
        this.sourceNode.connect(this.workletNode);
        this.workletNode.connect(this.audioCtx.destination);
        return;
      } catch {
        this.workletNode = null;
      }
    }

    if (typeof MediaRecorder === 'undefined') {
      this.cleanup();
      throw new Error('このブラウザは録音形式に対応していません。音声ファイル読み込みをお使いください。');
    }

    this.mediaRecorder = new MediaRecorder(this.stream);
    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.mediaChunks.push(ev.data);
    };
    this.mediaRecorder.start(250);
  }

  public async stop(kind: SegmentKind): Promise<AudioSegment> {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    let pcm: Float32Array;
    let sampleRate = this.sampleRate;

    if (this.workletNode) {
      const total = this.pcmChunks.reduce((acc, c) => acc + c.length, 0);
      pcm = new Float32Array(total);
      let offset = 0;
      for (const chunk of this.pcmChunks) {
        pcm.set(chunk, offset);
        offset += chunk.length;
      }
    } else if (this.mediaRecorder) {
      const blob = await new Promise<Blob>((resolve) => {
        const mr = this.mediaRecorder!;
        mr.onstop = () => resolve(new Blob(this.mediaChunks, { type: mr.mimeType || 'audio/webm' }));
        if (mr.state !== 'inactive') {
          mr.stop();
        } else {
          resolve(new Blob(this.mediaChunks, { type: mr.mimeType || 'audio/webm' }));
        }
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const decodeCtx = new AudioCtx();
      try {
        const ab = await blob.arrayBuffer();
        const audioBuffer = await decodeCtx.decodeAudioData(ab);
        pcm = mixDownToMono(audioBuffer);
        sampleRate = audioBuffer.sampleRate;
      } finally {
        await decodeCtx.close().catch(() => undefined);
      }
    } else {
      pcm = new Float32Array(0);
    }

    const trackSettings = this.trackSettings;
    this.cleanup();

    const quality = computeAudioQuality(pcm, sampleRate);
    const wavBlob = encodeWavBlob(pcm, sampleRate);
    const previewUrl = URL.createObjectURL(wavBlob);

    return {
      kind,
      source: 'mic',
      pcm,
      sampleRate,
      durationSeconds: quality.durationSeconds,
      quality,
      previewUrl,
      trackSettings
    };
  }

  public cancel(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.cleanup();
  }

  private cleanup(): void {
    try {
      this.workletNode?.disconnect();
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.workletNode = null;
    this.sourceNode = null;
    this.analyser = null;
    this.mediaRecorder = null;
    if (this.stream) {
      for (const t of this.stream.getTracks()) {
        t.stop();
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
  }
}

export function revokeSegmentUrl(seg: AudioSegment | null | undefined): void {
  if (seg?.previewUrl) {
    URL.revokeObjectURL(seg.previewUrl);
  }
}
