/** GitHub-style messaging activity heatmap for Settings → Activity.
 *  Counts the user's own messages per day over the last 53 weeks and
 *  tints each cell with an opacity ramp of the active accent color. */

import { memo, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getDailyActivity, type DailyActivity } from "../../api/activityApi";
import { useTheme, PALETTES, DARK_PALETTES } from "../../context/ThemeContext";

// Calendar half-year window (Jan–Jun or Jul–Dec). 27 weeks is the upper
// bound needed to fit any Sunday-aligned half — out-of-half cells render
// blank so the visualisation snaps cleanly to the calendar half.
const WEEKS = 27;
const DAYS_PER_WEEK = 7;
const CELL_SIZE = 15;
const CELL_GAP = 4;
const LEGEND_CELL_SIZE = 11;
// Right-side padding inside the SVG so the last month label (Jul / Jun)
// doesn't get clipped by viewBox bounds.
const RIGHT_LABEL_PAD = 24;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Half = 1 | 2;
const HALF_RANGE_LABEL: Record<Half, string> = { 1: "Jan-Jun", 2: "Jul-Dec" };
const halfFor = (month: number): Half => (month <= 5 ? 1 : 2);

// Absolute thresholds tuned for AI-chat intensity, not GitHub commits.
// A single exchange can easily be 5-10 messages, so the top bucket starts
// only at sustained all-day use.
const LEVEL_THRESHOLDS = [1, 5, 15, 35]; // messages/day boundary for levels 1..4
const LEVEL_OPACITIES = [0, 0.4, 0.6, 0.8, 1.0];

const toLocalDateKey = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const addDays = (d: Date, n: number): Date => {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
};

const bucketFor = (count: number): number => {
  if (count <= 0) return 0;
  for (let i = LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
    if (count >= LEVEL_THRESHOLDS[i]) return i + 1;
  }
  return 0;
};

const formatTooltipDate = (d: Date): string =>
  d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

