import { memo } from 'react';
import plusWhite from '../../assets/plus-white.svg';

interface ChromeTabProps {
  title: string;
  isActive: boolean;
  isWorking: boolean;
  onClick: () => void;
  onClose: (e: React.MouseEvent) => void;
}

const ChromeTab = ({ title, isActive, isWorking, onClick, onClose }: ChromeTabProps) => {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      className={`crx-tab${isActive ? ' is-active' : ''}${isWorking ? ' is-working' : ''}`}
      onClick={onClick}
    >
      <span className="crx-tab-title">{title}</span>
      <span className="crx-tab-action">
        {isWorking && (
          <span
            className="crx-working-ping"
            aria-label="Agent working"
            title="Agent working"
          />
        )}
        <span
          className="crx-tab-close"
          role="button"
          aria-label="Close tab"
          title="Close tab"
          onClick={onClose}
        >
          <img
            src={plusWhite}
            alt=""
            className="w-2.75 h-2.75 opacity-60 invert dark:invert-0"
            style={{ transform: 'rotate(45deg)' }}
          />
        </span>
      </span>
    </button>
  );
};

export default memo(ChromeTab);
