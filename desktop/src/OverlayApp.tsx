import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { CoworkProvider } from './context/CoworkContext';
import { UserProvider } from './context/UserContext';
import { LiveAssistProvider } from './context/LiveAssistContext';
import OverlayRoot from './components/overlay/OverlayRoot';

function OverlayApp() {
  return (
    <ThemeProvider>
      <EnvironmentProvider initialOverlay={true}>
        <UserProvider>
          <CoworkProvider>
            <LiveAssistProvider>
              <OverlayRoot />
            </LiveAssistProvider>
          </CoworkProvider>
        </UserProvider>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default OverlayApp;
