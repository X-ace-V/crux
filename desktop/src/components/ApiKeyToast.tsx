import plusWhiteIcon from '../assets/plus-white.svg';
import plusBlackIcon from '../assets/plus-black.svg';
import { useTheme } from '../context/ThemeContext';

interface ApiKeyToastProps {
  onClose: () => void;
}

const ApiKeyToast = ({ onClose }: ApiKeyToastProps) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    <div className="fixed top-14 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 px-4 py-2.5 rounded-lg border border-red-500 text-red-500 text-xs font-medium font-family-satoshi bg-white dark:bg-[#1e1e1e] animate-fade-in">
      <span>API key is not set</span>
      <button
        onClick={onClose}
        className="ml-1 cursor-pointer hover:opacity-100 opacity-70 transition-opacity"
      >
        <img
          src={isDark ? plusWhiteIcon : plusBlackIcon}
          alt="Close"
          className="w-3 h-3"
          style={{ transform: 'rotate(45deg)' }}
        />
      </button>
    </div>
  );
};

export default ApiKeyToast;
