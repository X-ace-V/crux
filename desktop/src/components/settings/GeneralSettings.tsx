/** General profile settings — display name, work function, preferences, avatar buddy. */

import { useState, useRef, useEffect, memo, useCallback } from "react";
import { createPortal } from "react-dom";
import { getSettingsProfile, saveSettingsProfile } from "../../api/settingsProfileApi";
import api from "../../api/axiosClient";
import { useSettingsResource, mutateResource } from "../../lib/settingsCache";
import useIsMobile from "../../hooks/useIsMobile";
import { AVATAR_OPTIONS, getAvatarGif, getStoredAvatar, setStoredAvatar } from "../../utils/avatarRegistry";
import type { AvatarName } from "../../utils/avatarRegistry";

const WORK_FUNCTION_PLACEHOLDER = "Select your work function";
type SaveStatus = "idle" | "saving" | "saved" | "error";

// Mirrors SOUL_LIMIT in the backend (services/memory/markdownMemory.ts). The
// free-text "about you" box persists to SOUL.md, which is capped at this length.
const SOUL_MAX_CHARS = 4000;

const workFunctions = [
  "Select your work function",
  "Product Management",
  "Engineering",
  "Human Resources",
  "Finance",
  "Marketing",
  "Sales",
  "Operations",
  "Data Science",
  "Design",
  "Legal",
  "Other",
];

const PREVIEW_COUNT = 10;

const AvatarButton = ({ name, isSelected, onSelect }: {
  name: AvatarName | null;
  isSelected: boolean;
  onSelect: (name: AvatarName | null) => void;
}) => (
  <button
    onClick={() => onSelect(name)}
    title={name ?? 'None'}
    className={`w-24 h-24 rounded-xl flex flex-col items-center justify-center cursor-pointer transition-all border-2 gap-1
      ${isSelected
        ? 'border-accent dark:border-accent-dark bg-accent/10 dark:bg-accent-dark/10'
        : 'border-transparent bg-white dark:bg-dark-input hover:bg-accent-tint dark:hover:bg-accent-dark-tint'
      }`}
  >
    {name ? (
      <>
        <img
          src={getAvatarGif(name, 'display')}
          alt={name}
          className="object-contain w-12 h-12"
          draggable={false}
        />
        <span className="text-[10px] text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi truncate max-w-20 leading-tight">{name}</span>
      </>
    ) : (
      <span className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">None</span>
    )}
  </button>
);

