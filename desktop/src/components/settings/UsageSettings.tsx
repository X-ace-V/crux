/** Usage settings tab with sub-navigation between total, per-provider, and live-assist views. */

import { memo } from "react";
import UsageTotal from "./usage/UsageTotal";
import UsagePerModel from "./usage/UsagePerModel";
import UsageLiveAssist from "./usage/UsageLiveAssist";
import { usePersistedTab } from "../../lib/settingsCache";

type UsageTab = "total" | "per-provider" | "live-assist";

const TAB_LABELS: Record<UsageTab, string> = {
  "total": "Total",
  "per-provider": "Per Provider",
  "live-assist": "Live Assist",
};

const TABS: UsageTab[] = ["total", "per-provider", "live-assist"];

const UsageSettings = () => {
  const [activeTab, setActiveTab] = usePersistedTab<UsageTab>("settings:usage:tab", "total");

  return (
    <div>
      <div className="flex gap-6 mb-3">
        {TABS.map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`
              text-sm font-semibold font-family-satoshi pb-1 cursor-pointer transition-colors
              ${
                activeTab === tab
                  ? "text-light-text-primary dark:text-white border-b-2 border-light-text-primary dark:border-white"
                  : "text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white"
              }
            `}
          >
            {TAB_LABELS[tab]}
          </button>
        ))}
      </div>

      <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-6">
        Track your token usage and costs across all models.
      </p>

      {activeTab === "total" && <UsageTotal />}
      {activeTab === "per-provider" && <UsagePerModel />}
      {activeTab === "live-assist" && <UsageLiveAssist />}
    </div>
  );
};

export default memo(UsageSettings);
