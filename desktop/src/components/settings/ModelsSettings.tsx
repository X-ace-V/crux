import { useState } from "react";
import { useTheme } from "../../context/ThemeContext";

import OpenAIWhite from "../../assets/openai-white.svg";
import OpenAIBlack from "../../assets/openai-black.svg";
import Claude from "../../assets/claude.svg";
import Gemini from "../../assets/gemini.svg";
import Deepseek from "../../assets/deepseek.svg";
import MoonshotWhite from "../../assets/moonshot-white.svg";
import MoonshotBlack from "../../assets/moonshot-black.svg";
import ZaiWhite from "../../assets/zai-white.svg";
import ZaiBlack from "../../assets/zai-black.svg";
import Minimax from "../../assets/minimax.svg";
import GrokWhite from "../../assets/grok-white.svg";
import GrokBlack from "../../assets/grok-black.svg";
import Qwen from "../../assets/qwen.svg";

import ClosedEyeWhite from "../../assets/closed-eye-white.svg";
import ClosedEye from "../../assets/closed-eye.svg";
import OpenEyeWhite from "../../assets/open-eye-white.svg";
import OpenEye from "../../assets/open-eye.svg";

interface ModelProvider {
  id: string;
  name: string;
  darkIcon: string;
  lightIcon: string;
}

const MODEL_PROVIDERS: ModelProvider[] = [
  { id: "openai", name: "Open AI", darkIcon: OpenAIWhite, lightIcon: OpenAIBlack },
  { id: "anthropic", name: "Anthropic", darkIcon: Claude, lightIcon: Claude },
  { id: "google", name: "Google", darkIcon: Gemini, lightIcon: Gemini },
  { id: "deepseek", name: "Deepseek", darkIcon: Deepseek, lightIcon: Deepseek },
  { id: "moonshot", name: "Moonshot AI", darkIcon: MoonshotWhite, lightIcon: MoonshotBlack },
  { id: "zai", name: "Z.AI", darkIcon: ZaiWhite, lightIcon: ZaiBlack },
  { id: "minimax", name: "Minimax", darkIcon: Minimax, lightIcon: Minimax },
  { id: "grok", name: "Grok", darkIcon: GrokWhite, lightIcon: GrokBlack },
  { id: "qwen", name: "Qwen", darkIcon: Qwen, lightIcon: Qwen },
];

const ModelsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [apiKeys, setApiKeys] = useState<Record<string, string>>(
    Object.fromEntries(MODEL_PROVIDERS.map((p) => [p.id, ""]))
  );
  const [visibleKeys, setVisibleKeys] = useState<Record<string, boolean>>(
    Object.fromEntries(MODEL_PROVIDERS.map((p) => [p.id, false]))
  );

  const handleKeyChange = (id: string, value: string) => {
    setApiKeys((prev) => ({ ...prev, [id]: value }));
  };

  const toggleVisibility = (id: string) => {
    setVisibleKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSave = (id: string) => {
    // TODO: wire up to backend API
    console.log(`Saving API key for ${id}`);
  };

  const handleDelete = (id: string) => {
    setApiKeys((prev) => ({ ...prev, [id]: "" }));
    setVisibleKeys((prev) => ({ ...prev, [id]: false }));
    // TODO: wire up to backend API
    console.log(`Deleting API key for ${id}`);
  };

  const eyeClosedIcon = isDark ? ClosedEyeWhite : ClosedEye;
  const eyeOpenIcon = isDark ? OpenEyeWhite : OpenEye;

  return (
    <div>
      {/* Header */}
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-2">
        Models
      </h2>
      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-8">
        Securely connect any AI model to Crux by adding your API key
      </p>

      {/* Provider Rows */}
      <div className="flex flex-col gap-4">
        {MODEL_PROVIDERS.map((provider) => {
          const icon = isDark ? provider.darkIcon : provider.lightIcon;
          const isVisible = visibleKeys[provider.id];

          return (
            <div key={provider.id} className="flex items-center gap-3">
              {/* Icon */}
              <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-dark-input shrink-0">
                <img src={icon} alt={provider.name} className="w-5 h-5" />
              </div>

              {/* Provider Name */}
              <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi w-24 shrink-0">
                {provider.name}
              </span>

              {/* API Key Input */}
              <div className="flex-1 relative">
                <input
                  type={isVisible ? "text" : "password"}
                  value={apiKeys[provider.id]}
                  onChange={(e) => handleKeyChange(provider.id, e.target.value)}
                  placeholder="sk-**** **** **** ****"
                  className="w-full px-4 py-2.5 pr-10 rounded-lg bg-white dark:bg-dark-input text-light-text-primary dark:text-white text-sm font-family-satoshi border border-transparent focus:border-[#b9e0a6] dark:focus:border-dark-circle-bg outline-none transition-colors"
                />
                {/* Eye Toggle - only show when input has value */}
                {apiKeys[provider.id] && (
                  <button
                    onClick={() => toggleVisibility(provider.id)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <img
                      src={isVisible ? eyeOpenIcon : eyeClosedIcon}
                      alt={isVisible ? "Hide" : "Show"}
                      className="w-4 h-4 opacity-60 hover:opacity-100 transition-opacity"
                    />
                  </button>
                )}
              </div>

              {/* Save Button */}
              <button
                onClick={() => handleSave(provider.id)}
                className="px-4 py-1.5 rounded-lg border border-[#d1d1d1] dark:border-dark-circle-bg text-light-text-primary dark:text-white text-xs font-family-satoshi hover:bg-[#f0f0f0] dark:hover:bg-dark-input transition-colors cursor-pointer"
              >
                Save
              </button>

              {/* Delete Button */}
              <button
                onClick={() => handleDelete(provider.id)}
                className="px-4 py-1.5 rounded-lg border border-red-500 text-red-500 text-xs font-family-satoshi hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                Delete
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ModelsSettings;
