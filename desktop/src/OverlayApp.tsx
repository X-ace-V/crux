import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { CoworkProvider } from './context/CoworkContext';
import { UserProvider } from './context/UserContext';
import { BillingProvider } from './context/BillingContext';
import { LiveAssistProvider } from './context/LiveAssistContext';
import OverlayRoot from './components/overlay/OverlayRoot';
import OverlayAnswerRoot from './components/overlay/OverlayAnswerRoot';

// The overlay window runs in its own Electron BrowserWindow with a
// standalone React tree — no navigation happens here, but BillingProvider's
// promptUpgrade() calls useNavigate, so we still need a Router in the tree.
// MemoryRouter keeps everything in memory so nothing hits the URL bar, and
// stray navigate() calls from 402 interceptors no-op visually instead of
// crashing the overlay.
function OverlayApp({ panel = 'control' }: { panel?: string }) {
  // The answer window renders only the response box; the control window renders
  // the pill + menus + everything else. Both share the same provider stack so
  // each loads the active session (via overlay-activate) and streams it.
  const Root = panel === 'answer' ? OverlayAnswerRoot : OverlayRoot;
  return (
    <MemoryRouter>
      <ThemeProvider>
        <EnvironmentProvider initialOverlay={true}>
          <UserProvider>
            <BillingProvider>
              <CoworkProvider>
                <LiveAssistProvider>
                  <Root />
                </LiveAssistProvider>
              </CoworkProvider>
            </BillingProvider>
          </UserProvider>
        </EnvironmentProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

export default OverlayApp;
