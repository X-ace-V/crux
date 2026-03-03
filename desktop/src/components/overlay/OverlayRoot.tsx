import { useState, useCallback, useEffect } from 'react';
import { useEnvironment } from '../../context/EnvironmentContext';
import OverlayInputBox from './OverlayInputBox';
import OverlayResponseBox from './OverlayResponseBox';

const OverlayRoot = () => {
  const { setOverlayMode } = useEnvironment();
  const [showResponseBox, setShowResponseBox] = useState(true);

  // Make the document body transparent so the Electron window shows through
  useEffect(() => {
    const body = document.body;
    const html = document.documentElement;
    body.style.background = 'transparent';
    html.style.background = 'transparent';

    const appRoot = document.getElementById('root');
    if (appRoot) appRoot.style.background = 'transparent';

    return () => {
      body.style.background = '';
      html.style.background = '';
      if (appRoot) appRoot.style.background = '';
    };
  }, []);

  // Electron mouse forwarding — use a global approach with MutationObserver
  // to handle both static and dynamically added interactive elements (menus, dialogs)
  useEffect(() => {
    if (!window.electronAPI?.setIgnoreMouseEvents) return;

    const handleMouseEnter = () => {
      window.electronAPI?.setIgnoreMouseEvents?.(false);
    };
    const handleMouseLeave = () => {
      window.electronAPI?.setIgnoreMouseEvents?.(true, { forward: true });
    };

    const attachListeners = (el: Element) => {
      el.addEventListener('mouseenter', handleMouseEnter);
      el.addEventListener('mouseleave', handleMouseLeave);
    };
    const detachListeners = (el: Element) => {
      el.removeEventListener('mouseenter', handleMouseEnter);
      el.removeEventListener('mouseleave', handleMouseLeave);
    };

    // Attach to all current interactive elements
    const getAll = () => document.querySelectorAll('[data-overlay-interactive]');
    getAll().forEach(attachListeners);

    // Watch for new interactive elements (menus/dialogs appearing)
    const observer = new MutationObserver(() => {
      getAll().forEach((el) => {
        if (!(el as any).__overlayBound) {
          attachListeners(el);
          (el as any).__overlayBound = true;
        }
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      getAll().forEach(detachListeners);
    };
  }, []);

  const handleSwitchToDesktop = useCallback(() => {
    setOverlayMode(false);
  }, [setOverlayMode]);

  return (
    <div id="overlay-root" className="fixed inset-0 z-9999 pointer-events-none" style={{ background: 'transparent' }}>
      {/* Input box + settings bar (attached together) */}
      <div className="pointer-events-auto" data-overlay-interactive>
        <OverlayInputBox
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
