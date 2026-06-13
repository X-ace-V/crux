/**
 * Left-hand visual panel shared by every auth screen (login/signup, forgot/set
 * password, verify email). Renders a sparse, animated white dithered field on
 * the dark card with the Crux logo. Self-measures so the WebGL backing store
 * matches the on-screen box at any window size.
 */

import { useEffect, useRef, useState } from 'react';
import logoWhite from '../../assets/logo-white.svg';
import { DitheringShader } from './DitheringShader';

const AuthVisualPanel = () => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState({ width: 600, height: 800 });

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const update = () => {
      const { width, height } = el.getBoundingClientRect();
      setCardSize({
        width: Math.max(160, Math.floor(width)),
        height: Math.max(160, Math.floor(height)),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={cardRef} className="auth-visual-panel relative h-full bg-[#141414] rounded-3xl overflow-hidden">
      <DitheringShader
        width={cardSize.width}
        height={cardSize.height}
        shape="simplex"
        type="random"
        colorBack="#141414"
        colorFront="#ffffff"
        pxSize={2}
        speed={0.6}
        minCoverage={0.04}
        maxCoverage={0.22}
        className="absolute inset-0"
        style={{ width: '100%', height: '100%' }}
      />
      <img src={logoWhite} alt="Crux" className="absolute top-6 left-6 h-7 z-10" />
    </div>
  );
};

export default AuthVisualPanel;
