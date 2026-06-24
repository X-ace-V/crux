import { memo } from 'react';
import FadeClip from '../common/FadeClip';
import { useTabs } from '../../context/TabContext';
import { useUser } from '../../context/UserContext';
import { useBilling } from '../../context/BillingContext';

interface SidebarFooterProps {
  isExpanded: boolean;
}

const SidebarFooter = ({ isExpanded }: SidebarFooterProps) => {
  const { openSettingsTab } = useTabs();
  const { user } = useUser();
  const { isPaid } = useBilling();

  const handleProfile = (e: React.MouseEvent) => {
    e.stopPropagation();
    openSettingsTab('general');
  };

  const displayName = user?.name?.trim() || user?.email?.split('@')[0] || 'Sign in';
  const planLabel = isPaid ? 'Crux Pro' : 'Free';
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <div className="w-full px-2 pb-2">
      <button
        onClick={handleProfile}
        className="
          flex items-center w-full h-10 rounded-lg
          transition-colors duration-200 cursor-pointer
          hover:opacity-70
        "
      >
        <div className="w-8 flex items-center justify-center shrink-0">
          {user?.image ? (
            <img
              src={user.image}
              alt={displayName}
              className="w-6.25 h-6.25 rounded-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-6.25 h-6.25 rounded-full bg-accent-surface dark:bg-accent-dark-surface flex items-center justify-center text-light-text-primary dark:text-white text-xs font-family-satoshi font-semibold leading-none">
              {initial}
            </div>
          )}
        </div>

        <div className={`
          flex flex-col items-start overflow-hidden whitespace-nowrap ml-2
          transition-all duration-300 ease-in-out
          ${isExpanded ? 'opacity-100 max-w-37.5' : 'opacity-0 max-w-0'}
        `}>
          <FadeClip className="text-sm font-family-satoshi font-medium text-black dark:text-white max-w-37.5">
            {displayName}
          </FadeClip>
          <span className="text-xs text-gray-500">{planLabel}</span>
        </div>
      </button>
    </div>
  );
};

export default memo(SidebarFooter);