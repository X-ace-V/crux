import { useState } from "react";
import { useTheme } from "../../context/ThemeContext";
import { deleteCustomMCPApi } from "../../api/coworkApi";
import type { MCPFullInfo } from "../../types/cowork";
import WebWhite from "../../assets/web-white.svg";
import WebBlack from "../../assets/web-black.svg";

interface CustomMCPRowProps {
  mcp: MCPFullInfo;
  onEdit: (mcp: MCPFullInfo) => void;
  onRefresh: () => void;
  onError: (message: string) => void;
}

const CustomMCPRow = ({ mcp, onEdit, onRefresh, onError }: CustomMCPRowProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    try {
      setIsDeleting(true);
      await deleteCustomMCPApi(mcp.id);
      onRefresh();
    } catch (err: any) {
      onError(err?.message || `Failed to delete ${mcp.name}`);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex items-center justify-between py-3">
      {/* Left: Web icon + name */}
      <div className="flex items-center gap-4">
        <div className="w-10 h-10 rounded-full flex items-center justify-center bg-light-sidebar-stroke/30 dark:bg-dark-circle-bg">
          <img src={isDark ? WebWhite : WebBlack} alt={mcp.name} className="w-5 h-5" />
        </div>
        <span className="text-sm font-family-satoshi font-medium text-light-text-primary dark:text-white">
          {mcp.name}
        </span>
      </div>

      {/* Right: Edit + Delete */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => onEdit(mcp)}
          className="w-20 py-1.5 rounded-lg text-xs font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-[#e0e0e0] dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
        >
          Edit
        </button>
        <button
          onClick={handleDelete}
          disabled={isDeleting}
          className="w-20 py-1.5 rounded-lg text-xs font-medium border border-red-500 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
        >
          {isDeleting ? "..." : "Delete"}
        </button>
      </div>
    </div>
  );
};

export default CustomMCPRow;
