/**
 * Segmented "Public (cloud) / Local only" picker for custom MCP connectors.
 *
 * Public  → synced to and runnable on the cloud device (must be a public URL).
 * Local   → stays on this device; available in local chats only.
 *
 * The backend is the source of truth: if the URL is a loopback/private address
 * (or it's a stdio command), it is forced local regardless of this choice. When
 * `forcedLocal` is true we surface that so the user isn't surprised.
 */

import { memo } from "react";

export type McpScope = "public" | "local";

interface McpScopeSelectorProps {
  scope: McpScope;
  onChange: (scope: McpScope) => void;
  // True when the entered URL looks local - we override to local and say so.
  forcedLocal?: boolean;
  disabled?: boolean;
}

const McpScopeSelector = ({ scope, onChange, forcedLocal, disabled }: McpScopeSelectorProps) => {
  const effective: McpScope = forcedLocal ? "local" : scope;

  return (
    <div>
      <label className="block text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary mb-1.5 font-family-satoshi">
        Availability
      </label>
      <div className="flex rounded-lg border border-light-sidebar-stroke dark:border-dark-sidebar-stroke overflow-hidden">
        <button
          type="button"
          disabled={disabled || forcedLocal}
          onClick={() => onChange("public")}
          className={`flex-1 py-2 text-sm font-medium font-family-satoshi transition-colors ${
            effective === "public"
              ? "bg-light-sidebar-stroke/30 dark:bg-dark-sidebar-stroke/30 text-light-text-primary dark:text-white"
              : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-light-sidebar-stroke/10 dark:hover:bg-dark-sidebar-stroke/10"
          } ${disabled || forcedLocal ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
        >
          Public (cloud)
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange("local")}
          className={`flex-1 py-2 text-sm font-medium font-family-satoshi transition-colors ${
            effective === "local"
              ? "bg-light-sidebar-stroke/30 dark:bg-dark-sidebar-stroke/30 text-light-text-primary dark:text-white"
              : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-light-sidebar-stroke/10 dark:hover:bg-dark-sidebar-stroke/10"
          } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
        >
          Local only
        </button>
      </div>
      <p className="mt-1.5 text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
        {forcedLocal
          ? "This looks like a local address, so it'll stay on this device and won't run in cloud chats - even if you pick Public."
          : effective === "public"
            ? "Synced to the cloud so it works in cloud chats too. Use a publicly reachable URL."
            : "Stays on this device. Available in local chats only, not in cloud."}
      </p>
    </div>
  );
};

export default memo(McpScopeSelector);
