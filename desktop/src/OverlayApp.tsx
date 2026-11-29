import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { UserProvider } from './context/UserContext';
import { BillingProvider } from './context/BillingContext';
import { LiveAssistProvider } from './context/LiveAssistContext';
import OverlayRoot from './components/overlay/OverlayRoot';

// The overlay window runs in its own Electron BrowserWindow with a
// standalone React tree — no navigation happens here, but BillingProvider's
// promptUpgrade() calls useNavigate, so we still need a Router in the tree.
// MemoryRouter keeps everything in memory so nothing hits the URL bar, and
// stray navigate() calls from 402 interceptors no-op visually instead of
// crashing the overlay.
function OverlayApp() {
  return (
    <MemoryRouter>
      <ThemeProvider>
        <EnvironmentProvider initialOverlay={true}>
          <UserProvider>
            <BillingProvider>
              <WorkspaceProvider>
                <LiveAssistProvider>
                  <OverlayRoot />
                </LiveAssistProvider>
              </WorkspaceProvider>
            </BillingProvider>
          </UserProvider>
        </EnvironmentProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

export default OverlayApp;
