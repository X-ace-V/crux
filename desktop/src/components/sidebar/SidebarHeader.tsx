import { useTheme } from '../../context/ThemeContext';
import LogoWhite from '../../assets/logo-white.svg';
import LogoBlack from '../../assets/logo-black.svg';
import CollapseWhite from '../../assets/collapse-white.svg'; 
import CollapseBlack from '../../assets/collapse-black.svg'; 

interface SidebarHeaderProps {
  isExpanded: boolean;
  onCollapse: (e: React.MouseEvent) => void;
}

const SidebarHeader = ({ isExpanded, onCollapse }: SidebarHeaderProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  
  const logo = isDark ? LogoWhite : LogoBlack;
  const collapseIcon = isDark ? CollapseWhite : CollapseBlack;

  return (
    <div className="flex items-center pt-4.75 mb-6 min-h-10">
      
      {/* Anchor: This container stays w-11.5 so the logo never moves horizontally */}
      <div className="w-11.5 flex justify-center shrink-0">
        <img src={logo} alt="Logo" className="w-5 h-7.5" />
      </div>
      
      {/* Collapse Icon - Fades in */}
      <div className={`
        flex-1 flex justify-end pr-3 transition-opacity duration-300 delay-100
        ${isExpanded ? 'opacity-100' : 'opacity-0 pointer-events-none'}
      `}>
        <button 
          onClick={onCollapse}
          className="p-1.5 hover:bg-[#CAE8BD] dark:hover:bg-dark-circle-bg rounded-lg transition-colors cursor-pointer"
        >
          <img src={collapseIcon} alt="Collapse" className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};

export default SidebarHeader;