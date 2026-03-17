import CatAvatar from '../../assets/cat-avatar.svg';
import { useTabs } from '../../context/TabContext';

interface SidebarFooterProps {
  isExpanded: boolean;
}

const SidebarFooter = ({ isExpanded }: SidebarFooterProps) => {
  const { openSettingsTab } = useTabs();

  const handleProfile = (e: React.MouseEvent) => {
    e.stopPropagation();
    openSettingsTab('general');
  };

  return (
    <div className="w-full px-2 pb-2"> 
      <button 
        onClick={handleProfile}
        className="
          flex items-center w-full h-10 rounded-lg
          transition-colors duration-200 cursor-pointer
          hover:bg-accent-hover dark:hover:bg-accent-dark-tint
        "
      >
        {/* Icon Anchor */}
        <div className="w-8 flex items-center justify-center shrink-0">
          <img src={CatAvatar} alt="Profile" className="w-6.25 h-6.25 rounded-full" />
        </div>
        
        {/* Text Details */}
        <div className={`
          flex flex-col items-start overflow-hidden whitespace-nowrap ml-2
          transition-all duration-300 ease-in-out
          ${isExpanded ? 'opacity-100 max-w-37.5' : 'opacity-0 max-w-0'}
        `}>
          <span className="text-sm font-family-satoshi font-medium text-black dark:text-white">
            John Doe
          </span>
          <span className="text-xs text-gray-500">Free Plan</span>
        </div>
      </button>
    </div>
  );
};

export default SidebarFooter;