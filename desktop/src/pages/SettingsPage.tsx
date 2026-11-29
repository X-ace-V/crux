/**
 * Settings page — desktop shows a fixed sidebar + scrollable content,
 * compact (mobile/tablet) shows horizontal scrollable tab pills.
 */

import GeneralSettings from "../components/settings/GeneralSettings";
import AppearanceSettings from "../components/settings/AppearanceSettings";
import BillingSettings from "../components/settings/BillingSettings";
import UsageSettings from "../components/settings/UsageSettings";
import ActivitySettings from "../components/settings/ActivitySettings";
import ModelsSettings from "../components/settings/ModelsSettings";
import SubscriptionsSettings from "../components/settings/SubscriptionsSettings";
import ConnectorsSettings from "../components/settings/ConnectorsSettings";
import RemoteSettings from "../components/settings/RemoteSettings";
import SkillsSettings from "../components/settings/skills/SkillsSettings";
import { useIsCompact } from "../hooks/useIsMobile";
import { useTheme } from "../context/ThemeContext";
import { useParams, useNavigate } from "react-router-dom";
import { useEffect, useState, useRef, memo} from "react";
import { useTabs } from "../context/TabContext";
import { useBilling } from "../context/BillingContext";

import ProfileBlack from "../assets/profile-black.svg";
import ProfileWhite from "../assets/profile-white.svg";
import AppearanceBlack from "../assets/appearance-black.svg";
import AppearanceWhite from "../assets/appearance-white.svg";
import FinanceBlack from "../assets/finance-black.svg";
import FinanceWhite from "../assets/finance-white.svg";
import BillingBlack from "../assets/billing-black.svg";
import BillingWhite from "../assets/billing-white.svg";
import UsageBlack from "../assets/usage-black.svg";
import UsageWhite from "../assets/usage-white.svg";
import ActivityBlack from "../assets/Activity-black.svg";
import ActivityWhite from "../assets/Activity-white.svg";
import KeyBlack from "../assets/key-black.svg";
import KeyWhite from "../assets/key-white.svg";
import ConnectorBlack from "../assets/connector-black.svg";
import ConnectorWhite from "../assets/connector-white.svg";
import RemoteBlack from "../assets/remote-black.svg";
import RemoteWhite from "../assets/remote-white.svg";
import SkillsBlack from "../assets/skills-black.svg";
import SkillsWhite from "../assets/skills-white.svg";

type TabKey = "general" | "appearance" | "billing" | "usage" | "activity" | "keys" | "subscriptions" | "connectors" | "remote" | "skills";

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
  { key: "billing", label: "Billing", component: BillingSettings, lightIcon: BillingBlack, darkIcon: BillingWhite },
  { key: "usage", label: "Usage", component: UsageSettings, lightIcon: UsageBlack, darkIcon: UsageWhite },
  { key: "activity", label: "Activity", component: ActivitySettings, lightIcon: ActivityBlack, darkIcon: ActivityWhite },
  { key: "keys", label: "Keys", component: ModelsSettings, lightIcon: KeyBlack, darkIcon: KeyWhite },
  { key: "subscriptions", label: "Subscriptions", component: SubscriptionsSettings, lightIcon: FinanceBlack, darkIcon: FinanceWhite },
  { key: "connectors", label: "Connectors", component: ConnectorsSettings, lightIcon: ConnectorBlack, darkIcon: ConnectorWhite },
  { key: "remote", label: "Remote", component: RemoteSettings, lightIcon: RemoteBlack, darkIcon: RemoteWhite },
  { key: "skills", label: "Skills", component: SkillsSettings, lightIcon: SkillsBlack, darkIcon: SkillsWhite },
];

const validTabs: TabKey[] = tabs.map((t) => t.key);

