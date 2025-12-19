import { useState } from 'react';
import { useTheme } from '../../context/ThemeContext';

// Import all 4 icon variations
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
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000); // Reset after 2s
    } catch (err) {
      console.error('Failed to copy!', err);
    }
  };

  // Logic to determine which icon to show
  // 1. If Copied: Show Check (White for Dark, Black for Light)
  // 2. If Idle: Show Copy (White for Dark, Black/Default for Light)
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
    >
      <img 
        src={iconSrc} 
        alt="Copy" 
        // Increased size slightly to 18px for better visibility as requested, 
        // or keep 16px if preferred. opacity-100 to ensure visibility.
        className="w-[14px] h-[14px] opacity-70 hover:opacity-100 transition-opacity" 
      />
    </button>
  );
};

export default CopyButton;