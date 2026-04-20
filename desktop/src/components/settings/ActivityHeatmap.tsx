/** GitHub-style messaging activity heatmap for Settings → General.
 *  Counts the user's own messages per day over the last 53 weeks and
 *  tints each cell with an opacity ramp of the active accent color. */

import { memo, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getDailyActivity, type DailyActivity } from "../../api/activityApi";
import { useTheme, PALETTES, DARK_PALETTES } from "../../context/ThemeContext";

const WEEKS = 53;
const DAYS_PER_WEEK = 7;
const CELL_SIZE = 11;
const CELL_GAP = 3;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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

  const effectiveYear = selectedYear ?? availableYears[0] ?? new Date().getFullYear();

  // Build the 53×7 grid. When a specific year is selected we anchor on that
  // year's Dec 31; otherwise we show the rolling 53 weeks ending today.
  // The column start is always the Sunday on/before the anchor - 52 weeks.
  const { columns, totalInWindow } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const isRolling = selectedYear === null;
    const anchor = isRolling
      ? today
      : (() => {
          const isCurrentYear = effectiveYear === today.getFullYear();
          const d = isCurrentYear ? today : new Date(effectiveYear, 11, 31);
          d.setHours(0, 0, 0, 0);
          return d;
        })();

    // Sunday of the anchor's week, then walk back 52 more weeks.
    const endSunday = addDays(anchor, -anchor.getDay());
    const gridStart = addDays(endSunday, -(WEEKS - 1) * DAYS_PER_WEEK);

    const grid: { date: Date; count: number; inRange: boolean }[][] = [];
    let total = 0;

    for (let w = 0; w < WEEKS; w++) {
      const col: { date: Date; count: number; inRange: boolean }[] = [];
      for (let d = 0; d < DAYS_PER_WEEK; d++) {
        const date = addDays(gridStart, w * DAYS_PER_WEEK + d);
        const key = toLocalDateKey(date);
        const count = countByDay.get(key) ?? 0;
        // Cells past today (future) render blank; cells outside the selected
        // year render blank when a specific year is picked.
        const futureCut = date.getTime() > today.getTime();
        const yearCut = !isRolling && date.getFullYear() !== effectiveYear;
        const inRange = !futureCut && !yearCut;
        if (inRange && count > 0) total += count;
        col.push({ date, count, inRange });
      }
      grid.push(col);
    }
    return { columns: grid, totalInWindow: total };
  }, [countByDay, selectedYear, effectiveYear]);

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
  const LABEL_COL_WIDTH = 24; // left gutter for Mon/Wed/Fri labels
  const MONTH_ROW_HEIGHT = 14; // top gutter for Jan/Feb/… labels
  const gridWidth = WEEKS * cellStride - CELL_GAP;
  const gridHeight = DAYS_PER_WEEK * cellStride - CELL_GAP;
  const svgWidth = LABEL_COL_WIDTH + gridWidth;
  const svgHeight = MONTH_ROW_HEIGHT + gridHeight;

  const emptyCellFill = theme === "dark" ? "#2a2a2a" : "#ebebeb";
  const labelColor = theme === "dark" ? "#8a8a8a" : "#808080";

  const headlineText = activity === null
    ? "Loading your messaging activity…"
    : error
      ? error
      : `${totalInWindow.toLocaleString()} message${totalInWindow === 1 ? "" : "s"} ${selectedYear === null ? "in the last year" : `in ${effectiveYear}`}`;

  return (
    <div className="mt-8 pt-6 border-t border-[#e0e0e0] dark:border-dark-sidebar-stroke">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h3 className="text-lg font-semibold text-light-text-primary dark:text-white font-family-satoshi">
          {activity === null || error ? (
            <span className="text-sm font-medium text-light-text-secondary dark:text-dark-text-secondary">
              {headlineText}
            </span>
          ) : (
            <>
              <span className="font-bold">{totalInWindow.toLocaleString()}</span>
              <span className="text-sm font-normal text-light-text-secondary dark:text-dark-text-secondary ml-2">
                message{totalInWindow === 1 ? "" : "s"} {selectedYear === null ? "in the last year" : `in ${effectiveYear}`}
              </span>
            </>
          )}
        </h3>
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
              Last year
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

      <div className="rounded-xl bg-white dark:bg-dark-input p-4">
        <div className="relative w-full" onMouseLeave={() => setHover(null)}>
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            preserveAspectRatio="xMinYMid meet"
            className="w-full h-auto block"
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

            {/* Weekday labels (Mon, Wed, Fri) */}
            {[1, 3, 5].map((d) => (
              <text
                key={d}
                x={0}
                y={MONTH_ROW_HEIGHT + d * cellStride + CELL_SIZE - 2}
                fontSize={9}
                fill={labelColor}
              >
                {d === 1 ? "Mon" : d === 3 ? "Wed" : "Fri"}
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

          {/* Legend */}
          <div className="flex items-center justify-end gap-1.5 mt-3 text-[10px] text-light-text-secondary dark:text-dark-text-secondary font-family-satoshi">
            <span>Less</span>
            {LEVEL_OPACITIES.map((op, i) => (
              <div
                key={i}
                className="rounded-sm"
                style={{
                  width: CELL_SIZE,
                  height: CELL_SIZE,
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
