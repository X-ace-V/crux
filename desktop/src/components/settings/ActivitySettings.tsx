/**
 * Activity tab — copies the reference design: 4-up + 2-up cards inside one
 * rounded surface, big number with tiny unit, contextual sub-line, and a
 * mini visual (sparkline / bar / progress / chip) per card.
 *
 * Month-over-month deltas come from the existing daily-activity series.
 * Token-side MoM isn't possible today (backend stores lifetime totals only,
 * no per-day breakdown — see services/usage/usageDatabase.ts) so the tokens
 * card shows "≈ X tokens per message" instead of a delta.
 *
 * First-active-month case: when there's no prior month with activity, deltas
 * collapse to "New this month" — comparison is meaningless without a prior
 * period.
 */

import { memo, useEffect, useMemo, useState } from "react";
import ActivityHeatmap from "./ActivityHeatmap";
import { getDailyActivity, type DailyActivity } from "../../api/activityApi";
import {
  fetchTotalUsage,
  type TotalUsageData,
} from "../../api/workspaceApi";
import { getCached, setCached } from "../../lib/settingsCache";
import {
  computeStreaks,
  countActiveDays,
  filterByMonth,
  formatTokensCompact,
  longestStreakRange,
  percentDelta,
  pickFavoriteModel,
  recentDailySeries,
  sumMessages,
} from "../../utils/activityStats";
import { displayModelName } from "../chat/ModelSelectMenu";
import FadeClip from "../common/FadeClip";
import { useTheme, PALETTES, DARK_PALETTES } from "../../context/ThemeContext";

// ── Mini visuals (SVG) ────────────────────────────────────────────────────

const Sparkline = ({ data, color }: { data: number[]; color: string }) => {
  if (data.length === 0) return null;
  const max = Math.max(...data, 1);
  const w = 56;
  const h = 18;
  const step = data.length > 1 ? w / (data.length - 1) : 0;
  const points = data
    .map((v, i) => `${(i * step).toFixed(2)},${(h - (v / max) * h).toFixed(2)}`)
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="overflow-visible">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth={1.25}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
};

const MiniBars = ({
  data,
  fillStrong,
  fillMuted,
}: {
  data: number[];
  fillStrong: string;
  fillMuted: string;
}) => {
  if (data.length === 0) return null;
  const max = Math.max(...data, 1);
  const peak = data.lastIndexOf(max);
  const barW = 5;
  const gap = 2;
  const h = 20;
  return (
    <svg
      viewBox={`0 0 ${data.length * (barW + gap)} ${h}`}
      width={data.length * (barW + gap)}
      height={h}
    >
      {data.map((v, i) => {
        const bh = Math.max(2, (v / max) * h);
        return (
          <rect
            key={i}
            x={i * (barW + gap)}
            y={h - bh}
            width={barW}
            height={bh}
            rx={1}
            fill={i === peak ? fillStrong : fillMuted}
          />
        );
      })}
    </svg>
  );
};

/** 8-segment progress dots — used for the "current streak today" indicator. */
const ProgressDots = ({
  filled,
  fillStrong,
  fillMuted,
}: {
  filled: number;
  fillStrong: string;
  fillMuted: string;
}) => {
  const total = 8;
  return (
    <div className="flex items-center gap-0.75">
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className="w-1.25 h-3.5 rounded-[1px]"
          style={{ backgroundColor: i < filled ? fillStrong : fillMuted }}
        />
      ))}
    </div>
  );
};

// ── Section primitives ────────────────────────────────────────────────────
// Each section is a "panel" inside one of the two outer rounded containers.
// No own border or background — separation comes from the parent's
// `divide-x` hairline. Mirrors the reference design's unified-card look.

interface SectionProps {
  label: string;
  value?: string;
  unit?: string;
  subline?: React.ReactNode;
  visual?: React.ReactNode;
  /** Custom value-area override (e.g. the favorite-model chip). */
  valueNode?: React.ReactNode;
}

