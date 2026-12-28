import { useDecisionateText } from "@/app/use-decisionate-language"

export type HistoryDates = { start: string; end: string } | null

const input = "mt-1 h-10 w-full rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const label = "w-full min-w-0 max-w-56 text-xs font-medium text-gray-600"

export function HistoryRange({ value, onChange, supported = true, shared }: {
  value: HistoryDates; onChange: (range: HistoryDates) => void; supported?: boolean; shared?: HistoryDates
}) {
  const { t } = useDecisionateText()
  return <div>
    <div className="flex flex-wrap items-end gap-3">
      <label className={label}>{t("Date range")}
        <select aria-label={t("Date range")} className={input} value={value ? "custom" : "all"}
          onChange={event => onChange(event.target.value === "all" ? null : { start: "", end: "" })}>
          <option value="all">{t("Full history")}</option>
          <option value="custom" disabled={!supported}>{t("Custom date range")}</option>
        </select>
      </label>
      {value && <>
        <label className={label}>{t("Start date")}
          <input type="date" className={input} value={value.start} max={value.end || undefined} disabled={!supported}
            onChange={event => onChange({ ...value, start: event.target.value })} />
        </label>
        <label className={label}>{t("End date")}
          <input type="date" className={input} value={value.end} min={value.start || undefined} disabled={!supported}
            onChange={event => onChange({ ...value, end: event.target.value })} />
        </label>
        {shared && <button type="button" onClick={() => onChange(shared)}
          className="h-10 rounded-md border border-gray-200 bg-white px-3 text-sm">{t("Use shared dates")}</button>}
      </>}
    </div>
    <p className="mt-2 text-xs text-gray-600">{t(!supported ? "Date filtering is temporarily unavailable. Try again shortly."
      : value ? "Both dates are included. Undated records are excluded." : "All records, including undated records")}</p>
  </div>
}
