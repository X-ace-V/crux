// services/localWhisper.ts — Local Whisper STT using Transformers.js + ONNX Runtime

import { createLogger } from '../utils/logger.js';

const log = createLogger('WHISPER');

const AUTOMATIC_SPEECH_RECOGNITION_TASK = 'automatic-speech-recognition';
const WHISPER_MODEL_ID = 'onnx-community/whisper-tiny';
const WHISPER_MODEL_PRECISION = 'fp32';
const WHISPER_LANGUAGE_CODE = 'en';
const WHISPER_TRANSCRIPTION_TASK = 'transcribe';
const MODEL_LOAD_POLL_INTERVAL_MS = 100;
const MIN_TRANSCRIBABLE_SAMPLE_COUNT = 800;
const WAV_HEADER_SIZE = 12;
const WAV_CHUNK_HEADER_SIZE = 8;
const WAV_SAMPLE_BYTES = 2;
const PCM_INT16_MAX = 32768;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pipelineFactory: any;

// ── Helpers ──

async function loadPipelineFactory() {
  if (!pipelineFactory) {
    const transformersModule = await import('@huggingface/transformers');
    pipelineFactory = transformersModule.pipeline;
  }

  return pipelineFactory;
}

let whisperTranscriber: any = null;
let isLoading = false;
let loadError: Error | null = null;

async function getWhisperTranscriber(): Promise<any> {
  if (whisperTranscriber) return whisperTranscriber;
  if (loadError) throw loadError;

  if (isLoading) {
    while (isLoading) {
      await new Promise(resolve => setTimeout(resolve, MODEL_LOAD_POLL_INTERVAL_MS));
    }

    if (whisperTranscriber) return whisperTranscriber;
    if (loadError) throw loadError;
  }

  isLoading = true;
  try {
    const createPipeline = await loadPipelineFactory();
    log.info(`Loading model: ${WHISPER_MODEL_ID} ...`);
    const startedAt = Date.now();
    whisperTranscriber = await createPipeline(AUTOMATIC_SPEECH_RECOGNITION_TASK, WHISPER_MODEL_ID, {
      dtype: WHISPER_MODEL_PRECISION,
    });
    log.info(`Model loaded in ${Date.now() - startedAt}ms`);
    return whisperTranscriber;
  } catch (error) {
    loadError = error as Error;
    log.error('Failed to load model:', error);
    throw error;
  } finally {
    isLoading = false;
  }
}

function decodeWav(wavBuffer: Buffer): Float32Array {
  const wavDataView = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength);

  let chunkOffset = WAV_HEADER_SIZE;
  while (chunkOffset < wavBuffer.byteLength - WAV_CHUNK_HEADER_SIZE) {
    const chunkId = String.fromCharCode(
      wavBuffer[chunkOffset],
      wavBuffer[chunkOffset + 1],
      wavBuffer[chunkOffset + 2],
      wavBuffer[chunkOffset + 3],
    );
    const chunkSize = wavDataView.getUint32(chunkOffset + 4, true);

    if (chunkId === 'data') {
      const sampleDataStart = chunkOffset + WAV_CHUNK_HEADER_SIZE;
      const sampleCount = chunkSize / WAV_SAMPLE_BYTES;
      const decodedSamples = new Float32Array(sampleCount);

      for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex++) {
        decodedSamples[sampleIndex] =
          wavDataView.getInt16(sampleDataStart + sampleIndex * WAV_SAMPLE_BYTES, true) / PCM_INT16_MAX;
      }

      return decodedSamples;
    }

    chunkOffset += WAV_CHUNK_HEADER_SIZE + chunkSize;
    if (chunkSize % 2 !== 0) chunkOffset++;
  }

  throw new Error('Could not find data chunk in WAV');
}

// ── Public API ──

export async function transcribeLocal(wavBuffer: Buffer): Promise<string> {
  const samples = decodeWav(wavBuffer);

  if (samples.length < MIN_TRANSCRIBABLE_SAMPLE_COUNT) {
    return '';
  }

  const runTranscription = await getWhisperTranscriber();
  const startedAt = Date.now();

  const transcriptionResult = await runTranscription(samples, {
    language: WHISPER_LANGUAGE_CODE,
    task: WHISPER_TRANSCRIPTION_TASK,
  });

  const transcribedText = (transcriptionResult as any).text?.trim() || '';
  log.debug(`Transcribed in ${Date.now() - startedAt}ms: "${transcribedText}"`);
  return transcribedText;
}

export function warmUpWhisper(): void {
  void getWhisperTranscriber().catch(() => undefined);
}