const Section = ({ label, value, unit, subline, visual, valueNode }: SectionProps) => (
  <div className="flex flex-col justify-between gap-2.5 px-5 py-3.5 min-h-27 min-w-0">
    <p className="text-[10.5px] uppercase tracking-widest text-light-text-secondary dark:text-dark-text-secondary">
      {label}
    </p>

    {valueNode ? (
      valueNode
    ) : (
      <p className="text-[32px] leading-none font-bold tabular-nums text-light-text-primary dark:text-white">
        {value}
        {unit && (
          <span className="text-[14px] font-normal text-light-text-secondary dark:text-dark-text-secondary ml-0.5">
            {unit}
          </span>
        )}
      </p>
    )}

    <div className="flex items-center justify-between gap-2 min-w-0">
      <FadeClip as="p" className="text-[10px] text-light-text-secondary dark:text-dark-text-secondary leading-tight min-w-0 flex-1">
        {subline}
      </FadeClip>
      {visual && <div className="shrink-0">{visual}</div>}
    </div>
  </div>
);

// Outer container with internal vertical hairline dividers between sections.
const PanelGroup = ({ children }: { children: React.ReactNode }) => (
  <div
    className="
      relative rounded-2xl overflow-hidden font-family-satoshi
      bg-white dark:bg-dark-input
      shadow-[0_1px_3px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)]
      dark:shadow-none
      border border-black/4 dark:border-white/4
    "
  >
    {children}
  </div>
);

// ── Delta sub-line helper ────────────────────────────────────────────────

const DeltaLine = ({
  delta,
  unitLabel,
}: {
  delta: number | null;
  unitLabel: string; // "vs last month"
}) => {
  // First-active-month / no-prior-data → render nothing. Per spec: an empty
  // sub-line is preferable to a wordy "Your first active month" string that
  // wraps and clutters the card.
  if (delta === null) return null;
  const sign = delta > 0 ? "↑" : delta < 0 ? "↓" : "·";
  const tone =
    delta > 0
      ? "text-emerald-500"
      : delta < 0
        ? "text-red-400"
        : "text-light-text-secondary dark:text-dark-text-secondary";
  return (
    <>
      <span className={`${tone} font-medium`}>
        {sign} {Math.abs(delta)}%
      </span>{" "}
      {unitLabel}
    </>
  );
};

// ── Date formatters ──────────────────────────────────────────────────────

