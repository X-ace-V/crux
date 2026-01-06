import { useTheme } from '../../context/ThemeContext';
import PinWhite from '../../assets/pin-white.svg';
import PinBlack from '../../assets/pin-black.svg';
import WebWhite from '../../assets/web-white.svg';
import WebBlack from '../../assets/web-black.svg';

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
  const borderColor = isDark ? 'border-[#3E3939]' : 'border-[#C0B6B6]';
  const dividerColor = isDark ? 'bg-[#3E3939]' : 'bg-[#C0B6B6]';
  const textColor = isDark ? 'text-white' : 'text-[#3D3D3A]';
  const hoverColor = isDark ? 'hover:bg-[#3E3939]/50' : 'hover:bg-[#F2F2F2]';

  const pinIcon = isDark ? PinWhite : PinBlack;
  const webIcon = isDark ? WebWhite : WebBlack;

  const handleWebClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelectMode('web');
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
        absolute bottom-[60px] left-[10px] w-[200px] z-50 rounded-xl overflow-hidden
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
          <img src={pinIcon} alt="Upload" className="w-[25px] h-[25px]" />
          <span>Upload files</span>
        </button>

        {/* Divider */}
        <div className={`w-full h-[0.5px] ${dividerColor}`} />

        {/* Web Search Option */}
        <button 
          onClick={handleWebClick}
          className={`
            w-full px-4 py-3 flex items-center gap-3 transition-colors text-sm font-family-satoshi
            ${textColor} ${hoverColor} cursor-pointer
          `}
        >
          <img src={webIcon} alt="Web" className="w-[25px] h-[25px]" />
          <span>Web search</span>
        </button>

      </div>
    </>
  );
};

export default PlusMenu;