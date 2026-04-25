// Static 5-dot Crux mark — same station coordinates as the animated
// CruxLogoLoader in the extension UI, but no animation.

interface CruxLogoProps {
  className?: string
  fill?: string
}

const STATIONS = [
  { cx: 1375.5, cy: 576.5,  r: 348 },
  { cx: 2098.5, cy: 1284.5, r: 259 },
  { cx: 1578.5, cy: 1932.5, r: 207 },
  { cx: 1195.5, cy: 2995.5, r: 433 },
  { cx: 516.5,  cy: 1402.5, r: 377 },
]

export const CruxLogo = ({ className = '', fill = 'currentColor' }: CruxLogoProps) => (
  <svg
    className={className}
    viewBox="0 0 2480 3508"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    {STATIONS.map((s, i) => (
      <circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={fill} />
    ))}
  </svg>
)
