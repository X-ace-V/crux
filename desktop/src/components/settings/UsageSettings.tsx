import { useState } from "react";
import UsageTotal from "./usage/UsageTotal";

type UsageTab = "total" | "per-model";

const UsageSettings = () => {
  const [activeTab, setActiveTab] = useState<UsageTab>("total");

  return (
    <div>
      {/* Sub-tabs — same pattern as Skills */}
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
          onClick={() => setActiveTab("per-model")}
          className={`
            text-sm font-semibold font-family-satoshi pb-1 cursor-pointer transition-colors
            ${
              activeTab === "per-model"
                ? "text-light-text-primary dark:text-white border-b-2 border-light-text-primary dark:border-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white"
            }
          `}
        >
          Per Model
        </button>
      </div>

      <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-6">
        Track your token usage and costs across all models.
      </p>

      {/* Tab Content */}
      {activeTab === "total" && <UsageTotal />}
      {activeTab === "per-model" && (
        <div className="flex items-center justify-center py-20">
          <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            Per model usage coming soon
          </p>
        </div>
      )}
    </div>
  );
};

export default UsageSettings;
