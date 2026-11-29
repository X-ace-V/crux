/**
 * Custom plugins tab inside the Connectors settings. Lists user-added Crux
 * plugins and lets the user add, edit, or remove them. Plugins load when a
 * session starts, so changes only apply to the user's next session.
 */

import { useState, useEffect, useCallback, memo } from "react";
import { useTheme } from "../../context/ThemeContext";
import { fetchCustomPlugins } from "../../api/workspaceApi";
import { classifyError, extractErrorMessage } from "../../utils/errors";
import type { CustomPluginConfig } from "../../types/workspace";
import AddCustomPluginModal from "./AddCustomPluginModal";
import EditCustomPluginModal from "./EditCustomPluginModal";
import CustomPluginRow from "./CustomPluginRow";

interface PluginsSettingsProps {
  showToast: (message: string, type?: "success" | "error") => void;
}

const NEW_SESSION_HINT = "It will take effect in a new session.";

const PluginsSettings = ({ showToast }: PluginsSettingsProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [plugins, setPlugins] = useState<CustomPluginConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingPlugin, setEditingPlugin] = useState<CustomPluginConfig | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const list = await fetchCustomPlugins();
      setPlugins(list);
    } catch (err: unknown) {
      showToast(classifyError(extractErrorMessage(err, "Failed to load plugins")).message, "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const addButton = (
    <button
      onClick={() => setShowAddModal(true)}
      className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
        <path d="M7 0v14M0 7h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      Add a plugin
    </button>
  );

  return (
    <div>
      <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-5">
        Plugins extend Crux with custom tools and behavior. They load when a session
        starts, so a new or changed plugin applies to your next session.
      </p>

      {loading ? (
        <div className="flex flex-col">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="flex items-center justify-between py-3 animate-pulse">
              <div className="flex items-center gap-4">
                <div className={`w-10 h-10 rounded-lg ${isDark ? "bg-[#2a2a2a]" : "bg-[#e8e8e8]"}`} />
                <div className={`h-4 w-32 rounded ${isDark ? "bg-[#2a2a2a]" : "bg-[#e8e8e8]"}`} />
              </div>
              <div className={`w-24 h-8 rounded-lg ${isDark ? "bg-[#2a2a2a]" : "bg-[#e8e8e8]"}`} />
            </div>
          ))}
        </div>
      ) : plugins.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16">
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-4">
            Add a custom plugin to extend your sessions
          </p>
          {addButton}
        </div>
      ) : (
        <>
          <div className="flex flex-col">
            {plugins.map((plugin) => (
              <CustomPluginRow
                key={plugin.id}
                plugin={plugin}
                onEdit={(p) => setEditingPlugin(p)}
                onRefresh={load}
                onDeleted={(name) => showToast(`Removed ${name}.`)}
                onError={(msg) => showToast(msg, "error")}
              />
            ))}
          </div>
          <div className="mt-4">{addButton}</div>
        </>
      )}

      <AddCustomPluginModal
        isOpen={showAddModal}
        // Reload on close too: a plugin that saved but failed to load stays in the
        // modal, so refresh here to surface its "Not loading" badge in the list.
        onClose={() => { setShowAddModal(false); void load(); }}
        onAdded={async () => {
          await load();
          showToast(`Plugin added. ${NEW_SESSION_HINT}`);
        }}
      />

      <EditCustomPluginModal
        isOpen={!!editingPlugin}
        plugin={editingPlugin}
        onClose={() => { setEditingPlugin(null); void load(); }}
        onUpdated={async () => {
          await load();
          showToast(`Plugin updated. ${NEW_SESSION_HINT}`);
        }}
      />
    </div>
  );
};

export default memo(PluginsSettings);
