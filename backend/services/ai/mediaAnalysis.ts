// services/ai/mediaAnalysis.ts
// Analyzes video and audio files using Google Gemini or OpenRouter APIs.
// Used internally by the chat route to pre-process media before sending to the OpenCode agent.

import fs from 'fs';
import axios from 'axios';
import { getProviderKey } from '../storage/apiKeys.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('MEDIA_ANALYSIS');

// Model used for media analysis on both providers
const GEMINI_MODEL = 'gemini-2.5-flash-lite';
const OPENROUTER_MODEL = 'google/gemini-2.5-flash-lite';

const GOOGLE_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

const DEFAULT_VIDEO_PROMPT = 'Analyze this video in detail. Describe what you see, any text, actions, scenes, and important visual elements. Provide timestamps where relevant.';
const DEFAULT_AUDIO_PROMPT = 'Analyze this audio in detail. Transcribe any speech, describe sounds, music, tone, and provide a comprehensive summary of the audio content.';

export type MediaType = 'video' | 'audio';

interface MediaAnalysisResult {
  success: boolean;
  analysis: string;
  provider: string;
  model: string;
  mediaType: MediaType;
}

/**
 * Determine which provider to use for media analysis.
 * Priority: Google direct (cheaper) → OpenRouter (fallback).
 */
export function getMediaAnalysisProvider(username?: string, activeProvider?: string): { provider: 'google' | 'openrouter'; apiKey: string } | null {
  // Prefer the provider the user is actively chatting with
  if (activeProvider === 'google') {
    const googleKey = getProviderKey('google', username);
    if (googleKey) return { provider: 'google', apiKey: googleKey };
    // Fallback
    const orKey = getProviderKey('openrouter', username);
    if (orKey) return { provider: 'openrouter', apiKey: orKey };
  } else if (activeProvider === 'openrouter') {
    const orKey = getProviderKey('openrouter', username);
    if (orKey) return { provider: 'openrouter', apiKey: orKey };
    // Fallback
    const googleKey = getProviderKey('google', username);
    if (googleKey) return { provider: 'google', apiKey: googleKey };
  } else {
    // Active provider is neither google nor openrouter — try both
    const googleKey = getProviderKey('google', username);
    if (googleKey) return { provider: 'google', apiKey: googleKey };
    const orKey = getProviderKey('openrouter', username);
    if (orKey) return { provider: 'openrouter', apiKey: orKey };
  }

  return null;
}

/**
 * Check if media analysis is available for a user (has Google or OpenRouter key).
 */
export function isMediaAnalysisAvailable(username?: string): boolean {
  return getMediaAnalysisProvider(username) !== null;
}

/**
 * Call Google Gemini API directly for media analysis.
 */
async function callGoogleDirect(
  apiKey: string,
  base64Data: string,
  mimeType: string,
  mediaType: MediaType,
  prompt?: string,
): Promise<string | null> {
  const userPrompt = prompt || (mediaType === 'video' ? DEFAULT_VIDEO_PROMPT : DEFAULT_AUDIO_PROMPT);

  const body = {
    contents: [{
      parts: [
        {
          inline_data: {
            mime_type: mimeType,
            data: base64Data,
          },
        },
        { text: userPrompt },
      ],
    }],
    generationConfig: {
      maxOutputTokens: 8192,
      temperature: 0.3,
    },
  };

  try {
    log.info(`Calling Google Gemini (${GEMINI_MODEL}) for ${mediaType} analysis [via Google API key → ${GOOGLE_ENDPOINT}]`);
    const { data } = await axios.post(
      `${GOOGLE_ENDPOINT}?key=${apiKey}`,
      body,
      {
        headers: { 'Content-Type': 'application/json' },
        timeout: 120000, // 2 min timeout for large media
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      },
    );

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) {
      log.warn('Google API returned empty response');
      return null;
    }
    return text;
  } catch (err: any) {
    const status = err.response?.status || 'unknown';
    const errBody = typeof err.response?.data === 'string'
      ? err.response.data
      : JSON.stringify(err.response?.data || '');
    log.error(`Google API call failed (${status}): ${errBody.slice(0, 500)}`);
    return null;
  }
}

/**
 * Call OpenRouter API for media analysis.
 */
