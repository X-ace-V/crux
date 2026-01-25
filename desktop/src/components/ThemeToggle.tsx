import { useTheme } from '../context/ThemeContext';
import LightThemeIcon from '../assets/light-theme-white.svg';
import DarkThemeIcon from '../assets/night-mode.svg';

const ThemeToggle = () => {
  const { theme, toggleTheme } = useTheme();
  
  return (
    <button 
      onClick={toggleTheme}
      className="w-5 h-5 flex items-center justify-center hover:opacity-80 transition-opacity cursor-pointer"
    >
      {theme === 'dark' ? (
        <img src={LightThemeIcon} alt="Switch to Light" className="w-5 h-5" />
      ) : (
        <img src={DarkThemeIcon} alt="Switch to Dark" className="w-5 h-5" />
      )}
    </button>
  );
};

export default ThemeToggle;