const formatDateShort = (iso: string): string => {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

// ── Main component ───────────────────────────────────────────────────────

const ActivitySettings = () => {
  // Nursing: seed from cache for an instant render on revisit, then always
  // revalidate in the background (activity/usage accrue over time). The usage
  // total shares its key with the Usage tab so they dedupe.
  const [activity, setActivity] = useState<DailyActivity[] | null>(
    () => getCached<DailyActivity[]>("settings:activity:daily") ?? null,
  );
  const [usage, setUsage] = useState<TotalUsageData | null>(
    () => getCached<TotalUsageData>("settings:usage:total") ?? null,
  );
  const { theme, paletteId, darkPaletteId } = useTheme();

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([getDailyActivity(), fetchTotalUsage()])
      .then(([activityRes, usageRes]) => {
        if (cancelled) return;
        if (activityRes.status === "fulfilled") {
          setActivity(activityRes.value.activity);
          setCached("settings:activity:daily", activityRes.value.activity);
        } else {
          // Keep any cached value on a transient failure rather than blanking it.
          setActivity((prev) => prev ?? []);
        }
        if (usageRes.status === "fulfilled") {
          setUsage(usageRes.value);
          setCached("settings:usage:total", usageRes.value);
        }
      });
    return () => { cancelled = true; };
  }, []);

  // Resolve accent palette shades for chart fills/strokes.
  const accent = useMemo(() => {
    if (theme === "dark") {
      const p = DARK_PALETTES.find((x) => x.id === darkPaletteId) ?? DARK_PALETTES[0];
      return { strong: p.dark[40], surface: p.dark[30], muted: p.dark[20] };
    }
    const p = PALETTES.find((x) => x.id === paletteId) ?? PALETTES[0];
    return { strong: p.light[40], surface: p.light[30], muted: p.light[20] };
  }, [theme, paletteId, darkPaletteId]);

  const cards = useMemo(() => {
    const a = activity ?? [];
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth();
    const prevDate = new Date(curY, curM - 1, 1);
    const prevY = prevDate.getFullYear();
    const prevM = prevDate.getMonth();

    const thisMonth = filterByMonth(a, curY, curM);
    const lastMonth = filterByMonth(a, prevY, prevM);

    const msgsNow = sumMessages(thisMonth);
    const msgsPrev = sumMessages(lastMonth);
    const daysNow = countActiveDays(thisMonth);
    const daysPrev = countActiveDays(lastMonth);

    // percentDelta returns null when previous is 0 — covers the first-month
    // case organically. The explicit isFirstActiveMonth check is now dead
    // weight (both paths land at null) so we drop it.
    const msgsDelta = percentDelta(msgsNow, msgsPrev);
    const daysDelta = percentDelta(daysNow, daysPrev);

    const { current, longest } = computeStreaks(a);
    const streakRange = longestStreakRange(a);
    const totalTokens = usage?.totalTokens ?? 0;
    const totalMessagesAllTime = sumMessages(a);
    const tokensPerMsg = totalMessagesAllTime > 0
      ? Math.round(totalTokens / totalMessagesAllTime)
      : 0;
    const favorite = usage ? pickFavoriteModel(usage.byModel) : null;

    // Mini visuals
    const messages30 = recentDailySeries(a, 30);
    const days14 = recentDailySeries(a, 14);

    // Favorite model — render top 3 from byModel for the "X% · Y · Z" line.
    const modelMix = (() => {
      if (!usage) return [] as { id: string; pct: number }[];
      const entries = Object.entries(usage.byModel);
      const total = entries.reduce((s, [, m]) => s + m.requestCount, 0);
      if (total === 0) return [];
      return entries
        .map(([id, m]) => ({ id, pct: Math.round((m.requestCount / total) * 100) }))
        .sort((a, b) => b.pct - a.pct)
        .slice(0, 3);
    })();

    return {
      // Top row
      messages: {
        value: msgsNow.toLocaleString(),
        subline: (
          <DeltaLine delta={msgsDelta} unitLabel="vs last month" />
        ),
        visual: <Sparkline data={messages30} color={accent.strong} />,
      },
      activeDays: {
        value: daysNow.toLocaleString(),
        subline: (
          <DeltaLine delta={daysDelta} unitLabel="vs last month" />
        ),
        visual: <MiniBars data={days14} fillStrong={accent.strong} fillMuted={accent.muted} />,
      },
      tokens: (() => {
        // Cumulative-spend curve: running sum of estimated daily tokens
        // over the last 30 days. Visually distinct from the Messages
        // sparkline (which goes up and down with daily activity) — this
        // line monotonically climbs, which reads correctly as "tokens
        // accumulated".
        const tokensPerDayProxy = messages30.map((m) => m * tokensPerMsg);
        let running = 0;
        const cumulative = tokensPerDayProxy.map((v) => (running += v));
        return {
          value: formatTokensCompact(totalTokens),
          unit: totalTokens >= 1_000_000 ? "M" : totalTokens >= 1_000 ? "K" : "",
          valueStripped: formatTokensCompact(totalTokens).replace(/[KMB]$/, ""),
          subline:
            tokensPerMsg > 0
              ? `≈ ${formatTokensCompact(tokensPerMsg)} / msg`
              : "No usage yet",
          visual: <Sparkline data={cumulative} color={accent.strong} />,
        };
      })(),
      currentStreak: {
        value: String(current),
        subline:
          current === 0
            ? "No streak"
            : current === 1
              ? "Started today"
              : `${current} days in a row`,
        visual: (
          <ProgressDots
            filled={Math.min(current, 8)}
            fillStrong={accent.strong}
            fillMuted={accent.muted}
          />
        ),
      },
      // Bottom row
      longestStreak: {
        value: String(longest),
        subline: streakRange
          ? `${formatDateShort(streakRange.start)} - ${formatDateShort(streakRange.end)}`
          : "No streak yet",
        visual: (
          <div className="flex items-center gap-0.5">
            {Array.from({ length: Math.min(longest, 10) }).map((_, i) => (
              <div
                key={i}
                className="w-0.75 h-4.5 rounded-[1px]"
                style={{ backgroundColor: accent.strong }}
              />
            ))}
          </div>
        ),
      },
      favoriteModel: {
        chipLabel: favorite ? displayModelName(favorite.id) : "-",
        modelMix,
      },
    };
  }, [activity, usage, accent]);

  // Favorite-model value area — chip + breakdown line. Built inline so the
  // section can fill the wider span cleanly without a custom card variant.
  const favoriteModelValue = (
    <div className="flex items-center gap-2 min-w-0">
      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[13px] font-semibold text-light-text-primary dark:text-white overflow-hidden max-w-full"
        style={{ backgroundColor: `${accent.strong}1f` }}
      >
        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: accent.strong }} />
        <FadeClip className="flex-1 min-w-0">{cards.favoriteModel.chipLabel}</FadeClip>
      </span>
    </div>
  );

  const favoriteModelSubline =
    cards.favoriteModel.modelMix.length === 0 ? (
      "All-time breakdown will appear once you've used a few models."
    ) : (
      <>
        {cards.favoriteModel.modelMix.map((m, i) => (
          <span key={m.id}>
            {i > 0 && <span className="opacity-50"> · </span>}
            {i === 0 ? (
              <span className="text-emerald-500 font-medium">{m.pct}% of messages</span>
            ) : (
              <>
                {displayModelName(m.id)}{" "}
                <span className="text-light-text-primary dark:text-white font-medium">
                  {m.pct}%
                </span>
              </>
            )}
          </span>
        ))}
      </>
    );

  return (
    <div className="max-w-3xl">
      <h2 className="text-xl font-semibold text-light-text-primary dark:text-white font-family-satoshi mb-6">
        Activity
      </h2>

      {/* Top panel — 4 sections at lg+, 2x2 on narrow widths, single
          column below sm. Dividers come from a 1px gap whose colour matches
          the hairline tint, which renders cleanly at every wrap state
          (Tailwind's divide-x leaves stray borders when grid wraps). */}
      <PanelGroup>
        <div className="relative grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-black/6 dark:bg-white/6 `*:bg-white` `*:bg-dark-input`">
          <Section
            label="Messages"
            value={cards.messages.value}
            subline={cards.messages.subline}
            visual={cards.messages.visual}
          />
          <Section
            label="Active days"
            value={cards.activeDays.value}
            subline={cards.activeDays.subline}
            visual={cards.activeDays.visual}
          />
          <Section
            label="Total tokens"
            value={cards.tokens.valueStripped}
            unit={cards.tokens.unit}
            subline={cards.tokens.subline}
            visual={cards.tokens.visual}
          />
          <Section
            label="Current streak"
            value={cards.currentStreak.value}
            unit="d"
            subline={cards.currentStreak.subline}
            visual={cards.currentStreak.visual}
          />
        </div>
      </PanelGroup>

      {/* Bottom panel — longest streak (2/5) + favorite model (3/5) at md+,
          stacks below md so the favorite-model chip + breakdown line don't
          collide with the streak number. Same gap-tint dividers. */}
      <div className="mt-3">
        <PanelGroup>
          <div className="relative grid grid-cols-1 md:grid-cols-5 gap-px bg-black/6 dark:bg-white/6 `*:bg-white` `*:bg-dark-input`">
            <div className="md:col-span-2">
              <Section
                label="Longest streak"
                value={cards.longestStreak.value}
                unit="d"
                subline={cards.longestStreak.subline}
                visual={cards.longestStreak.visual}
              />
            </div>
            <div className="md:col-span-3">
              <Section
                label="Favorite model"
                valueNode={favoriteModelValue}
                subline={favoriteModelSubline}
              />
            </div>
          </div>
        </PanelGroup>
      </div>

      {/* Heatmap renders at native viewBox size (no longer stretched to
          parent width), so cells render at the configured CELL_SIZE. */}
      <div className="mt-8">
        <ActivityHeatmap />
      </div>
    </div>
  );
};

export default memo(ActivitySettings);
