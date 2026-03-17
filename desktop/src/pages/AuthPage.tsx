import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import SignupForm from '../components/auth/SignupForm';
import TitleBar from '../components/TitleBar';
import logoWhite from '../assets/logo-white.svg';
import useIsMobile from '../hooks/useIsMobile';

import gifFire from '../assets/Gifs/motioned-fire.gif';
import gifWheel from '../assets/Gifs/motioned-wheel.gif';
import gifScroll from '../assets/Gifs/motioned-scroll.gif';
import gifLightBulb from '../assets/Gifs/motioned-light-bulb.gif';
import gifRocket from '../assets/Gifs/motioned-rocket.gif';
import gifComputer from '../assets/Gifs/motioned-computer.gif';
import gifChip from '../assets/Gifs/motioned-chip.gif';
import gifMobile from '../assets/Gifs/motioned-mobile.gif';
import gifAI from '../assets/Gifs/motioned-ai.gif';

const timeline = [
  { gif: gifFire, era: 'Dawn of Man' },
  { gif: gifWheel, era: 'Rise of Civilization' },
  { gif: gifScroll, era: 'Rise of Script' },
  { gif: gifLightBulb, era: 'Age of Light' },
  { gif: gifRocket, era: 'Age of Exploration' },
  { gif: gifComputer, era: 'Digital Revolution' },
  { gif: gifChip, era: 'Silicon Age' },
  { gif: gifMobile, era: 'Connected World' },
  { gif: gifAI, era: 'Age of Intelligence' },
];

interface AuthPageProps {
  mode: 'login' | 'signup';
}

const Typewriter = ({ text, speed = 60 }: { text: string; speed?: number }) => {
  const [displayed, setDisplayed] = useState('');

  useEffect(() => {
    setDisplayed('');
    let i = 0;
    const interval = setInterval(() => {
      i++;
      setDisplayed(text.slice(0, i));
      if (i >= text.length) clearInterval(interval);
    }, speed);
    return () => clearInterval(interval);
  }, [text, speed]);

  return <span>{displayed}</span>;
};

const AuthPage = ({ mode }: AuthPageProps) => {
  const navigate = useNavigate();
  const successNavigated = useRef(false);
  const isMobile = useIsMobile();

  const [gifIndex, setGifIndex] = useState(0);
  const [gifPhase, setGifPhase] = useState<'visible' | 'out' | 'in'>('visible');

  // Preload all GIFs
  useEffect(() => {
    timeline.forEach(({ gif }) => {
      const img = new Image();
      img.src = gif;
    });
  }, []);

  // Single-image fade cycle: visible 4s → fade out 600ms → swap → fade in 600ms
  useEffect(() => {
    if (gifPhase === 'visible') {
      const t = setTimeout(() => setGifPhase('out'), 4000);
      return () => clearTimeout(t);
    }
    if (gifPhase === 'out') {
      const t = setTimeout(() => {
        setGifIndex((prev) => (prev + 1) % timeline.length);
        setGifPhase('in');
      }, 600);
      return () => clearTimeout(t);
    }
    if (gifPhase === 'in') {
      const t = setTimeout(() => setGifPhase('visible'), 600);
      return () => clearTimeout(t);
    }
  }, [gifPhase]);

  const handleSuccess = useCallback(() => {
    successNavigated.current = true;
    setTimeout(() => {
      if (successNavigated.current) {
        const telegramRedirect = sessionStorage.getItem('telegram_auth_redirect');
        if (telegramRedirect) {
          sessionStorage.removeItem('telegram_auth_redirect');
          navigate(telegramRedirect, { replace: true });
        } else {
          navigate('/', { replace: true });
        }
      }
    }, 1500);
  }, [navigate]);

  const handleFail = useCallback(() => {}, []);

  const current = timeline[gifIndex];

  return (
    <div className="flex flex-col h-screen w-screen font-family-satoshi bg-[#FAF9F5]">
      <TitleBar showTabs={false} />
      <div className="flex flex-1 overflow-hidden">
        {/* Left Panel — Black Card with GIF Carousel (hidden on mobile) */}
        {!isMobile && (
          <div className="p-4 flex-shrink-0 w-[42%]">
            <div className="relative h-full bg-[#141414] rounded-[24px] flex flex-col items-center justify-center overflow-hidden">
              {/* Logo */}
              <img src={logoWhite} alt="Crux" className="absolute top-6 left-6 h-7" />

              {/* Era : Year — typewriter style */}
              <div
                className="text-white/70 text-sm tracking-widest font-family-satoshi mb-6 h-5 transition-opacity duration-[600ms] ease-in-out"
                style={{ opacity: gifPhase === 'out' ? 0 : 1 }}
              >
                <Typewriter key={gifIndex} text={current.era} speed={50} />
              </div>

              {/* GIF */}
              <div className="relative w-52 h-52">
                <img
                  src={current.gif}
                  alt=""
                  className="w-full h-full object-contain transition-opacity duration-[600ms] ease-in-out"
                  style={{ opacity: gifPhase === 'out' ? 0 : 1 }}
                />
              </div>

              {/* Sumerian Text */}
              <p className="text-white text-sm mt-8 tracking-wider font-family-satoshi">
                ~ 𒊕 𒂔 𒄑𒉋
              </p>
            </div>
          </div>
        )}

        {/* Right Panel — Form */}
        <div className={`flex-1 relative flex items-center justify-center overflow-y-auto ${isMobile ? 'px-5 py-8' : 'px-8'}`}>
          {/* Switch Link — Top Right */}
          <div className={`absolute ${isMobile ? 'top-4 right-5' : 'top-5 right-8'}`}>
            <span className="text-sm text-[#525252] font-family-satoshi">
              {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
              <button
                onClick={() => navigate(mode === 'login' ? '/auth/signup' : '/auth/login')}
                className="text-black font-semibold cursor-pointer hover:underline"
              >
                {mode === 'login' ? 'Sign up' : 'Sign in'}
              </button>
            </span>
          </div>

          {/* Form Container */}
          <div className="w-full max-w-md">
            <h1 className={`font-bold text-black mb-6 font-family-satoshi ${isMobile ? 'text-3xl' : 'text-5xl'}`}>
              {mode === 'login' ? 'Sign In' : 'Sign Up'}
            </h1>
            <p className="text-sm text-black mb-8 font-family-satoshi">
              {mode === 'login' ? 'Sign in with Open account' : 'Create a new account'}
            </p>

            {mode === 'login' ? (
              <LoginForm onSuccess={handleSuccess} onFail={handleFail} />
            ) : (
              <SignupForm onSuccess={handleSuccess} onFail={handleFail} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
