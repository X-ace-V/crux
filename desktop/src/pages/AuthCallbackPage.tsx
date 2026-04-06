/**
 * OAuth callback landing page — the backend redirects here after authorization.
 * Shows success/error based on query params and auto-closes the window.
 */

import { useSearchParams } from 'react-router-dom';
import logoBlack from '../assets/logo-black.svg';
import { useEffect, memo} from 'react';

const AuthCallbackPage = () => {
  const [params] = useSearchParams();
  const status = params.get('status') || 'success';
  const message = params.get('message');
  const isSuccess = status === 'success';

  useEffect(() => {
    const timeout = setTimeout(() => window.close(), isSuccess ? 1500 : 3000);
    return () => clearTimeout(timeout);
  }, [isSuccess]);

  return (
    <div className="flex flex-col min-h-screen bg-[#FAF9F5] font-family-satoshi">
      <div className="p-6">
        <img src={logoBlack} alt="Crux" className="h-11" />
      </div>
      <div className="flex-1 flex flex-col items-center justify-center pb-20">
        <h1 className="text-[34px] font-black text-[#1A1A1A] mb-2 text-center">
          {isSuccess ? 'Authorization Successful' : 'Authorization Failed'}
        </h1>
        <p className="text-[15px] text-[#6B6B6B] text-center">
          {message || (isSuccess
            ? 'You can close this window and return to Crux app.'
            : 'Something went wrong. Please try again.')}
        </p>
      </div>
    </div>
  );
};

export default memo(AuthCallbackPage);
