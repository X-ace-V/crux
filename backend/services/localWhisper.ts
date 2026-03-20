// services/localWhisper.ts — Local Whisper STT using Transformers.js + ONNX Runtime
//
// Runs the whisper-tiny model locally — no API keys, no cost, no provider dependency.
// Model is downloaded and cached on first use (~40MB).

import { createLogger } from '../utils/logger.js';

const log = createLogger('WHISPER');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pipelineFn: any;

async function loadPipeline() {
  if (!pipelineFn) {
    const mod = await import('@huggingface/transformers');
    pipelineFn = mod.pipeline;
  }
  return pipelineFn;
}

// Use `any` for the transcriber to avoid TS2590 (union type too complex)
let transcriber: any = null;
let isLoading = false;
let loadError: Error | null = null;

const MODEL_ID = 'onnx-community/whisper-tiny';

async function getTranscriber(): Promise<any> {
  if (transcriber) return transcriber;
  if (loadError) throw loadError;
  if (isLoading) {
    // Wait for the in-progress load
    while (isLoading) {
      await new Promise(r => setTimeout(r, 100));
    }
    if (transcriber) return transcriber;
    if (loadError) throw loadError;
  }

  isLoading = true;
  try {
    const pFn = await loadPipeline();
    log.info(`Loading model: ${MODEL_ID} ...`);
    const start = Date.now();
    transcriber = await pFn('automatic-speech-recognition', MODEL_ID, {
      dtype: 'fp32',
    });
    log.info(`Model loaded in ${Date.now() - start}ms`);
    return transcriber;
  } catch (err) {
    loadError = err as Error;
    log.error('Failed to load model:', err);
    throw err;
  } finally {
    isLoading = false;
  }
}

/**
 * Decode a 16-bit PCM WAV buffer into a Float32Array of samples.
 * Expects standard RIFF WAV format (16-bit, mono, 16kHz from the frontend).
 */
function decodeWav(wavBuffer: Buffer): Float32Array {
  const dv = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength);

  // Walk chunks to find 'data'
  let offset = 12; // skip RIFF header (12 bytes)
  while (offset < wavBuffer.byteLength - 8) {
    const id = String.fromCharCode(
      wavBuffer[offset], wavBuffer[offset + 1], wavBuffer[offset + 2], wavBuffer[offset + 3]
    );
    const size = dv.getUint32(offset + 4, true);

    if (id === 'data') {
      const dataStart = offset + 8;
      const numSamples = size / 2; // 16-bit = 2 bytes per sample
      const float32 = new Float32Array(numSamples);
      for (let i = 0; i < numSamples; i++) {
        float32[i] = dv.getInt16(dataStart + i * 2, true) / 32768;
      }
      return float32;
    }

    offset += 8 + size;
    // Ensure even alignment
    if (size % 2 !== 0) offset++;
  }

  throw new Error('Could not find data chunk in WAV');
}

/**
 * Transcribe a WAV audio buffer locally using Whisper.
 * Expects 16kHz mono 16-bit PCM WAV from the frontend.
 */
export async function transcribeLocal(wavBuffer: Buffer): Promise<string> {
  const samples = decodeWav(wavBuffer);

  if (samples.length < 800) { // < 50ms of audio at 16kHz
    return '';
  }

  const t = await getTranscriber();
  const start = Date.now();

  const result = await t(samples, {
    language: 'en',
    task: 'transcribe',
  });

  const text = (result as any).text?.trim() || '';
  log.debug(`Transcribed in ${Date.now() - start}ms: "${text}"`);
  return text;
}

/**
 * Warm up the model (call at server start to pre-download/load).
 * Non-blocking — logs progress but doesn't block the server.
 */
export function warmUpWhisper(): void {
  getTranscriber().catch(() => {
    // Error already logged in getTranscriber
  });
}
