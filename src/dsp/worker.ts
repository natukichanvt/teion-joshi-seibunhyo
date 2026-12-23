import { analyzeAudioDsp, type DspAnalyzeInput, type DspAnalyzeOutput } from './analyze';
import type { AnalysisProgress } from '../types/domain';

export type DspWorkerRequest = {
  type: 'analyze';
  payload: DspAnalyzeInput;
};

export type DspWorkerResponse =
  | { type: 'progress'; progress: AnalysisProgress }
  | { type: 'done'; output: DspAnalyzeOutput }
  | { type: 'error'; message: string };

self.onmessage = (event: MessageEvent<DspWorkerRequest>) => {
  const msg = event.data;
  if (msg.type !== 'analyze') return;

  try {
    const output = analyzeAudioDsp(msg.payload, (progress) => {
      const resp: DspWorkerResponse = { type: 'progress', progress };
      self.postMessage(resp);
    });
    const done: DspWorkerResponse = { type: 'done', output };
    self.postMessage(done);
  } catch (err) {
    const resp: DspWorkerResponse = {
      type: 'error',
      message: err instanceof Error ? err.message : '音声解析中にエラーが発生しました。'
    };
    self.postMessage(resp);
  }
};
