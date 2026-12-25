// Smoke: provider API keys are encrypted on disk; plaintext legacy files migrate on load;
// an entry encrypted with another key is preserved (not dropped) across saves.
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.CRUX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-smoke-keys-'));
process.env.ENCRYPTION_KEY = 'e'.repeat(64);

let failed = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}`);
  if (!cond) failed++;
};

const main = async () => {
  const { getUserPaths } = await import('../config.js');
  const file = getUserPaths('local').modelsPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const foreign = 'AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AAAA'; // valid shape, wrong key
  fs.writeFileSync(file, JSON.stringify({
    openai: { apiKey: 'sk-legacy-plain', savedAt: '2026-01-01T00:00:00.000Z' },
    grok: { apiKey: 'xai-legacy-plain', savedAt: '2026-01-01T00:00:00.000Z' },
    tavily: { apiKeyEnc: foreign, savedAt: '2026-01-01T00:00:00.000Z' },
  }));

  const keys = await import('../services/storage/apiKeys.js');
  check('legacy plaintext key readable', keys.getProviderKey('openai', 'local') === 'sk-legacy-plain');
  check('grok migrated to xai', keys.getProviderKey('xai', 'local') === 'xai-legacy-plain');
  let disk = fs.readFileSync(file, 'utf8');
  check('migration removed plaintext from disk', !disk.includes('sk-legacy-plain') && !disk.includes('xai-legacy-plain'));
  check('undecryptable entry not exposed', keys.getProviderKey('tavily', 'local') === null);

  keys.saveProviderKey('anthropic', 'sk-ant-new', 'local');
  disk = fs.readFileSync(file, 'utf8');
  check('new key not plaintext on disk', !disk.includes('sk-ant-new'));
  check('undecryptable entry preserved after save', JSON.parse(disk).tavily?.apiKeyEnc === foreign);
  check('new key readable', keys.getProviderKey('anthropic', 'local') === 'sk-ant-new');
  check('all keys listed', keys.getAllProviderKeys('local').map((k) => k.id).sort().join() === 'anthropic,openai,xai');

  // Model-less opencode prompts must never land on a provider without a key (Google "API key is missing").
  const { getOpencodeDefaultModel, PROVIDER_MODEL_MAP, contextModel } = await import('../config/modelConfig.js');
  check('context prompt model: the session model, none until both are known', contextModel('opencode', 'big-pickle')?.modelID === 'big-pickle' && contextModel('', 'big-pickle') === undefined);
  check('no keys: opencode default model is the keyless Free model', getOpencodeDefaultModel([]) === 'opencode/big-pickle');
  check('non-chat key only: opencode default model stays Free', getOpencodeDefaultModel([{ id: 'deepgram' }]) === 'opencode/big-pickle');
  check('google key: opencode default model is the google default', getOpencodeDefaultModel([{ id: 'google' }]) === `google/${PROVIDER_MODEL_MAP.google[0]}`);
  // Defaults verified to resolve in bundled opencode 1.19.6, built-in snapshot AND after the models.dev refresh
  // (`opencode models <provider>`, scratch HOME). Changing a default means re-verifying it and updating this list.
  const VERIFIED_DEFAULTS: Record<string, string> = {
    google: 'gemini-3.8-flash', anthropic: 'claude-fable-5', openai: 'gpt-5.6-sol', xai: 'grok-4.5',
    'github-copilot': 'claude-sonnet-4.6', openrouter: 'openrouter/free',
  };
  for (const [provider, models] of Object.entries(PROVIDER_MODEL_MAP)) {
    check(`${provider} default ${models[0]} is a verified model`, VERIFIED_DEFAULTS[provider] === models[0]);
  }

  // Live Assist calls provider APIs directly: its ids must be ones the chat map keeps, and its defaults verified.
  const la = await import('../services/liveAssist/llm/modelMap.js');
  const VERIFIED_LIVE_ASSIST_DEFAULTS: Record<string, string> = {
    google: 'gemini-3.1-flash-lite', openai: 'gpt-5.6-luna', openrouter: 'google/gemini-3.1-flash-lite', xai: 'grok-4.3', anthropic: 'claude-haiku-4-5',
  };
  for (const [provider, def] of Object.entries(VERIFIED_LIVE_ASSIST_DEFAULTS)) {
    const list = la.LIVE_ASSIST_AVAILABLE_MODELS[provider as keyof typeof la.LIVE_ASSIST_AVAILABLE_MODELS];
    check(`live assist ${provider} default ${def} is verified`, la.LIVE_ASSIST_DEFAULT_MODEL[provider as keyof typeof la.LIVE_ASSIST_DEFAULT_MODEL] === def);
    check(`live assist ${provider} grounding model is listed`, list.includes(la.LIVE_ASSIST_GROUNDING_MODEL[provider as keyof typeof la.LIVE_ASSIST_GROUNDING_MODEL]));
    const unknown = list.filter((m) => !PROVIDER_MODEL_MAP[provider].includes(m));
    check(`live assist ${provider} ids all in the chat map${unknown.length ? ` (not: ${unknown.join()})` : ''}`, unknown.length === 0);
  }

  // Tool keys (Deepgram STT, Tavily) are not opencode providers: never auth.set; only Deepgram skips the boot respawn.
  const axios = (await import('axios')).default;
  axios.defaults.adapter = async (config) => ({ status: 200, statusText: 'OK', data: {}, headers: {}, config }); // no real key probes
  const { globalState, createSessionState } = await import('../state.js');
  const { saveProviderKeyRoute, deleteProviderKeyRoute } = await import('../routes/models.js');
  const authSets: string[] = [];
  const reply = { code: () => reply, send: (b: unknown) => b } as any;
  const keyRoute = async (route: 'save' | 'delete', id: string) => {
    authSets.length = 0;
    const s = createSessionState(`boot-${id}`, 47820);
    s.client = { auth: { set: async ({ path: p }: any) => { authSets.push(p.id); } } } as any;
    globalState.sessions.set(s.sessionId, s);
    globalState.bootSessionId = s.sessionId;
    const req = { params: { id }, body: { apiKey: `${id}-key` }, authUser: { slug: 'local' } } as any;
    await (route === 'save' ? saveProviderKeyRoute(req, reply) : deleteProviderKeyRoute(req, reply));
    const invalidated = !globalState.sessions.has(s.sessionId);
    globalState.sessions.delete(s.sessionId);
    globalState.bootSessionId = null;
    return { authSet: authSets.includes(id), invalidated };
  };
  let r = await keyRoute('save', 'deepgram');
  check('deepgram key save: no auth.set, boot server kept', !r.authSet && !r.invalidated);
  r = await keyRoute('delete', 'deepgram');
  check('deepgram key delete: boot server kept', !r.invalidated);
  r = await keyRoute('save', 'tavily');
  check('tavily key save: no auth.set, boot respawns for the plugin env', !r.authSet && r.invalidated);
  r = await keyRoute('save', 'openai');
  check('chat key save: auth.set and boot respawn', r.authSet && r.invalidated);
  r = await keyRoute('delete', 'openai');
  check('chat key delete: boot respawn', r.invalidated);

  fs.rmSync(process.env.CRUX_DATA_DIR!, { recursive: true, force: true });
  if (failed) { console.error(`${failed} api-key check(s) failed`); process.exit(1); }
  console.log('all api-key checks passed');
  process.exit(0);
};

main().catch((err) => { console.error(err); process.exit(1); });
