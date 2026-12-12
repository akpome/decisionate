import { canonicalWorkspacePathname } from "@/lib/application-routes"

const screens = {
  "/dashboard": "dashboard",
  "/dashboards": "dashboards",
  "/decisions": "decisions",
  "/decisions/new": "new_decision",
  "/action-needed": "action_needed",
  "/business-analysis": "compare_metrics",
  "/business-analysis/impact": "business_impact",
  "/business-impact": "business_impact",
  "/business-analysis/returns": "return_on_spend",
  "/business-analysis/profitability": "profitability",
  "/business-analysis/product-sales": "product_sales",
  "/business-analysis/retention": "customer_retention",
  "/business-analysis/conversion": "sales_conversion",
  "/business-analysis/cash-flow": "cash_flow",
  "/budget-planner": "budget_allocation",
  "/weekly-reports": "weekly_reports",
  "/relationships": "relationships",
  "/relationships/explorer": "relationships",
  "/forecasts": "forecasts",
  "/alerts": "alerts",
  "/datasets": "datasets",
  "/connections": "connections",
  "/entity-matching": "entity_matching",
  "/settings": "settings",
  "/billing": "billing",
  "/help": "help",
} as const

export function productScreen(pathname: string) {
  const path = canonicalWorkspacePathname(pathname)
  if (Object.hasOwn(screens, path)) return screens[path as keyof typeof screens]
  if (/^\/decisions\/[1-9]\d*$/.test(path)) return "decision_detail"
  if (/^\/datasets\/[1-9]\d*$/.test(path)) return "dataset_detail"
  return null
}

export type ProductAction = "dataset_imported" | "analysis_previewed" | "report_saved" |
  "weekly_report_saved" | "relationship_previewed" | "budget_previewed" |
  "forecast_generated" | "decision_created"

export const productActionEvent = "decisionate:product-action"

export function trackProductAction(action: ProductAction) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(productActionEvent, { detail: action }))
}
