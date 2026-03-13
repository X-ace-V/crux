import { useTheme, PALETTES, DARK_PALETTES } from '../../context/ThemeContext';

const AppearanceSettings = () => {
  const { paletteId, setPaletteId, darkPaletteId, setDarkPaletteId } = useTheme();

  return (
    <div>
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-2">
        Appearance
      </h2>

      {/* Light mode accent */}
      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Light mode accent color
      </p>
      <div className="flex items-center gap-4 flex-wrap mb-8">
        {PALETTES.map((palette) => {
          const isActive = paletteId === palette.id;
          return (
            <button
              key={palette.id}
              onClick={() => setPaletteId(palette.id)}
              className="flex flex-col items-center gap-2 cursor-pointer group"
            >
              <div
                className={`
                  w-10 h-10 rounded-full transition-all duration-200
                  ${isActive ? 'ring-2 ring-offset-2 ring-offset-light-bg dark:ring-offset-dark-bg' : 'hover:scale-110'}
                `}
                style={{
                  backgroundColor: palette.light[40],
                  ...(isActive ? { boxShadow: `0 0 0 2px ${palette.light[40]}` } : {}),
                }}
              />
              <span className={`
                text-xs font-family-satoshi transition-colors
                ${isActive
                  ? 'text-light-text-primary dark:text-white font-medium'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
                }
              `}>
                {palette.name}
              </span>
            </button>
          );
        })}
      </div>

      {/* Dark mode accent */}
      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Dark mode accent color
      </p>
      <div className="flex items-center gap-4 flex-wrap">
        {DARK_PALETTES.map((palette) => {
          const isActive = darkPaletteId === palette.id;
          return (
            <button
              key={palette.id}
              onClick={() => setDarkPaletteId(palette.id)}
              className="flex flex-col items-center gap-2 cursor-pointer group"
            >
              <div
                className={`
                  w-10 h-10 rounded-full transition-all duration-200
                  ${isActive ? 'ring-2 ring-offset-2 ring-offset-light-bg dark:ring-offset-dark-bg' : 'hover:scale-110'}
                `}
                style={{
                  backgroundColor: palette.dark[40],
                  ...(isActive ? { boxShadow: `0 0 0 2px ${palette.dark[40]}` } : {}),
                }}
              />
              <span className={`
                text-xs font-family-satoshi transition-colors
                ${isActive
                  ? 'text-light-text-primary dark:text-white font-medium'
                  : 'text-light-text-secondary dark:text-dark-text-secondary'
                }
              `}>
                {palette.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default AppearanceSettings;
