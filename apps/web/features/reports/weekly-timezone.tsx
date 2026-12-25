"use client"

import { browserTimezone } from "@/components/timezone-select"
import type { WeeklySettings } from "./weekly-settings"

export function initialReportingTimezone(settings: WeeklySettings): string {
  if (settings.workspace_timezone) return settings.workspace_timezone
  const fallback = settings.reporting_timezone || "UTC"
  // An existing schedule belongs to the workspace, not the person opening it.
  if (settings.definition) return settings.definition.reporting_timezone || fallback
  return browserTimezone(settings.available_timezones, fallback)
}

export function completedWeek(zone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value)
  const day = new Date(Date.UTC(part("year"), part("month") - 1, part("day")))
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7 - 1)
  const end = day.toISOString().slice(0, 10)
  day.setUTCDate(day.getUTCDate() - 6)
  return { start: day.toISOString().slice(0, 10), end }
}

export function reportingWeek(zone: string, settings?: WeeklySettings | null) {
  if (settings?.reporting_timezone === zone) return settings.window
  // The API can have newer timezone rules than Intl, notably after provincial
  // time changes. Its week-end overrides are for the instant settings were loaded.
  if (settings?.timezone_week_ends && settings.available_timezones?.includes(zone)) {
    const end = settings.timezone_week_ends[zone] ?? settings.window.end
    const start = new Date(`${end}T00:00:00Z`)
    start.setUTCDate(start.getUTCDate() - 6)
    return { start: start.toISOString().slice(0, 10), end }
  }
  try { return completedWeek(zone) } catch { return undefined }
}

export function WeeklyTimezone({ zone, settings }: {
  zone: string; settings?: WeeklySettings | null
}) {
  const window = reportingWeek(zone, settings)
  return <div className="shrink-0 space-y-2 text-sm">
    <p className="font-medium">Last completed week</p><p>{window ? `${window.start} to ${window.end} / Monday-Sunday` : "Choose a supported reporting timezone."}</p>
    <p className="text-xs text-gray-600">Time zone: {zone} · <a href="/settings#regional-settings" className="text-blue-700 underline">Settings</a></p>
  </div>
}
