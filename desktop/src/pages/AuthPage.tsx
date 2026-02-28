import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import SignupForm from '../components/auth/SignupForm';
import CatAvatar from '../components/auth/CatAvatar';
import TitleBar from '../components/TitleBar';
import logoBlack from '../assets/logo-black.svg';
import authImage from '../assets/auth-image.png';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

const AuthPage = ({ mode }: AuthPageProps) => {
  const navigate = useNavigate();
  const successNavigated = useRef(false);
  const failTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [catState, setCatState] = useState<'idle' | 'watching' | 'password' | 'success' | 'fail'>('idle');
  const [lookPosition, setLookPosition] = useState(50);
  const handleFieldFocus = useCallback((isPassword: boolean) => {
    clearTimeout(failTimerRef.current);
    setCatState(isPassword ? 'password' : 'watching');
  }, []);

  const handleFieldBlur = useCallback(() => {
    setCatState('idle');
  }, []);

  const handleInputChange = useCallback((charCount: number) => {
    // Oscillate between 20-80 using a triangle wave so the eyes sweep back and forth subtly
    const cycle = 12; // chars per full sweep
    const pos = charCount % cycle;
    const half = cycle / 2;
    const normalized = pos <= half ? pos / half : 2 - pos / half; // 0→1→0
    setLookPosition(20 + normalized * 60); // range 20-80
  }, []);

  const handleSuccess = useCallback(() => {
    clearTimeout(failTimerRef.current);
    setCatState('success');
    successNavigated.current = true;
    setTimeout(() => {
      if (successNavigated.current) {
        navigate('/', { replace: true });
      }
    }, 1500);
  }, [navigate]);

  const handleFail = useCallback(() => {
    clearTimeout(failTimerRef.current);
    setCatState('fail');
    failTimerRef.current = setTimeout(() => setCatState('idle'), 2000);
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen font-family-satoshi">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        {/* Left Side — Form */}
        <div className="relative flex items-center justify-center w-[45%] bg-[#FAF9F5]">
          {/* Logo */}
          <img
            src={logoBlack}
            alt="Logo"
            className="absolute top-4 left-5 h-12"
          />

          {/* Auth Card */}
          <div className="w-full max-w-95 flex flex-col bg-white rounded-[40px] px-10 py-8 shadow-[0px_4px_10px_0px_rgba(0,0,0,0.3)] min-h-150">
            {/* Cat Avatar */}
            <div className="flex justify-center mb-4">
              <CatAvatar state={catState} lookAt={lookPosition} />
            </div>

            <h2 className="text-[22px] font-bold text-center text-black mb-5 font-family-satoshi">
              {mode === 'login' ? 'Welcome Back' : 'Welcome to Crux'}
            </h2>

              {mode === 'login' ? (
                <LoginForm
                  onSwitch={() => navigate('/auth/signup')}
                  onSuccess={handleSuccess}
                  onFail={handleFail}
                  onFieldFocus={handleFieldFocus}
                  onFieldBlur={handleFieldBlur}
                  onInputChange={handleInputChange}
                />
              ) : (
                <SignupForm
                  onSwitch={() => navigate('/auth/login')}
                  onSuccess={handleSuccess}
                  onFail={handleFail}
                  onFieldFocus={handleFieldFocus}
                  onFieldBlur={handleFieldBlur}
                  onInputChange={handleInputChange}
                />
              )}
          </div>
        </div>

        {/* Right Side — Image */}
        <div className="w-[55%] h-full">
          <img
            src={authImage}
            alt="Auth"
            className="w-full h-full object-cover"
          />
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
