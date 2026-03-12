import { useState } from "react";
import GeneralSettings from "../components/settings/GeneralSettings";
import AppearanceSettings from "../components/settings/AppearanceSettings";
import BillingSettings from "../components/settings/BillingSettings";
import UsageSettings from "../components/settings/UsageSettings";
import ModelsSettings from "../components/settings/ModelsSettings";
import ConnectorsSettings from "../components/settings/ConnectorsSettings";
import SkillsSettings from "../components/settings/skills/SkillsSettings";
import useIsMobile from "../hooks/useIsMobile";

type TabKey = "general" | "appearance" | "billing" | "usage" | "models" | "connectors" | "skills";

interface Tab {
  key: TabKey;
  label: string;
  component: React.ComponentType;
}

const tabs: Tab[] = [
  { key: "general", label: "General", component: GeneralSettings },
  { key: "appearance", label: "Appearance", component: AppearanceSettings },
  { key: "billing", label: "Billing", component: BillingSettings },
  { key: "usage", label: "Usage", component: UsageSettings },
  { key: "models", label: "Models", component: ModelsSettings },
  { key: "connectors", label: "Connectors", component: ConnectorsSettings },
  { key: "skills", label: "Skills", component: SkillsSettings },
];

const SettingsPage = () => {
  const [activeTab, setActiveTab] = useState<TabKey>("general");
  const isMobile = useIsMobile();

  const ActiveComponent = tabs.find((tab) => tab.key === activeTab)?.component || GeneralSettings;

  if (isMobile) {
    return (
      <div className="h-full w-full bg-light-bg dark:bg-dark-bg overflow-hidden flex flex-col">
        {/* Title */}
        <div className="shrink-0 px-4 pt-12 pb-4">
          <h1 className="text-2xl font-bold text-light-text-primary dark:text-white font-family-satoshi">
            Settings
          </h1>
        </div>

        {/* Horizontal scrollable tab bar */}
        <div className="shrink-0 px-4 border-b border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20">
          <div className="flex gap-1 overflow-x-auto no-scrollbar pb-2">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`
                  px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors duration-150 font-family-satoshi cursor-pointer shrink-0
                  ${
                    activeTab === tab.key
                      ? "bg-[#b9e0a6] dark:bg-dark-circle-bg text-light-text-primary dark:text-white"
                      : "text-light-text-secondary dark:text-dark-text-secondary"
                  }
                `}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 pb-8">
          <div className="pt-4">
            <ActiveComponent />
          </div>
        </div>
      </div>
    );
  }

  // Desktop layout
  return (
    <div className="h-full w-full bg-light-bg dark:bg-dark-bg overflow-hidden flex flex-col">
      {/* Fixed title */}
      <div className="shrink-0 flex justify-center">
        <div className="w-full max-w-4xl pt-20">
          <h1 className="text-2xl font-bold text-light-text-primary dark:text-white mb-8 font-family-satoshi pl-4">
            Settings
          </h1>
        </div>
      </div>

      {/* Body row — fills remaining height */}
      <div className="flex-1 min-h-0 flex">
        {/* Left spacer — pushes sidebar to match centered max-w-4xl position */}
        <div className="shrink-0" style={{ width: 'calc(50% - 28rem)' }} />

        {/* Sidebar — fixed, never scrolls */}
        <nav className="flex flex-col w-48 shrink-0 gap-1">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`
                text-left px-4 py-2 rounded-md text-sm font-medium transition-colors duration-150 font-family-satoshi cursor-pointer
                ${
                  activeTab === tab.key
                    ? "bg-[#b9e0a6] dark:bg-dark-circle-bg text-light-text-primary dark:text-white"
                    : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-[#ddf6d2] dark:hover:bg-dark-input"
                }
              `}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Gap between sidebar and content */}
        <div className="w-16 shrink-0" />

        {/* Scroll container — extends to right edge, scrollbar at far right */}
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-[40rem] pb-8">
            <ActiveComponent />
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;
