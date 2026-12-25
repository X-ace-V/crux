// Smoke: the no-LLM fallback title keeps short first messages whole and cuts long ones at a word boundary,
// and the Free auto-pick (title model, desktop preselect, channels) skips deprecated models.
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.CRUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-titles-'));
let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const main = async () => {
  const { deriveTitleFromMessage } = await import('../services/ai/titleGenerator.js');

  check('short prompt kept whole', deriveTitleFromMessage('reply with the word pong') === 'Reply with the word pong');
  check('first non-empty line only', deriveTitleFromMessage('\n  fix the build\nmore detail') === 'Fix the build');
  const long = deriveTitleFromMessage('please summarize every open issue in the tracker and group them by severity and owner');
  check('long prompt capped at 50 chars', long.length <= 50);
  check('long prompt cut at a word boundary', 'Please summarize every open issue in the tracker and'.startsWith(long) && !long.endsWith(' '));
  check('single huge word hard-sliced', deriveTitleFromMessage('x'.repeat(80)) === 'X' + 'x'.repeat(49));
  check('image-only placeholder → default', deriveTitleFromMessage('[Uploaded 2 images]') === 'New conversation');
  check('empty → default', deriveTitleFromMessage('') === 'New conversation');

  const { orderFreeModels } = await import('../routes/models.js');
  const dep = (id: string) => id === 'flint-40b-free';
  check('deprecated first entry never auto-picked', orderFreeModels(['flint-40b-free', 'beam-free', 'big-pickle'], dep)[0] === 'big-pickle');
  check('deprecated dropped, rest keep order', orderFreeModels(['flint-40b-free', 'beam-free', 'iceman-free'], dep).join() === 'beam-free,iceman-free');

  if (failed) { console.error(`${failed} title check(s) failed`); process.exit(1); }
  console.log('title smoke OK');
};

main().catch((err) => { console.error(err); process.exit(1); });
