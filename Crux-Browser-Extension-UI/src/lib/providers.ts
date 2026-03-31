// Maps engine/CLI ID → provider metadata for icon resolution

interface ProviderMeta {
  name: string;
  providerId: string;
  darkIcon: string;
  lightIcon: string;
}

const PROVIDERS: Record<string, ProviderMeta> = {
  claude: {
    name: 'Anthropic',
    providerId: 'anthropic',
    darkIcon: '/assets/claude.svg',
    lightIcon: '/assets/claude.svg',
  },
  codex: {
    name: 'OpenAI',
    providerId: 'openai',
    darkIcon: '/assets/openai-white.svg',
    lightIcon: '/assets/openai-black.svg',
  },
  gemini: {
    name: 'Google',
    providerId: 'google',
    darkIcon: '/assets/gemini.svg',
    lightIcon: '/assets/gemini.svg',
  },
  grok: {
    name: 'Grok',
    providerId: 'grok',
    darkIcon: '/assets/grok-white.svg',
    lightIcon: '/assets/grok-black.svg',
  },
  groq: {
    name: 'Groq',
    providerId: 'groq',
    darkIcon: '/assets/groq-white.svg',
    lightIcon: '/assets/groq-black.svg',
  },
  openrouter: {
    name: 'OpenRouter',
    providerId: 'openrouter',
    darkIcon: '/assets/openrouter-white.svg',
    lightIcon: '/assets/openrouter-black.svg',
  },
};

export function getProviderMeta(engineId: string): ProviderMeta | null {
  return PROVIDERS[engineId] || null;
}

export function getProviderIcon(engineId: string, isDark: boolean): string {
  const meta = PROVIDERS[engineId];
  if (!meta) return isDark ? '/assets/model-white.svg' : '/assets/model-black.svg';
  return isDark ? meta.darkIcon : meta.lightIcon;
}

export function getGenericModelIcon(isDark: boolean): string {
  return isDark ? '/assets/model-white.svg' : '/assets/model-black.svg';
}
