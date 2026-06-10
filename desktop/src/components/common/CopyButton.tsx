import { useState, memo} from 'react';
import { useTheme } from '../../context/ThemeContext';
import { copyToClipboard } from '../../utils/clipboard';

import CopyBlack from '../../assets/copy.svg';
import CopyWhite from '../../assets/copy-white.svg';
import CheckBlack from '../../assets/check-black.svg';
import CheckWhite from '../../assets/check-white.svg';

interface CopyButtonProps {
  text: string;
  className?: string;
}

const CopyButton = ({ text, className = '' }: CopyButtonProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [isCopied, setIsCopied] = useState(false);

  const handleCopy = async () => {
    const copied = await copyToClipboard(text);
    if (!copied) {
      console.error('Failed to copy to clipboard');
      return;
    }
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  // Logic to determine which icon to show
  let iconSrc;
  if (isCopied) {
    iconSrc = isDark ? CheckWhite : CheckBlack;
  } else {
    iconSrc = isDark ? CopyWhite : CopyBlack;
  }

  return (
    <button
      onClick={handleCopy}
      className={`flex items-center justify-center transition-all duration-200 cursor-pointer ${className}`}
      aria-label={isCopied ? "Copied" : "Copy to clipboard"}
      title={isCopied ? "Copied" : "Copy"}
    >
      <img 
        src={iconSrc} 
        alt="Copy" 
        className="w-3.5 h-3.5 opacity-70 hover:opacity-100 transition-opacity" 
      />
    </button>
  );
};

export default memo(CopyButton);