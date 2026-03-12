import { useState, useEffect } from 'react';

const MOBILE_BREAKPOINT = 768;
const DESKTOP_BREAKPOINT = 1024;

const useIsMobile = () => {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < MOBILE_BREAKPOINT);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return isMobile;
};

// Returns true when viewport is < 1024px (mobile + tablet)
// Use this for layouts where side-by-side panels shouldn't be shown
export const useIsCompact = () => {
  const [isCompact, setIsCompact] = useState(() => window.innerWidth < DESKTOP_BREAKPOINT);

  useEffect(() => {
    const handleResize = () => {
      setIsCompact(window.innerWidth < DESKTOP_BREAKPOINT);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return isCompact;
};

export default useIsMobile;
