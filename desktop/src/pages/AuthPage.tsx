import { useNavigate } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import SignupForm from '../components/auth/SignupForm';
import TitleBar from '../components/TitleBar';
import logoBlack from '../assets/logo-black.svg';
import authImage from '../assets/auth-image.png';
import catAvatar from '../assets/cat-avatar.svg';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

const AuthPage = ({ mode }: AuthPageProps) => {
  const navigate = useNavigate();

  const handleSuccess = () => {
    navigate('/', { replace: true });
  };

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
        <div className="w-full max-w-[380px] flex flex-col bg-white rounded-[40px] px-10 py-8 shadow-[0px_4px_10px_0px_rgba(0,0,0,0.3)]">
          {/* Cat Avatar */}
          <div className="flex justify-center mb-5">
            <div className="w-20 h-20 rounded-full bg-[#FAF9F5] border border-[#e8e8e4] flex items-center justify-center overflow-hidden">
              <img src={catAvatar} alt="Cat" className="w-10 h-10" />
            </div>
          </div>

          {/* Form */}
          {mode === 'login' ? (
            <LoginForm
              onSwitch={() => navigate('/auth/signup')}
              onSuccess={handleSuccess}
            />
          ) : (
            <SignupForm
              onSwitch={() => navigate('/auth/login')}
              onSuccess={handleSuccess}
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
