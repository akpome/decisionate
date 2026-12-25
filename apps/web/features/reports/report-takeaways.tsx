import { getAIAnalysisProvenance } from "@/features/ai/lib/analysis-copy"
import type { BusinessReport } from "./types"
import { reportNextSteps } from "./report-workflow"
import { forecastTakeaways } from "./forecast-takeaways"
import { ReportAnomalySummary } from "./report-anomalies"

export function ReportTakeaways({ report, forecastOnly = false }: { report: BusinessReport; forecastOnly?: boolean }) {
  const analysis = forecastOnly ? undefined : report.ai_analysis
  const evidence = report.input_analysis || report.outcome_forecast
  const forecast = evidence && forecastTakeaways(evidence, report.definition.relationship_roles?.inputs.length ?? 0)
  const actions = forecastOnly ? !report.action_plan && forecast?.nextStep && report.intelligence?.include_forecast_actions !== false ? [forecast.nextStep] : [] : reportNextSteps(report, forecast?.nextStep)
  const summary = !forecastOnly && (analysis?.summary || report.observations.slice(0, 2).join(" ") || (!forecast && "Review the available results and evidence before deciding on a change."))
  const title = forecastOnly ? report.input_analysis ? "Input analysis" : "Four-week outlook" : "What matters"
  return <section aria-label={forecastOnly ? title : "Report takeaways"} className="min-w-0 space-y-4 border-b border-gray-200 pb-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold">{title}</h3>{analysis && <span className="text-xs text-gray-600">{analysis.confidence} confidence</span>}</div>
    {forecast && <div className="space-y-2 break-words text-sm leading-6 text-gray-800">
      {forecast.outlook && <p>{!report.input_analysis && <strong>Forecast outlook: </strong>}{forecast.outlook}</p>}
      {forecast.contributions && <p><strong>Input contributions: </strong>{forecast.contributions}</p>}
      <button type="button" aria-controls="report-outcome-forecast" className="text-blue-700 underline print:hidden"
        onClick={() => document.getElementById("report-outcome-forecast")?.focus()}>{report.input_analysis ? "View input details" : "View forecast details"}</button>
    </div>}
    {summary && <p className="break-words text-sm leading-6 text-gray-800">{summary}</p>}
    {!forecastOnly && <ReportAnomalySummary analysis={report.anomaly_analysis} grain={report.grain} />}
    {(!forecastOnly || actions.length > 0) && <div className="space-y-2"><h4 className="text-sm font-semibold">Next steps</h4>
      {actions.length ? <ul className="list-disc space-y-2 pl-5 text-sm leading-6">{actions.slice(0, 3).map(action => <li key={action} className="break-words">{action}</li>)}</ul>
        : <p className="text-sm text-gray-600">No supported next step was identified in this report.</p>}
      {actions.length > 3 && <details><summary className="cursor-pointer text-sm text-gray-600">More next steps ({actions.length - 3})</summary><ul className="mt-2 list-disc space-y-2 pl-5 text-sm leading-6">{actions.slice(3).map(action => <li key={action} className="break-words">{action}</li>)}</ul></details>}
    </div>}
    {analysis && <details className="space-y-2 text-xs text-gray-600"><summary className="cursor-pointer">Interpretation source and cautions</summary><p>{getAIAnalysisProvenance(analysis)}</p>{analysis.risks.length > 0 && <ul className="list-disc space-y-2 pl-5">{analysis.risks.map((risk, index) => <li key={index} className="break-words">{risk}</li>)}</ul>}</details>}
  </section>
}
