interface UserAvatarProps {
  id: string
  size?: number
}

// Deterministic color picker — same user_id always gets the same color.
const palette = [
  '#d4a574',  // sand (accent)
  '#6ee7b7',  // mint
  '#93c5fd',  // sky
  '#f87171',  // coral
  '#c4b5fd',  // lavender
  '#fde68a',  // butter
  '#fca5a5',  // rose
  '#86efac',  // grass
]

const colorFor = (id: string): string => {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return palette[Math.abs(hash) % palette.length]
}

/**
 * Colored circle with the user_id's first 2 chars. Deterministic colors so the
 * same user always looks the same. Lets you visually distinguish users at a glance.
 */
export const UserAvatar = ({ id, size = 28 }: UserAvatarProps) => {
  const color = colorFor(id)
  const initials = id.slice(0, 2).toUpperCase()

  return (
    <div
      className="rounded-full flex items-center justify-center font-display text-[var(--color-bg)] shrink-0 shadow-sm"
      style={{
        width: size,
        height: size,
        background: color,
        fontSize: size * 0.42,
        lineHeight: 1,
      }}
      title={id}
    >
      <span style={{ marginTop: '1px' }}>{initials}</span>
    </div>
  )
}
