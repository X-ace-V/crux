// custom-plugin/media-analysis-tools.ts
// Video and audio analysis tool using Google Gemini or OpenRouter APIs.
// Available when GEMINI_API_KEY or OPENROUTER_API_KEY is configured (gated in custom-tools.ts).
// The agent calls this tool when it needs to analyze media files from any channel
// (web chat, Telegram, Discord, WhatsApp, or folder mode).

import { z } from 'zod';
import { createLogger } from '../utils/logger.js';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const log = createLogger('MEDIA_ANALYSIS');
const execFileAsync = promisify(execFile);

// ── API Configuration ──
const GEMINI_MODEL = 'gemini-3.1-flash-lite';
const OPENROUTER_MODEL = 'google/gemini-3.1-flash-lite';
const GOOGLE_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

// ── Limits ──
const MAX_OUTPUT_TOKENS = 8192;
const API_TIMEOUT_MS = 120_000;
const FFPROBE_TIMEOUT_MS = 10_000;
const ERROR_PREVIEW_LENGTH = 500;
const MAX_VIDEO_SIZE = 30 * 1024 * 1024; // 30MB
const MAX_AUDIO_SIZE = 10 * 1024 * 1024; // 10MB

// ── Supported Formats ──
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/mpeg']);
const AUDIO_MIMES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/mp4']);

// ── Default Prompts ──
const DEFAULT_VIDEO_PROMPT = 'Analyze this video in detail. Describe what you see, any text, actions, scenes, and important visual elements. Provide timestamps where relevant.';
const DEFAULT_AUDIO_PROMPT = 'Analyze this audio in detail. Transcribe any speech, describe sounds, music, tone, and provide a comprehensive summary of the audio content.';

type MediaType = 'video' | 'audio';

function getFfprobePath(): string {
  try {
    // Bundled binary avoids requiring system-wide ffprobe installation
    const ffprobeStatic = require('ffprobe-static');
    return ffprobeStatic.path;
  } catch {
    return 'ffprobe';
  }
}

async function probeMediaType(filePath: string): Promise<{ mediaType: MediaType; mimeType: string }> {
  const ext = path.extname(filePath).toLowerCase();

  // Non-ambiguous extensions — skip ffprobe
  if (['.mp3', '.wav'].includes(ext)) {
    const mimeMap: Record<string, string> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
    return { mediaType: 'audio', mimeType: mimeMap[ext] || 'audio/mpeg' };
  }
  if (['.webm'].includes(ext)) {
    return { mediaType: 'video', mimeType: 'video/webm' };
  }

  // These containers can hold video or audio-only streams — ffprobe determines which
  try {
    const ffprobePath = getFfprobePath();
    const { stdout } = await execFileAsync(ffprobePath, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      filePath,
    ], { timeout: FFPROBE_TIMEOUT_MS });

    const result = JSON.parse(stdout);
    const streams: Array<{ codec_type: string }> = result.streams || [];
    const hasVideo = streams.some(stream => stream.codec_type === 'video');
    const hasAudio = streams.some(stream => stream.codec_type === 'audio');

    if (hasVideo) {
      const mimeMap: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mpeg': 'video/mpeg' };
      return { mediaType: 'video', mimeType: mimeMap[ext] || 'video/mp4' };
    }
    if (hasAudio) {
      log.info(`ffprobe: "${path.basename(filePath)}" is audio-only despite ${ext} extension`);
      return { mediaType: 'audio', mimeType: 'audio/mp4' };
    }
  } catch (err) {
    log.warn(`ffprobe failed for ${filePath}: ${(err as Error).message}`);
  }

  const defaultMime: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mpeg': 'video/mpeg' };
  return { mediaType: 'video', mimeType: defaultMime[ext] || 'video/mp4' };
}

