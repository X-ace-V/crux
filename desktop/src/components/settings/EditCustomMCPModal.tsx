/** Modal for editing an existing custom MCP connector's name, URL, or JSON config. */

import { useState, useEffect, useCallback, memo} from "react";
import { updateCustomMCPApi } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import { urlLooksLocal } from "../../utils/mcpScope";
import McpScopeSelector, { type McpScope } from "./McpScopeSelector";
import type { MCPFullInfo } from "../../types/workspace";

interface EditCustomMCPModalProps {
  isOpen: boolean;
  mcp: MCPFullInfo | null;
  onClose: () => void;
  onUpdated: () => void;
}

interface ParsedMCPConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

const PLACEHOLDER_JSON = `{
  "command": "npx",
  "args": ["-y", "mcp-server"],
  "env": {
    "API_KEY": "value"
  }
}`;

/** Parse a JSON config with command/args/env fields. */
const parseConfigJson = (jsonStr: string): ParsedMCPConfig => {
  const parsed = JSON.parse(jsonStr);

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("JSON must be an object");
  }

  const result: ParsedMCPConfig = {};

  if (parsed.command) {
    if (typeof parsed.command !== "string") throw new Error('"command" must be a string');
    result.command = parsed.command;
  }
  if (parsed.args !== undefined) {
    if (!Array.isArray(parsed.args)) throw new Error('"args" must be an array');
    result.args = parsed.args;
  }
  if (parsed.env !== undefined) {
    if (typeof parsed.env !== "object" || parsed.env === null || Array.isArray(parsed.env)) {
      throw new Error('"env" must be an object');
    }
    result.env = parsed.env;
  }

  if (!result.command && !result.args) {
    throw new Error('JSON must contain at least "command" or "args"');
  }

  return result;
};

