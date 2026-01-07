import { useTheme } from '../../context/ThemeContext';

// Icons - Dark Mode (White)
import InstantWhite from '../../assets/instant-white.svg';
import AcademicWhite from '../../assets/academic-white.svg';
import DeepWhite from '../../assets/deep-white.svg';
import FinanceWhite from '../../assets/finance-white.svg';

// Icons - Light Mode (Dark)
import InstantDark from '../../assets/instant-black.svg'; // Assuming -black based on file tree, or -dark per prompt. Using variable to map.
import AcademicDark from '../../assets/academic-black.svg';
import DeepDark from '../../assets/deep-black.svg';
import FinanceDark from '../../assets/finance-black.svg';

// NOTE: Ensure these specific filenames exist in your assets folder as requested.
// If your file tree actually uses 'black' suffix (e.g. academic-black.svg), please rename the import accordingly.

interface SearchModeMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (mode: string) => void;
  currentMode: string;
}

const SearchModeMenu = ({ isOpen, onClose, onSelect, currentMode }: SearchModeMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  if (!isOpen) return null;

  // --- Styles matching PlusMenu ---
  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]' : 'border-[#C0B6B6]';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-[#3E3939]/50' : 'hover:bg-[#F2F2F2]';

  // --- Data ---
  const modes = [
    { id: 'instant', label: 'Instant', icon: isDark ? InstantWhite : InstantDark },
    { id: 'deep', label: 'Deep Search', icon: isDark ? DeepWhite : DeepDark },
    { id: 'finance', label: 'Finance', icon: isDark ? FinanceWhite : FinanceDark },
    { id: 'academic', label: 'Academic', icon: isDark ? AcademicWhite : AcademicDark },
  ];

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 z-40" onClick={onClose} />

      {/* Menu Container */}
      <div className={`
        absolute bottom-15 left-32 w-45 z-50 rounded-xl overflow-hidden
        flex flex-col shadow-lg border-[0.5px] py-1
        ${containerBg} ${borderColor}
      `}>
        
        {modes.map((mode) => {
            const isActive = currentMode === mode.id;
            return (
                <button 
                    key={mode.id}
                    onClick={() => { onSelect(mode.id); onClose(); }}
                    className={`
                        w-full px-4 py-2.5 flex items-center gap-3 transition-colors text-sm font-family-satoshi
                        ${textColor} ${hoverColor} cursor-pointer
                        ${isActive ? 'opacity-100 font-medium' : 'opacity-70'}
                    `}
                >
                    <img src={mode.icon} alt={mode.label} className="w-5 h-5" />
                    <span>{mode.label}</span>
                </button>
            );
        })}

      </div>
    </>
  );
};

export default SearchModeMenu;