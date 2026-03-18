import { useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import SearchModal from './SearchModal';
import NewChatWhite from '../../assets/new-chat-white.svg';
import NewChatBlack from '../../assets/new-chat-black.svg';
import SearchWhite from '../../assets/search-white.svg';
import SearchBlack from '../../assets/search-black.svg';

interface SidebarNavigationProps {
  isExpanded: boolean;
}

const SidebarNavigation = ({ isExpanded }: SidebarNavigationProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const { closeSidePanel } = useEnvironment();
  const newChatIcon = isDark ? NewChatWhite : NewChatBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  const [searchOpen, setSearchOpen] = useState(false);

  const handleNewChat = (e: React.MouseEvent) => {
    e.stopPropagation();
    closeSidePanel();
    // Always create a new tab — don't replace the current one
    window.dispatchEvent(new CustomEvent('cowork-new-tab'));
  };

  const NavItem = ({
    icon,
    label,
    onClick,
  }: {
    icon: string;
    label: string;
    onClick: (e: React.MouseEvent) => void;
  }) => (
    <button
      onClick={onClick}
      className={`
        group flex items-center relative overflow-hidden
        rounded-lg
        ${isExpanded ? 'h-10 px-0 w-full' : 'h-8 w-8 justify-center'}
        transition-colors duration-200 cursor-pointer
        hover:bg-accent-hover dark:hover:bg-accent-dark-tint text-black dark:text-white
      `}
    >
      <div className="w-8 h-8 flex items-center justify-center shrink-0">
        <img src={icon} alt={label} className="w-6.25 h-6.25" />
      </div>
      <span
        className={`
          text-sm font-family-satoshi font-medium whitespace-nowrap overflow-hidden
          transition-all duration-300 ease-in-out
          ${isExpanded ? 'opacity-100 max-w-50 ml-2' : 'opacity-0 max-w-0 ml-0'}
        `}
      >
        {label}
      </span>
    </button>
  );

  return (
    <>
      <div className="flex flex-col gap-2 px-2 w-full">
        <NavItem
          icon={newChatIcon}
          label="New chat"
          onClick={handleNewChat}
        />

        <NavItem
          icon={searchIcon}
          label="Search chats"
          onClick={(e) => { e.stopPropagation(); setSearchOpen(true); }}
        />
      </div>

      <SearchModal isOpen={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
};

export default SidebarNavigation;
