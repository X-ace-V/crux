import { useTheme } from '../../context/ThemeContext';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';

interface AtMentionsDropdownProps {
  onSelect: (mode: string) => void;
  onClose: () => void;
}

const AtMentionsDropdown = ({ onSelect, onClose }: AtMentionsDropdownProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]' : 'border-[#C0B6B6]';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-[#3E3939]/50' : 'hover:bg-[#F2F2F2]';
  
  const webIcon = isDark ? WebWhite : WebBlack;

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      
      <div className={`
        absolute bottom-[60px] left-[20px] w-[220px] z-50 rounded-xl overflow-hidden
        shadow-lg border-[0.5px] flex flex-col py-1
        ${containerBg} ${borderColor}
      `}>
        <div className={`px-3 py-2 text-xs font-bold text-gray-500 uppercase tracking-wider`}>
            Agents
        </div>
        
        <button 
          onClick={() => onSelect('web')}
          className={`
            w-full px-3 py-2 flex items-center gap-3 transition-colors text-sm font-family-satoshi
            ${textColor} ${hoverColor} cursor-pointer
          `}
        >
          <img src={webIcon} alt="Web" className="w-[20px] h-[20px]" />
          <span>Web search</span>
        </button>
      </div>
    </>
  );
};

export default AtMentionsDropdown;