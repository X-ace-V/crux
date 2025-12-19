import { useTheme } from '../../context/ThemeContext';

const ThinkingIndicator = () => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  return (
    // Matches the layout structure of MessageBubble (Agent) to ensure alignment
    <div className="flex w-full justify-start mb-6">
      <div 
        className="
          text-base font-bold font-family-satoshi
          bg-clip-text text-transparent
          animate-text-shimmer
        "
        style={{
          backgroundImage: isDark 
            ? 'linear-gradient(to right, #ffffff 0%, #808080 50%, #ffffff 100%)' 
            : 'linear-gradient(to right, #000000 0%, #E7E7E7 50%, #000000 100%)'
        }}
      >
        Thinking
      </div>
    </div>
  );
};

export default ThinkingIndicator;