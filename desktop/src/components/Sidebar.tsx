import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';

// Import your SVGs here. 
// Note: Ensure these files exist in src/assets/
import LogoWhite from '../assets/logo-white.svg';
import LogoBlack from '../assets/logo-black.svg';
import NewChatWhite from '../assets/new-chat-white.svg';
import NewChatBlack from '../assets/new-chat-black.svg';
import SearchWhite from '../assets/search-white.svg';
import SearchBlack from '../assets/search-black.svg';
import CatAvatar from '../assets/cat-avatar.svg';

const Sidebar = () => {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const isDark = theme === 'dark';

  // Helper to choose the right icon based on theme
  const logo = isDark ? LogoWhite : LogoBlack;
  const newChatIcon = isDark ? NewChatWhite : NewChatBlack;
  const searchIcon = isDark ? SearchWhite : SearchBlack;

  return (
    <aside 
      className="
        fixed left-0 top-0 h-full w-11.5 flex flex-col items-center z-50
        bg-light-sidebar dark:bg-dark-sidebar
        border-r border-light-sidebar-stroke/20 dark:border-dark-sidebar-stroke/20
        transition-colors duration-200
      "
    >
      {/* 1. Logo Section */}
      {/* Design says Y:19. We use paddingTop to mimic this space */}
      <div className="pt-4.75 mb-10.75 cursor-pointer" onClick={() => navigate('/')}>
        <img 
          src={logo} 
          alt="Logo" 
          className="w-5 h-7.5" 
        />
      </div>

      {/* 2. Navigation Group */}
      <div className="flex flex-col gap-2.5 w-full items-center">
        
        {/* New Chat Button */}
        <button 
          onClick={() => navigate('/')}
          className="
            w-8.75 h-8.75 flex items-center justify-center rounded-xl
            transition-colors duration-200 cursor-pointer
            hover:bg-[#CAE8BD] dark:hover:bg-[#212121]
          "
        >
          <img src={newChatIcon} alt="New Chat" className="w-6.25 h-6.25" />
        </button>

        {/* Search Button */}
        <button 
          onClick={() => navigate('/search')}
          className="
            w-8.75 h-8.75 flex items-center justify-center rounded-xl
            transition-colors duration-200 cursor-pointer
            hover:bg-[#CAE8BD] dark:hover:bg-[#212121]
          "
        >
          <img src={searchIcon} alt="Search" className="w-6.25 h-6.25" />
        </button>

      </div>

      {/* 3. Spacer to push Avatar to bottom */}
      <div className="grow" />

      {/* 4. Avatar Section */}
      {/* Design says Y:948. We stick it to bottom with some padding */}
      <div className="pb-6.5"> 
        <button 
          onClick={() => navigate('/profile')}
          className="hover:opacity-80 transition-opacity cursor-pointer"
        >
          <img 
            src={CatAvatar} 
            alt="Profile" 
            className="w-7.5 h-7.5 rounded-full" 
          />
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;