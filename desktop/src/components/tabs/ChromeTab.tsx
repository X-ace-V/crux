/**
 * Single Chrome-style tab — direct port of the reference markup, themed via
 * .crx-* CSS classes in index.css. The .crx-tab-corner spans paint outward
 * radial-gradient curves at the bottom corners of the active tab, so its
 * bottom edge visually merges into the strip below.
 */

import { memo } from 'react';
import plusWhite from '../../assets/plus-white.svg';

interface ChromeTabProps {
  title: string;
  isActive: boolean;
  onClick: () => void;
  onClose: (e: React.MouseEvent) => void;
}

const ChromeTab = ({ title, isActive, onClick, onClose }: ChromeTabProps) => {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      className={`crx-tab${isActive ? ' is-active' : ''}`}
      onClick={onClick}
    >
      <span className="crx-tab-corner left" aria-hidden="true" />
      <span className="crx-tab-corner right" aria-hidden="true" />
      <span className="crx-tab-title">{title}</span>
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
    </button>
  );
};

export default memo(ChromeTab);
