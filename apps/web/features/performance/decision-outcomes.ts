import { isMoneyDefinition, itemSources, type ToolResult } from "./types"

const prefix = "__decisionate_financial_outcome_"
export const isCombinedOutcome = (key?: string | null) => Boolean(key?.startsWith(prefix))
export const actualCashLabel = "Actual net cash flow"

export function decisionOutcomeOptions(result: ToolResult) {
  const { definition, source_labels: labels } = result
  const options: { value: string; label: string }[] = []
  const seen = new Set<string>()
  const add = (id: number, key: string) => {
    const value = `${id}:${key}`
    if (seen.has(value)) return
    seen.add(value)
    options.push({ value, label: `${labels?.[id] ?? `Dataset #${id}`}: ${key.replace(/_/g, " ")}` })
  }
  if (isMoneyDefinition(definition)) {
    if (!definition.group_column) {
      const label = definition.kind === "return" ? "Revenue per dollar spent" : "Money left after selected costs"
      definition.items.forEach((item, index) => {
        options.push({ value: `0:${prefix}${index}`, label: definition.items.length > 1 ? `${item.name}: ${label}` : label })
      })
    }
    definition.items.flatMap(itemSources).forEach(source => add(source.dataset_id, source.metric_key))
  } else if (definition.kind === "cashflow") {
    options.push({ value: `0:${prefix}0`, label: actualCashLabel })
    add(definition.source.dataset_id, definition.incoming_metric)
    add((definition.outgoing_source || definition.source).dataset_id, definition.outgoing_metric)
    for (const source of [...(definition.additional_incoming ?? []), ...(definition.additional_outgoing ?? [])]) add(source.dataset_id, source.metric_key)
  }
  return options
}
