import { useNavigate } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import NewChatWhite from '../../assets/new-chat-white.svg';
import NewChatBlack from '../../assets/new-chat-black.svg';
import SearchWhite from '../../assets/search-white.svg';
import SearchBlack from '../../assets/search-black.svg';

interface SidebarNavigationProps {
  isExpanded: boolean;
}

const SidebarNavigation = ({ isExpanded }: SidebarNavigationProps) => {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const isDark = theme === 'dark';

  const newChatIcon = isDark ? NewChatWhite : NewChatBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  const handleNav = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(path);
  };

  const NavItem = ({ icon, label, onClick }: { icon: string, label: string, onClick: (e: React.MouseEvent) => void }) => (
    <button 
      onClick={onClick}
      className={`
        group flex items-center relative
        h-10 w-full rounded-lg
        transition-colors duration-200 cursor-pointer
        hover:bg-[#CAE8BD] dark:hover:bg-dark-circle-bg
      `}
    >
      {/* Icon Anchor: 
          Container width fixed at w-8 (32px).
          When parent has px-2 (8px), total left offset to center is approx 16px + 8px = 24px, 
          which aligns with the w-11.5 (46px) center (23px). 
      */}
      <div className="w-8 h-8 flex items-center justify-center shrink-0">
        <img src={icon} alt={label} className="w-6.25 h-6.25" />
      </div>

      {/* Label */}
      <span 
        className={`
          text-sm font-medium text-black dark:text-white whitespace-nowrap overflow-hidden
          transition-all duration-300 ease-in-out ml-2
          ${isExpanded ? 'opacity-100 max-w-50' : 'opacity-0 max-w-0'}
        `}
      >
        {label}
      </span>
    </button>
  );

  return (
    // Wrapper with padding ensures hover background never touches the edge
    <div className="flex flex-col gap-2 px-2 w-full">
      <NavItem icon={newChatIcon} label="New chat" onClick={(e) => handleNav('/', e)} />
      <NavItem icon={searchIcon} label="Search chats" onClick={(e) => handleNav('/search', e)} />
    </div>
  );
};

export default SidebarNavigation;