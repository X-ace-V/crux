import { useAuth } from '../context/AuthContext';

export default function WelcomeScreen() {
  const { user } = useAuth();
  const firstName = user?.name?.split(' ')[0] || 'there';

  return (
    <div className="flex-1 flex items-center justify-center">
      <p className="font-segoe text-[32px] text-light-text-primary dark:text-white opacity-60">
        Welcome, {firstName}
      </p>
    </div>
  );
}