async function callOpenRouter(
  apiKey: string,
  base64Data: string,
  mimeType: string,
  mediaType: MediaType,
  prompt?: string,
): Promise<string | null> {
  const userPrompt = prompt || (mediaType === 'video' ? DEFAULT_VIDEO_PROMPT : DEFAULT_AUDIO_PROMPT);

  // Build content parts based on media type
  const contentParts: any[] = [{ type: 'text', text: userPrompt }];

  if (mediaType === 'video') {
    contentParts.push({
      type: 'video_url',
      video_url: { url: `data:${mimeType};base64,${base64Data}` },
    });
  } else {
    // Audio: extract format from MIME type (audio/mp3 → mp3, audio/wav → wav)
    const format = mimeType.split('/')[1] || 'mp3';
    contentParts.push({
      type: 'input_audio',
      input_audio: { data: base64Data, format },
    });
  }

  const body = {
    model: OPENROUTER_MODEL,
    max_tokens: 8192,
    temperature: 0.3,
    messages: [{
      role: 'user',
      content: contentParts,
    }],
  };

  try {
    log.info(`Calling OpenRouter (${OPENROUTER_MODEL}) for ${mediaType} analysis [via OpenRouter API key → ${OPENROUTER_ENDPOINT}]`);
    const { data } = await axios.post(OPENROUTER_ENDPOINT, body, {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 120000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });

    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) {
      log.warn('OpenRouter returned empty response');
      return null;
    }
    return text;
  } catch (err: any) {
    const status = err.response?.status || 'unknown';
    const errBody = typeof err.response?.data === 'string'
      ? err.response.data
      : JSON.stringify(err.response?.data || '');
    log.error(`OpenRouter call failed (${status}): ${errBody.slice(0, 500)}`);
    return null;
  }
}

/**
 * Analyze a video or audio file.
 * Reads the file from disk, base64-encodes it, and sends it to the best available provider.
 * @param detectedMediaType - The corrected media type from ffprobe (not raw MIME). Callers should
 *   pass the type from upload flags (isVideo/isAudio) which accounts for audio-only .mp4 files.
 */
export async function analyzeMedia(
  filePath: string,
  mimeType: string,
  detectedMediaType: MediaType,
  username?: string,
  prompt?: string,
  activeProvider?: string,
): Promise<MediaAnalysisResult> {
  const mediaType = detectedMediaType;

  // Find available provider — prefer the one the user is chatting with
  const providerInfo = getMediaAnalysisProvider(username, activeProvider);
  if (!providerInfo) {
    return {
      success: false,
      analysis: 'Media analysis is not available. Please configure a Google or OpenRouter API key.',
      provider: 'none',
      model: 'none',
      mediaType,
    };
  }

  // Read and encode file
  if (!fs.existsSync(filePath)) {
    log.error(`Media file not found: ${filePath}`);
    return {
      success: false,
      analysis: 'Media file not found on disk.',
      provider: providerInfo.provider,
      model: providerInfo.provider === 'google' ? GEMINI_MODEL : OPENROUTER_MODEL,
      mediaType,
    };
  }

  const buffer = fs.readFileSync(filePath);
  const base64Data = buffer.toString('base64');
  const fileSizeMB = (buffer.length / 1024 / 1024).toFixed(1);

  // Correct MIME type when ffprobe detected audio-only in a video container (e.g., WhatsApp .mp4 audio)
  const effectiveMime = (mediaType === 'audio' && mimeType.startsWith('video/')) ? 'audio/mp4' : mimeType;
  if (effectiveMime !== mimeType) {
    log.info(`MIME corrected: ${mimeType} → ${effectiveMime} (ffprobe detected audio-only)`);
  }

  log.info(`Processing ${mediaType}: ${filePath} (${fileSizeMB}MB, ${effectiveMime}) — primary provider: ${providerInfo.provider}`);

  // Try primary provider, fall back to the other if it fails
  let analysis: string | null = null;
  let usedProvider = providerInfo.provider;

  if (providerInfo.provider === 'google') {
    analysis = await callGoogleDirect(providerInfo.apiKey, base64Data, effectiveMime, mediaType, prompt);

    // Fallback to OpenRouter if Google fails
    if (!analysis) {
      const orKey = getProviderKey('openrouter', username);
      if (orKey) {
        log.info('Google API key failed → falling back to OpenRouter API key');
        analysis = await callOpenRouter(orKey, base64Data, effectiveMime, mediaType, prompt);
        usedProvider = 'openrouter';
      }
    }
  } else {
    analysis = await callOpenRouter(providerInfo.apiKey, base64Data, effectiveMime, mediaType, prompt);

    // Fallback to Google if OpenRouter fails
    if (!analysis) {
      const googleKey = getProviderKey('google', username);
      if (googleKey) {
        log.info('OpenRouter API key failed → falling back to Google API key');
        analysis = await callGoogleDirect(googleKey, base64Data, effectiveMime, mediaType, prompt);
        usedProvider = 'google';
      }
    }
  }

  if (!analysis) {
    return {
      success: false,
      analysis: `Failed to analyze ${mediaType}. The analysis API returned no response. Please try again.`,
      provider: usedProvider,
      model: usedProvider === 'google' ? GEMINI_MODEL : OPENROUTER_MODEL,
      mediaType,
    };
  }

  log.info(`${mediaType} analysis complete via ${usedProvider} API key (${analysis.length} chars)`);

  return {
    success: true,
    analysis,
    provider: usedProvider,
    model: usedProvider === 'google' ? GEMINI_MODEL : OPENROUTER_MODEL,
    mediaType,
  };
}
