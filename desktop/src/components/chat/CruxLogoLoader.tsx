import { useEffect, useRef, memo} from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useWorkspace } from '../../context/WorkspaceContext';

const STATIONS = [
  { x: 1375.5, y: 576.5, r: 348 },
  { x: 2098.5, y: 1284.5, r: 259 },
  { x: 1578.5, y: 1932.5, r: 207 },
  { x: 1195.5, y: 2995.5, r: 433 },
  { x: 516.5, y: 1402.5, r: 377 },
];

const N = STATIONS.length;
const LEG_DUR = 1700;
const CYCLE = N * LEG_DUR;
const OFFSETS = [0, 1, 2, 3, 4];
const BULGE = 0.08;

function arcPos(from: typeof STATIONS[0], to: typeof STATIONS[0], t: number) {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;

  const px = dy / len;
  const py = -dx / len;
  const cpx = mx + px * len * BULGE;
  const cpy = my + py * len * BULGE;

  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * cpx + t * t * to.x,
    y: u * u * from.y + 2 * u * t * cpy + t * t * to.y,
  };
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

interface CruxLogoLoaderProps {
  /** Overlay surfaces are dark glass regardless of app theme, so the theme
   *  cannot decide the dot color there — force white instead. */
  alwaysWhite?: boolean;
}

const CruxLogoLoader = ({ alwaysWhite = false }: CruxLogoLoaderProps) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const circleRefs = useRef<(SVGCircleElement | null)[]>([]);
  const rafRef = useRef<number>(0);
  const { theme } = useTheme();
  const { reconnectState } = useWorkspace();
  const isDark = theme === 'dark';

  // While the SSE socket is reconnecting, the "Reconnecting…" banner already
  // tells the user we're working on it — showing the loader on top of that
  // looks like the agent is still thinking, which is misleading. When the
  // connection is restored, lastSeq replay catches up the missed events and
  // the loader naturally re-renders if the agent is still working.
  const isReconnecting = reconnectState === 'reconnecting' || reconnectState === 'disconnected';

  useEffect(() => {
    if (isReconnecting) return;
    let start: number | null = null;

    const frame = (ts: number) => {
      if (!start) start = ts;
      const t = ts - start;

      for (let i = 0; i < N; i++) {
        const phase = (t + OFFSETS[i] * LEG_DUR) % CYCLE;
        const leg = Math.floor(phase / LEG_DUR) % N;
        const p = (phase % LEG_DUR) / LEG_DUR;

        const from = STATIONS[leg];
        const to = STATIONS[(leg + 1) % N];

        const pos = arcPos(from, to, p);
        const r = lerp(from.r, to.r, p);

        const el = circleRefs.current[i];
        if (el) {
          el.setAttribute('cx', String(pos.x));
          el.setAttribute('cy', String(pos.y));
          el.setAttribute('r', String(r));
        }
      }

      rafRef.current = requestAnimationFrame(frame);
    };

    rafRef.current = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafRef.current);
    };
  }, [isReconnecting]);

  if (isReconnecting) return null;

  const fillColor = (alwaysWhite || isDark) ? '#ffffff' : '#000000';

  return (
    <div className="flex items-center mb-6">
      <svg
        ref={svgRef}
        width="16"
        height="22"
        viewBox="0 0 2480 3508"
        xmlns="http://www.w3.org/2000/svg"
      >
        {Array.from({ length: N }, (_, i) => (
          <circle
            key={i}
            ref={(el) => { circleRefs.current[i] = el; }}
            fill={fillColor}
          />
        ))}
      </svg>
    </div>
  );
};

export default memo(CruxLogoLoader);
