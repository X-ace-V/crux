import { useState, useEffect, useCallback, useRef } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { addCustomSkillApi, fetchSkillProjects } from "../../../api/coworkApi";
import type { RegisteredProject } from "../../../api/coworkApi";
import ChevronDown from "../../../assets/chevron-down.svg";
import ChevronDownWhite from "../../../assets/chevron-down-white.svg";

interface AddCustomSkillModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdded: () => void;
}

const AddCustomSkillModal = ({ isOpen, onClose, onAdded }: AddCustomSkillModalProps) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  const [scope, setScope] = useState<"global" | "project">("global");
  const [scopeOpen, setScopeOpen] = useState(false);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [availableProjects, setAvailableProjects] = useState<RegisteredProject[]>([]);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      setScope("global");
      setScopeOpen(false);
      setSelectedProjects([]);
      setFile(null);
      setIsDragOver(false);
      setError(null);
      setProjectsOpen(false);
      fetchSkillProjects()
        .then(setAvailableProjects)
        .catch(() => setAvailableProjects([]));
    }
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const handleSave = useCallback(async () => {
    if (!file) return;

    try {
      setError(null);
      setIsAdding(true);
      await addCustomSkillApi(file, scope, scope === "project" ? selectedProjects : []);
      onAdded();
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "Failed to add custom skill");
    } finally {
      setIsAdding(false);
    }
  }, [file, scope, selectedProjects, onAdded, onClose]);

  const handleFileSelect = (selectedFile: File) => {
    if (selectedFile.name.endsWith(".md") || selectedFile.name.endsWith(".zip")) {
      setFile(selectedFile);
      setError(null);
    } else {
      setError("Please upload a .md or .zip file");
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) {
      handleFileSelect(droppedFile);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) handleFileSelect(selected);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const toggleProject = (projectPath: string) => {
    setSelectedProjects((prev) =>
      prev.includes(projectPath)
        ? prev.filter((p) => p !== projectPath)
        : [...prev, projectPath]
    );
  };

  const chevronIcon = isDark ? ChevronDownWhite : ChevronDown;

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" />

      {/* Modal */}
      <div
        className="relative w-full max-w-md mx-4 rounded-2xl bg-light-bg dark:bg-dark-input border border-light-sidebar-stroke dark:border-dark-sidebar-stroke p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-5">
          <h2 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
            Add Skills
          </h2>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
            {error}
          </div>
        )}

        {/* Form */}
        <div className="space-y-4">
          {/* Scope dropdown — custom, not native select */}
          <div>
            <label className="block text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi mb-1.5">
              Scope
            </label>
            <div className="relative">
              <button
                onClick={() => { setScopeOpen(!scopeOpen); setProjectsOpen(false); }}
                className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-left text-light-text-primary dark:text-white font-family-satoshi focus:outline-none cursor-pointer flex items-center justify-between"
              >
                <span>{scope === "global" ? "Global" : "Projects"}</span>
                <img
                  src={chevronIcon}
                  alt=""
                  className={`w-4 h-4 transition-transform ${scopeOpen ? "rotate-180" : ""}`}
                />
              </button>

              {scopeOpen && (
                <div className="absolute top-full left-0 right-0 mt-1 z-10 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] shadow-lg overflow-hidden">
                  <button
                    onClick={() => {
                      setScope("global");
                      setSelectedProjects([]);
                      setProjectsOpen(false);
                      setScopeOpen(false);
                    }}
                    className={`w-full px-4 py-2.5 text-sm text-left font-family-satoshi cursor-pointer transition-colors ${
                      scope === "global"
                        ? "text-light-text-primary dark:text-white font-medium bg-gray-50 dark:bg-[#333333]"
                        : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#333333]"
                    }`}
                  >
                    Global
                  </button>
                  <button
                    onClick={() => {
                      setScope("project");
                      setScopeOpen(false);
                    }}
                    className={`w-full px-4 py-2.5 text-sm text-left font-family-satoshi cursor-pointer transition-colors ${
                      scope === "project"
                        ? "text-light-text-primary dark:text-white font-medium bg-gray-50 dark:bg-[#333333]"
                        : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-gray-50 dark:hover:bg-[#333333]"
                    }`}
                  >
                    Projects
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Project picker (when scope = project) */}
          {scope === "project" && (
            <div>
              <label className="block text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi mb-1.5">
                Select Projects
              </label>
              <div className="relative">
                <button
                  onClick={() => { setProjectsOpen(!projectsOpen); setScopeOpen(false); }}
                  className="w-full px-4 py-3 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] text-sm text-left text-light-text-primary dark:text-white font-family-satoshi focus:outline-none cursor-pointer flex items-center justify-between"
                >
                  <span className={selectedProjects.length === 0 ? "text-light-text-secondary dark:text-dark-text-secondary" : ""}>
                    {selectedProjects.length === 0
                      ? "Choose projects..."
                      : `${selectedProjects.length} project${selectedProjects.length > 1 ? "s" : ""} selected`}
                  </span>
                  <img
                    src={chevronIcon}
                    alt=""
                    className={`w-4 h-4 transition-transform ${projectsOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {projectsOpen && (
                  <div className="absolute top-full left-0 right-0 mt-1 z-10 rounded-xl border border-light-sidebar-stroke dark:border-dark-sidebar-stroke bg-white dark:bg-[#2a2a2a] shadow-lg max-h-48 overflow-auto custom-scrollbar">
                    {availableProjects.length === 0 ? (
                      <div className="px-4 py-3 text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                        No projects found. Connect a project folder first.
                      </div>
                    ) : (
                      availableProjects.map((project) => (
                        <button
                          key={project.path}
                          onClick={() => toggleProject(project.path)}
                          className="w-full px-4 py-2.5 flex items-center gap-3 text-sm text-light-text-primary dark:text-white font-family-satoshi hover:bg-gray-50 dark:hover:bg-[#333333] transition-colors cursor-pointer"
                        >
                          <div
                            className={`w-4 h-4 rounded border shrink-0 flex items-center justify-center ${
                              selectedProjects.includes(project.path)
                                ? "bg-red-600 border-red-600"
                                : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke"
                            }`}
                          >
                            {selectedProjects.includes(project.path) && (
                              <svg width="10" height="8" viewBox="0 0 10 8" fill="none">
                                <path d="M1 4l2.5 2.5L9 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            )}
                          </div>
                          <span>{project.name}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Drag-and-drop upload area */}
          <div>
            <label className="block text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi mb-1.5">
              Upload
            </label>
            {file ? (
              /* File selected state — show filename with remove button */
              <div
                className={`
                  w-full px-4 py-3 rounded-xl border flex items-center justify-between
                  ${isDark ? "border-[#2a2a2a] bg-[#2a2a2a]" : "border-green-300 bg-green-50"}
                `}
              >
                <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi truncate">
                  {file.name}
                </span>
                <button
                  onClick={() => setFile(null)}
                  className={`
                    ml-2 shrink-0 w-6 h-6 flex items-center justify-center rounded-full cursor-pointer transition-colors
                    ${isDark ? "text-white/60 hover:text-white hover:bg-white/10" : "text-black/40 hover:text-black hover:bg-black/5"}
                  `}
                >
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
            ) : (
              /* Drop zone */
              <div
                onDragOver={handleDragOver}
                onDragEnter={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`
                  w-full py-8 rounded-xl border-2 border-dashed cursor-pointer transition-colors flex flex-col items-center justify-center gap-2
                  ${isDragOver
                    ? "border-red-400 bg-red-50 dark:bg-red-900/10"
                    : "border-light-sidebar-stroke dark:border-dark-sidebar-stroke hover:border-gray-400 dark:hover:border-gray-500"
                  }
                `}
              >
                {/* Cloud upload icon */}
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" className="text-light-text-secondary dark:text-dark-text-secondary">
                  <path d="M12 16V8m0 0l-3 3m3-3l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M20 16.7428C21.2215 15.734 22 14.2195 22 12.5C22 9.46243 19.5376 7 16.5 7C16.2815 7 16.0771 6.886 15.9661 6.69774C14.6621 4.48484 12.2544 3 9.5 3C5.35786 3 2 6.35786 2 10.5C2 12.5661 2.83545 14.4371 4.18695 15.7935" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>

                <span className="text-sm text-light-text-primary dark:text-white font-family-satoshi font-medium">
                  Drop your SKILL.md or .zip here
                </span>
                <span className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
                  or click to browse
                </span>
              </div>
            )}

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleInputChange}
              accept=".md,.zip,application/zip,application/x-zip-compressed"
              className="hidden"
            />
          </div>

          {/* Note */}
          <p className="text-xs text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi leading-relaxed">
            Your file must include a SKILL.md with name and description in frontmatter.
          </p>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isAdding || !file}
            className="px-5 py-2.5 rounded-xl text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors font-family-satoshi"
          >
            {isAdding ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddCustomSkillModal;