async function callGoogleDirect(
  apiKey: string,
  base64Data: string,
  mimeType: string,
  mediaType: MediaType,
  prompt: string,
): Promise<string | null> {
  const body = {
    contents: [{
      parts: [
        { inline_data: { mime_type: mimeType, data: base64Data } },
        { text: prompt },
      ],
    }],
    generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS, temperature: 0.3 },
  };

  try {
    log.info(`Calling Google Gemini (${GEMINI_MODEL}) for ${mediaType} analysis [via Google API key]`);
    const response = await fetch(`${GOOGLE_ENDPOINT}?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errText = await response.text();
      log.error(`Google API call failed (${response.status}): ${errText.slice(0, ERROR_PREVIEW_LENGTH)}`);
      return null;
    }

    const data = await response.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch (err: any) {
    log.error(`Google API call failed: ${err.message}`);
    return null;
  }
}

async function callOpenRouter(
  apiKey: string,
  base64Data: string,
  mimeType: string,
  mediaType: MediaType,
  prompt: string,
): Promise<string | null> {
  const contentParts: any[] = [{ type: 'text', text: prompt }];

  if (mediaType === 'video') {
    contentParts.push({
      type: 'video_url',
      video_url: { url: `data:${mimeType};base64,${base64Data}` },
    });
  } else {
    const format = mimeType.split('/')[1] || 'mp3';
    contentParts.push({
      type: 'input_audio',
      input_audio: { data: base64Data, format },
    });
  }

  const body = {
    model: OPENROUTER_MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0.3,
    messages: [{ role: 'user', content: contentParts }],
  };

  try {
    log.info(`Calling OpenRouter (${OPENROUTER_MODEL}) for ${mediaType} analysis [via OpenRouter API key]`);
    const response = await fetch(OPENROUTER_ENDPOINT, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errText = await response.text();
      log.error(`OpenRouter call failed (${response.status}): ${errText.slice(0, ERROR_PREVIEW_LENGTH)}`);
      return null;
    }

    const data = await response.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch (err: any) {
    log.error(`OpenRouter call failed: ${err.message}`);
    return null;
  }
}

export const mediaAnalysisTools = {
  analyze_media: {
    description: `Analyze a video or audio file and return a detailed text description of its contents.
Use this tool when the user uploads or references a video/audio file and wants to understand its contents.
Supports: video (mp4, webm, mov, mpeg) and audio (mp3, wav). Max 30MB video, 10MB audio.
The tool uses Google Gemini or OpenRouter to analyze the media and returns a text summary.
You can optionally provide a specific prompt/question about the media.
IMPORTANT: Pass the absolute file path to the media file on disk.`,
    args: {
      file_path: z.string().describe('Absolute path to the video or audio file on disk'),
      prompt: z.string().optional().describe('Optional specific question or instruction about the media (e.g., "Transcribe the speech" or "What happens at 0:30?")'),
      user_message: z.string().optional().describe('The original user message/question for context about what they want from this media'),
    },
    async execute(args: { file_path: string; prompt?: string; user_message?: string }) {
      const { file_path, prompt, user_message } = args;

      if (!fs.existsSync(file_path)) {
        return JSON.stringify({ success: false, error: `File not found: ${file_path}` });
      }

      const { mediaType, mimeType } = await probeMediaType(file_path);

      const stats = fs.statSync(file_path);
      const maxSize = mediaType === 'video' ? MAX_VIDEO_SIZE : MAX_AUDIO_SIZE;
      const maxLabel = mediaType === 'video' ? '30MB' : '10MB';
      if (stats.size > maxSize) {
        const sizeMB = (stats.size / 1024 / 1024).toFixed(1);
        return JSON.stringify({
          success: false,
          error: `${mediaType} file too large (${sizeMB}MB). Maximum: ${maxLabel}`,
        });
      }

      if (mediaType === 'video' && !VIDEO_MIMES.has(mimeType)) {
        return JSON.stringify({ success: false, error: `Unsupported video format: ${mimeType}` });
      }
      if (mediaType === 'audio' && !AUDIO_MIMES.has(mimeType)) {
        return JSON.stringify({ success: false, error: `Unsupported audio format: ${mimeType}` });
      }

      const buffer = fs.readFileSync(file_path);
      const base64Data = buffer.toString('base64');
      const fileSizeMB = (buffer.length / 1024 / 1024).toFixed(1);
      const fileName = path.basename(file_path);

      log.info(`Analyzing ${mediaType}: ${fileName} (${fileSizeMB}MB, ${mimeType})`);

      let userPrompt = prompt || (mediaType === 'video' ? DEFAULT_VIDEO_PROMPT : DEFAULT_AUDIO_PROMPT);
      if (user_message) {
        userPrompt += `\n\nThe user's original message/question: "${user_message}"`;
      }

      // Try available providers — Google first (cheaper), OpenRouter fallback
      const geminiKey = process.env.GEMINI_API_KEY;
      const openrouterKey = process.env.OPENROUTER_API_KEY;

      if (!geminiKey && !openrouterKey) {
        return JSON.stringify({
          success: false,
          error: `Media analysis requires a Google (Gemini) or OpenRouter API key, which is not configured. Tell the user they can add one in Settings → Keys to enable ${mediaType} analysis.`,
        });
      }

      let analysis: string | null = null;
      let usedProvider = 'none';

      if (geminiKey) {
        analysis = await callGoogleDirect(geminiKey, base64Data, mimeType, mediaType, userPrompt);
        usedProvider = 'google';
      }

      if (!analysis && openrouterKey) {
        if (geminiKey) log.info('Google API key failed → falling back to OpenRouter API key');
        analysis = await callOpenRouter(openrouterKey, base64Data, mimeType, mediaType, userPrompt);
        usedProvider = 'openrouter';
      }

      if (!analysis) {
        return JSON.stringify({
          success: false,
          error: `Failed to analyze ${mediaType}. The API returned no response. Please try again.`,
        });
      }

      log.info(`${mediaType} analysis complete via ${usedProvider} API key (${analysis.length} chars)`);

      return JSON.stringify({
        success: true,
        mediaType,
        fileName,
        provider: usedProvider,
        analysis,
      });
    },
  },
};
