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

/* Surface previews — miniature shell. Solid shows the current opaque
   theme. Glass hints at "desktop wallpaper through window" with a
   neutral mid-tone gradient (NOT accent-tinted — accents stay on
   buttons / hovers / selections, never on the backdrop). */
const SolidPreviewCard = ({ isDark, accent, accentSurface }: { isDark: boolean; accent: string; accentSurface: string }) => (
  <div
    className="w-full aspect-4/3 rounded-xl overflow-hidden flex"
    style={{ backgroundColor: isDark ? '#141414' : '#FAF9F5' }}
  >
    <div
      className="w-1/4 h-full"
      style={{ backgroundColor: isDark ? '#141414' : '#FAF9F5', borderRight: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}` }}
    />
    <div className="flex-1 flex flex-col justify-end p-1.5 gap-1">
      <div className="h-1.5 w-[70%] self-end rounded-full" style={{ backgroundColor: accentSurface }} />
      <div className="h-3 w-full rounded-md flex items-center justify-end pr-0.5" style={{ backgroundColor: isDark ? '#212121' : '#FFFFFF' }}>
        <div className="rounded-full" style={{ width: 6, height: 6, backgroundColor: accent }} />
      </div>
    </div>
  </div>
);

/* Glass preview — minimal, no literal wallpaper. A subtle cool radial
   wash on a dark base reads as "frost" without the loud purple/teal
   gradient that felt out of place. Top-edge highlight + soft white
   inner border give the glass edge. Apple-blue dot is the only accent. */
const GlassPreviewCard = () => (
  <div
    className="w-full aspect-4/3 rounded-xl overflow-hidden flex relative"
    style={{
      backgroundImage: [
        'radial-gradient(80% 60% at 20% 0%, rgba(120, 140, 180, 0.22), transparent 60%)',
        'radial-gradient(80% 60% at 100% 100%, rgba(90, 70, 120, 0.18), transparent 60%)',
        'linear-gradient(135deg, #1c2030 0%, #131722 100%)',
      ].join(', '),
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.10), inset 0 0 0 1px rgba(255,255,255,0.04)',
    }}
  >
    <div
      className="w-1/4 h-full"
      style={{
        backgroundColor: 'rgba(255, 255, 255, 0.03)',
        borderRight: '1px solid rgba(255,255,255,0.06)',
      }}
    />
    <div className="flex-1 flex flex-col justify-end p-1.5 gap-1">
      <div
        className="h-1.5 w-[70%] self-end rounded-full"
        style={{ backgroundColor: 'rgba(10, 132, 255, 0.35)' }}
      />
      <div
        className="h-3 w-full rounded-md flex items-center justify-end pr-0.5"
        style={{
          backgroundColor: 'rgba(255, 255, 255, 0.05)',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)',
        }}
      >
        <div className="rounded-full" style={{ width: 6, height: 6, backgroundColor: '#0A84FF' }} />
      </div>
    </div>
  </div>
);

const AppearanceSettings = () => {
  const { themeMode, setThemeMode, paletteId, setPaletteId, darkPaletteId, setDarkPaletteId, fontId, setFontId, theme, surface, setSurface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';

  // Resolve the active palette for the Solid preview card. Glass preview is
  // self-contained and ignores the user's accent.
  const activeLightPalette = PALETTES.find((p) => p.id === paletteId) || PALETTES[0];
  const activeDarkPalette = DARK_PALETTES.find((p) => p.id === darkPaletteId) || DARK_PALETTES[0];
  const previewShades = isDark ? activeDarkPalette.dark : activeLightPalette.light;
  // Surface-card selection ring: Apple blue when Glass is active so the
  // ring matches what the user is selecting; otherwise track the active
  // accent. dark-default's "accent" is pure white — soften to gray so the
  // outline is actually visible against the white card background.
  const safeRing = isGlass
    ? '#0A84FF'
    : previewShades[40] === '#FFFFFF' ? '#888888' : previewShades[40];

  // Dim wrapper for sections whose values Glass overrides (Color mode, both
  // accent palettes). Keeps them readable so users see what their previous
  // choice was, but disables interaction so it's clear they're inert.
  const inertCls = isGlass ? 'opacity-40 pointer-events-none select-none' : '';

  const themeModes = [
    { key: 'light' as const, label: 'Light', preview: <LightModePreview /> },
    { key: 'system' as const, label: 'Auto', preview: <AutoModePreview /> },
    { key: 'dark' as const, label: 'Dark', preview: <DarkModePreview /> },
  ];

  const surfaceOptions = [
    {
      key: 'solid' as const,
      label: 'Solid',
      preview: <SolidPreviewCard isDark={isDark} accent={previewShades[40]} accentSurface={previewShades[30]} />,
    },
    {
      key: 'glass' as const,
      label: 'Glass',
      preview: <GlassPreviewCard />,
    },
  ];

  return (
    <div>
      <h2 className="text-md font-semibold text-black dark:text-white font-family-satoshi mb-6">
        Appearance
      </h2>

      <div className={inertCls}>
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
      </div>

      <p className="text-sm text-[#808080] dark:text-dark-text-secondary font-family-satoshi mb-4">
        Surface
      </p>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 p-1 mb-2">
        {surfaceOptions.map((opt) => (
          <CardWrapper
            key={opt.key}
            isActive={surface === opt.key}
            ringColor={safeRing}
            onClick={() => setSurface(opt.key)}
            label={opt.label}
          >
            {opt.preview}
          </CardWrapper>
        ))}
      </div>
      <div className="mb-8" />

      <div className={inertCls}>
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
