import { useState, useCallback, useEffect } from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import OverlayInputBox from './OverlayInputBox';
import OverlaySettingsBar from './OverlaySettingsBar';
import OverlayResponseBox from './OverlayResponseBox';

const OverlayRoot = () => {
  const { setOverlayMode } = useEnvironment();
  const [showResponseBox, setShowResponseBox] = useState(true);
  const [inputHovered, setInputHovered] = useState(false);

  // Make the document body transparent so the Electron window shows through
  useEffect(() => {
    const body = document.body;
    const html = document.documentElement;
    body.style.background = 'transparent';
    html.style.background = 'transparent';

    // Also hide the root app div background
    const appRoot = document.getElementById('root');
    if (appRoot) appRoot.style.background = 'transparent';

    return () => {
      body.style.background = '';
      html.style.background = '';
      if (appRoot) appRoot.style.background = '';
    };
  }, []);

  // Electron mouse forwarding:
  // Main process sets ignoreMouseEvents(true, {forward: true}).
  // We re-enable mouse capture when cursor enters a visible overlay element,
  // and disable it again when it leaves (so clicks pass to apps beneath).
  useEffect(() => {
    if (!window.electronAPI?.setIgnoreMouseEvents) return;

    const handleMouseEnter = () => {
      window.electronAPI?.setIgnoreMouseEvents?.(false);
    };
    const handleMouseLeave = () => {
      window.electronAPI?.setIgnoreMouseEvents?.(true, { forward: true });
    };

    const root = document.getElementById('overlay-root');
    if (!root) return;

    const interactiveEls = root.querySelectorAll('[data-overlay-interactive]');
    interactiveEls.forEach((el) => {
      el.addEventListener('mouseenter', handleMouseEnter);
      el.addEventListener('mouseleave', handleMouseLeave);
    });

    return () => {
      interactiveEls.forEach((el) => {
        el.removeEventListener('mouseenter', handleMouseEnter);
        el.removeEventListener('mouseleave', handleMouseLeave);
      });
    };
  });

  const handleSwitchToDesktop = useCallback(() => {
    setOverlayMode(false);
  }, [setOverlayMode]);

  return (
    <div id="overlay-root" className="fixed inset-0 z-[9999] pointer-events-none" style={{ background: 'transparent' }}>
      {/* Input box (always visible) */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayInputBox onHoverChange={setInputHovered} />
      </div>

      {/* Settings bar (visible on hover) */}
      <div
        className={`
          pointer-events-auto fixed z-[9999]
          transition-opacity duration-200
          ${inputHovered ? 'opacity-100' : 'opacity-0 pointer-events-none'}
        `}
        style={{
          bottom: 16,
          left: '50%',
          transform: 'translateX(-50%)',
        }}
        data-overlay-interactive
        onMouseEnter={() => setInputHovered(true)}
        onMouseLeave={() => setInputHovered(false)}
      >
        <OverlaySettingsBar
          isVisible={true}
          showResponseBox={showResponseBox}
          onToggleResponseBox={() => setShowResponseBox(prev => !prev)}
          onSwitchToDesktop={handleSwitchToDesktop}
        />
      </div>

      {/* Response box */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayResponseBox isVisible={showResponseBox} />
      </div>
    </div>
  );
};

export default OverlayRoot;
