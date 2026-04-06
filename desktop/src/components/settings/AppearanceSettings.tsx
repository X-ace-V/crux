import { memo } from 'react';
/** Appearance settings — light/dark/auto mode selection and accent colour palette pickers. */

import { useTheme, PALETTES, DARK_PALETTES, FONT_OPTIONS } from '../../context/ThemeContext';
const LightPreviewCard = ({ bubble, circle }: { bubble: string; circle: string }) => (
  <div className="w-full aspect-4/3 rounded-xl overflow-hidden px-2.5 pt-2.5 pb-2 flex flex-col justify-between" style={{ backgroundColor: '#FAF9F5' }}>
    <div className="flex flex-col gap-1">
      <div className="flex justify-end">
        <div className="h-2.5 w-[42%] rounded-full" style={{ backgroundColor: bubble }} />
      </div>
      <div className="flex flex-col gap-0.5">
        <div className="h-0.75 w-[55%] rounded-full" style={{ backgroundColor: '#c4c4c4' }} />
        <div className="h-0.75 w-[40%] rounded-full" style={{ backgroundColor: '#c4c4c4' }} />
      </div>
    </div>
    <div className="relative h-5 rounded-md" style={{ backgroundColor: '#FFFFFF', border: '1px solid #ddd' }}>
      <div className="absolute right-0.5 top-1/2 -translate-y-[10%] rounded-full shrink-0" style={{ width: 8, height: 8, minWidth: 8, minHeight: 8, aspectRatio: '1', backgroundColor: circle }} />
    </div>
  </div>
);

const DarkPreviewCard = ({ bubble, circle }: { bubble: string; circle: string }) => (
  <div className="w-full aspect-4/3 rounded-xl overflow-hidden px-2.5 pt-2.5 pb-2 flex flex-col justify-between" style={{ backgroundColor: '#141414' }}>
    <div className="flex flex-col gap-1">
      <div className="flex justify-end">
        <div className="h-2.5 w-[42%] rounded-full" style={{ backgroundColor: bubble }} />
      </div>
      <div className="flex flex-col gap-0.5">
        <div className="h-0.75 w-[55%] rounded-full" style={{ backgroundColor: '#444' }} />
        <div className="h-0.75 w-[40%] rounded-full" style={{ backgroundColor: '#444' }} />
      </div>
    </div>
    <div className="relative h-5 rounded-md" style={{ backgroundColor: '#212121' }}>
      <div className="absolute right-0.5 top-1/2 -translate-y-[10%] rounded-full shrink-0" style={{ width: 8, height: 8, minWidth: 8, minHeight: 8, aspectRatio: '1', backgroundColor: circle }} />
    </div>
  </div>
);

const LightModePreview = () => (
  <LightPreviewCard bubble="#CAE8BD" circle="#b9e0a6" />
);

const DarkModePreview = () => (
  <DarkPreviewCard bubble="#3B3B3B" circle="#FFFFFF" />
);

const AutoModePreview = () => (
  <div className="w-full aspect-4/3 rounded-xl overflow-hidden relative">
    {/* Light half — clipped to left 50% */}
    <div className="absolute inset-0" style={{ clipPath: 'inset(0 50% 0 0)' }}>
      <LightPreviewCard bubble="#CAE8BD" circle="#b9e0a6" />
    </div>
    {/* Dark half — clipped to right 50% */}
    <div className="absolute inset-0" style={{ clipPath: 'inset(0 0 0 50%)' }}>
      <DarkPreviewCard bubble="#3B3B3B" circle="#FFFFFF" />
    </div>
  </div>
);

const CardWrapper = ({ isActive, ringColor, onClick, children, label }: {
  isActive: boolean;
  ringColor: string;
  onClick: () => void;
  children: React.ReactNode;
  label: string;
}) => (
  <button
    onClick={onClick}
    className="flex flex-col items-center gap-2 cursor-pointer w-full"
  >
    <div
      className={`
        w-full rounded-xl overflow-hidden transition-all duration-200
        ${isActive ? '' : 'hover:scale-[1.03] border border-[#d4d4d4] dark:border-[#3B3B3B]'}
      `}
      style={isActive ? { outline: `2px solid ${ringColor}`, outlineOffset: '2px' } : {}}
    >
      {children}
    </div>
    <span className={`
      text-xs font-family-satoshi transition-colors
      ${isActive
        ? 'text-light-text-primary dark:text-white font-semibold'
        : 'text-light-text-secondary dark:text-dark-text-secondary'
      }
    `}>
      {label}
    </span>
  </button>
);

const FontPreviewCard = ({ fontFamily, isDark }: { fontFamily: string; isDark: boolean }) => (
  <div
    className="w-full aspect-4/3 rounded-xl overflow-hidden flex items-center justify-center"
    style={{ backgroundColor: isDark ? '#1e1e1e' : '#f0f0f0' }}
  >
    <span
      className="text-3xl font-medium"
      style={{ fontFamily, color: isDark ? '#e0e0e0' : '#1a1a1a' }}
    >
      Aa
    </span>
  </div>
);

const AppearanceSettings = () => {
  const { themeMode, setThemeMode, paletteId, setPaletteId, darkPaletteId, setDarkPaletteId, fontId, setFontId, theme } = useTheme();
  const isDark = theme === 'dark';

  const themeModes = [
    { key: 'light' as const, label: 'Light', preview: <LightModePreview /> },
    { key: 'system' as const, label: 'Auto', preview: <AutoModePreview /> },
    { key: 'dark' as const, label: 'Dark', preview: <DarkModePreview /> },
  ];

  return (
    <div>
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-6">
        Appearance
      </h2>

      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Color mode
      </p>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 p-1 mb-10">
        {themeModes.map((mode) => (
          <CardWrapper
            key={mode.key}
            isActive={themeMode === mode.key}
            ringColor={isDark ? '#5A9CF8' : '#5A9CF8'}
            onClick={() => setThemeMode(mode.key)}
            label={mode.label}
          >
            {mode.preview}
          </CardWrapper>
        ))}
      </div>

      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Light mode accent color
      </p>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 p-1 mb-10">
        {PALETTES.map((palette) => (
          <CardWrapper
            key={palette.id}
            isActive={paletteId === palette.id}
            ringColor={palette.light[40]}
            onClick={() => setPaletteId(palette.id)}
            label={palette.name}
          >
            <LightPreviewCard bubble={palette.light[30]} circle={palette.light[40]} />
          </CardWrapper>
        ))}
      </div>

      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Dark mode accent color
      </p>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 p-1 mb-10">
        {DARK_PALETTES.map((palette) => (
          <CardWrapper
            key={palette.id}
            isActive={darkPaletteId === palette.id}
            ringColor={palette.dark[40] === '#FFFFFF' && !isDark ? '#888888' : palette.dark[40]}
            onClick={() => setDarkPaletteId(palette.id)}
            label={palette.name}
          >
            <DarkPreviewCard bubble={palette.dark[30]} circle={palette.dark[40]} />
          </CardWrapper>
        ))}
      </div>

      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Chat font
      </p>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 p-1">
        {FONT_OPTIONS.map((font) => (
          <CardWrapper
            key={font.id}
            isActive={fontId === font.id}
            ringColor={isDark ? '#5A9CF8' : '#5A9CF8'}
            onClick={() => setFontId(font.id)}
            label={font.name}
          >
            <FontPreviewCard fontFamily={font.family} isDark={isDark} />
          </CardWrapper>
        ))}
      </div>
    </div>
  );
};

export default memo(AppearanceSettings);
