const TitleBar = () => {
  const handleMinimize = () => window.electronAPI?.minimizeWindow();
  const handleMaximize = () => window.electronAPI?.maximizeWindow();
  const handleClose = () => window.electronAPI?.closeWindow();

  return (
    <div
      className="h-8 bg-[#1a1a1a] flex items-center justify-between select-none relative"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {/* Top resize strip — allows the north resize handle to work through the drag region */}
      <div
        className="absolute top-0 left-0 right-0 h-[6px]"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      />

      {/* Left: Title */}
      <div className="pl-4 text-white text-sm">
        Crux
      </div>

      {/* Right: Window Controls */}
      <div 
        className="flex h-full"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {/* Minimize */}
        <button
          onClick={handleMinimize}
          className="w-12 h-full flex items-center justify-center hover:bg-white/10 transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect fill="#ffffff" y="5" width="12" height="1" />
          </svg>
        </button>

        {/* Maximize */}
        <button
          onClick={handleMaximize}
          className="w-12 h-full flex items-center justify-center hover:bg-white/10 transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect fill="none" stroke="#ffffff" x="0.5" y="0.5" width="11" height="11" />
          </svg>
        </button>

        {/* Close */}
        <button
          onClick={handleClose}
          className="w-12 h-full flex items-center justify-center hover:bg-red-500 transition-colors"
        >
          <svg width="12" height="12" viewBox="0 0 12 12">
            <line stroke="#ffffff" x1="0" y1="0" x2="12" y2="12" />
            <line stroke="#ffffff" x1="12" y1="0" x2="0" y2="12" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default TitleBar;