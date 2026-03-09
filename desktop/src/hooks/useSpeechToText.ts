import { useState, useRef, useCallback, useEffect } from 'react';
import { transcribeAudio } from '../api/coworkApi';

interface UseSpeechToTextOptions {
  /** Called after the user stops speaking and transcription completes */
  onUtteranceEnd?: (transcript: string) => void;
  /** Silence duration (ms) before stopping a recording chunk (default: 1500) */
  silenceTimeout?: number;
}

/**
 * Encode a Float32Array of 16kHz mono PCM samples into a WAV Blob.
 */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  // RIFF header
  writeStr(view, 0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(view, 8, 'WAVE');
  // fmt chunk
  writeStr(view, 12, 'fmt ');
  view.setUint32(16, 16, true);       // chunk size
  view.setUint16(20, 1, true);        // PCM format
  view.setUint16(22, 1, true);        // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true);        // block align
  view.setUint16(34, 16, true);       // bits per sample
  // data chunk
  writeStr(view, 36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function writeStr(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Convert a WebM/Opus audio blob to 16kHz mono WAV using the browser's AudioContext.
 */
async function convertToWav(webmBlob: Blob): Promise<Blob> {
  const arrayBuffer = await webmBlob.arrayBuffer();
  const audioCtx = new AudioContext({ sampleRate: 16000 });
  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const samples = audioBuffer.getChannelData(0); // mono channel
    return encodeWav(samples, 16000);
  } finally {
    audioCtx.close();
  }
}

/**
 * Hook for speech-to-text using MediaRecorder + local Whisper on the backend.
 *
 * Records audio via getUserMedia, detects silence via AudioContext analyser,
 * converts audio to WAV in-browser, and sends to the backend for local
 * Whisper transcription. No API keys or cloud providers needed.
 * Fires `onUtteranceEnd` with the transcribed text after each utterance.
 */
export function useSpeechToText(options?: UseSpeechToTextOptions) {
  const { onUtteranceEnd, silenceTimeout = 1500 } = options ?? {};

  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const isSpeakingRef = useRef(false);
  const isRecordingRef = useRef(false);
  const isActiveRef = useRef(false); // guards against post-stop callbacks
  const onUtteranceEndRef = useRef(onUtteranceEnd);

  useEffect(() => {
    onUtteranceEndRef.current = onUtteranceEnd;
  }, [onUtteranceEnd]);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const stopRecordingChunk = useCallback(async () => {
    if (!recorderRef.current || recorderRef.current.state !== 'recording') return;

    isRecordingRef.current = false;

    return new Promise<Blob | null>((resolve) => {
      const recorder = recorderRef.current!;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        if (chunksRef.current.length === 0) {
          resolve(null);
          return;
        }
        const blob = new Blob(chunksRef.current, { type: 'audio/webm;codecs=opus' });
        chunksRef.current = [];
        resolve(blob);
      };

      recorder.stop();
    });
  }, []);

  const transcribeAndHandle = useCallback(async (audioBlob: Blob) => {
    // Bail if stopped while waiting
    if (!isActiveRef.current) return;

    console.log(`[STT] Converting audio: ${audioBlob.size} bytes`);

    // Skip very short recordings (< 0.5KB is likely just noise)
    if (audioBlob.size < 500) {
      console.log('[STT] Audio too small, skipping');
      return;
    }

    setInterimText('Transcribing...');

    try {
      // Convert WebM → WAV in-browser, then send to local Whisper
      const wavBlob = await convertToWav(audioBlob);

      if (!isActiveRef.current) { setInterimText(''); return; }

      console.log(`[STT] Sending WAV for transcription: ${wavBlob.size} bytes`);
      const result = await transcribeAudio(wavBlob);

      // Bail if stopped while the API call was in-flight
      if (!isActiveRef.current) {
        setInterimText('');
        return;
      }

      const text = result.text?.trim();

      if (text) {
        setTranscript(prev => {
          const updated = prev ? prev + ' ' + text : text;
          return updated;
        });
        setInterimText('');

        // Fire utterance end callback
        if (onUtteranceEndRef.current) {
          onUtteranceEndRef.current(text);
        }
      } else {
        setInterimText('');
      }
    } catch (err) {
      console.error('[STT] Transcription failed:', err);
      setInterimText('');
    }
  }, []);

  const startNewRecording = useCallback(() => {
    if (!mediaStreamRef.current || isRecordingRef.current) return;

    try {
      const recorder = new MediaRecorder(mediaStreamRef.current, {
        mimeType: 'audio/webm;codecs=opus',
      });
      recorderRef.current = recorder;
      chunksRef.current = [];
      isRecordingRef.current = true;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.start();
    } catch (err) {
      console.error('[STT] Failed to start recording:', err);
    }
  }, []);

  // Monitor audio levels to detect speech/silence
  const monitorAudio = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser) return;

    const dataArray = new Uint8Array(analyser.fftSize); // 1024 samples
    const SPEECH_THRESHOLD = 15; // Volume level that counts as speech (lowered for laptop mics)

    const check = () => {
      if (!analyserRef.current) return;

      analyser.getByteTimeDomainData(dataArray);

      // Calculate RMS volume
      let sum = 0;
      for (let i = 0; i < dataArray.length; i++) {
        const val = (dataArray[i] - 128) / 128;
        sum += val * val;
      }
      const rms = Math.sqrt(sum / dataArray.length) * 200;

      if (rms > SPEECH_THRESHOLD) {
        // Speech detected
        if (!isSpeakingRef.current) {
          isSpeakingRef.current = true;
          setInterimText('Listening...');

          // Start recording if not already
          if (!isRecordingRef.current) {
            startNewRecording();
          }
        }
        // Reset silence timer
        clearSilenceTimer();
      } else if (isSpeakingRef.current) {
        // Silence after speech — start silence timer
        if (!silenceTimerRef.current) {
          silenceTimerRef.current = setTimeout(async () => {
            isSpeakingRef.current = false;
            // Stop current recording and transcribe
            const blob = await stopRecordingChunk();
            if (blob) {
              await transcribeAndHandle(blob);
            }
            // Auto-start next recording to keep listening
            if (mediaStreamRef.current) {
              startNewRecording();
            }
          }, silenceTimeout);
        }
      }

      rafRef.current = requestAnimationFrame(check);
    };

    check();
  }, [clearSilenceTimer, silenceTimeout, startNewRecording, stopRecordingChunk, transcribeAndHandle]);

  const startListening = useCallback(async () => {
    if (isListening) return;
    isActiveRef.current = true;

    try {
      // Request 16kHz mono — smallest useful size for speech recognition
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { sampleRate: 16000, channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      mediaStreamRef.current = stream;

      // Set up audio analyser for voice activity detection
      const audioCtx = new AudioContext({ sampleRate: 16000 });
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024; // smaller FFT for faster checks
      source.connect(analyser);
      audioContextRef.current = audioCtx;
      analyserRef.current = analyser;

      setIsListening(true);

      // Start monitoring audio levels
      monitorAudio();

      // Start first recording
      startNewRecording();
    } catch (err) {
      console.error('[STT] Failed to access microphone:', err);
    }
  }, [isListening, monitorAudio, startNewRecording]);

  const stopListening = useCallback(() => {
    // Immediately mark as inactive so in-flight transcriptions don't fire callbacks
    isActiveRef.current = false;
    clearSilenceTimer();

    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    isRecordingRef.current = false;

    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    analyserRef.current = null;

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }

    isSpeakingRef.current = false;
    chunksRef.current = [];
    setIsListening(false);
    setInterimText('');
  }, [clearSilenceTimer]);

  const clearTranscript = useCallback(() => {
    setTranscript('');
    setInterimText('');
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      if (audioContextRef.current) audioContextRef.current.close();
      if (mediaStreamRef.current) mediaStreamRef.current.getTracks().forEach(t => t.stop());
    };
  }, []);

  return {
    isListening,
    transcript,
    interimText,
    startListening,
    stopListening,
    clearTranscript,
  };
}
