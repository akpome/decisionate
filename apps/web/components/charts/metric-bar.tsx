"use client"

import { Bar, BarChart, ReferenceLine, XAxis, YAxis } from "recharts"

const margin = { top: 0, right: 0, bottom: 0, left: 0 }

/** An inline chart for a value whose label and amount are already visible beside it. */
export function MetricBar({ value, min = 0, max, color, height = 12, radius = 0 }: {
  value: number; min?: number; max: number; color: string; height?: number; radius?: number
}) {
  return <div aria-hidden="true" className="min-w-0 overflow-hidden bg-gray-100" style={{ height, borderRadius: radius }}>
    <BarChart responsive height={height} style={{ width: "100%" }} data={[{ value }]} layout="vertical"
      margin={margin} barCategoryGap={0} accessibilityLayer={false}>
      <XAxis type="number" domain={[min, max]} allowDataOverflow hide />
      <YAxis type="category" hide />
      <Bar dataKey="value" barSize={height} radius={radius} fill={color} isAnimationActive={false} />
      {min < 0 && <ReferenceLine x={0} stroke="var(--color-gray-400)" />}
    </BarChart>
  </div>
}
