import library from "@/features/support/practice-library.generated.json"

export type SampleFile = { name: string; rolling: boolean }

export function sampleFileUrl(name: string) {
  return library.assetBase + encodeURIComponent(name)
}

export function canImportSample({ name }: SampleFile) {
  return /\.(csv|xlsx|json|parquet)$/.test(name)
}

export function sampleWorkspaceFilename(sample: SampleFile, now: Date) {
  if (!sample.rolling) return sample.name
  // Use the same last completed UTC week as the shifted rows.
  const sunday = new Date(now)
  sunday.setUTCDate(sunday.getUTCDate() - (sunday.getUTCDay() + 6) % 7 - 1)
  return sample.name.replace(/\.csv$/, `-${sunday.toISOString().slice(0, 10)}.csv`)
}

export async function getSampleFile(sample: SampleFile, now: Date, filename = sample.name) {
  const response = await fetch(sampleFileUrl(sample.name))
  if (!response.ok) throw new Error("The sample file could not be loaded. Please try again.")
  if (!sample.rolling) {
    const data = await response.blob()
    return new File([data], filename, { type: data.type })
  }
  const { refreshPracticeDates } = await import("@/features/support/practice-dates")
  const csv = refreshPracticeDates(await response.text(), library.mondayAnchor, now)
  return new File([csv], filename, { type: "text/csv" })
}