const AvatarBuddySection = ({ selectedAvatar, onSelect }: {
  selectedAvatar: AvatarName | null;
  onSelect: (name: AvatarName | null) => void;
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Build the preview list: first 10, but always include the selected avatar
  const previewAvatars = (() => {
    const first10 = AVATAR_OPTIONS.slice(0, PREVIEW_COUNT);
    if (selectedAvatar && !first10.includes(selectedAvatar)) {
      // Replace the last slot with the selected avatar
      return [...first10.slice(0, PREVIEW_COUNT - 1), selectedAvatar];
    }
    return [...first10];
  })();

  const handleModalSelect = (name: AvatarName | null) => {
    onSelect(name);
    setIsModalOpen(false);
  };

  return (
    <div className="mb-8">
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-4">
        Avatar Buddy
      </h2>
      <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-4">
        Pick a companion that sits on top of your input box
      </p>
      <div className="flex flex-wrap gap-3 items-center">
        <AvatarButton name={null} isSelected={selectedAvatar === null} onSelect={onSelect} />
        {previewAvatars.map((name) => (
          <AvatarButton key={name} name={name} isSelected={selectedAvatar === name} onSelect={onSelect} />
        ))}
        <button
          onClick={() => setIsModalOpen(true)}
          className="w-24 h-24 rounded-xl flex items-center justify-center cursor-pointer transition-all border-2 border-dashed border-light-text-secondary/30 dark:border-dark-text-secondary/30 hover:border-accent dark:hover:border-accent-dark hover:bg-accent-tint dark:hover:bg-accent-dark-tint"
        >
          <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi font-medium">View All</span>
        </button>
      </div>

      {isModalOpen && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="relative w-full max-w-2xl max-h-[80vh] mx-4 rounded-2xl overflow-hidden bg-white dark:bg-dark-sidebar shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#e0e0e0] dark:border-dark-sidebar-stroke">
              <h3 className="text-lg font-semibold text-black dark:text-white font-family-satoshi">Choose Avatar</h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
              >
                <svg className="w-4 h-4 text-light-text-secondary dark:text-dark-text-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="p-6 overflow-y-auto max-h-[calc(80vh-64px)]">
              <div
                className="grid gap-3 justify-center"
                style={{ gridTemplateColumns: 'repeat(auto-fill, 6rem)' }}
              >
                <AvatarButton name={null} isSelected={selectedAvatar === null} onSelect={handleModalSelect} />
                {AVATAR_OPTIONS.map((name) => (
                  <AvatarButton key={name} name={name} isSelected={selectedAvatar === name} onSelect={handleModalSelect} />
                ))}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

const GeneralSettings = () => {
  const isMobile = useIsMobile();
  const [displayName, setDisplayName] = useState("");
  const [workFunction, setWorkFunction] = useState(WORK_FUNCTION_PLACEHOLDER);
  const [preferences, setPreferences] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [selectedAvatar, setSelectedAvatarState] = useState<AvatarName | null>(() => getStoredAvatar());
  // Stored profile (preferredName / workFunction / soul) is cached and served instantly;
  // UserProvider revalidates the same key on app load, and saves write through.
  const { data: profileData, isLoading: isLoadingProfile } = useSettingsResource(
    "settings:profile",
    getSettingsProfile,
    { persist: true },
  );
  const seededRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  // null until main-process IPC resolves, so we don't render a half-toggled
  // state on first paint. Undefined when the API isn't exposed (dev web build).
  const [launchAtLogin, setLaunchAtLogin] = useState<boolean | null>(null);
  const [backgroundMode, setBackgroundModeState] = useState<boolean | null>(null);
  const [autoUpdateChecks, setAutoUpdateChecksState] = useState<boolean | null>(null);
  // null hides the About section (web build has no Electron bridge).
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [updateCheck, setUpdateCheck] = useState<
    "idle" | "checking" | "dev" | "up-to-date" | "update-available" | "error"
  >("idle");
  const [updateCheckError, setUpdateCheckError] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // null until the backend answers; the section only shows while an extension is paired.
  const [extensionPaired, setExtensionPaired] = useState<boolean | null>(null);

  useEffect(() => {
    api.get<{ paired: boolean }>("/extension/pair").then(({ data }) => setExtensionPaired(data.paired)).catch(() => {});
  }, []);

  const handleDisconnectExtension = useCallback(async () => {
    try {
      const { data } = await api.delete<{ paired: boolean }>("/extension/pair");
      setExtensionPaired(data.paired);
    } catch { /* keep showing the button so the user can retry */ }
  }, []);

  // Seed the editable fields from the cached profile when it arrives. Seed only
  // once per mount so a background revalidate can't overwrite in-progress edits.
  useEffect(() => {
    if (!profileData || seededRef.current) return;
    seededRef.current = true;
    setDisplayName(profileData.preferredName);
    setWorkFunction(profileData.workFunction || WORK_FUNCTION_PLACEHOLDER);
    setPreferences(profileData.soul);
  }, [profileData]);

  const handleSaveProfile = useCallback(async () => {
    setSaveStatus("saving");
    try {
      const saved = {
        preferredName: displayName.trim(),
        workFunction: workFunction === WORK_FUNCTION_PLACEHOLDER ? "" : workFunction,
        soul: preferences.trim().slice(0, SOUL_MAX_CHARS),
      };
      await saveSettingsProfile(saved);
      // Write-through: keep the cache correct without a re-fetch.
      mutateResource("settings:profile", saved, true);
      setSaveStatus("saved");
      // Fade the "Saved" indicator back to idle after a moment.
      setTimeout(() => setSaveStatus((s) => (s === "saved" ? "idle" : s)), 2000);
    } catch {
      setSaveStatus("error");
      setTimeout(() => setSaveStatus((s) => (s === "error" ? "idle" : s)), 3000);
    }
  }, [displayName, workFunction, preferences]);

  const handleAvatarSelect = (name: AvatarName | null) => {
    setSelectedAvatarState(name);
    setStoredAvatar(name);
  };

  // Hydrate launch-at-login from the OS on mount; only rendered when the
  // Electron IPC is actually present (web preview build doesn't expose it).
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getLoginItemEnabled) return;
    api.getLoginItemEnabled().then((enabled) => setLaunchAtLogin(!!enabled)).catch(() => {});
  }, []);

  const handleToggleLaunchAtLogin = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.setLoginItemEnabled) return;
    const next = !(launchAtLogin ?? false);
    // Optimistic flip so the toggle feels instant; revert if the IPC failed.
    setLaunchAtLogin(next);
    const ok = await api.setLoginItemEnabled(next).catch(() => false);
    if (!ok) setLaunchAtLogin(!next);
  }, [launchAtLogin]);

  // Hydrate "Run in background" — bundles tray + global shortcut + login item.
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getBackgroundMode) return;
    api.getBackgroundMode().then((enabled) => setBackgroundModeState(!!enabled)).catch(() => {});
  }, []);

  const handleToggleBackgroundMode = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.setBackgroundMode) return;
    const next = !(backgroundMode ?? false);
    setBackgroundModeState(next);
    const ok = await api.setBackgroundMode(next).catch(() => false);
    if (!ok) setBackgroundModeState(!next);
    // Background mode owns the login item too — keep the launch-at-login
    // toggle in sync with reality so it doesn't show stale state.
    if (ok && api.getLoginItemEnabled) {
      api.getLoginItemEnabled().then((v) => setLaunchAtLogin(!!v)).catch(() => {});
    }
  }, [backgroundMode]);

  useEffect(() => {
    window.electronAPI?.getAppUpdateInfo?.().then((info) => setAppVersion(info.version)).catch(() => {});
    window.electronAPI?.getAutoUpdateChecks?.().then((v) => setAutoUpdateChecksState(!!v)).catch(() => {});
  }, []);

  const handleToggleAutoUpdateChecks = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.setAutoUpdateChecks) return;
    const next = !(autoUpdateChecks ?? true);
    setAutoUpdateChecksState(next);
    const ok = await api.setAutoUpdateChecks(next).catch(() => false);
    if (!ok) setAutoUpdateChecksState(!next);
  }, [autoUpdateChecks]);

  const handleCheckForUpdates = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.checkForUpdatesNow) return;
    setUpdateCheck("checking");
    const result = await api
      .checkForUpdatesNow()
      .catch(() => ({ status: "error" as const, message: "Check failed" }));
    setUpdateCheckError(result.status === "error" ? result.message : "");
    setUpdateCheck(result.status);
  }, []);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      const scrollHeight = textareaRef.current.scrollHeight;
      const maxHeight = 300; // Max height in pixels
      textareaRef.current.style.height = `${Math.min(scrollHeight, maxHeight)}px`;
    }
  }, [preferences]);

  return (
    <div>
      <div className="mb-8">
        <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-6">
          Profile
        </h2>

        <div className={`${isMobile ? 'flex flex-col gap-4' : 'flex gap-6'} mb-6`}>
          <div className="flex-1">
            <label className="block text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-2">
              What should Crux call you?
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={isLoadingProfile ? "Loading..." : "Display name"}
              disabled={isLoadingProfile}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi border border-transparent focus:border-accent dark:focus:border-accent-dark outline-none transition-colors disabled:opacity-60"
            />
          </div>
        </div>

        <div className="mb-6">
          <label className="block text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-2">
            What best describes your work?
          </label>
          <div className="relative">
            <button
              onClick={() => setIsDropdownOpen(!isDropdownOpen)}
              className="w-full px-4 py-2.5 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi text-left flex items-center justify-between border border-transparent focus:border-accent dark:focus:border-accent-dark outline-none transition-colors cursor-pointer"
            >
              <span className={workFunction === "Select your work function" ? "text-light-text-secondary dark:text-dark-text-secondary" : ""}>
                {workFunction}
              </span>
              <svg
                className={`w-4 h-4 transition-transform ${isDropdownOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {isDropdownOpen && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-dark-input rounded-lg shadow-lg border border-[#e0e0e0] dark:border-dark-circle-bg z-10 max-h-64 overflow-hidden">
                <div className="overflow-y-auto max-h-64 p-1.5 settings-scrollbar">
                  {workFunctions.map((option) => (
                    <button
                      key={option}
                      onClick={() => {
                        setWorkFunction(option);
                        setIsDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-sm font-family-satoshi transition-colors cursor-pointer rounded-md mb-0.5
                        ${option === workFunction
                          ? "text-[#808080] dark:text-white bg-accent dark:bg-accent-dark-hover"
                          : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
                        }
                        ${option === "Select your work function" ? "text-light-text-secondary dark:text-dark-text-secondary" : ""}
                      `}
                    >
                      <div className="flex items-center justify-between">
                        {option}
                        {option === workFunction && option !== "Select your work function" && (
                          <svg className="w-4 h-4 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div>
          <label className="block text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-2">
            What personal preferences should Crux consider in responses
          </label>
          <div className="rounded-lg bg-white dark:bg-dark-input border border-transparent focus-within:border-accent dark:focus-within:border-accent-dark overflow-hidden transition-colors">
            <textarea
              ref={textareaRef}
              value={preferences}
              onChange={(e) => setPreferences(e.target.value.slice(0, SOUL_MAX_CHARS))}
              placeholder={isLoadingProfile ? "Loading..." : "e.g. I primarily code in Python (not a coding beginner)"}
              disabled={isLoadingProfile}
              maxLength={SOUL_MAX_CHARS}
              rows={3}
              className="w-full px-4 py-3 bg-transparent text-light-text-primary dark:text-white text-sm font-family-satoshi outline-none resize-none overflow-y-auto settings-scrollbar disabled:opacity-60"
              style={{ minHeight: "80px", maxHeight: "500px" }}
            />
            <div className="flex justify-end px-4 pb-2">
              <span
                className={`text-xs font-family-satoshi tabular-nums ${
                  preferences.length >= SOUL_MAX_CHARS
                    ? "text-red-500"
                    : "text-light-text-secondary dark:text-dark-text-secondary"
                }`}
              >
                {preferences.length} / {SOUL_MAX_CHARS}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          {saveStatus === "saved" && (
            <span className="text-xs text-green-500 font-family-satoshi">Saved</span>
          )}
          {saveStatus === "error" && (
            <span className="text-xs text-red-500 font-family-satoshi">Save failed. Try again</span>
          )}
          <button
            onClick={handleSaveProfile}
            disabled={isLoadingProfile || saveStatus === "saving"}
            className="px-5 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
          >
            {saveStatus === "saving" ? <span className="shimmer-text">Saving</span> : "Save"}
          </button>
        </div>
      </div>

      <AvatarBuddySection
        selectedAvatar={selectedAvatar}
        onSelect={handleAvatarSelect}
      />

      {launchAtLogin !== null && (
        <div className="mt-8 pt-6 border-t border-[#e0e0e0] dark:border-dark-sidebar-stroke">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <h3 className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                Launch at startup
              </h3>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-0.5">
                Start Crux automatically when you sign in to your computer
              </p>
            </div>
            <button
              onClick={handleToggleLaunchAtLogin}
              role="switch"
              aria-checked={launchAtLogin}
              className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                launchAtLogin
                  ? 'bg-emerald-500'
                  : 'bg-[#d0d0d0] dark:bg-dark-circle-bg'
              }`}
            >
              <span
                className={`absolute top-1/2 -translate-y-1/2 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  launchAtLogin ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {backgroundMode !== null && (
        <div className="mt-8 pt-6 border-t border-[#e0e0e0] dark:border-dark-sidebar-stroke">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <h3 className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                Run in background
              </h3>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-0.5">
                Keep Crux always at your fingertips via the global shortcut Cmd/Ctrl+Shift+Space.
              </p>
            </div>
            <button
              onClick={handleToggleBackgroundMode}
              role="switch"
              aria-checked={backgroundMode}
              className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                backgroundMode
                  ? 'bg-emerald-500'
                  : 'bg-[#d0d0d0] dark:bg-dark-circle-bg'
              }`}
            >
              <span
                className={`absolute top-1/2 -translate-y-1/2 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  backgroundMode ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {extensionPaired && (
        <div className="mt-8 pt-6 border-t border-[#e0e0e0] dark:border-dark-sidebar-stroke">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <h3 className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                Browser extension
              </h3>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-0.5">
                The Crux Chrome extension is connected to this app.
              </p>
            </div>
            <button
              onClick={handleDisconnectExtension}
              className="px-5 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors shrink-0 border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
            >
              Disconnect browser extension
            </button>
          </div>
        </div>
      )}

      {appVersion !== null && (
        <div className="mt-8 pt-6 border-t border-[#e0e0e0] dark:border-dark-sidebar-stroke">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <h3 className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                About
              </h3>
              <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-0.5">
                Crux v{appVersion}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {updateCheck === "up-to-date" && (
                <span className="text-xs text-green-500 font-family-satoshi">Up to date</span>
              )}
              {updateCheck === "update-available" && (
                <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                  Update available — downloading in the background
                </span>
              )}
              {updateCheck === "dev" && (
                <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                  Updates are disabled in dev builds
                </span>
              )}
              {updateCheck === "error" && (
                <span className="text-xs text-red-500 font-family-satoshi">{updateCheckError || "Check failed"}</span>
              )}
              <button
                onClick={handleCheckForUpdates}
                disabled={updateCheck === "checking"}
                className="px-5 py-1.5 rounded-lg text-xs font-medium font-family-satoshi cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a]"
              >
                {updateCheck === "checking" ? <span className="shimmer-text">Checking</span> : "Check for updates"}
              </button>
            </div>
          </div>
          {autoUpdateChecks !== null && (
            <div className="flex items-center justify-between mt-6">
              <div className="pr-4">
                <h3 className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
                  Check for updates automatically
                </h3>
                <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-0.5">
                  Crux checks GitHub Releases every few hours. Turn off to only check when you click the button.
                </p>
              </div>
              <button
                onClick={handleToggleAutoUpdateChecks}
                role="switch"
                aria-checked={autoUpdateChecks}
                aria-label="Check for updates automatically"
                className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                  autoUpdateChecks
                    ? 'bg-emerald-500'
                    : 'bg-[#d0d0d0] dark:bg-dark-circle-bg'
                }`}
              >
                <span
                  className={`absolute top-1/2 -translate-y-1/2 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    autoUpdateChecks ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default memo(GeneralSettings);
