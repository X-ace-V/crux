// scripts/smoke-live-assist-resolver.ts
// Live Assist provider resolver: a keyless opencode Free model picked in the menu
// wins over saved keys, but a free pin saved BEFORE the keys defers to them.
// Also checks the RUNTIME model line in the hint system prompt. No network:
//   npx tsx scripts/smoke-live-assist-resolver.ts

import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-la-resolver-'));
process.env.CRUX_DATA_DIR = tmp;
process.env.HOME = tmp;
process.env.XDG_CONFIG_HOME = path.join(tmp, 'config');
process.env.XDG_DATA_HOME = path.join(tmp, 'data');
process.env.CRUX_LOCAL_TOKEN = 'a'.repeat(64);
process.env.INTERNAL_API_SECRET = 'i'.repeat(64);
process.env.OAUTH_STATE_SECRET = 's'.repeat(64);
process.env.ENCRYPTION_KEY = 'e'.repeat(64);

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};
const tick = () => new Promise((r) => setTimeout(r, 5)); // distinct savedAt timestamps

const USER = 'local';
const FREE = 'mimo-v2.6-flash-free';
const PAID = 'zen-paid-vision';

const main = async () => {
  const { getUserPaths } = await import('../config.js');
  const userDir = getUserPaths(USER).userDir;
  fs.mkdirSync(userDir, { recursive: true });
  // Warm catalog cache: one free vision model, one free non-vision model.
  fs.writeFileSync(path.join(userDir, 'opencode-catalog.json'), JSON.stringify({
    opencode: { models: [FREE, 'text-only-free', PAID], free: [FREE, 'text-only-free'], caps: { [FREE]: { vision: true }, [PAID]: { vision: true } } },
  }));

  const keys = await import('../services/storage/apiKeys.js');
  const { writeUserLiveAssistPrefs } = await import('../services/liveAssist/userPrefs.js');
  const { resolveProvider } = await import('../services/liveAssist/llm/providerResolver.js');
  const resolve = () => resolveProvider(USER) as any;

  // Free pin saved while the user had no keys → honored.
  writeUserLiveAssistPrefs(USER, { explicitProvider: 'opencode', explicitModel: FREE });
  check('no keys: free pin honored', resolve().providerId === 'opencode' && resolve().modelId === FREE);

  // Key saved AFTER the pin → the stale free pin defers to the key (4cf94132).
  await tick();
  keys.saveProviderKey('openrouter', 'fake-openrouter', USER);
  check('key saved after pin: key wins', resolve().providerId === 'openrouter');

  // Free model picked from the menu AFTER the keys → the explicit pick wins.
  await tick();
  writeUserLiveAssistPrefs(USER, { explicitProvider: 'opencode', explicitModel: FREE });
  const picked = resolve();
  check('pick after keys: opencode free wins', picked.providerId === 'opencode' && picked.modelId === FREE && picked.apiKey === '' && picked.modelExplicit === true);

  // A model the catalog doesn't list as vision-capable never wins over keys.
  await tick();
  writeUserLiveAssistPrefs(USER, { explicitProvider: 'opencode', explicitModel: 'text-only-free' });
  check('non-vision pick after keys: key wins', resolve().providerId === 'openrouter');

  // Provider-only pin (no model) after keys → key wins.
  writeUserLiveAssistPrefs(USER, { explicitProvider: 'opencode', explicitModel: undefined });
  check('provider-only pin after keys: key wins', resolve().providerId === 'openrouter');

  // Paid Zen pin, then the opencode key is deleted → never sent keyless.
  keys.deleteProviderKey('openrouter', USER);
  keys.saveProviderKey('opencode', 'fake-opencode', USER);
  await tick();
  writeUserLiveAssistPrefs(USER, { explicitProvider: 'opencode', explicitModel: PAID });
  check('paid pin with opencode key: honored', resolve().modelId === PAID && resolve().apiKey === 'fake-opencode');
  keys.deleteProviderKey('opencode', USER);
  const noKey = resolve();
  check('paid pin, opencode key deleted: free default, not the paid model', noKey.providerId === 'opencode' && noKey.modelId === FREE && noKey.apiKey === '' && !noKey.modelExplicit);
  keys.saveProviderKey('openrouter', 'fake-openrouter', USER);
  check('paid pin, opencode key deleted, other key saved: other key wins', resolve().providerId === 'openrouter');

  const { buildSystemPrompt } = await import('../services/liveAssist/llm/types.js');
  const prompt = buildSystemPrompt(undefined, undefined, { providerId: 'opencode', modelId: FREE });
  check('system prompt names the running model', prompt.includes(`"${FREE}" via the opencode provider`) && !/Do NOT reveal the underlying model/i.test(prompt));

  fs.rmSync(tmp, { recursive: true, force: true });
  if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
  console.log('smoke-live-assist-resolver: all checks passed');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
