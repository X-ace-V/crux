import { useEffect, useState } from "react";
import { useTheme } from "../../../context/ThemeContext";
import MarkdownRenderer from "../../chat/MarkdownRenderer";
import { fetchSkillContent } from "../../../api/coworkApi";
import DocsWhite from "../../../assets/docs-white.svg";

interface SkillPreviewDialogProps {
  skillName: string | null;
  onClose: () => void;
}

const SkillPreviewDialog = ({ skillName, onClose }: SkillPreviewDialogProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [content, setContent] = useState<string>("");
  const [displayName, setDisplayName] = useState<string>("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!skillName) {
      setContent("");
      setDisplayName("");
      return;
    }

    const load = async () => {
      setLoading(true);
      try {
        const data = await fetchSkillContent(skillName);
        setContent(data.content);
        setDisplayName(data.name);
      } catch (err) {
        console.error("[SkillPreview] Failed to load:", err);
        setContent("Failed to load skill content.");
        setDisplayName(skillName);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [skillName]);

  // Close on Escape
  useEffect(() => {
    if (!skillName) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [skillName, onClose]);

  if (!skillName) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      {/* Backdrop — no blur */}
      <div className="absolute inset-0 bg-black/60" />

      {/* Dialog */}
      <div
        className={`
          relative w-full max-w-2xl max-h-[80vh] flex flex-col rounded-xl overflow-hidden mx-4
          ${isDark ? "bg-dark-input" : "bg-white shadow-xl"}
        `}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button — top right of dialog, rotated plus */}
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

        {/* Header: icon + name */}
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
            {displayName || skillName}
          </h2>
        </div>

        {/* Markdown content area — curved inner box */}
        <div
          className={`
            mx-4 mb-4 flex-1 overflow-auto rounded-xl custom-scrollbar min-h-0
            ${isDark ? "bg-[#1a1a1a]" : "bg-[#f5f5f5]"}
          `}
        >
          {loading ? (
            <div className="p-5 space-y-4">
              {/* Heading skeleton */}
              <div className="h-6 w-48 rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                <div className="absolute inset-0 shimmer" />
              </div>
              {/* Paragraph skeletons */}
              {[...Array(4)].map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="h-3.5 w-full rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                    <div className="absolute inset-0 shimmer" />
                  </div>
                  <div className="h-3.5 w-5/6 rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                    <div className="absolute inset-0 shimmer" />
                  </div>
                  <div className="h-3.5 w-2/3 rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
                    <div className="absolute inset-0 shimmer" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-5">
              <MarkdownRenderer content={content} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SkillPreviewDialog;
