/**
 * Provider logo + name resolver for the Usage page.
 *
 * Usage records store only a bare provider id, so both the per-model list and
 * the provider pie need a way to turn that id into a brand logo. This mirrors
 * how the model menu resolves icons (see lib/modelMenuProviders.ts):
 *   - featured cloud providers → bundled theme-aware glyphs (MODEL_PROVIDERS)
 *   - opencode / Copilot → bundled glyphs
 *   - local endpoints (Ollama etc.) → the Ollama glyph
 *   - every other connected provider → its models.dev brand logo, read from the
 *     live provider list (ProviderStatus.logo)
 * No identicon fallback: long-tail providers always carry a models.dev logo, so
 * every provider a model was used from resolves to a real logo.
 */

import { MODEL_PROVIDERS } from '../../chat/ModelSelectMenu';
import type { ProviderStatus } from '../../../types/workspace';
import GithubCopilotWhite from '../../../assets/github-copilot-white.svg';
import GithubCopilotBlack from '../../../assets/github-copilot-black.svg';
import OllamaWhite from '../../../assets/ollama-white.svg';
import OllamaBlack from '../../../assets/ollama-black.svg';
import OpencodeWhite from '../../../assets/opencode-white.svg';
import OpencodeBlack from '../../../assets/opencode-black.svg';

// Providers whose brand mark ships with the app but that aren't in the featured
// MODEL_PROVIDERS catalog. `opencode-free` is the synthetic Free menu id.
// NOTE: the opencode SVGs are named opposite to their content — the app maps
// dark→opencode-black, light→opencode-white (see lib/modelMenuProviders.ts).
const BUNDLED_GLYPHS: Record<string, [dark: string, light: string]> = {
  opencode: [OpencodeBlack, OpencodeWhite],
  'opencode-go': [OpencodeBlack, OpencodeWhite],
  'opencode-free': [OpencodeBlack, OpencodeWhite],
  'github-copilot': [GithubCopilotWhite, GithubCopilotBlack],
};

export interface ProviderMeta {
  /** Logo src — a bundled asset path or a remote models.dev URL. */
  icon: string | null;
  /** Friendly provider name (falls back to the raw id). */
  name: string;
}

export const resolveProviderMeta = (
  providerId: string,
  providers: ProviderStatus[] | undefined,
  isDark: boolean,
): ProviderMeta => {
  const live = providers?.find((p) => p.id === providerId);

  const featured = MODEL_PROVIDERS.find((p) => p.id === providerId);
  if (featured) {
    return { icon: isDark ? featured.darkIcon : featured.lightIcon, name: featured.name };
  }

  const bundled = BUNDLED_GLYPHS[providerId];
  if (bundled) {
    return { icon: isDark ? bundled[0] : bundled[1], name: live?.name || providerId };
  }

  // Local endpoints (Ollama etc.) have no brand logo — use the Ollama glyph.
  if (live?.isLocal) {
    return { icon: isDark ? OllamaWhite : OllamaBlack, name: live.name || providerId };
  }

  // Long-tail: the provider's models.dev brand logo from the live list.
  return { icon: live?.logo ?? null, name: live?.name || providerId };
};
