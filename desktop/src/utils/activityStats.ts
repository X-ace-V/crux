// Helpers for the Activity settings tab — derives summary stats from the
// daily-message-counts series and the per-model usage aggregates so the tab
// can display a Billing-style stat grid without new backend endpoints.

import type { DailyActivity } from "../api/activityApi";
import type { ModelTotalUsage } from "../api/coworkApi";

const DAY_MS = 24 * 60 * 60 * 1000;

const toLocalDateKey = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

export const sumMessages = (activity: DailyActivity[]): number =>
  activity.reduce((s, a) => s + (a.count || 0), 0);

export const countActiveDays = (activity: DailyActivity[]): number =>
  activity.reduce((s, a) => s + (a.count > 0 ? 1 : 0), 0);

/**
 * Current streak (days up to today with messages, allowing today to be empty
 * — only break the streak after a full no-message day) + longest streak in
 * the provided window. Both are computed from a sparse daily series.
 */
export const computeStreaks = (
  activity: DailyActivity[],
): { current: number; longest: number } => {
  if (activity.length === 0) return { current: 0, longest: 0 };

  const days = new Set<string>();
  for (const a of activity) if (a.count > 0) days.add(a.day);

  let longest = 0;
  let current = 0;
  let cursor = 0;
  const sorted = Array.from(days).sort();

  while (cursor < sorted.length) {
    let runLen = 1;
    while (cursor + 1 < sorted.length) {
      const a = new Date(sorted[cursor]);
      const b = new Date(sorted[cursor + 1]);
      if (b.getTime() - a.getTime() === DAY_MS) {
        runLen++;
        cursor++;
      } else {
        break;
      }
    }
    if (runLen > longest) longest = runLen;
    cursor++;
  }

  // Current streak: walk back from today; if today has activity, count it.
  // If today has no activity but yesterday does, the streak is the run that
  // ended yesterday (so one quiet day doesn't immediately reset to zero).
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today.getTime() - DAY_MS);

  const startKey = days.has(toLocalDateKey(today))
    ? toLocalDateKey(today)
    : days.has(toLocalDateKey(yesterday))
      ? toLocalDateKey(yesterday)
      : null;

  if (startKey) {
    let walker = new Date(startKey);
    while (days.has(toLocalDateKey(walker))) {
      current++;
      walker = new Date(walker.getTime() - DAY_MS);
    }
  }

  return { current, longest };
};

/**
 * Pick the model with the most requests recorded in the per-model totals.
 * Returns null when no usage has been recorded yet.
 */
export const pickFavoriteModel = (
  byModel: Record<string, ModelTotalUsage>,
): { id: string; usage: ModelTotalUsage } | null => {
  let best: { id: string; usage: ModelTotalUsage } | null = null;
  for (const [id, usage] of Object.entries(byModel)) {
    if (!best || usage.requestCount > best.usage.requestCount) {
      best = { id, usage };
    }
  }
  return best;
};

/**
 * Compact a token count into a short label. 8,300,000 → "8.3M",
 * 19,415 → "19.4k". Sub-thousand returns the full number.
 */
export const formatTokensCompact = (n: number): string => {
  if (n < 1_000) return n.toLocaleString();
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
};
