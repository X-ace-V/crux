import { memo } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useEnvironment } from '../../context/EnvironmentContext';
import { useNavigate } from 'react-router-dom';
import { useBilling } from '../../context/BillingContext';
import NewChatWhite from '../../assets/new-chat-white.svg';
import NewChatBlack from '../../assets/new-chat-black.svg';
import SearchWhite from '../../assets/search-white.svg';
import SearchBlack from '../../assets/search-black.svg';

const NavItem = memo(({
  icon,
  label,
  onClick,
  isExpanded,
  disabled,
}: {
  icon: string;
  label: string;
  onClick: (e: React.MouseEvent) => void;
  isExpanded: boolean;
  disabled?: boolean;
}) => (
  <button
    onClick={onClick}
    className={`
      group flex items-center relative overflow-hidden
      rounded-lg
      ${isExpanded ? 'h-10 px-0 w-full' : 'h-10 w-8 justify-center'}
      transition-colors duration-200
      ${disabled
        ? 'opacity-40 cursor-not-allowed'
        : 'cursor-pointer hover:bg-accent-hover dark:hover:bg-accent-dark-tint'}
      text-black dark:text-white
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
));

interface SidebarNavigationProps {
  isExpanded: boolean;
}

const SidebarNavigation = ({ isExpanded }: SidebarNavigationProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const { closeSidePanel } = useEnvironment();
  const navigate = useNavigate();
  const { isPaid, isLoading: isBillingLoading, promptUpgrade } = useBilling();
  const isUnpaid = !isBillingLoading && !isPaid;

  const newChatIcon = isDark ? NewChatWhite : NewChatBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  const handleNewChat = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isUnpaid) {
      promptUpgrade("Upgrade to Crux Pro to start chats");
      return;
    }
    closeSidePanel();
    window.dispatchEvent(new CustomEvent('workspace-new-tab'));
  };

  const handleSearch = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isUnpaid) {
      promptUpgrade("Upgrade to Crux Pro to start chats");
      return;
    }
    navigate('/search');
  };

  return (
    <>
      <div className="flex flex-col gap-2 px-2 w-full">
        <NavItem
          icon={newChatIcon}
          label="New chat"
          onClick={handleNewChat}
          isExpanded={isExpanded}
          disabled={isUnpaid}
        />

        <NavItem
          icon={searchIcon}
          label="Search chats"
          onClick={handleSearch}
          isExpanded={isExpanded}
          disabled={isUnpaid}
        />
      </div>
    </>
  );
};

export default memo(SidebarNavigation);
