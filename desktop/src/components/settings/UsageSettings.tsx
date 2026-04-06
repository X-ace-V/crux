/** Usage settings tab with sub-navigation between total and per-provider token views. */

import { useState, memo} from "react";
import UsageTotal from "./usage/UsageTotal";
import UsagePerModel from "./usage/UsagePerModel";

type UsageTab = "total" | "per-provider";

const UsageSettings = () => {
  const [activeTab, setActiveTab] = useState<UsageTab>("total");

  return (
    <div>
      <div className="flex gap-6 mb-3">
        <button
          onClick={() => setActiveTab("total")}
          className={`
            text-sm font-semibold font-family-satoshi pb-1 cursor-pointer transition-colors
            ${
              activeTab === "total"
                ? "text-light-text-primary dark:text-white border-b-2 border-light-text-primary dark:border-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white"
            }
          `}
        >
          Total
        </button>
        <button
          onClick={() => setActiveTab("per-provider")}
          className={`
            text-sm font-semibold font-family-satoshi pb-1 cursor-pointer transition-colors
            ${
              activeTab === "per-provider"
                ? "text-light-text-primary dark:text-white border-b-2 border-light-text-primary dark:border-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white"
            }
          `}
        >
          Per Provider
        </button>
      </div>

      <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-6">
        Track your token usage and costs across all models.
      </p>

      {activeTab === "total" && <UsageTotal />}
      {activeTab === "per-provider" && <UsagePerModel />}
    </div>
  );
};

export default memo(UsageSettings);
