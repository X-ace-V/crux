// services/analytics/eventSummarizer.ts
//
// Converts raw events (with their JSON payloads) into plain-English summaries
// that non-technical users can understand at a glance. Used by the admin
// activity routes so the dashboard never has to render raw JSON.
//
// Single source of truth for event labels — if a new event type is added,
// add it here and the dashboard automatically picks it up.

interface RawEvent {
  type: string;
  level?: string;
  payload?: Record<string, unknown> | null;
}

export interface Summary {
  /** Human-readable one-liner shown in activity feeds */
  title: string;
  /** Optional secondary detail (model name, cost, etc.) */
  detail?: string;
  /** Lucide icon name for the frontend */
  icon: string;
  /** Visual category — drives color */
  category: 'auth' | 'chat' | 'mcp' | 'system' | 'error' | 'unknown';
  /** Surface the event came from. 'extension' = browser extension chat,
   *  'main' = the desktop app, undefined = system events with no surface. */
  source?: 'main' | 'extension';
}

const fmtCost = (n: number): string => {
  if (n < 0.01) return '$' + n.toFixed(4);
  if (n < 1)    return '$' + n.toFixed(3);
  return '$' + n.toFixed(2);
};

const fmtTokens = (n: number): string => {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
};

const friendlyModel = (m: string | undefined): string => {
  if (!m) return 'AI';
  // Short, friendly names instead of full provider/model strings
  if (m.includes('gemini')) return m.replace('gemini-', 'Gemini ').replace('-preview', '');
  if (m.includes('claude')) return m.replace('claude-', 'Claude ');
  if (m.includes('gpt'))    return m.replace('gpt-', 'GPT-').toUpperCase().replace('GPT-', 'GPT-');
  if (m.includes('deepseek')) return 'DeepSeek';
  if (m.includes('grok')) return 'Grok';
  return m;
};

export const summarizeEvent = (event: RawEvent): Summary => {
  const p = event.payload || {};
  // chat events tag themselves with payload.source. For everything else
  // we leave source undefined so the UI doesn't render a meaningless badge.
  const source: 'main' | 'extension' | undefined =
    p.source === 'extension' ? 'extension' :
    p.source === 'main'      ? 'main' :
    undefined;

  // Wrap the whole switch so any future event type automatically picks up
  // the source field if its payload has one — no per-case bookkeeping.
  const compute = (): Summary => {
    switch (event.type) {
    // ── Auth ──
    case 'user.signed_up': {
      const method = (p.method as string) || 'email';
      return {
        title: 'New user signed up',
        detail: `via ${method}`,
        icon: 'UserPlus',
        category: 'auth',
      };
    }

    case 'user.signed_in': {
      const method = (p.method as string) || 'email';
      return {
        title: 'User signed in',
        detail: `via ${method}`,
        icon: 'LogIn',
        category: 'auth',
      };
    }

    case 'user.sign_in_failed': {
      return {
        title: 'Sign-in failed',
        detail: (p.reason as string) || 'invalid credentials',
        icon: 'ShieldAlert',
        category: 'error',
      };
    }

    case 'user.signed_out': {
      return { title: 'User signed out', icon: 'LogOut', category: 'auth' };
    }

    // ── Chat ──
    case 'chat.sent': {
      const model = friendlyModel(p.model as string);
      const agent = p.agent as string | undefined;
      const detail = agent ? `${model} · ${agent} agent` : model;
      return {
        title: 'Message sent to AI',
        detail,
        icon: 'Send',
        category: 'chat',
      };
    }

    case 'chat.completed': {
      const model = friendlyModel(p.model as string);
      const tokensIn = (p.tokens_in as number) || 0;
      const tokensOut = (p.tokens_out as number) || 0;
      const cost = (p.cost_usd as number) || 0;
      const parts = [
        model,
        `${fmtTokens(tokensIn)} in / ${fmtTokens(tokensOut)} out`,
        fmtCost(cost),
      ];
      return {
        title: 'AI replied',
        detail: parts.join(' · '),
        icon: 'Sparkles',
        category: 'chat',
      };
    }

    // ── MCP ──
    case 'mcp.connected': {
      const name = (p.mcp_name as string) || (p.mcp_id as string) || 'MCP';
      return {
        title: `Connected to ${name}`,
        icon: 'Plug',
        category: 'mcp',
      };
    }

    case 'mcp.disconnected': {
      const name = (p.mcp_name as string) || (p.mcp_id as string) || 'MCP';
      return {
        title: `Disconnected from ${name}`,
        icon: 'Unplug',
        category: 'mcp',
      };
    }

    case 'mcp.connect_failed': {
      const name = (p.mcp_id as string) || 'MCP';
      return {
        title: `Failed to connect to ${name}`,
        detail: (p.error as string) || undefined,
        icon: 'PlugZap',
        category: 'error',
      };
    }

    // ── Server ──
    case 'server.started': {
      const mode = (p.mode as string) || 'unknown';
      const version = (p.version as string) || '';
      return {
        title: 'Server started',
        detail: version ? `v${version} · ${mode}` : mode,
        icon: 'Power',
        category: 'system',
      };
    }

    case 'server.stopped': {
      return {
        title: 'Server stopped',
        detail: (p.signal as string) || undefined,
        icon: 'PowerOff',
        category: 'system',
      };
    }

    // ── Errors (generic) ──
      default: {
        if (event.level === 'error') {
          return {
            title: event.type.replace(/[._]/g, ' '),
            icon: 'AlertCircle',
            category: 'error',
          };
        }
        return {
          title: event.type.replace(/[._]/g, ' '),
          icon: 'Activity',
          category: 'unknown',
        };
      }
    }
  };

  const result = compute();
  return source ? { ...result, source } : result;
};
