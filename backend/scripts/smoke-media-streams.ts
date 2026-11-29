// Smoke: probeMediaStreams tells audio-only containers from video ones without an external binary.
// Fixtures in scripts/fixtures/ are ~1-3 KB files made with ffmpeg (aac/h264 mp4, opus/vp8 webm).
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeMediaStreams } from '../utils/mediaStreams.js';

const fx = (f: string) => path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', f);

assert.deepEqual(await probeMediaStreams(fx('audio-only.mp4')), { hasVideo: false, hasAudio: true }, 'audio-only mp4');
assert.equal((await probeMediaStreams(fx('video.mp4'))).hasVideo, true, 'video mp4');
assert.deepEqual(await probeMediaStreams(fx('audio-only.webm')), { hasVideo: false, hasAudio: true }, 'audio-only webm');
assert.deepEqual(await probeMediaStreams(fx('video.webm')), { hasVideo: true, hasAudio: false }, 'video-only webm');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-media-'));
try {
  for (const name of ['garbage.mp4', 'garbage.webm', 'empty.mp4']) {
    fs.writeFileSync(path.join(dir, name), name.startsWith('empty') ? '' : crypto.randomBytes(4096));
    assert.deepEqual(await probeMediaStreams(path.join(dir, name)), { hasVideo: false, hasAudio: false }, name);
  }
  assert.deepEqual(await probeMediaStreams(path.join(dir, 'missing.mp4')), { hasVideo: false, hasAudio: false }, 'missing file');
  console.log('smoke-media-streams: ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
