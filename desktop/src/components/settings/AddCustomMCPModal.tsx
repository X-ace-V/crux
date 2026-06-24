/**
 * Modal for adding a custom MCP connector — supports both a simple URL mode
 * and an advanced JSON config mode for command-based servers.
 */

import { useState, useEffect, useCallback, memo} from "react";
import { addCustomMCPApi } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import { urlLooksLocal } from "../../utils/mcpScope";
import McpScopeSelector, { type McpScope } from "./McpScopeSelector";

interface AddCustomMCPModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdded: () => void;
}

interface ParsedMCPConfig {
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

const PLACEHOLDER_JSON = `{
  "mcpServers": {
    "server-name": {
      "command": "npx",
      "args": ["-y", "mcp-server"],
      "env": {
        "API_KEY": "value"
      }
    }
  }
}`;

/** Parse mcpServers JSON config — only the first server entry is used. */
const parseMCPJson = (jsonStr: string): ParsedMCPConfig => {
  const parsed = JSON.parse(jsonStr);

  if (!parsed.mcpServers || typeof parsed.mcpServers !== "object") {
    throw new Error('JSON must contain a "mcpServers" object');
  }

  const serverEntries = Object.entries(parsed.mcpServers);
  if (serverEntries.length === 0) {
    throw new Error('"mcpServers" must contain at least one server');
  }

  const [serverName, serverConfig] = serverEntries[0] as [string, any];

  if (!serverName.trim()) {
    throw new Error("Server name cannot be empty");
  }

  const result: ParsedMCPConfig = { name: serverName };

  if (serverConfig.command) {
    result.command = serverConfig.command;
  }
  if (Array.isArray(serverConfig.args)) {
    result.args = serverConfig.args;
  }
  if (serverConfig.env && typeof serverConfig.env === "object") {
    result.env = serverConfig.env;
  }

  return result;
};

const AddCustomMCPModal = ({ isOpen, onClose, onAdded }: AddCustomMCPModalProps) => {
  const [mode, setMode] = useState<"simple" | "advanced">("simple");

  const [simpleName, setSimpleName] = useState("");
  const [simpleUrl, setSimpleUrl] = useState("");
  const [scope, setScope] = useState<McpScope>("public");
  const [envVars, setEnvVars] = useState<{ key: string; value: string }[]>([]);

  const [mcpJson, setMcpJson] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode("simple");
      setSimpleName("");
      setSimpleUrl("");
      setScope("public");
      setEnvVars([]);
      setMcpJson("");
      setError(null);
      setJsonError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);
  const handleJsonChange = (value: string) => {
    setMcpJson(value);
    setJsonError(null);

    if (!value.trim()) return;

    try {
      parseMCPJson(value);
    } catch (err: unknown) {
      setJsonError(extractErrorMessage(err, "Invalid JSON"));
    }
  };

  const classifiedError = (err: unknown, fallback: string): string =>
    classifyError(extractErrorMessage(err, fallback)).message;

  const handleAdd = useCallback(async () => {
    if (mode === "simple") {
      if (!simpleName.trim() || !simpleUrl.trim()) return;

      // Build env object from non-empty key/value pairs
      const env: Record<string, string> = {};
      for (const { key, value } of envVars) {
        if (key.trim()) env[key.trim()] = value;
      }

      try {
        setError(null);
        setIsAdding(true);
        await addCustomMCPApi({
          name: simpleName.trim(),
          url: simpleUrl.trim(),
          // Effective intent; backend re-checks and forces local for loopback URLs.
          localOnly: scope === "local" || urlLooksLocal(simpleUrl),
          ...(Object.keys(env).length > 0 ? { env } : {}),
        });
        onAdded();
        onClose();
      } catch (err: unknown) {
        setError(classifiedError(err, "Failed to add custom connector"));
      } finally {
        setIsAdding(false);
      }
    } else {
      if (!mcpJson.trim() || jsonError) return;

      let parsed: ParsedMCPConfig;
      try {
        parsed = parseMCPJson(mcpJson);
      } catch (err: unknown) {
        setJsonError(extractErrorMessage(err, "Invalid JSON"));
        return;
      }

      try {
        setError(null);
        setIsAdding(true);
        await addCustomMCPApi({
          name: parsed.name,
          command: parsed.command,
          args: parsed.args,
          env: parsed.env,
        });
        onAdded();
        onClose();
      } catch (err: unknown) {
        setError(classifiedError(err, "Failed to add custom connector"));
      } finally {
        setIsAdding(false);
      }
    }
  }, [mode, simpleName, simpleUrl, scope, envVars, mcpJson, jsonError, onAdded, onClose]);

  if (!isOpen) return null;

  const canAdd =
    mode === "simple"
      ? simpleName.trim() && simpleUrl.trim()
      : mcpJson.trim() && !jsonError;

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
          <div className="flex items-center gap-2 mb-1">
            <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
              Add custom connector
            </h2>
          </div>
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            Connect Crux to your data and tools.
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
          {mode === "simple" ? (
            <>
              <div>
                <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                  Server Name
                </label>
                <input
                  type="text"
                  placeholder="My MCP Server"
                  value={simpleName}
                  onChange={(e) => setSimpleName(e.target.value)}
                  autoFocus
                  className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                  Server URL
                </label>
                <input
                  type="text"
                  placeholder="https://mcp-server.example.com/sse"
                  value={simpleUrl}
                  onChange={(e) => setSimpleUrl(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-light-text-primary dark:text-white font-family-satoshi placeholder:text-light-text-secondary/50 dark:placeholder:text-dark-text-secondary/50 focus:outline-none focus:ring-1 focus:ring-light-sidebar-stroke dark:focus:ring-dark-sidebar-stroke"
                />
              </div>

              <McpScopeSelector
                scope={scope}
                onChange={setScope}
                forcedLocal={urlLooksLocal(simpleUrl)}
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
            <>
              <div>
                <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
                  MCP Server Configuration (JSON)
                </label>
                <textarea
                  placeholder={PLACEHOLDER_JSON}
                  value={mcpJson}
                  onChange={(e) => handleJsonChange(e.target.value)}
                  autoFocus
                  rows={10}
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
                <p className="mt-2 text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
                  Command-based servers run on this device, so they're local only
                  and won't be available in cloud chats.
                </p>
              </div>
            </>
          )}

          <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
            Only use connectors from developers you trust. Crux does not control
            which tools developers make available and cannot verify that they
            will work as intended or that they won't change.
          </p>
        </div>

        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleAdd}
            disabled={isAdding || !canAdd}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-black dark:bg-white text-white dark:text-black hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isAdding ? <span className="shimmer-invert">Adding</span> : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(AddCustomMCPModal);
