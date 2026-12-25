import { getAllCountries, getCountryForTimezone } from "countries-and-timezones"
import countryToCurrency, { type Countries } from "country-to-currency"
import type { OrganizationWorkspaceRecord } from "./api"

type Region = Pick<OrganizationWorkspaceRecord, "default_currency" | "country" | "workspace_timezone">

function currencyFor(region?: string) {
  return region && Object.hasOwn(countryToCurrency, region) ? countryToCurrency[region as Countries] : undefined
}

// A workspace's business location takes precedence over the device of a visiting team member.
export function workspaceCurrency(workspace?: Region | null, locale?: string) {
  if (workspace?.default_currency) return workspace.default_currency
  const country = workspace?.country?.trim().toUpperCase()
  if (country && country !== "OTHER") {
    const region = country === "UNITED STATES" ? "US" : country.length === 2 ? country :
      Object.values(getAllCountries()).find(item => item.name.toUpperCase() === country)?.id
    const code = currencyFor(region)
    if (code) return code
  }
  const local = Intl.DateTimeFormat().resolvedOptions()
  const zone = workspace?.workspace_timezone || local.timeZone
  const zoneCurrency = zone && currencyFor(getCountryForTimezone(zone)?.id)
  if (zoneCurrency) return zoneCurrency
  try {
    return currencyFor(new Intl.Locale(locale || local.locale).region) || ""
  } catch {
    return ""
  }
}

export function currencyOptions(current: string) {
  const codes = new Set<string>(Object.values(countryToCurrency))
  if (current) codes.add(current)
  return [...codes].sort()
}

type Selection = { dataset_id: number; metric_key: string }
export type CurrencyCatalog = Record<number, Record<string, string | null>>

export function sourceCurrency(catalog: CurrencyCatalog, selections: Selection[]) {
  const codes = new Set(selections.flatMap(({ dataset_id, metric_key }) => {
    const code = catalog[dataset_id]?.[metric_key]
    return typeof code === "string" && code ? [code] : []
  }))
  return {
    code: codes.size === 1 ? [...codes][0] : undefined,
    issue: codes.size > 1 ? `The selected amounts use different currencies (${[...codes].join(", ")}). Choose amounts in one currency. No conversion is applied.` : "",
  }
}
