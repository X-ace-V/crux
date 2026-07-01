// routes/plugins/customPlugins.ts
// Custom plugin CRUD routes (add, list, update, delete user-defined opencode plugins).
// Plugins load at opencode startup, so changes here only affect sessions started afterwards.

import type { FastifyRequest, FastifyReply } from 'fastify';
import {
  isCustomPlugin,
  addCustomPlugin,
  getCustomPlugins,
  updateCustomPlugin,
  removeCustomPlugin,
  PluginInputError,
} from '../../services/plugins/customPlugins.js';
import { annotatePluginStatuses } from '../../services/plugins/pluginLoadStatus.js';
import { createLogger } from '../../utils/logger.js';
import type { CustomPluginSourceType } from '../../types/plugins.js';

const log = createLogger('PLUGINS');

const SOURCE_TYPES: CustomPluginSourceType[] = ['npm', 'path', 'code'];

interface AddPluginBody {
  name?: string;
  sourceType?: CustomPluginSourceType;
  source?: string;
  code?: string;
}

interface UpdatePluginBody {
  name?: string;
  sourceType?: CustomPluginSourceType;
  source?: string;
  code?: string;
  enabled?: boolean;
}

interface PluginParams {
  id: string;
}

// Validate the source for a given type. Returns an error string, or null when valid.
const validateSource = (sourceType: CustomPluginSourceType, source?: string, code?: string): string | null => {
  if (sourceType === 'code') {
    if (!code || !code.trim()) return 'code is required for a pasted-code plugin';
    return null;
  }
  if (!source || !source.trim()) {
    return sourceType === 'npm' ? 'source (package name) is required' : 'source (file path) is required';
  }
  return null;
};

export const addCustomPluginRoute = async (
  req: FastifyRequest<{ Body: AddPluginBody }>,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  const { name, sourceType, source, code } = req.body || {};
  if (!name || !name.trim()) {
    return reply.code(400).send({ error: 'name is required' });
  }
  if (!sourceType || !SOURCE_TYPES.includes(sourceType)) {
    return reply.code(400).send({ error: 'sourceType must be one of: npm, path, code' });
  }
  const sourceError = validateSource(sourceType, source, code);
  if (sourceError) {
    return reply.code(400).send({ error: sourceError });
  }

  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (isCustomPlugin(username, id)) {
    return reply.code(409).send({ error: `A plugin with id "${id}" already exists` });
  }

  try {
    const config = await addCustomPlugin(username, { name, sourceType, source, code });
    return { success: true, plugin: config };
  } catch (err) {
    const message = (err as Error)?.message || 'Failed to add custom plugin';
    // A bad path or invalid plugin code is an expected, user-fixable mistake:
    // log a concise warning and 400. Only unexpected failures get a stack trace.
    if (err instanceof PluginInputError) {
      log.warn(`Add custom plugin rejected: ${message}`);
    } else {
      log.error('Add custom plugin error:', err);
    }
    return reply.code(400).send({ error: message });
  }
};

export const getCustomPluginsRoute = async (
  req: FastifyRequest,
  reply: FastifyReply,
) => {
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });
  // Overlay opencode's real load result (from its log) so npm and runtime load
  // failures surface too, not just the add-time build check.
  return { plugins: annotatePluginStatuses(getCustomPlugins(username)) };
};

export const updateCustomPluginRoute = async (
  req: FastifyRequest<{ Params: PluginParams; Body: UpdatePluginBody }>,
  reply: FastifyReply,
) => {
  const { id } = req.params;
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  if (!isCustomPlugin(username, id)) {
    return reply.code(404).send({ error: `Custom plugin not found: ${id}` });
  }

  const { name, sourceType, source, code, enabled } = req.body || {};
  if (sourceType !== undefined && !SOURCE_TYPES.includes(sourceType)) {
    return reply.code(400).send({ error: 'sourceType must be one of: npm, path, code' });
  }
  // When the source type is being set explicitly, the matching source/code must be present.
  if (sourceType !== undefined) {
    const sourceError = validateSource(sourceType, source, code);
    if (sourceError) {
      return reply.code(400).send({ error: sourceError });
    }
  }

  try {
    const updated = await updateCustomPlugin(username, id, { name, sourceType, source, code, enabled });
    if (!updated) {
      return reply.code(404).send({ error: `Custom plugin not found: ${id}` });
    }
    return { success: true, plugin: updated };
  } catch (err) {
    const message = (err as Error)?.message || 'Failed to update custom plugin';
    if (err instanceof PluginInputError) {
      log.warn(`Update custom plugin rejected: ${message}`);
    } else {
      log.error('Update custom plugin error:', err);
    }
    return reply.code(400).send({ error: message });
  }
};

export const deleteCustomPluginRoute = async (
  req: FastifyRequest<{ Params: PluginParams }>,
  reply: FastifyReply,
) => {
  const { id } = req.params;
  const username = (req as any).authUser?.slug;
  if (!username) return reply.code(401).send({ error: 'Authentication required' });

  if (!isCustomPlugin(username, id)) {
    return reply.code(400).send({ error: `Cannot delete: "${id}" is not a custom plugin` });
  }

  removeCustomPlugin(username, id);
  log.info(`Deleted custom plugin: ${id}`);
  return { success: true };
};
