/**
 * Category pill-bar breakdown for the Usage page.
 *
 * Layout per section:
 *   <label>                                        Cost
 *   ┌──────────────────────────────────────────────┐
 *   │ ████                                         │
 *   └──────────────────────────────────────────────┘
 *
 * Bar fills use sqrt scaling against the largest bar in the set so small
 * values stay visible without breaking the ordering (sqrt is monotonic:
 * bigger raw value → bigger fill). Tooltip shows the real %-of-total.
 */

import { memo } from "react";
import type { InputBreakdown } from "../../../api/coworkApi";
import {
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  INPUT_SUB_COLORS,
  INPUT_SUB_LABELS,
  INPUT_SUB_ORDER,
  formatCost,
  formatTokens,
  type InputSubKey,
} from "./usageColors";

interface CategoryPillBarsProps {
  totalTokens: number;
  totalCost: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheTokens: number;
  inputBreakdown: InputBreakdown;
}

interface PillBarProps {
  value: number;
  totalTokens: number;
  maxValue: number;
  color: string;
  label: string;
}

const MIN_VISIBLE_PCT = 6;

const PillBar = ({ value, totalTokens, maxValue, color, label }: PillBarProps) => {
  const realPct =
    totalTokens > 0 ? Math.max(0, Math.min(100, (value / totalTokens) * 100)) : 0;
  // Non-linear display: sqrt of ratio-to-max keeps strict ordering, shrinks
  // the dominant-value lead, and makes long-tail bars clearly readable.
  const ratio = maxValue > 0 ? Math.min(1, value / maxValue) : 0;
  const scaled = Math.sqrt(ratio) * 100;
  const displayPct = value > 0 ? Math.max(scaled, MIN_VISIBLE_PCT) : 0;

  return (
    <div
      className="relative w-full h-6 rounded-full border border-light-sidebar-stroke dark:border-[#3E3939] overflow-hidden bg-transparent"
      title={`${label}: ${formatTokens(value)} (${realPct.toFixed(1)}%)`}
    >
      <div
        className="absolute inset-y-0 left-0 transition-all duration-300"
        style={{
          width: `${displayPct}%`,
          backgroundColor: color,
        }}
      />
    </div>
  );
};

interface SectionProps {
  title: string;
  cost: number;
  children: React.ReactNode;
}

const Section = ({ title, cost, children }: SectionProps) => (
  <div className="flex flex-col gap-2">
    <div className="flex items-baseline justify-between">
      <span className="text-sm font-semibold text-light-text-primary dark:text-white font-family-satoshi">
        {title}
      </span>
      <span className="text-sm font-medium text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
        {formatCost(cost)}
      </span>
    </div>
    <div className="flex flex-col gap-2">{children}</div>
  </div>
);

const CategoryPillBars = ({
  totalTokens,
  totalCost,
  inputTokens,
  outputTokens,
  reasoningTokens,
  cacheTokens,
  inputBreakdown,
}: CategoryPillBarsProps) => {
  // Proportional cost split (backend only stores total cost).
  const costRatio = totalTokens > 0 ? totalCost / totalTokens : 0;
  const inputCost = inputTokens * costRatio;
  const outputCost = outputTokens * costRatio;
  const reasoningCost = reasoningTokens * costRatio;
  const cacheCost = cacheTokens * costRatio;

  const subSum = INPUT_SUB_ORDER.reduce(
    (s, k) => s + (inputBreakdown[k] || 0),
    0,
  );
  const subsWithData = INPUT_SUB_ORDER.filter(
    (k) => (inputBreakdown[k] || 0) > 0,
  );

  // Scaled sub-values used both for display and for computing maxValue,
  // so the largest bar (whether a sub-bar or a top-level category) sets 100%.
  const subsScaled = subsWithData.map((key) => {
    const raw = inputBreakdown[key] || 0;
    const scaled = subSum > 0 ? (raw / subSum) * inputTokens : raw;
    return { key, value: scaled };
  });

  const allBarValues: number[] = [
    ...(subsWithData.length > 0 ? subsScaled.map((s) => s.value) : [inputTokens]),
    outputTokens,
    reasoningTokens,
    cacheTokens,
  ];
  const maxValue = Math.max(0, ...allBarValues);

  return (
    <div className="flex flex-col gap-6">
      <Section title={CATEGORY_LABELS.input} cost={inputCost}>
        {subsWithData.length > 0 ? (
          subsScaled.map(({ key, value }) => (
            <PillBar
              key={key}
              value={value}
              totalTokens={totalTokens}
              maxValue={maxValue}
              color={INPUT_SUB_COLORS[key as InputSubKey]}
              label={`${CATEGORY_LABELS.input} · ${INPUT_SUB_LABELS[key as InputSubKey]}`}
            />
          ))
        ) : (
          <PillBar
            value={inputTokens}
            totalTokens={totalTokens}
            maxValue={maxValue}
            color={CATEGORY_COLORS.input}
            label={CATEGORY_LABELS.input}
          />
        )}
        {subsWithData.length > 0 && (
          <p className="text-[11px] italic text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-1">
            Input sub-distribution is estimated.
          </p>
        )}
      </Section>

      <Section title={CATEGORY_LABELS.output} cost={outputCost}>
        <PillBar
          value={outputTokens}
          totalTokens={totalTokens}
          maxValue={maxValue}
          color={CATEGORY_COLORS.output}
          label={CATEGORY_LABELS.output}
        />
      </Section>

      <Section title={CATEGORY_LABELS.reasoning} cost={reasoningCost}>
        <PillBar
          value={reasoningTokens}
          totalTokens={totalTokens}
          maxValue={maxValue}
          color={CATEGORY_COLORS.reasoning}
          label={CATEGORY_LABELS.reasoning}
        />
      </Section>

      <Section title={CATEGORY_LABELS.cache} cost={cacheCost}>
        <PillBar
          value={cacheTokens}
          totalTokens={totalTokens}
          maxValue={maxValue}
          color={CATEGORY_COLORS.cache}
          label={CATEGORY_LABELS.cache}
        />
      </Section>
    </div>
  );
};

export default memo(CategoryPillBars);
