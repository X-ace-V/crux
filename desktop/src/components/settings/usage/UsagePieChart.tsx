/**
 * Usage pie chart with two modes:
 *  - "models": one slice per model (click to drill in)
 *  - "categories": Cache / Input (subdivided into sub-categories) / Output / Reasoning
 */

import { memo, useMemo, useState } from "react";
import FadeClip from '../../common/FadeClip';
import ProviderLogo from '../../common/ProviderLogo';
import {
  PieChart,
  Pie,
  Cell,
  Sector,
  Tooltip,
} from "recharts";
import useIsMobile from "../../../hooks/useIsMobile";
import type { InputBreakdown } from "../../../api/workspaceApi";
import {
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  INPUT_SUB_COLORS,
  INPUT_SUB_LABELS,
  INPUT_SUB_ORDER,
  formatTokens,
  type CategoryKey,
  type InputSubKey,
} from "./usageColors";

interface CategoryTotals {
  input: number;
  output: number;
  reasoning: number;
  cache: number;
  inputBreakdown: InputBreakdown;
}

export interface ModelSlice {
  /** Stable id used by the click handler (provider id or model id). */
  id: string;
  /** Text label shown in the legend. */
  label: string;
  tokens: number;
  color: string;
  /** Optional icon shown next to the legend label. */
  icon?: string;
}

type UsagePieChartProps =
  | {
      mode: "models";
      models: ModelSlice[];
      onSliceClick?: (id: string) => void;
    }
  | {
      mode: "categories";
      totals: CategoryTotals;
    };

interface FlatSlice {
  id: string;
  label: string;
  value: number;
  color: string;
  sliceId?: string;
  icon?: string;
  parent?: CategoryKey;
}

const MIN_SLICE_RATIO = 0.03;

/** Boosts tiny slices so they stay visible, but keeps the real value for tooltips. */
const balance = (slices: FlatSlice[]): Array<FlatSlice & { display: number }> => {
  const active = slices.filter((s) => s.value > 0);
  if (active.length === 0) return [];

  const total = active.reduce((s, d) => s + d.value, 0);
  const belowMin = active.filter((d) => d.value / total < MIN_SLICE_RATIO);
  const aboveMin = active.filter((d) => d.value / total >= MIN_SLICE_RATIO);

  if (belowMin.length === 0) {
    return active.map((d) => ({ ...d, display: d.value }));
  }

  const reserved = belowMin.length * total * MIN_SLICE_RATIO;
  const aboveSum = aboveMin.reduce((s, d) => s + d.value, 0);
  const remaining = Math.max(total - reserved, 0);

  return active.map((d) => {
    if (d.value / total < MIN_SLICE_RATIO) {
      return { ...d, display: total * MIN_SLICE_RATIO };
    }
    return {
      ...d,
      display: aboveSum > 0 ? (d.value / aboveSum) * remaining : d.value,
    };
  });
};

const CustomTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.[0]) return null;
  const d = payload[0].payload as FlatSlice & { display: number };
  return (
    <div className="bg-white/95 dark:bg-[#1a1a1a]/95 border border-light-sidebar-stroke/60 dark:border-dark-sidebar-stroke/80 rounded px-2 py-1 backdrop-blur-sm shadow-sm pointer-events-none">
      <p className="text-[10px] leading-tight text-light-text-primary dark:text-white font-family-satoshi whitespace-nowrap">
        {d.label} · {formatTokens(d.value)}
      </p>
    </div>
  );
};

const buildCategorySlices = (totals: CategoryTotals): FlatSlice[] => {
  const slices: FlatSlice[] = [];
  const { input, output, reasoning, cache, inputBreakdown } = totals;

  if (cache > 0) {
    slices.push({
      id: "cache",
      label: CATEGORY_LABELS.cache,
      value: cache,
      color: CATEGORY_COLORS.cache,
      parent: "cache",
    });
  }

  if (input > 0) {
    const subSum = INPUT_SUB_ORDER.reduce(
      (s, k) => s + (inputBreakdown?.[k] || 0),
      0,
    );
    if (subSum > 0) {
      for (const key of INPUT_SUB_ORDER) {
        const v = inputBreakdown?.[key] || 0;
        if (v <= 0) continue;
        // Scale sub-values so they sum to the actual input total (handles
        // rounding drift between breakdown and reported input count).
        const scaled = (v / subSum) * input;
        slices.push({
          id: `input-${key}`,
          label: INPUT_SUB_LABELS[key as InputSubKey],
          value: scaled,
          color: INPUT_SUB_COLORS[key as InputSubKey],
          parent: "input",
        });
      }
    } else {
      slices.push({
        id: "input",
        label: CATEGORY_LABELS.input,
        value: input,
        color: CATEGORY_COLORS.input,
        parent: "input",
      });
    }
  }

  if (output > 0) {
    slices.push({
      id: "output",
      label: CATEGORY_LABELS.output,
      value: output,
      color: CATEGORY_COLORS.output,
      parent: "output",
    });
  }

  if (reasoning > 0) {
    slices.push({
      id: "reasoning",
      label: CATEGORY_LABELS.reasoning,
      value: reasoning,
      color: CATEGORY_COLORS.reasoning,
      parent: "reasoning",
    });
  }

  return slices;
};

