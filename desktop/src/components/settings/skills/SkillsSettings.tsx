import { useState, useEffect, useCallback } from "react";
import { fetchAllSkills, fetchCustomSkills, deleteCustomSkillApi } from "../../../api/coworkApi";
import type { SkillInfo, CustomSkillInfo } from "../../../api/coworkApi";
import SkillCard from "./SkillCard";
import SkillPreviewDialog from "./SkillPreviewDialog";
import AddCustomSkillModal from "./AddCustomSkillModal";
import SkillEditDialog from "./SkillEditDialog";
import useIsMobile from "../../../hooks/useIsMobile";

type SubTab = "crux" | "custom";

const SkillCardSkeleton = () => (
  <div className="rounded-xl p-5 bg-white dark:bg-dark-input border border-[#e8e8e8] dark:border-[#2a2a2a]">
    {/* Icon placeholder */}
    <div className="w-10 h-10 rounded-lg mb-3 bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
      <div className="absolute inset-0 shimmer" />
    </div>
    {/* Name placeholder */}
    <div className="h-4 w-24 rounded mb-2 bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
      <div className="absolute inset-0 shimmer" />
    </div>
    {/* Description line 1 */}
    <div className="h-3 w-full rounded mb-1.5 bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
      <div className="absolute inset-0 shimmer" />
    </div>
    {/* Description line 2 */}
    <div className="h-3 w-3/4 rounded bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative">
      <div className="absolute inset-0 shimmer" />
    </div>
  </div>
);

const SkillsSettings = () => {
  const isMobile = useIsMobile();
  const [activeSubTab, setActiveSubTab] = useState<SubTab>("crux");
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSkillName, setSelectedSkillName] = useState<string | null>(null);

  // Custom skills state
  const [customSkills, setCustomSkills] = useState<CustomSkillInfo[]>([]);
  const [customLoading, setCustomLoading] = useState(false);
  const [showAddSkillModal, setShowAddSkillModal] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);

  const loadSkills = useCallback(async () => {
    try {
      setError(null);
      setLoading(true);
      const data = await fetchAllSkills();
      setSkills(data);
    } catch (err) {
      setError("Failed to load skills");
      console.error("[Skills] Load error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCustomSkills = useCallback(async () => {
    try {
      setCustomLoading(true);
      const data = await fetchCustomSkills();
      setCustomSkills(data);
    } catch (err) {
      setError("Failed to load custom skills");
      console.error("[Skills] Custom load error:", err);
    } finally {
      setCustomLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSkills();
  }, [loadSkills]);

  useEffect(() => {
    if (activeSubTab === "custom") {
      loadCustomSkills();
    }
  }, [activeSubTab, loadCustomSkills]);

  const handleDeleteSkill = async (skillId: string) => {
    try {
      setDeletingSkillId(skillId);
      await deleteCustomSkillApi(skillId);
      await loadCustomSkills();
    } catch (err: any) {
      setError(err?.message || "Failed to delete skill");
    } finally {
      setDeletingSkillId(null);
    }
  };

  const builtInSkills = skills.filter((s) => !s.isCustom);

  return (
    <div>
      {/* Sub-tabs: By Crux | Custom */}
      <div className="flex gap-6 mb-3">
        <button
          onClick={() => setActiveSubTab("crux")}
          className={`
            text-sm font-semibold font-family-satoshi pb-1 cursor-pointer transition-colors
            ${
              activeSubTab === "crux"
                ? "text-light-text-primary dark:text-white border-b-2 border-light-text-primary dark:border-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white"
            }
          `}
        >
          By Crux
        </button>
        <button
          onClick={() => setActiveSubTab("custom")}
          className={`
            text-sm font-semibold font-family-satoshi pb-1 cursor-pointer transition-colors
            ${
              activeSubTab === "custom"
                ? "text-light-text-primary dark:text-white border-b-2 border-light-text-primary dark:border-white"
                : "text-light-text-secondary dark:text-dark-text-secondary hover:text-light-text-primary dark:hover:text-white"
            }
          `}
        >
          Custom
        </button>
      </div>

      {/* Subtitle */}
      <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-6">
        Extend how Crux performs tasks with specialized skills and instructions.
      </p>

      {/* Error */}
      {error && (
        <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg text-sm font-family-satoshi">
          {error}
        </div>
      )}

      {/* Tab content: By Crux */}
      {activeSubTab === "crux" && (
        <div className={`grid gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {loading
            ? [...Array(6)].map((_, i) => <SkillCardSkeleton key={i} />)
            : builtInSkills.map((skill) => (
                <SkillCard
                  key={skill.name}
                  name={skill.name}
                  description={skill.description}
                  onClick={() => setSelectedSkillName(skill.name)}
                />
              ))}
          {!loading && builtInSkills.length === 0 && !error && (
            <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi col-span-2">
              No built-in skills found.
            </p>
          )}
        </div>
      )}

      {/* Tab content: Custom */}
      {activeSubTab === "custom" && (
        <>
          {customLoading ? (
            <div className={`grid gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-2'}`}>
              {[...Array(4)].map((_, i) => (
                <SkillCardSkeleton key={i} />
              ))}
            </div>
          ) : customSkills.length === 0 ? (
            /* Empty state */
            <div className="flex flex-col items-center justify-center py-16">
              <p className="text-sm text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mb-4">
                Add a custom skill to start and enhance your process
              </p>
              <button
                onClick={() => setShowAddSkillModal(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M7 0v14M0 7h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                Add a skill
              </button>
            </div>
          ) : (
            /* Filled state */
            <>
              <div className={`grid gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-2'}`}>
                {customSkills.map((skill) => (
                  <SkillCard
                    key={skill.id}
                    name={skill.name}
                    description={skill.description}
                    isCustom
                    onClick={() => setSelectedSkillName(skill.id)}
                    onEdit={() => setEditingSkillId(skill.id)}
                    onDelete={() => handleDeleteSkill(skill.id)}
                    isDeleting={deletingSkillId === skill.id}
                  />
                ))}
              </div>
              <div className="mt-4">
                <button
                  onClick={() => setShowAddSkillModal(true)}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium border border-light-sidebar-stroke dark:border-dark-sidebar-stroke text-light-text-primary dark:text-white hover:bg-gray-50 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors font-family-satoshi"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                    <path d="M7 0v14M0 7h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  Add a skill
                </button>
              </div>
            </>
          )}

          {/* Add Skill Modal */}
          <AddCustomSkillModal
            isOpen={showAddSkillModal}
            onClose={() => setShowAddSkillModal(false)}
            onAdded={loadCustomSkills}
          />

          {/* Edit Skill Dialog */}
          <SkillEditDialog
            skillId={editingSkillId}
            onClose={() => setEditingSkillId(null)}
            onSaved={loadCustomSkills}
          />
        </>
      )}

      {/* Preview overlay (for both built-in and custom skills) */}
      <SkillPreviewDialog
        skillName={selectedSkillName}
        onClose={() => setSelectedSkillName(null)}
      />
    </div>
  );
};

export default SkillsSettings;
