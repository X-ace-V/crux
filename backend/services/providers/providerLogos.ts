// services/providers/providerLogos.ts
// models.dev hosts an SVG brand logo per provider at /logos/<id>.svg. For ids it
// doesn't have it still returns a generic placeholder (not a 404), so we can't
// detect availability at runtime cheaply. This allowlist is the set of ids that
// resolve to a REAL logo (probed once against the placeholder signature). Ids not
// listed fall back to the generated identicon. Regenerate when the catalog grows:
//   for each id in ~/.cache/opencode/models.json, fetch models.dev/logos/<id>.svg
//   and keep it if the body is an <svg> that does NOT contain the placeholder path
//   "M9.8132 15.9038".

const PROVIDERS_WITH_LOGO = new Set<string>([
  '302ai', 'abacus', 'abliteration-ai', 'aihubmix', 'alibaba', 'alibaba-cn',
  'alibaba-coding-plan', 'alibaba-coding-plan-cn', 'alibaba-token-plan', 'amazon-bedrock',
  'ambient', 'anthropic', 'anyapi', 'atomic-chat', 'auriko', 'azure',
  'azure-cognitive-services', 'bailing', 'baseten', 'berget', 'cerebras', 'claudinio',
  'cloudferro-sherlock', 'cloudflare-ai-gateway', 'cloudflare-workers-ai', 'cohere',
  'deepinfra', 'deepseek', 'digitalocean', 'dinference', 'drun', 'evroc', 'fastrouter',
  'fireworks-ai', 'freemodel', 'friendli', 'frogbot', 'github-copilot', 'github-models',
  'gitlab', 'google', 'google-vertex', 'google-vertex-anthropic', 'groq', 'helicone',
  'hpc-ai', 'huggingface', 'iflowcn', 'inception', 'inceptron', 'inference', 'io-net',
  'jiekou', 'kilo', 'kimi-for-coding', 'kuae-cloud-coding-plan', 'lilac', 'llama',
  'llmgateway', 'llmtr', 'lucidquery', 'meganova', 'merge-gateway', 'minimax', 'minimax-cn',
  'minimax-cn-coding-plan', 'minimax-coding-plan', 'mistral', 'mixlayer', 'moark',
  'modelscope', 'moonshotai', 'moonshotai-cn', 'nano-gpt', 'nearai', 'nebius', 'neon',
  'neuralwatt', 'nova', 'novita-ai', 'nvidia', 'ollama-cloud', 'openai', 'opencode',
  'opencode-go', 'openrouter', 'orcarouter', 'ovhcloud', 'perplexity', 'perplexity-agent',
  'poe', 'poolside', 'privatemode-ai', 'qihang-ai', 'qiniu-ai', 'regolo-ai', 'routing-run',
  'scaleway', 'siliconflow', 'siliconflow-cn', 'snowflake-cortex', 'stackit', 'submodel',
  'tencent-coding-plan', 'tencent-tokenhub', 'the-grid-ai', 'tinfoil', 'togetherai',
  'umans-ai', 'umans-ai-coding-plan', 'v0', 'venice', 'vercel', 'vivgrid', 'vultr',
  'wafer.ai', 'xai', 'xiaomi', 'xiaomi-token-plan-ams', 'xiaomi-token-plan-cn',
  'xiaomi-token-plan-sgp', 'xpersona', 'zai', 'zai-coding-plan', 'zeldoc', 'zenmux',
  'zhipuai', 'zhipuai-coding-plan',
]);

/** models.dev brand logo URL for a provider, or null if it has no real logo
 *  (the caller then falls back to the generated identicon). */
export const providerLogoUrl = (id: string): string | null =>
  PROVIDERS_WITH_LOGO.has(id) ? `https://models.dev/logos/${id}.svg` : null;
