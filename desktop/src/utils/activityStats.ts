// Helpers for the Activity settings tab — derives summary stats from the
// daily-message-counts series and the per-model usage aggregates so the tab
// can display a Billing-style stat grid without new backend endpoints.

import type { DailyActivity } from "../api/activityApi";
import type { ModelTotalUsage } from "../api/workspaceApi";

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

// ── Month-over-month helpers ──────────────────────────────────────────────

const monthKeyOf = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
};

/** Returns the activity entries for the given calendar month. */
export const filterByMonth = (
  activity: DailyActivity[],
  year: number,
  month: number, // 0–11
): DailyActivity[] => {
  const key = monthKeyOf(new Date(year, month, 1));
  return activity.filter((a) => a.day.startsWith(key));
};

/** Earliest day in the activity series, or null if empty. */
export const firstActivityDay = (activity: DailyActivity[]): string | null => {
  let min: string | null = null;
  for (const a of activity) {
    if (a.count > 0 && (min === null || a.day < min)) min = a.day;
  }
  return min;
};

/**
 * True when the user has no recorded activity in any month before the given
 * (year, month). Used to suppress month-over-month deltas — the comparison
 * is meaningless when there's no prior period.
 */
export const isFirstActiveMonth = (
  activity: DailyActivity[],
  year: number,
  month: number,
): boolean => {
  const first = firstActivityDay(activity);
  if (!first) return true;
  const firstKey = first.slice(0, 7); // YYYY-MM
  const currentKey = monthKeyOf(new Date(year, month, 1));
  return firstKey >= currentKey;
};

/**
 * Percent delta of `current` over `previous`, returned as a signed integer.
 * `previous` of 0 → null (undefined ratio, caller decides how to render).
 */
export const percentDelta = (current: number, previous: number): number | null => {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
};

/** Last N days of activity, padded with 0s for missing days. */
export const recentDailySeries = (
  activity: DailyActivity[],
  days: number,
): number[] => {
  const map = new Map<string, number>();
  for (const a of activity) map.set(a.day, a.count);

  const out: number[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * DAY_MS);
    out.push(map.get(toLocalDateKey(d)) ?? 0);
  }
  return out;
};

/**
 * Find the date range of the longest consecutive-day streak in the series.
 * Returns null when no streak exists. Useful for the "Mar 18 — Mar 26" sub-line.
 */
export const longestStreakRange = (
  activity: DailyActivity[],
): { start: string; end: string; length: number } | null => {
  const days = Array.from(
    new Set(activity.filter((a) => a.count > 0).map((a) => a.day)),
  ).sort();
  if (days.length === 0) return null;

  let bestStart = days[0];
  let bestEnd = days[0];
  let bestLen = 1;
  let curStart = days[0];
  let curLen = 1;

  for (let i = 1; i < days.length; i++) {
    const prev = new Date(days[i - 1]);
    const cur = new Date(days[i]);
    if (cur.getTime() - prev.getTime() === DAY_MS) {
      curLen++;
    } else {
      curStart = days[i];
      curLen = 1;
    }
    if (curLen > bestLen) {
      bestLen = curLen;
      bestStart = curStart;
      bestEnd = days[i];
    }
  }

  return { start: bestStart, end: bestEnd, length: bestLen };
};
