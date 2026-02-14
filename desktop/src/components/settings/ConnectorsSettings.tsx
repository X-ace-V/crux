import { useState } from "react";
import { useTheme } from "../../context/ThemeContext";
import GmailIcon from "../../assets/gmail.svg";
import GithubIcon from "../../assets/github.svg";
import GithubDarkIcon from "../../assets/github-dark.svg";
import CalendarIcon from "../../assets/calendar.svg";

interface Connector {
  id: string;
  name: string;
  icon: string;
  iconDark?: string;
  connected: boolean;
}

const ConnectorsSettings = () => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [connectors, setConnectors] = useState<Connector[]>([
    { id: "gmail", name: "Gmail", icon: GmailIcon, connected: false },
    { id: "github", name: "GitHub", icon: GithubIcon, iconDark: GithubDarkIcon, connected: false },
    { id: "calendar", name: "Google Calendar", icon: CalendarIcon, connected: false },
  ]);

  const toggleConnection = (id: string) => {
    setConnectors((prev) =>
      prev.map((connector) =>
        connector.id === id
          ? { ...connector, connected: !connector.connected }
          : connector
      )
    );
  };

  return (
    <div>
      {/* Header */}
      <div className="mb-6">
        <h2 className="text-md font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-2">
          Connectors
        </h2>
        <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          Allow Crux to reference other apps and services for more context.
        </p>
      </div>

      {/* Connectors List */}
      <div className="flex flex-col gap-4">
        {connectors.map((connector) => (
          <div
            key={connector.id}
            className="flex items-center justify-between py-3"
          >
            {/* Left: Icon and Name */}
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-white dark:bg-[#2a2a2a] shadow-md dark:shadow-none">
                <img src={isDark && connector.iconDark ? connector.iconDark : connector.icon} alt={connector.name} className="w-6 h-6" />
              </div>
              <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
                {connector.name}
              </span>
            </div>

            {/* Right: Connect/Disconnect Button */}
            <button
              onClick={() => toggleConnection(connector.id)}
              className={`
                px-5 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer
                ${
                  connector.connected
                    ? "bg-red-500 hover:bg-red-600 text-white"
                    : "bg-black dark:bg-white text-white dark:text-black hover:opacity-90"
                }
              `}
            >
              {connector.connected ? "Disconnect" : "Connect"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default ConnectorsSettings;
