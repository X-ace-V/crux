import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import SignupForm from '../components/auth/SignupForm';
import TitleBar from '../components/TitleBar';
import logoWhite from '../assets/logo-white.svg';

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
  { gif: gifFire, year: '400,000 BC', era: 'Dawn of Man' },
  { gif: gifWheel, year: '3500 BC', era: 'Rise of Civilization' },
  { gif: gifScroll, year: '2600 BC', era: 'Rise of Script' },
  { gif: gifLightBulb, year: '1879', era: 'Age of Light' },
  { gif: gifRocket, year: '1926', era: 'Age of Exploration' },
  { gif: gifComputer, year: '1945', era: 'Digital Revolution' },
  { gif: gifChip, year: '1958', era: 'Silicon Age' },
  { gif: gifMobile, year: '1973', era: 'Connected World' },
  { gif: gifAI, year: '2022', era: 'Age of Intelligence' },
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
        {/* Left Panel — Black Card with GIF Carousel */}
        <div className="p-4 flex-shrink-0 w-[42%]">
          <div className="relative h-full bg-[#141414] rounded-[24px] flex flex-col items-center justify-center overflow-hidden">
            {/* Logo */}
            <img src={logoWhite} alt="Crux" className="absolute top-6 left-6 h-7" />

            {/* Era : Year — typewriter style */}
            <div
              className="text-white/70 text-sm tracking-widest font-family-satoshi mb-6 h-5 transition-opacity duration-[600ms] ease-in-out"
              style={{ opacity: gifPhase === 'out' ? 0 : 1 }}
            >
              <Typewriter key={gifIndex} text={`${current.era} : ${current.year}`} speed={50} />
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

        {/* Right Panel — Form */}
        <div className="flex-1 relative flex items-center justify-center px-8">
          {/* Switch Link — Top Right */}
          <div className="absolute top-5 right-8">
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
            <h1 className="text-5xl font-bold text-black mb-6 font-family-satoshi">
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