const EditCustomMCPModal = ({ isOpen, mcp, onClose, onUpdated }: EditCustomMCPModalProps) => {
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [name, setName] = useState("");

  const [url, setUrl] = useState("");
  const [scope, setScope] = useState<McpScope>("public");
  const [envVars, setEnvVars] = useState<{ key: string; value: string }[]>([]);

  const [configJson, setConfigJson] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && mcp) {
      setMode("simple");
      setName(mcp.name);
      setUrl("");
      // Seed from the resolved value the backend already computed for this MCP.
      setScope(mcp.localOnly ? "local" : "public");
      setEnvVars([]);
      setConfigJson("");
      setJsonError(null);
      setError(null);
    }
  }, [isOpen, mcp]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);
  const handleJsonChange = (value: string) => {
    setConfigJson(value);
    setJsonError(null);

    if (!value.trim()) return;

    try {
      parseConfigJson(value);
    } catch (err: unknown) {
      setJsonError(extractErrorMessage(err, "Invalid JSON"));
    }
  };

  const classifiedError = (err: unknown, fallback: string): string =>
    classifyError(extractErrorMessage(err, fallback)).message;

  const handleSave = useCallback(async () => {
    if (!mcp) return;

    if (mode === "simple") {
      // Build env object from non-empty key/value pairs
      const env: Record<string, string> = {};
      for (const { key, value } of envVars) {
        if (key.trim()) env[key.trim()] = value;
      }

      try {
        setError(null);
        setIsUpdating(true);
        await updateCustomMCPApi(mcp.id, {
          name: name.trim() || undefined,
          url: url.trim() || undefined,
          // Effective intent; backend re-checks and forces local for loopback URLs.
          localOnly: scope === "local" || (url.trim() ? urlLooksLocal(url) : false),
          ...(Object.keys(env).length > 0 ? { env } : {}),
        });
        onUpdated();
        onClose();
      } catch (err: unknown) {
        setError(classifiedError(err, "Failed to update connector"));
      } finally {
        setIsUpdating(false);
      }
    } else {
      if (configJson.trim()) {
        let parsed: ParsedMCPConfig;
        try {
          parsed = parseConfigJson(configJson);
        } catch (err: unknown) {
          setJsonError(extractErrorMessage(err, "Invalid JSON"));
          return;
        }

        try {
          setError(null);
          setIsUpdating(true);
          await updateCustomMCPApi(mcp.id, {
            name: name.trim() || undefined,
            command: parsed.command,
            args: parsed.args,
            env: parsed.env,
          });
          onUpdated();
          onClose();
        } catch (err: unknown) {
          setError(classifiedError(err, "Failed to update connector"));
        } finally {
          setIsUpdating(false);
        }
      } else {
        // No JSON provided, just update name
        try {
          setError(null);
          setIsUpdating(true);
          await updateCustomMCPApi(mcp.id, {
            name: name.trim() || undefined,
          });
          onUpdated();
          onClose();
        } catch (err: unknown) {
          setError(classifiedError(err, "Failed to update connector"));
        } finally {
          setIsUpdating(false);
        }
      }
    }
  }, [mcp, mode, name, url, scope, envVars, configJson, jsonError, onUpdated, onClose]);

  if (!isOpen || !mcp) return null;

  const canSave =
    mode === "simple"
      ? true // name is pre-filled, url is optional
      : !jsonError; // JSON errors block save, but empty JSON is ok (name-only update)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/60" />

      <div
        className="glass-surface relative w-full max-w-lg mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
            Edit connector
          </h2>
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-1">
            Update settings for {mcp.name}.
          </p>
        </div>

        <div className="flex mb-5 rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke overflow-hidden">
          <button
            onClick={() => setMode("simple")}
            className={`flex-1 py-2 text-sm font-medium font-family-satoshi cursor-pointer transition-colors ${
              mode === "simple"
                ? "bg-light-sidebar-stroke/30 dark:bg-dark-sidebar-stroke/30 text-light-text-primary dark:text-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-light-sidebar-stroke/10 dark:hover:bg-dark-sidebar-stroke/10"
            }`}
          >
            Simple
          </button>
          <button
            onClick={() => setMode("advanced")}
            className={`flex-1 py-2 text-sm font-medium font-family-satoshi cursor-pointer transition-colors ${
              mode === "advanced"
                ? "bg-light-sidebar-stroke/30 dark:bg-dark-sidebar-stroke/30 text-light-text-primary dark:text-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-light-sidebar-stroke/10 dark:hover:bg-dark-sidebar-stroke/10"
            }`}
          >
            Advanced
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
              Server Name
            </label>
            <input
              type="text"
              placeholder="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
            />
          </div>

          {mode === "simple" ? (
            <>
              <div>
                <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                  Server URL
                </label>
                <input
                  type="text"
                  placeholder="https://mcp-server.example.com/sse (leave empty to keep current)"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
                />
              </div>

              <McpScopeSelector
                scope={scope}
                onChange={setScope}
                forcedLocal={url.trim() ? urlLooksLocal(url) : false}
              />

              <div>
                <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                  Environment Variables
                  <span className="ml-1 font-normal">(optional)</span>
                </label>
                <div className="space-y-2">
                  {envVars.map((envVar, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="KEY"
                        value={envVar.key}
                        onChange={(e) => {
                          const updated = [...envVars];
                          updated[idx] = { ...updated[idx], key: e.target.value };
                          setEnvVars(updated);
                        }}
                        className="flex-1 px-3 py-2 rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-mono placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
                      />
                      <input
                        type="text"
                        placeholder="value"
                        value={envVar.value}
                        onChange={(e) => {
                          const updated = [...envVars];
                          updated[idx] = { ...updated[idx], value: e.target.value };
                          setEnvVars(updated);
                        }}
                        className="flex-1 px-3 py-2 rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-mono placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
                      />
                      <button
                        onClick={() => setEnvVars(envVars.filter((_, i) => i !== idx))}
                        className="p-1.5 rounded-lg text-light-text-secondary dark:text-dark-text-secondary hover:text-red-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer transition-colors"
                        title="Remove"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() => setEnvVars([...envVars, { key: "", value: "" }])}
                    className="flex items-center gap-1.5 text-xs text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white font-family-satoshi cursor-pointer transition-colors"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    Add variable
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div>
              <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                Server Configuration (JSON), leave empty to keep current
              </label>
              <textarea
                placeholder={PLACEHOLDER_JSON}
                value={configJson}
                onChange={(e) => handleJsonChange(e.target.value)}
                rows={8}
                spellCheck={false}
                className={`w-full px-4 py-3 rounded-xl border ${
                  jsonError
                    ? "border-red-400 dark:border-red-500"
                    : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke"
                } bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-mono placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 ${
                  jsonError
                    ? "focus:ring-red-400 dark:focus:ring-red-500"
                    : "focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
                } resize-none`}
              />
              {jsonError && (
                <p className="mt-1 text-xs text-red-500 dark:text-red-400 font-family-satoshi">
                  {jsonError}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isUpdating || !canSave}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isUpdating ? <span className="shimmer-invert">Saving</span> : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(EditCustomMCPModal);
