import { useTheme } from '../../context/ThemeContext';
import PinWhite from '../../assets/pin-white.svg';
import PinBlack from '../../assets/pin-black.svg';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';
import AgentWhite from '../../assets/agent-white.svg';
import AgentBlack from '../../assets/agent-black.svg';

interface PlusMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMode: (mode: string) => void;
  onUpload: () => void;
}

const PlusMenu = ({ isOpen, onClose, onSelectMode, onUpload }: PlusMenuProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  if (!isOpen) return null;

  // Colors & Styles based on specs
  const containerBg = isDark ? 'bg-[#212121]' : 'bg-[#ffffff]';
  const borderColor = isDark ? 'border-[#3E3939]/10' : 'border-[#C0B6B6]/10';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-[#3B3B3B]' : 'hover:bg-[#E6FADE]';

  const pinIcon = isDark ? PinWhite : PinBlack;
  const webIcon = isDark ? WebWhite : WebBlack;
  const AgentIcon = isDark ? AgentWhite : AgentBlack;

  const handleWebClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelectMode('web');
    onClose();
  };
  
  const handleAgentClick = () => {
    onSelectMode('agent');
    onClose();
  };

  const handleUploadClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onUpload();
    onClose();
  };

  return (
    <>
      {/* Invisible backdrop to close menu when clicking outside */}
      <div className="fixed inset-0 z-40" onClick={onClose} />

      <div className={`
        absolute bottom-15 left-2.5 w-50 z-50 rounded-xl overflow-hidden
        flex flex-col shadow-lg border-[0.5px]
        ${containerBg} ${borderColor}
      `}>
        
        {/* Upload Files Option */}
        <button 
          onClick={handleUploadClick}
          className={`
            w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
            ${textColor} ${hoverColor} cursor-pointer
          `}
        >
          <img src={pinIcon} alt="Upload" className="w-5 h-5" />
          <span>Upload files</span>
        </button>

        {/* Web Search Option */}
        <button 
          onClick={handleWebClick}
          className={`
            w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
            ${textColor} ${hoverColor} cursor-pointer
          `}
        >
          <img src={webIcon} alt="Web" className="w-5 h-5" />
          <span>Web search</span>
        </button>

        {/* Agent Mode Option */}
        <button 
          onClick={handleAgentClick}
          className={`
            w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
            ${textColor} ${hoverColor} cursor-pointer
          `}
        >
          <img src={AgentIcon} alt="Agent" className="w-5 h-5" />
          <span>Agent mode</span>
        </button>

      </div>
    </>
  );
};

export default PlusMenu;