import { ThemeProvider } from './context/ThemeContext';
import { EnvironmentProvider } from './context/EnvironmentContext';
import { CoworkProvider } from './context/CoworkContext';
import OverlayRoot from './components/overlay/OverlayRoot';

function OverlayApp() {
  return (
    <ThemeProvider>
      <EnvironmentProvider initialOverlay={true}>
        <CoworkProvider>
          <OverlayRoot />
        </CoworkProvider>
      </EnvironmentProvider>
    </ThemeProvider>
  );
}

export default OverlayApp;
