// Smoke: the no-LLM fallback title keeps short first messages whole and cuts long ones at a word boundary,
// and the Free auto-pick (title model, desktop preselect, channels) skips deprecated models.
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.CRUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-titles-'));
process.env.ENCRYPTION_KEY = 'e'.repeat(64);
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

  // Every keyed title provider rejects the (fake) key → the title still falls back to the message.
  // Stubbed HTTP, so the models asked for are recorded without a network call.
  const keys = await import('../services/storage/apiKeys.js');
  for (const p of ['google', 'openai', 'anthropic', 'xai', 'openrouter']) keys.saveProviderKey(p, `fake-${p}`, 'local');
  const axios = (await import('axios')).default;
  const asked: string[] = [];
  axios.defaults.adapter = async (config: any) => {
    asked.push(JSON.parse(config.data).model);
    const response = { data: { error: { message: 'invalid api key' } }, status: 401, statusText: 'Unauthorized', headers: {}, config };
    throw new axios.AxiosError('Request failed with status code 401', 'ERR_BAD_REQUEST', config, null, response as any);
  };
  const { generateTitle } = await import('../services/ai/titleGenerator.js');
  check('all title providers fail → title from the message', await generateTitle('reply with the word pong', 'local') === 'Reply with the word pong');
  // Called directly against provider APIs (not opencode), verified live on models.dev / OpenRouter's public list.
  // Changing one means re-verifying it and updating this list.
  const VERIFIED_TITLE_MODELS = 'gemini-3.1-flash-lite,gpt-5.6-luna,claude-haiku-4-5-20251001,grok-4.3,google/gemini-3.1-flash-lite';
  check(`title models are the verified ones (${asked.join()})`, asked.join() === VERIFIED_TITLE_MODELS);

  fs.rmSync(process.env.CRUX_DATA_DIR!, { recursive: true, force: true });
  if (failed) { console.error(`${failed} title check(s) failed`); process.exit(1); }
  console.log('title smoke OK');
};

main().catch((err) => { console.error(err); process.exit(1); });
