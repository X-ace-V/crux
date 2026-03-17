import GeneralSettings from "../components/settings/GeneralSettings";
import AppearanceSettings from "../components/settings/AppearanceSettings";
import BillingSettings from "../components/settings/BillingSettings";
import UsageSettings from "../components/settings/UsageSettings";
import ModelsSettings from "../components/settings/ModelsSettings";
import ConnectorsSettings from "../components/settings/ConnectorsSettings";
import SkillsSettings from "../components/settings/skills/SkillsSettings";
import { useIsCompact } from "../hooks/useIsMobile";
import { useTheme } from "../context/ThemeContext";
import { useParams, useNavigate } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import { useTabs } from "../context/TabContext";

// Tab icons — light (black) and dark (white) variants
import ProfileBlack from "../assets/profile-black.svg";
import ProfileWhite from "../assets/profile-white.svg";
import AppearanceBlack from "../assets/appearance-black.svg";
import AppearanceWhite from "../assets/appearance-white.svg";
import FinanceBlack from "../assets/finance-black.svg";
import FinanceWhite from "../assets/finance-white.svg";
import UsageBlack from "../assets/usage-black.svg";
import UsageWhite from "../assets/usage-white.svg";
import BrainBlack from "../assets/brain-black.svg";
import BrainWhite from "../assets/brain-white.svg";
import ConnectorBlack from "../assets/connector-black.svg";
import ConnectorWhite from "../assets/connector-white.svg";
import SkillsBlack from "../assets/skills-black.svg";
import SkillsWhite from "../assets/skills-white.svg";

type TabKey = "general" | "appearance" | "billing" | "usage" | "models" | "connectors" | "skills";

interface Tab {
  key: TabKey;
  label: string;
  component: React.ComponentType;
  lightIcon: string;
  darkIcon: string;
}

const tabs: Tab[] = [
  { key: "general", label: "General", component: GeneralSettings, lightIcon: ProfileBlack, darkIcon: ProfileWhite },
  { key: "appearance", label: "Appearance", component: AppearanceSettings, lightIcon: AppearanceBlack, darkIcon: AppearanceWhite },
  { key: "billing", label: "Billing", component: BillingSettings, lightIcon: FinanceBlack, darkIcon: FinanceWhite },
  { key: "usage", label: "Usage", component: UsageSettings, lightIcon: UsageBlack, darkIcon: UsageWhite },
  { key: "models", label: "Models", component: ModelsSettings, lightIcon: BrainBlack, darkIcon: BrainWhite },
  { key: "connectors", label: "Connectors", component: ConnectorsSettings, lightIcon: ConnectorBlack, darkIcon: ConnectorWhite },
  { key: "skills", label: "Skills", component: SkillsSettings, lightIcon: SkillsBlack, darkIcon: SkillsWhite },
];

const validTabs: TabKey[] = tabs.map((t) => t.key);

const SettingsPage = () => {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const isCompact = useIsCompact();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { tabs: browserTabs, updateTabTitle, getActiveTab: getActiveBrowserTab } = useTabs();
  const [contentVisible, setContentVisible] = useState(true);
  const prevTabRef = useRef<string | null>(null);

  const activeTab: TabKey = validTabs.includes(tab as TabKey) ? (tab as TabKey) : "general";

  const setActiveTab = (key: TabKey) => {
    if (key === activeTab) return;
    // Fade out, switch, fade in
    setContentVisible(false);
    setTimeout(() => {
      navigate(`/settings/${key}`, { replace: true });
      setContentVisible(true);
    }, 120);
  };

  // Sync the browser tab title whenever the settings sub-tab changes
  useEffect(() => {
    if (prevTabRef.current === activeTab) return;
    prevTabRef.current = activeTab;

    const activeBrowserTab = getActiveBrowserTab();
    if (activeBrowserTab?.type === 'settings') {
      const label = activeTab.charAt(0).toUpperCase() + activeTab.slice(1);
      updateTabTitle(activeBrowserTab.id, `Settings - ${label}`);
    }
  }, [activeTab, getActiveBrowserTab, updateTabTitle, browserTabs]);

  const ActiveComponent = tabs.find((tab) => tab.key === activeTab)?.component || GeneralSettings;

  // === COMPACT: Mobile + Tablet (< 1024px) — horizontal scrollable tabs with icons ===
  if (isCompact) {
    return (
      <div className="h-full w-full bg-light-bg dark:bg-dark-bg overflow-hidden flex flex-col">
        {/* Header — centered title; Crux logo (left) & theme toggle (right) come from MainLayout */}
        <div className="shrink-0 pt-2 pb-2">
          <h1 className="text-lg font-bold text-light-text-primary dark:text-white font-family-satoshi text-center">
            Settings
          </h1>
        </div>

        {/* Horizontal scrollable tab bar */}
        <div className="shrink-0 px-4 pb-4 overflow-x-auto no-scrollbar">
          <div className="flex gap-1.5 min-w-max">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`
                  flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium font-family-satoshi whitespace-nowrap cursor-pointer transition-colors duration-150
                  ${
                    activeTab === tab.key
                      ? "bg-accent dark:bg-accent-dark-hover text-light-text-primary dark:text-white"
                      : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
                  }
                `}
              >
                <img
                  src={isDark ? tab.darkIcon : tab.lightIcon}
                  alt=""
                  className="w-4 h-4"
                />
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 pb-8 settings-scrollbar">
          <div
            className="transition-opacity duration-150 ease-in-out"
            style={{ opacity: contentVisible ? 1 : 0 }}
          >
            <ActiveComponent />
          </div>
        </div>
      </div>
    );
  }

  // === DESKTOP (>= 1024px) — sidebar + content ===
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
                flex items-center gap-2.5 text-left px-4 py-2 rounded-md text-sm font-medium transition-colors duration-150 font-family-satoshi cursor-pointer
                ${
                  activeTab === tab.key
                    ? "bg-accent dark:bg-accent-dark-hover text-light-text-primary dark:text-white"
                    : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
                }
              `}
            >
              <img
                src={isDark ? tab.darkIcon : tab.lightIcon}
                alt=""
                className="w-4 h-4"
              />
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Gap between sidebar and content */}
        <div className="w-16 shrink-0" />

        {/* Scroll container — extends to right edge, scrollbar at far right */}
        <div className="flex-1 overflow-y-auto">
          <div
            className="max-w-160 pb-8 transition-opacity duration-150 ease-in-out"
            style={{ opacity: contentVisible ? 1 : 0 }}
          >
            <ActiveComponent />
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;
