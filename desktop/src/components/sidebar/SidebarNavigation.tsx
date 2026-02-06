import { useNavigate, useLocation } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import NewChatWhite from '../../assets/new-chat-white.svg';
import NewChatBlack from '../../assets/new-chat-black.svg';
import SearchWhite from '../../assets/search-white.svg';
import SearchBlack from '../../assets/search-black.svg';
import LocalWhite from '../../assets/local-white.svg';
import LocalBlack from '../../assets/local-black.svg';

interface SidebarNavigationProps {
  isExpanded: boolean;
}

const SidebarNavigation = ({ isExpanded }: SidebarNavigationProps) => {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const isDark = theme === 'dark';

  const newChatIcon = isDark ? NewChatWhite : NewChatBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;
  const coworkIcon = isDark ? LocalWhite : LocalBlack;

  const isCoworkActive = location.pathname.includes('/cowork');

  const handleNav = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigate(path);
  };

  const handleCoworkClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isCoworkActive) {
      navigate('/'); 
    } else {
      navigate('/cowork');
    }
  };

  const handleNewChat = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isCoworkActive) {
      // If already at /cowork, force a reset by navigating away and back
      if (location.pathname === '/cowork') {
        // Dispatch event to trigger reset in CoworkContext
        window.dispatchEvent(new CustomEvent('cowork-new-chat'));
      } else {
        navigate('/cowork');
      }
    } else {
      navigate('/');
    }
  };

  const NavItem = ({ 
    icon, 
    label, 
    onClick, 
    isActive = false 
  }: { 
    icon: string, 
    label: string, 
    onClick: (e: React.MouseEvent) => void,
    isActive?: boolean
  }) => (
    <button 
      onClick={onClick}
      className={`
        group flex items-center relative overflow-hidden
        rounded-lg
        ${isExpanded ? 'h-10 px-0 w-full' : 'h-8 w-8 justify-center'} 
        transition-colors duration-200 cursor-pointer
        
        ${/* Background Logic */ ''}
        ${isActive 
          ? 'bg-[#346aa038] hover:bg-[#c53e3c5a] text-black dark:text-white' 
          : 'hover:bg-[#CAE8BD] dark:hover:bg-dark-circle-bg text-black dark:text-white'
        }
      `}
    >
      {/* Icon */}
      <div className="w-8 h-8 flex items-center justify-center shrink-0">
        <img src={icon} alt={label} className="w-6.25 h-6.25" />
      </div>

      {/* Label */}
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
    <div className="flex flex-col gap-2 px-2 w-full">
      <NavItem 
        icon={newChatIcon} 
        label="New chat" 
        onClick={handleNewChat} 
      />
      
      <NavItem 
        icon={searchIcon} 
        label="Search chats" 
        onClick={(e) => handleNav('/search', e)} 
      />
      
      <NavItem 
        icon={coworkIcon} 
        label="Local work" 
        onClick={handleCoworkClick} 
        isActive={isCoworkActive}
      />
    </div>
  );
};

export default SidebarNavigation;