const CategoryLegend = () => (
  <div className="flex flex-col gap-2">
    {(Object.keys(CATEGORY_COLORS) as CategoryKey[]).map((key) => (
      <div key={key} className="flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-sm"
          style={{ backgroundColor: CATEGORY_COLORS[key] }}
        />
        <span className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi">
          {CATEGORY_LABELS[key]}
        </span>
      </div>
    ))}
  </div>
);

const ModelLegend = ({ models }: { models: ModelSlice[] }) => (
  <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-2">
    {models.map((m) => (
      <div key={m.id} className="flex items-center gap-2">
        <span
          className="w-2.5 h-2.5 rounded-sm shrink-0"
          style={{ backgroundColor: m.color }}
        />
        {m.icon && (
          <ProviderLogo name={m.label} src={m.icon} bare size={16} className="shrink-0" />
        )}
        <FadeClip className="text-sm font-medium text-light-text-primary dark:text-white font-family-satoshi flex-1 min-w-0">
          {m.label}
        </FadeClip>
      </div>
    ))}
  </div>
);

/** Hover-expanded slice: same sector pushed outward a few pixels. */
const ActiveSliceShape = (props: any) => {
  const { cx, cy, innerRadius, outerRadius, startAngle, endAngle, fill } = props;
  return (
    <Sector
      cx={cx}
      cy={cy}
      innerRadius={innerRadius}
      outerRadius={outerRadius + 6}
      startAngle={startAngle}
      endAngle={endAngle}
      fill={fill}
    />
  );
};

const EmptyPie = ({ isMobile }: { isMobile: boolean }) => (
  <div className="w-full h-full flex items-center justify-center">
    <div
      className={`${isMobile ? "w-32 h-32" : "w-40 h-40"} rounded-full border-2 border-dashed border-light-sidebar-stroke dark:border-[#333] flex items-center justify-center`}
    >
      <span className="text-sm text-light-text-secondary dark:text-dark-text-secondary">
        No data
      </span>
    </div>
  </div>
);

const UsagePieChart = (props: UsagePieChartProps) => {
  const isMobile = useIsMobile();
  const [activeIndex, setActiveIndex] = useState<number | undefined>(undefined);

  // The chart box is a fixed pixel size (the w-48/w-40 wrapper below), so use a
  // fixed-size PieChart instead of Recharts' ResponsiveContainer. ResponsiveContainer
  // exists to measure a fluid parent, and when this view is on a hidden/background
  // tab that measurement is -1, which spams "width(-1) height(-1)" warnings on every
  // background re-render. A fixed size never measures, so the warning can't happen.
  const chartPx = isMobile ? 160 : 192; // matches w-40 (10rem) / w-48 (12rem)

  const slices = useMemo<FlatSlice[]>(() => {
    if (props.mode === "categories") return buildCategorySlices(props.totals);
    return props.models.map((m) => ({
      id: `slice-${m.id}`,
      label: m.label,
      value: m.tokens,
      color: m.color,
      sliceId: m.id,
      icon: m.icon,
    }));
  }, [props]);

  const data = balance(slices);
  const isEmpty = data.length === 0;
  const clickable =
    props.mode === "models" &&
    props.models.length > 1 &&
    !!props.onSliceClick;

  const handleSliceClick = (entry: FlatSlice) => {
    if (props.mode !== "models" || !props.onSliceClick || !entry.sliceId) return;
    props.onSliceClick(entry.sliceId);
  };

  return (
    <div
      className={`flex ${isMobile ? "flex-col items-center gap-4" : "items-center justify-center gap-8"}`}
    >
      <div className={`${isMobile ? "w-40 h-40" : "w-48 h-48"} shrink-0`}>
        {isEmpty ? (
          <EmptyPie isMobile={isMobile} />
        ) : (
          <PieChart width={chartPx} height={chartPx}>
              <Pie
                data={data}
                cx="50%"
                cy="50%"
                innerRadius={isMobile ? 38 : 48}
                outerRadius={isMobile ? 65 : 80}
                paddingAngle={1}
                dataKey="display"
                stroke="none"
                activeShape={ActiveSliceShape}
                onMouseEnter={(_, idx) => setActiveIndex(idx)}
                onMouseLeave={() => setActiveIndex(undefined)}
                onClick={clickable ? (d: any) => handleSliceClick(d.payload) : undefined}
                // recharts v3 dropped activeIndex from the public Pie props —
                // still honored at runtime, spread via `any` to satisfy the
                // stricter v3 type definition.
                {...({ activeIndex } as any)}
              >
                {data.map((entry) => (
                  <Cell key={entry.id} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip content={<CustomTooltip />} />
            </PieChart>
        )}
      </div>

      {props.mode === "categories" ? (
        <CategoryLegend />
      ) : (
        <ModelLegend models={props.models} />
      )}
    </div>
  );
};

export default memo(UsagePieChart);