const SettingsPage = () => {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const isCompact = useIsCompact();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { tabs: browserTabs, updateTabTitle, updateTabSession, getActiveTab: getActiveBrowserTab } = useTabs();
  const { isPaid, isLoading: isBillingLoading, promptUpgrade } = useBilling();
  const [contentVisible, setContentVisible] = useState(true);
  const prevTabRef = useRef<string | null>(null);

  // Unpaid users can only see the Billing and General tabs. General stays
  // open so they can still sign out; every other tab is disabled and any
  // direct navigation to them is forced back to /settings/billing.
  const lockNonBillingTabs = !isBillingLoading && !isPaid;
  const isUnlockedTab = (key: TabKey) => key === "billing" || key === "general";

  const requestedTab: TabKey = validTabs.includes(tab as TabKey) ? (tab as TabKey) : "general";
  const activeTab: TabKey = lockNonBillingTabs && !isUnlockedTab(requestedTab) ? "billing" : requestedTab;

  useEffect(() => {
    if (lockNonBillingTabs && !isUnlockedTab(requestedTab)) {
      navigate("/settings/billing", { replace: true });
    }
  }, [lockNonBillingTabs, requestedTab, navigate]);

  const setActiveTab = (key: TabKey) => {
    if (key === activeTab) return;
    if (lockNonBillingTabs && !isUnlockedTab(key)) {
      promptUpgrade("Upgrade to Crux Pro to access this section");
      return;
    }
    setContentVisible(false);
    setTimeout(() => {
      navigate(`/settings/${key}`, { replace: true });
      setContentVisible(true);
    }, 120);
  };

  // Keep the browser tab title in sync with the active settings sub-tab
  useEffect(() => {
    if (prevTabRef.current === activeTab) return;
    prevTabRef.current = activeTab;

    const activeBrowserTab = getActiveBrowserTab();
    if (activeBrowserTab?.type === 'settings') {
      const label = activeTab.charAt(0).toUpperCase() + activeTab.slice(1);
      updateTabTitle(activeBrowserTab.id, `Settings - ${label}`);
      updateTabSession(activeBrowserTab.id, activeTab);
    }
  }, [activeTab, getActiveBrowserTab, updateTabTitle, updateTabSession, browserTabs]);

  const ActiveComponent = tabs.find((tab) => tab.key === activeTab)?.component || GeneralSettings;

  // ── Compact layout (< 1024px): horizontal pill tabs ──
  if (isCompact) {
    return (
      <div className="h-full w-full bg-light-bg dark:bg-dark-bg overflow-hidden flex flex-col">
        <div className="shrink-0 pt-2 pb-2">
          <h1 className="text-lg font-bold text-light-text-primary dark:text-white font-family-satoshi text-center">
            Settings
          </h1>
        </div>

        <div className="shrink-0 px-4 pb-4 overflow-x-auto no-scrollbar">
          <div className="flex gap-1.5 min-w-max">
            {tabs.map((tab) => {
              const isLocked = lockNonBillingTabs && !isUnlockedTab(tab.key);
              return (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  aria-disabled={isLocked}
                  title={isLocked ? "Upgrade to Crux Pro to unlock" : undefined}
                  className={`
                    flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium font-family-satoshi whitespace-nowrap transition-colors duration-150
                    ${isLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}
                    ${
                      activeTab === tab.key
                        ? "bg-accent dark:bg-accent-dark-hover text-light-text-primary dark:text-white"
                        : isLocked
                          ? "text-light-text-secondary dark:text-dark-text-secondary"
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
              );
            })}
          </div>
        </div>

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

  // ── Desktop layout (>= 1024px): sidebar + scrollable content ──
  return (
    <div className="h-full w-full bg-light-bg dark:bg-dark-bg overflow-hidden flex flex-col">
      <div className="shrink-0 flex justify-center">
        <div className="w-full max-w-4xl pt-20">
          <h1 className="text-2xl font-bold text-light-text-primary dark:text-white mb-8 font-family-satoshi pl-4">
            Settings
          </h1>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex">
        {/* Spacer aligns the sidebar with the centered max-w-4xl title above */}
        <div className="shrink-0" style={{ width: 'calc(50% - 28rem)' }} />

        <nav className="flex flex-col w-48 shrink-0 gap-1">
          {tabs.map((tab) => {
            const isLocked = lockNonBillingTabs && !isUnlockedTab(tab.key);
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                aria-disabled={isLocked}
                title={isLocked ? "Upgrade to Crux Pro to unlock" : undefined}
                className={`
                  flex items-center gap-2.5 text-left px-4 py-2 rounded-md text-sm font-medium transition-colors duration-150 font-family-satoshi
                  ${isLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}
                  ${
                    activeTab === tab.key
                      ? "bg-accent dark:bg-accent-dark-hover text-light-text-primary dark:text-white"
                      : isLocked
                        ? "text-light-text-secondary dark:text-dark-text-secondary"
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
            );
          })}
        </nav>

        <div className="w-16 shrink-0" />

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

export default memo(SettingsPage);
