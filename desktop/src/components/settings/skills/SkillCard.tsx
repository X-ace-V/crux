import { memo } from 'react';
/** Clickable card for a single skill — custom skills reveal edit/delete on hover. */

import { useTheme } from "../../../context/ThemeContext";
import DocsWhite from "../../../assets/docs-white.svg";

interface SkillCardProps {
  name: string;
  description: string;
  onClick: () => void;
  isCustom?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  isDeleting?: boolean;
}

const SkillCard = ({ name, description, onClick, isCustom, onEdit, onDelete, isDeleting }: SkillCardProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  return (
    <div
      onClick={onClick}
      className={`
        group text-left rounded-xl p-5 cursor-pointer transition-colors duration-150
        ${
          isDark
            ? "bg-dark-input hover:bg-[#2a2a2a] border border-[#2a2a2a]"
            : "bg-white hover:bg-gray-50 shadow-[0_1px_4px_rgba(0,0,0,0.08)] border border-[#e8e8e8]"
        }
      `}
    >
      <div
        className={`
          w-10 h-10 rounded-lg flex items-center justify-center mb-3
          ${isDark ? "bg-[#333333]" : "bg-[#ADADAD]"}
        `}
      >
        <img
          src={DocsWhite}
          alt={name}
          className="w-5 h-5"
        />
      </div>

      <h3 className="text-sm font-bold text-light-text-primary dark:text-white font-family-satoshi mb-1 uppercase">
        {name}
      </h3>

      <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi line-clamp-2 leading-relaxed">
        {description}
      </p>

      {isCustom && (
        <div className="flex gap-2 mt-3 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={(e) => { e.stopPropagation(); onEdit?.(); }}
            className="flex-1 py-1.5 rounded-lg text-xs font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-white/10 cursor-pointer transition-colors font-family-satoshi"
          >
            Edit
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onDelete?.(); }}
            disabled={isDeleting}
            className="flex-1 py-1.5 rounded-lg text-xs font-medium border border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isDeleting ? <span className="shimmer-red">Deleting</span> : "Delete"}
          </button>
        </div>
      )}
    </div>
  );
};

export default memo(SkillCard);
