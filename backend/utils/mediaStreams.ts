// utils/mediaStreams.ts
// Detects whether a media container (mp4/m4a/mov/webm/mkv...) holds video and/or audio
// tracks, in pure JS (music-metadata reads only the headers, not the media data).
import { parseFile } from 'music-metadata';
import { createLogger } from './logger.js';

const log = createLogger('MEDIA_STREAMS');

const TRACK_VIDEO = 1; // music-metadata TrackType (Matroska numbering)
const TRACK_AUDIO = 2;

// Returns { hasVideo: false, hasAudio: false } when the file can't be parsed, so callers
// fall back to the MIME type / extension.
// shortcut: music-metadata tags every MP4 track as audio in trackInfo, so a video-only MP4
// reports hasAudio true; callers only trust hasAudio when hasVideo
// is false; walk moov/trak/mdia/hdlr ourselves if a caller ever needs exact hasAudio.
export async function probeMediaStreams(filePath: string): Promise<{ hasVideo: boolean; hasAudio: boolean }> {
  try {
    const { format } = await parseFile(filePath, { duration: false, skipCovers: true });
    const types = (format.trackInfo ?? []).map((t) => t.type as number | undefined);
    return {
      hasVideo: format.hasVideo === true || types.includes(TRACK_VIDEO),
      hasAudio: types.includes(TRACK_AUDIO),
    };
  } catch (err) {
    log.warn(`media probe failed for ${filePath}: ${(err as Error).message}. Falling back to MIME type.`);
    return { hasVideo: false, hasAudio: false };
  }
}