const ActivityHeatmap = () => {
  const { theme, paletteId, darkPaletteId } = useTheme();
  const [activity, setActivity] = useState<DailyActivity[] | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [hover, setHover] = useState<{ date: Date; count: number; clientX: number; clientY: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getDailyActivity()
      .then((res) => {
        if (cancelled) return;
        setActivity(res.activity);
        setError(null);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Couldn't load activity");
        setActivity([]);
      });
    return () => { cancelled = true; };
  }, []);

  // Resolve the active accent hex from the current theme + palette selection.
  const accentHex = useMemo(() => {
    if (theme === "dark") {
      const p = DARK_PALETTES.find((x) => x.id === darkPaletteId) ?? DARK_PALETTES[0];
      return p.dark[40];
    }
    const p = PALETTES.find((x) => x.id === paletteId) ?? PALETTES[0];
    return p.light[40];
  }, [theme, paletteId, darkPaletteId]);

  // Per-day count lookup keyed by YYYY-MM-DD.
  const countByDay = useMemo(() => {
    const map = new Map<string, number>();
    (activity ?? []).forEach((a) => map.set(a.day, a.count));
    return map;
  }, [activity]);

  // Years present in the data — drives whether the year picker is shown at all.
  const availableYears = useMemo(() => {
    const years = new Set<number>();
    (activity ?? []).forEach((a) => {
      const y = parseInt(a.day.slice(0, 4), 10);
      if (Number.isFinite(y)) years.add(y);
    });
    const current = new Date().getFullYear();
    years.add(current);
    return Array.from(years).sort((a, b) => b - a);
  }, [activity]);

  // Pick which calendar half to show. Rolling = today's half. A picked
  // past year shows that year's H2 (Jul–Dec); the current year shows
  // whichever half today sits in.
  const { activeYear, activeHalf } = useMemo(() => {
    const today = new Date();
    const currentYear = today.getFullYear();
    if (selectedYear === null) {
      return { activeYear: currentYear, activeHalf: halfFor(today.getMonth()) };
    }
    return {
      activeYear: selectedYear,
      activeHalf: selectedYear === currentYear ? halfFor(today.getMonth()) : 2 as Half,
    };
  }, [selectedYear]);

  // Build the WEEKS×7 grid for the active half. Cells outside the half
  // (or in the future) render blank, so the chart visually snaps to the
  // exact six-month bucket.
  const columns = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const halfStart = new Date(activeYear, activeHalf === 1 ? 0 : 6, 1);
    halfStart.setHours(0, 0, 0, 0);
    const halfEnd = new Date(activeYear, activeHalf === 1 ? 5 : 11, activeHalf === 1 ? 30 : 31);
    halfEnd.setHours(0, 0, 0, 0);

    // Start exactly at the half's first day (no Sunday-snap) so the chart
    // begins at Jan 1 / Jul 1 with no leading "Dec" / "Jun" column.
    const gridStart = halfStart;

    const grid: { date: Date; count: number; inRange: boolean }[][] = [];

    for (let w = 0; w < WEEKS; w++) {
      const col: { date: Date; count: number; inRange: boolean }[] = [];
      for (let d = 0; d < DAYS_PER_WEEK; d++) {
        const date = addDays(gridStart, w * DAYS_PER_WEEK + d);
        const key = toLocalDateKey(date);
        const count = countByDay.get(key) ?? 0;
        const futureCut = date.getTime() > today.getTime();
        const afterHalf = date.getTime() > halfEnd.getTime();
        const inRange = !futureCut && !afterHalf;
        col.push({ date, count, inRange });
      }
      grid.push(col);
    }
    return grid;
  }, [countByDay, activeYear, activeHalf]);

  // Month labels positioned above the first column where the month begins.
  const monthMarkers = useMemo(() => {
    const marks: { label: string; col: number }[] = [];
    let lastMonth = -1;
    columns.forEach((col, idx) => {
      const firstDay = col[0].date;
      if (firstDay.getMonth() !== lastMonth) {
        // Only add the marker if the month-start actually falls within this
        // column (avoid crowding: give each month at least ~3 cols of width).
        const prev = marks[marks.length - 1];
        if (!prev || idx - prev.col >= 3) {
          marks.push({ label: MONTH_LABELS[firstDay.getMonth()], col: idx });
        }
        lastMonth = firstDay.getMonth();
      }
    });
    return marks;
  }, [columns]);

  const showYearPicker = availableYears.length >= 2;

  // SVG coordinate space. The viewBox never changes, so the browser scales
  // the grid to whatever width the container gives us — no horizontal scroll.
  const cellStride = CELL_SIZE + CELL_GAP;
  const LABEL_COL_WIDTH = 0; // weekday labels removed — no left gutter needed
  const MONTH_ROW_HEIGHT = 14; // top gutter for Jan/Feb/… labels
  const gridWidth = WEEKS * cellStride - CELL_GAP;
  const gridHeight = DAYS_PER_WEEK * cellStride - CELL_GAP;
  const svgWidth = LABEL_COL_WIDTH + gridWidth + RIGHT_LABEL_PAD;
  const svgHeight = MONTH_ROW_HEIGHT + gridHeight;

  const emptyCellFill = theme === "dark" ? "#2a2a2a" : "#ebebeb";
  const labelColor = theme === "dark" ? "#8a8a8a" : "#808080";

  const subtitleText = activity === null
    ? "Loading your messaging activity…"
    : error || `Daily activity, ${HALF_RANGE_LABEL[activeHalf]} ${activeYear}`;

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <p className="text-xs font-normal text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
          {subtitleText}
        </p>
        {showYearPicker && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => setSelectedYear(null)}
              className={`px-2.5 py-1 rounded-md text-xs font-family-satoshi transition-colors cursor-pointer ${
                selectedYear === null
                  ? "bg-accent text-white dark:bg-accent-dark-hover"
                  : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
              }`}
            >
              Current
            </button>
            {availableYears.map((y) => (
              <button
                key={y}
                onClick={() => setSelectedYear(y)}
                className={`px-2.5 py-1 rounded-md text-xs font-family-satoshi transition-colors cursor-pointer ${
                  selectedYear === y
                    ? "bg-accent text-white dark:bg-accent-dark-hover"
                    : "text-light-text-secondary dark:text-dark-text-secondary hover:bg-accent-hover dark:hover:bg-accent-dark-tint"
                }`}
              >
                {y}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        {/* w-fit (not w-full) so the wrapper shrinks to the SVG's natural
            width — that lets `justify-end` on the legend align to the
            heatmap's right edge instead of the outer container's. */}
        <div className="relative w-fit" onMouseLeave={() => setHover(null)}>
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            width={svgWidth}
            height={svgHeight}
            preserveAspectRatio="xMinYMid meet"
            className="block max-w-full"
            style={{ fontFamily: "Satoshi, sans-serif" }}
          >
            {/* Month labels */}
            {monthMarkers.map((m) => (
              <text
                key={`${m.label}-${m.col}`}
                x={LABEL_COL_WIDTH + m.col * cellStride}
                y={MONTH_ROW_HEIGHT - 4}
                fontSize={9}
                fill={labelColor}
              >
                {m.label}
              </text>
            ))}

            {/* Cells */}
            {columns.map((col, colIdx) =>
              col.map((cell, rowIdx) => {
                const level = cell.inRange ? bucketFor(cell.count) : 0;
                const opacity = LEVEL_OPACITIES[level];
                const isEmptyVisual = !cell.inRange || level === 0;
                return (
                  <rect
                    key={`${colIdx}-${rowIdx}`}
                    x={LABEL_COL_WIDTH + colIdx * cellStride}
                    y={MONTH_ROW_HEIGHT + rowIdx * cellStride}
                    width={CELL_SIZE}
                    height={CELL_SIZE}
                    rx={2}
                    ry={2}
                    fill={isEmptyVisual ? emptyCellFill : accentHex}
                    opacity={isEmptyVisual ? (cell.inRange ? 1 : 0.4) : opacity}
                    style={{ cursor: cell.inRange ? "pointer" : "default" }}
                    onMouseEnter={(e) => {
                      if (!cell.inRange) return;
                      const cellRect = e.currentTarget.getBoundingClientRect();
                      setHover({
                        date: cell.date,
                        count: cell.count,
                        clientX: cellRect.left + cellRect.width / 2,
                        clientY: cellRect.top,
                      });
                    }}
                  />
                );
              }),
            )}
          </svg>

          {hover && createPortal(
            <div
              className="pointer-events-none fixed z-[10000] px-2 py-1 rounded-md text-[11px] font-family-satoshi bg-black text-white dark:bg-white dark:text-black shadow-lg whitespace-nowrap"
              style={{
                left: Math.min(Math.max(hover.clientX, 110), window.innerWidth - 110),
                top: hover.clientY - 8,
                transform: "translate(-50%, -100%)",
              }}
            >
              {hover.count === 0
                ? `No messages on ${formatTooltipDate(hover.date)}`
                : `${hover.count} message${hover.count === 1 ? "" : "s"} on ${formatTooltipDate(hover.date)}`}
            </div>,
            document.body,
          )}

          {/* Legend — sits directly under the heatmap, right-aligned with the
              grid edge. `pr-6` matches RIGHT_LABEL_PAD so the trailing "More"
              lands inside the grid's right edge (where Jul label sits) rather
              than poking out past the wrapper. */}
          <div className="flex items-center justify-end gap-1.5 mt-1 pr-6 text-[10px] text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            <span>Less</span>
            {LEVEL_OPACITIES.map((op, i) => (
              <div
                key={i}
                className="rounded-sm"
                style={{
                  width: LEGEND_CELL_SIZE,
                  height: LEGEND_CELL_SIZE,
                  backgroundColor: i === 0 ? emptyCellFill : accentHex,
                  opacity: i === 0 ? 1 : op,
                }}
              />
            ))}
            <span>More</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(ActivityHeatmap);
