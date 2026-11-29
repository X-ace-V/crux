/**
 * Skeleton placeholders for the Usage page — shape-for-shape stand-ins for
 * the pie chart, summary row, pill-bar sections, and per-model list rows.
 *
 * Colors match the rest of the app's skeleton convention: #ADADAD in light,
 * dark-circle-bg (#3B3B3B) in dark, with a shimmer sweep overlay.
 */

import useIsMobile from "../../../hooks/useIsMobile";

const SKELETON_BG =
  "bg-[#ADADAD] dark:bg-dark-circle-bg overflow-hidden relative";

const Block = ({ className = "" }: { className?: string }) => (
  <div className={`rounded ${SKELETON_BG} ${className}`}>
    <div className="absolute inset-0 shimmer" />
  </div>
);

const PillBlock = ({ className = "" }: { className?: string }) => (
  <div
    className={`h-6 rounded-full border border-light-sidebar-stroke dark:border-dark-sidebar-stroke ${SKELETON_BG} ${className}`}
  >
    <div className="absolute inset-0 shimmer" />
  </div>
);

const Circle = ({ className = "" }: { className?: string }) => (
  <div className={`rounded-full shrink-0 ${SKELETON_BG} ${className}`}>
    <div className="absolute inset-0 shimmer" />
  </div>
);

const PieSkeleton = () => {
  const isMobile = useIsMobile();
  return (
    <div
      className={`flex ${isMobile ? "flex-col items-center gap-4" : "items-center justify-center gap-8"}`}
    >
      <Circle className={isMobile ? "w-40 h-40" : "w-48 h-48"} />
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2">
            <Block className="w-2.5 h-2.5 rounded-sm" />
            <Block className="w-24 h-3" />
          </div>
        ))}
      </div>
    </div>
  );
};

const SummaryRowSkeleton = () => (
  <div className="flex flex-wrap items-center gap-x-12 gap-y-2">
    <Block className="w-32 h-4" />
    <Block className="w-36 h-4" />
  </div>
);

const SubBarRowSkeleton = () => (
  <div className="flex items-center gap-3">
    <Block className="w-28 md:w-36 h-3 shrink-0" />
    <div className="flex-1 min-w-0">
      <PillBlock className="w-full" />
    </div>
    <Block className="w-28 h-3 shrink-0" />
  </div>
);

const SectionHeaderSkeleton = () => (
  <div className="flex items-baseline justify-between">
    <Block className="w-16 h-4" />
    <Block className="w-20 h-4" />
  </div>
);

const PillSectionSkeleton = ({ subBarCount = 1 }: { subBarCount?: number }) => (
  <div className="flex flex-col gap-2">
    <SectionHeaderSkeleton />
    <div className="flex flex-col gap-2">
      {Array.from({ length: subBarCount }).map((_, i) => (
        <SubBarRowSkeleton key={i} />
      ))}
    </div>
  </div>
);

export const UsageTotalSkeleton = () => (
  <div className="flex flex-col gap-8" aria-busy="true" aria-live="polite">
    <PieSkeleton />
    <SummaryRowSkeleton />
    <div className="flex flex-col gap-6">
      <PillSectionSkeleton subBarCount={4} />
      <PillSectionSkeleton subBarCount={1} />
      <PillSectionSkeleton subBarCount={1} />
      <PillSectionSkeleton subBarCount={1} />
    </div>
  </div>
);

const ModelRowSkeleton = () => (
  <div className="flex items-center gap-3">
    <div className="flex items-center gap-2 w-44 md:w-56 shrink-0">
      <Block className="w-4 h-4 rounded-sm shrink-0" />
      <Block className="flex-1 h-3" />
    </div>
    <div className="flex-1 min-w-0">
      <PillBlock className="h-7 w-full" />
    </div>
    <Block className="w-16 h-3 shrink-0" />
  </div>
);

export const UsagePerModelSkeleton = () => (
  <div className="flex flex-col gap-8" aria-busy="true" aria-live="polite">
    <PieSkeleton />
    <div className="flex flex-col gap-3">
      {Array.from({ length: 5 }).map((_, i) => (
        <ModelRowSkeleton key={i} />
      ))}
    </div>
  </div>
);
