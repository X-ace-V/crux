// services/ai/embeddings.ts
// Local text embeddings via bge-small-en-v1.5 (ONNX, 384d, ~32MB int8).
// Runs entirely on CPU — no API keys, no provider dependency. Every user gets
// identical embedding quality regardless of their chat provider.
//
// The model is lazy-loaded on first call (~2-3s ONNX session creation) and
// cached for the lifetime of the process. Subsequent calls are 8-20ms.

import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('EMBEDDINGS');

// ── Model Configuration ──

const EMBEDDING_MODEL = 'Xenova/bge-small-en-v1.5';
const EMBEDDING_DIMENSIONS = 384;

// ── Lazy-loaded pipeline ──

let embeddingPipeline: FeatureExtractionPipeline | null = null;
let pipelineLoading: Promise<FeatureExtractionPipeline> | null = null;

const getEmbeddingPipeline = async (): Promise<FeatureExtractionPipeline> => {
  if (embeddingPipeline) return embeddingPipeline;

  // Prevent concurrent loads — the first caller kicks off the load, subsequent
  // callers await the same promise rather than starting a second download.
  if (!pipelineLoading) {
    pipelineLoading = (async () => {
      const startedAt = Date.now();
      log.info(`Loading embedding model ${EMBEDDING_MODEL}...`);
      const pipe = await pipeline('feature-extraction', EMBEDDING_MODEL, {
        dtype: 'q8',
      });
      log.info(`Embedding model loaded in ${Date.now() - startedAt}ms`);
      embeddingPipeline = pipe;
      return pipe;
    })();
  }

  return pipelineLoading;
};

// ── Public API ──

export interface EmbeddingResult {
  vector: Float32Array;
  model: string;
  dimensions: number;
}

/**
 * Generate a 384-dimensional embedding for `text` using the local
 * bge-small-en-v1.5 model. No API keys required.
 *
 * Returns null only if the ONNX model fails to load (corrupted cache,
 * missing native bindings, etc.) — which should never happen in normal use.
 */
export const generateEmbedding = async (
  text: string,
): Promise<EmbeddingResult | null> => {
  try {
    const pipe = await getEmbeddingPipeline();
    const output = await pipe(text, { pooling: 'mean', normalize: true });
    const rawVector = Array.from(output.data as Float32Array);

    if (rawVector.length === 0) {
      log.warn('Empty vector from local model');
      return null;
    }

    return {
      vector: new Float32Array(rawVector),
      model: EMBEDDING_MODEL,
      dimensions: rawVector.length,
    };
  } catch (error: unknown) {
    log.error('Local embedding failed:', error);
    return null;
  }
};

/**
 * Return the pinned model name so callers can filter stored embeddings by
 * model without importing the constant.
 */
export const getEmbeddingModelName = (): string => EMBEDDING_MODEL;

// ── Similarity ──

/**
 * Cosine similarity between two Float32Arrays. Returns [-1, 1] where 1 is identical.
 * Both vectors MUST have the same length (same embedding model).
 */
export const cosineSimilarity = (a: Float32Array, b: Float32Array): number => {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  return denominator === 0 ? 0 : dot / denominator;
};
