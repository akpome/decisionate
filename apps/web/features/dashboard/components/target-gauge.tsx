const colors = [
  "#ef4444", "#fb923c", "#f97316", "#facc15", "#84cc16",
  "var(--decisionate-brand-accent)", "var(--decisionate-brand-accent-text)",
]

function pointAt(degrees: number) {
  const radians = degrees * Math.PI / 180
  return `${110 + 82 * Math.cos(radians)} ${112 + 82 * Math.sin(radians)}`
}

// The seven arcs never change with the selected metric or its target.
const arcs = colors.map((color, index) => {
  const start = -180 + index * 180 / colors.length
  const end = start + 180 / colors.length - 3
  return { color, path: `M ${pointAt(end)} A 82 82 0 0 0 ${pointAt(start)}` }
})

/** The needle stops at the edge, but the label keeps the true percentage
 * (including >100%). Each dashboard supplies its own status wording. */
export function TargetGaugeDisplay({ value, status, label }: {
  value: number
  status: { text: string; className: string }
  label: string
}) {
  const angle = -90 + Math.min(Math.max(value, 0), 100) * 1.8
  return (
    <div role="img" aria-label={label} className="mx-auto w-52">
      <div className="relative h-32 w-52">
        <svg viewBox="0 0 220 135" className="h-full w-full">
          {arcs.map(({ color, path }) =>
            <path key={color} d={path} fill="none" stroke={color} strokeWidth="24" strokeLinecap="round" />
          )}
          <g transform={`rotate(${angle} 110 112)`} fill="var(--decisionate-brand-primary)">
            <path d="M110 112 L104 48 Q110 30 116 48 Z" />
            <circle cx="110" cy="112" r="10" />
          </g>
        </svg>
      </div>
      <div className="-mt-2 text-center">
        <p className="text-3xl font-bold text-gray-900">{value}%</p>
        <p className={`text-xs font-medium ${status.className}`}>{status.text}</p>
      </div>
    </div>
  )
}
