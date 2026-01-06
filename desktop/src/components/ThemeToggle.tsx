import { useTheme } from '../context/ThemeContext';
import LightThemeIcon from '../assets/light-theme-white.svg'; // The sun icon
import DarkThemeIcon from '../assets/night-mode.svg'; // The moon icon

const ThemeToggle = () => {
  const { theme, toggleTheme } = useTheme();
  
  // Logic: 
  // If Dark Mode -> Show Sun icon (to switch to light)
  // If Light Mode -> Show Moon icon (to switch to dark)
  
  // Note: Check your assets. Usually 'light-theme-white.svg' implies the icon is white (for dark background).
  // In Light mode, you need a black icon or the night-mode icon.
  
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