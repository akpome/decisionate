"use client"

import { Dot, Pie, PieChart, Polygon } from "recharts"

const slices = [
  "#ef4444", "#fb923c", "#f97316", "#facc15", "#84cc16",
  "var(--decisionate-brand-accent)", "var(--decisionate-brand-accent-text)",
].map(fill => ({ value: 1, fill }))
const center = { cx: 110, cy: 112 }
const margin = { top: 0, right: 0, bottom: 0, left: 0 }
const needle = [{ x: 110, y: 112 }, { x: 104, y: 48 }, { x: 110, y: 38 }, { x: 116, y: 48 }]

/** The needle stops at the edge, but the label keeps the true percentage
 * (including >100%). Each dashboard supplies its own status wording. */
export function TargetGaugeDisplay({ value, status, label }: {
  value: number
  status: { text: string; className: string }
  label: string
}) {
  const angle = -90 + Math.min(Math.max(value, 0), 100) * 1.8
  return (
    <div role="img" aria-label={label} className="mx-auto w-52 max-w-full">
      <div className="relative aspect-[44/27] w-full" aria-hidden="true">
        {/* A fixed viewBox keeps the gauge proportional in dashboard print layouts too. */}
        <PieChart width={220} height={135} style={{ width: "100%", height: "100%" }} margin={margin} accessibilityLayer={false}>
          <Pie data={slices} dataKey="value" {...center} startAngle={180} endAngle={0} innerRadius={70} outerRadius={94}
            paddingAngle={3} cornerRadius={8} stroke="none" isAnimationActive={false} />
          <g transform={`rotate(${angle} ${center.cx} ${center.cy})`} fill="var(--decisionate-brand-primary)">
            <Polygon points={needle} />
            <Dot {...center} r={10} />
          </g>
        </PieChart>
      </div>
      <div className="-mt-2 text-center">
        <p className="text-3xl font-bold text-gray-900">{value}%</p>
        <p className={`text-xs font-medium ${status.className}`}>{status.text}</p>
      </div>
    </div>
  )
}
