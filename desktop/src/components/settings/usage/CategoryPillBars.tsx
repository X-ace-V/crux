/**
 * Category pill-bar breakdown for the Usage page.
 *
 * Layout per section:
 *   <Section heading>                                 Cost
 *   (Input only) <sub-label>  [ ████░░░░░ ]  tokens (%)
 *   (others)                  [ ████░░░░░ ]  tokens (%)
 *
 * Fill semantics (linear — bar width directly matches displayed percent):
 *  - Input sub-bars: width = share of inputTokens.
 *  - Output / Reasoning / Cache: width = share of totalTokens.
 *
 * Values below MIN_VISIBLE_PCT clamp up so they remain visible as a sliver;
 * everything above the floor is to-scale.
 */

import { memo } from "react";
import type { CostBreakdown, InputBreakdown } from "../../../api/coworkApi";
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
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheTokens: number;
  inputBreakdown: InputBreakdown;
  /** Real dollar amounts per category, computed backend-side from SDK pricing. */
  costBreakdown: CostBreakdown;
}

const MIN_VISIBLE_PCT = 2;
const LOW_RANGE_THRESHOLD = 8;

/**
 * Piecewise fill:
 *  - Above LOW_RANGE_THRESHOLD: linear (display width exactly equals real %).
 *  - Below: sqrt-boosted so tiny values stay distinguishable instead of all
 *    clamping to the same minimum. Continuous at the threshold.
 */
const computeDisplayPct = (value: number, reference: number): number => {
  if (value <= 0 || reference <= 0) return 0;
  const pct = Math.min(100, (value / reference) * 100);
  if (pct >= LOW_RANGE_THRESHOLD) return pct;
  const r = pct / LOW_RANGE_THRESHOLD;
  return (
    Math.sqrt(r) * (LOW_RANGE_THRESHOLD - MIN_VISIBLE_PCT) + MIN_VISIBLE_PCT
  );
};

interface PillBarProps {
  color: string;
  displayPct: number;
}

const PillBar = ({ color, displayPct }: PillBarProps) => (
  <div className="relative w-full h-6 rounded-full border border-light-sidebar-stroke dark:border-[#3E3939] overflow-hidden bg-transparent">
    <div
      className="absolute inset-y-0 left-0 transition-all duration-300"
      style={{
        width: `${displayPct}%`,
        backgroundColor: color,
      }}
    />
  </div>
);

interface BarRowProps {
  label?: string;
  tokens: number;
  realPct: number;
  displayPct: number;
  color: string;
}

const BarRow = ({ label, tokens, realPct, displayPct, color }: BarRowProps) => (
  <div className="flex items-center gap-3">
    {label !== undefined && (
      <span
        className="w-28 md:w-36 shrink-0 text-xs font-medium text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi truncate"
        title={label}
      >
        {label}
      </span>
    )}
    <div className="flex-1 min-w-0">
      <PillBar color={color} displayPct={displayPct} />
    </div>
    <span className="w-28 shrink-0 text-right text-xs font-medium text-light-text-primary dark:text-white font-family-satoshi tabular-nums whitespace-nowrap">
      {formatTokens(tokens)}{" "}
      <span className="text-light-text-secondary dark:text-dark-text-secondary">
        ({realPct.toFixed(1)}%)
      </span>
    </span>
  </div>
);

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
  inputTokens,
  outputTokens,
  reasoningTokens,
  cacheTokens,
  inputBreakdown,
  costBreakdown,
}: CategoryPillBarsProps) => {
  const inputCost = costBreakdown.input;
  const outputCost = costBreakdown.output;
  const reasoningCost = costBreakdown.reasoning;
  const cacheCost = costBreakdown.cacheRead + costBreakdown.cacheWrite;

  const subSum = INPUT_SUB_ORDER.reduce(
    (s, k) => s + (inputBreakdown[k] || 0),
    0,
  );
  const subsWithData = INPUT_SUB_ORDER.filter(
    (k) => (inputBreakdown[k] || 0) > 0,
  );

  // Scale sub-values so they sum to the actual inputTokens, absorbing any
  // rounding drift between the estimated breakdown and the reported input.
  const subsScaled = subsWithData.map((key) => {
    const raw = inputBreakdown[key] || 0;
    const scaled = subSum > 0 ? (raw / subSum) * inputTokens : raw;
    return { key, value: scaled };
  });

  return (
    <div className="flex flex-col gap-6">
      <Section title={CATEGORY_LABELS.input} cost={inputCost}>
        {subsWithData.length > 0 ? (
          subsScaled.map(({ key, value }) => {
            const realPct = inputTokens > 0 ? (value / inputTokens) * 100 : 0;
            return (
              <BarRow
                key={key}
                label={INPUT_SUB_LABELS[key as InputSubKey]}
                tokens={value}
                realPct={realPct}
                displayPct={computeDisplayPct(value, inputTokens)}
                color={INPUT_SUB_COLORS[key as InputSubKey]}
              />
            );
          })
        ) : (
          <BarRow
            tokens={inputTokens}
            realPct={totalTokens > 0 ? (inputTokens / totalTokens) * 100 : 0}
            displayPct={computeDisplayPct(inputTokens, totalTokens)}
            color={CATEGORY_COLORS.input}
          />
        )}
        {subsWithData.length > 0 && (
          <p className="text-[11px] italic text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi mt-1">
            Sub-distribution is estimated. Percentages are each component's
            share of total input tokens.
          </p>
        )}
      </Section>

      <Section title={CATEGORY_LABELS.output} cost={outputCost}>
        <BarRow
          tokens={outputTokens}
          realPct={totalTokens > 0 ? (outputTokens / totalTokens) * 100 : 0}
          displayPct={computeDisplayPct(outputTokens, totalTokens)}
          color={CATEGORY_COLORS.output}
        />
      </Section>

      <Section title={CATEGORY_LABELS.reasoning} cost={reasoningCost}>
        <BarRow
          tokens={reasoningTokens}
          realPct={totalTokens > 0 ? (reasoningTokens / totalTokens) * 100 : 0}
          displayPct={computeDisplayPct(reasoningTokens, totalTokens)}
          color={CATEGORY_COLORS.reasoning}
        />
      </Section>

      <Section title={CATEGORY_LABELS.cache} cost={cacheCost}>
        <BarRow
          tokens={cacheTokens}
          realPct={totalTokens > 0 ? (cacheTokens / totalTokens) * 100 : 0}
          displayPct={computeDisplayPct(cacheTokens, totalTokens)}
          color={CATEGORY_COLORS.cache}
        />
      </Section>
    </div>
  );
};

export default memo(CategoryPillBars);
