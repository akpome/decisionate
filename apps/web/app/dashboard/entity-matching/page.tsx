import { permanentRedirect } from "next/navigation"

export default async function LegacyEntityMatchingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams()
  for (const [key, values] of Object.entries(await searchParams)) {
    for (const value of Array.isArray(values) ? values : values === undefined ? [] : [values]) query.append(key, value)
  }
  permanentRedirect(`/datasets/entity-matching${query.size ? `?${query}` : ""}`)
}
