import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { CoworkProvider } from './context/CoworkContext';
import { UserProvider } from './context/UserContext';
import OverlayRoot from './components/overlay/OverlayRoot';

function OverlayApp() {
  return (
    <ThemeProvider>
      <EnvironmentProvider initialOverlay={true}>
        <UserProvider>
          <CoworkProvider>
            <OverlayRoot />
          </CoworkProvider>
        </UserProvider>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default OverlayApp;
