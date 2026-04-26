/**
 * Activity tab — Billing-style flat layout. Shows a small grid of derived
 * stats (messages, active days, streaks, tokens, favorite model) followed
 * by the existing GitHub-style heatmap. Lays out the stats in a 3×2 grid
 * with thin border lines so the visual matches the Billing tab's flat
 * "lines, no fills" aesthetic.
 */

import { memo, useEffect, useMemo, useState } from "react";
import ActivityHeatmap from "./ActivityHeatmap";
import { getDailyActivity, type DailyActivity } from "../../api/activityApi";
import {
  fetchTotalUsage,
  type TotalUsageData,
} from "../../api/coworkApi";
import {
  computeStreaks,
  countActiveDays,
  formatTokensCompact,
  pickFavoriteModel,
  sumMessages,
} from "../../utils/activityStats";
import { displayModelName } from "../chat/ModelSelectMenu";

interface StatCell {
  label: string;
  value: string;
  /** Extra column span so wide values (long model ids) don't truncate. */
  span?: 1 | 2 | 3;
}

const SPAN_CLASS: Record<1 | 2 | 3, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-3",
};

const StatGrid = ({ cells }: { cells: StatCell[] }) => (
  <div className="grid grid-cols-4 border-t border-l border-light-text-secondary/15 dark:border-dark-text-secondary/15 font-family-satoshi">
    {cells.map((c) => (
      <div
        key={c.label}
        className={`${SPAN_CLASS[c.span ?? 1]} border-r border-b border-light-text-secondary/15 dark:border-dark-text-secondary/15 px-4 py-2.5`}
      >
        <p className="text-xs uppercase tracking-wider text-light-text-secondary dark:text-dark-text-secondary">
          {c.label}
        </p>
        <p className="mt-0.5 text-base font-semibold tabular-nums text-light-text-primary dark:text-white truncate">
          {c.value}
        </p>
      </div>
    ))}
  </div>
);

const ActivitySettings = () => {
  const [activity, setActivity] = useState<DailyActivity[] | null>(null);
  const [usage, setUsage] = useState<TotalUsageData | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([getDailyActivity(), fetchTotalUsage()])
      .then(([activityRes, usageRes]) => {
        if (cancelled) return;
        if (activityRes.status === "fulfilled") {
          setActivity(activityRes.value.activity);
        } else {
          setActivity([]);
        }
        if (usageRes.status === "fulfilled") setUsage(usageRes.value);
      });
    return () => { cancelled = true; };
  }, []);

  const stats = useMemo<StatCell[]>(() => {
    const a = activity ?? [];
    const { current, longest } = computeStreaks(a);
    const totalMessages = sumMessages(a);
    const activeDays = countActiveDays(a);
    const totalTokens = usage?.totalTokens ?? 0;
    const favorite = usage ? pickFavoriteModel(usage.byModel) : null;

    // 4-column layout: row 1 has four single-width cells; row 2 has Longest
    // streak + Favorite model spanning the remaining 3 columns so long model
    // ids ("anthropic/claude-opus-4.7") have room and don't truncate.
    return [
      { label: "Messages", value: totalMessages.toLocaleString() },
      { label: "Active days", value: activeDays.toLocaleString() },
      { label: "Total tokens", value: formatTokensCompact(totalTokens) },
      { label: "Current streak", value: `${current}d` },
      { label: "Longest streak", value: `${longest}d` },
      {
        label: "Favorite model",
        value: favorite ? displayModelName(favorite.id) : "—",
        span: 3,
      },
    ];
  }, [activity, usage]);

  return (
    <div className="max-w-3xl">
      <h2 className="text-xl font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-6">
        Activity
      </h2>

      <StatGrid cells={stats} />

      <div className="mt-8">
        <ActivityHeatmap />
      </div>
    </div>
  );
};

export default memo(ActivitySettings);
