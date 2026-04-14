/** Full-screen modal for editing a custom skill's raw markdown content. */

import { useEffect, useState, memo} from "react";
import { useTheme } from "../../../context/ThemeContext";
import { fetchCustomSkillContent, updateSkillContentApi } from "../../../api/coworkApi";
import { classifyError } from "../../../utils/errors/classifier";
import DocsWhite from "../../../assets/docs-white.svg";

interface SkillEditDialogProps {
  skillId: string | null;
  onClose: () => void;
  onSaved: () => void;
}

const SkillEditDialog = ({ skillId, onClose, onSaved }: SkillEditDialogProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [content, setContent] = useState<string>("");
  const [displayName, setDisplayName] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!skillId) {
      setContent("");
      setDisplayName("");
      setError(null);
      return;
    }

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchCustomSkillContent(skillId);
        setContent(data.content);
        setDisplayName(data.skill.name);
      } catch (err) {
        console.error("[SkillEdit] Failed to load:", err);
        setContent("");
        setDisplayName(skillId);
        setError("Failed to load skill content.");
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [skillId]);

  useEffect(() => {
    if (!skillId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [skillId, onClose]);

  const handleSave = async () => {
    if (!skillId || !content.trim()) return;

    try {
      setError(null);
      setSaving(true);
      await updateSkillContentApi(skillId, content);
      onSaved();
      onClose();
    } catch (err: any) {
      const backendMsg = err?.response?.data?.error;
      setError((typeof backendMsg === 'string' && backendMsg) || classifyError(err?.message || '').message || "Failed to save skill content");
    } finally {
      setSaving(false);
    }
  };

  if (!skillId) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/60" />

      <div
        className={`
          relative w-full max-w-2xl h-[80vh] flex flex-col rounded-xl overflow-hidden mx-4
          ${isDark ? "bg-dark-input" : "bg-white shadow-xl"}
        `}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className={`
            absolute top-4 right-4 z-10 w-7 h-7 flex items-center justify-center rounded-full cursor-pointer transition-colors
            ${isDark ? "text-white/60 hover:text-white hover:bg-white/10" : "text-black/40 hover:text-black hover:bg-black/5"}
          `}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="rotate-45">
            <path d="M7 0v14M0 7h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>

        <div className="px-6 pt-6 pb-4 shrink-0">
          <div
            className={`
              w-10 h-10 rounded-lg flex items-center justify-center mb-3
              ${isDark ? "bg-[#333333]" : "bg-[#ADADAD]"}
            `}
          >
            <img
              src={DocsWhite}
              alt={displayName}
              className="w-5 h-5"
            />
          </div>
          <h2 className="text-lg font-bold text-light-text-primary dark:text-white font-family-satoshi uppercase">
            {displayName || skillId}
          </h2>
        </div>

        {error && (
          <div className="mx-4 mb-2 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
            {error}
          </div>
        )}

        <div
          className={`
            mx-4 flex-1 overflow-hidden rounded-xl min-h-0
            ${isDark ? "bg-[#1a1a1a]" : "bg-[#f5f5f5]"}
          `}
        >
          {loading ? (
            <div className="p-5 space-y-4">
              <div className="h-6 w-48 rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                <div className="absolute inset-0 shimmer" />
              </div>
              {[...Array(4)].map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="h-3.5 w-full rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                    <div className="absolute inset-0 shimmer" />
                  </div>
                  <div className="h-3.5 w-5/6 rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                    <div className="absolute inset-0 shimmer" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className={`
                w-full h-full p-5 bg-transparent resize-none text-sm font-mono leading-relaxed focus:outline-none custom-scrollbar
                ${isDark ? "text-white" : "text-light-text-primary"}
              `}
              spellCheck={false}
            />
          )}
        </div>

        <div className="flex justify-end gap-3 px-4 py-4 shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving || loading || !content.trim()}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default memo(SkillEditDialog);
