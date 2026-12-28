"use client"

import Link from "next/link"
import dynamic from "next/dynamic"
import { useUser } from "@clerk/nextjs"
import {
  ArrowRight,
  BookOpen,
  Bug,
  Check,
  CircleHelp,
  Lightbulb,
  LifeBuoy,
  MessageSquarePlus,
  Rocket,
  Send,
  Target,
  X,
} from "lucide-react"
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"

import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import { PracticeLibrary } from "@/features/support/practice-library"
import { ProductGuidance } from "@/features/support/product-guidance"
import { submitSupportRequest } from "@/lib/api"
import { useActiveWorkspace } from "@/lib/use-active-workspace"

type SupportRequestType = "support" | "bug" | "feature"

const WorkflowGuides = dynamic(() => import("@/features/support/workflow-guides"), {
  loading: () => <p role="status" className="mt-3 text-sm text-gray-600">Loading workflow guides...</p>,
})

const supportRequestSubjects: Record<SupportRequestType, string> = {
  support: "Decisionate support request",
  bug: "Decisionate bug report",
  feature: "Decisionate feature request",
}
const checklistStorageKey =
  "decisionate:getting-started-checklist"

const gettingStartedItems = [
  {
    id: "dataset",
    title: "Load a dataset",
    description: "Upload a CSV or connect a supported data source.",
    href: "/datasets",
    action: "Open datasets",
  },
  {
    id: "metrics",
    title: "Choose metrics and filters",
    description: "Choose measures in Select Metrics, or compare one measure across groups.",
    href: "/dashboard",
    action: "Open dashboard",
  },
  {
    id: "analysis",
    title: "Choose a tool in Business Analysis",
    description: "Compare results, check a business change, or review customers, sales and cash.",
    href: "/business-analysis",
    action: "Open Business Analysis",
  },
  {
    id: "decision",
    title: "Create an accountable decision",
    description: "Turn a recommendation into a decision with an expected outcome.",
    href: "/decisions",
    action: "Open decisions",
  },
  {
    id: "learning",
    title: "Record the result and lesson",
    description: "Capture what happened so future recommendations improve.",
    href: "/decisions",
    action: "Open decisions",
  },
] as const

const faqItems = [
  {
    question: "Which analysis tool should I use?",
    answer: "Start with the decision you need to make. To compare past ad results, Return on spend needs spending and recorded sales by channel; Spending Tests instead uses matching spending and outcome history to suggest a future mix to test. To investigate falling orders, Performance Insights shows what moved together, while Business impact checks a change you already made against an unaffected comparison. To understand whether you earned money, use Profitability; to see whether you can pay bills on time, use Cash flow planning. Open Workflow guides for the data you need, results to expect and examples for each tool.",
  },
  {
    question: "Where is Business impact now?",
    answer: "Open Business Impact in the sidebar under Analysis, just below Weekly Reports. On smaller screens, open the menu first. Select an eligible decision, enter when you made the change, and choose an unaffected comparison. Review Assessment preview before Save assessment to decision. This evaluates an existing decision and does not change Weekly Reports.",
  },
  {
    question: "Can Ask Decisionate check my results or change my account?",
    answer: "No. Ask Decisionate answers reviewed product questions and shows its sources. It does not inspect your datasets, calculate your channel winner or change settings. If it cannot confirm an answer, it says so and may suggest related questions you can try. Use Contact support for account-specific help, without sharing credentials or private records.",
  },
  {
    question: "Which products sell best across my locations and website?",
    answer: "Open Business Analysis > Product sales. Choose Linked products, then Rank products by a combined measure such as Units sold or Net sales. Check Recorded dates by source and use the suggested shared dates or adjust From and To. Confirm the records and choose Show results. The Total row gives the combined and per-source totals; a subtotal covers only the displayed products. Select a product for its trend and source rows. To create the match, choose Match product datasets. Under Combine totals, name the total and select an equivalent column from each dataset. Verify that the sources do not contain duplicate sales.",
  },
  {
    question: "How can I tell whether customers are coming back?",
    answer: "Open Business Analysis and choose Customer retention. Use One purchase dataset for a single source, or Customers matched across sources to see where buyers made their next purchase. For a saved customer match, choose the purchase ID from each source. Give customers 30, 60 or 90 days to return and click Show results. Only customers who have had the full time to return count toward the rate. You can name and save the report below the results even if everyone is still waiting.",
  },
  {
    question: "Where are potential sales being lost?",
    answer: "Use Sales conversion within Business Analysis. Select counts for the same group at two to five steps, such as Enquiries, Quotes and Sales. Count each person or opportunity once per step over the same follow-up period. Click Show results to see where the most people stopped and how the final rate compares with the previous period, when available. The report does not automatically match people across systems or prove why they stopped.",
  },
  {
    question: "Can I plan when cash might run short?",
    answer: "Use Cash flow planning within Business Analysis. Select a schedule of expected receipts and payments, enter starting cash and choose 4, 8, 13 or 26 weeks. Optional what-if changes adjust amounts or delay receipts without changing your data. The result compares planned weekly cash with the original schedule and flags a gap below your chosen minimum. This is a payment-schedule scenario, not a guaranteed forecast. Include all relevant obligations; weekly balances can hide a shortfall within a week.",
  },
  {
    question: "Which advertising platform gave me better value for past spending?",
    answer: "Open Business Analysis > Return on spend. Choose Combined return for total selected sales divided by total selected spend, or Return by channel to use each channel's own sales and spending. Only confirm that each sale was credited once and tracked the same way when your records support it. If platform reports may claim the same sale, read each return separately without a leading channel. Total store revenue cannot tell you which platform earned the sale. Use Profitability to check money left after costs.",
  },
  {
    question: "How can I compare where to spend my budget?",
    answer: "Open Spending Tests under Analysis to compare a different split at the same total budget. Choose a result, spending options and planning weeks. Only include expenses you have a clear reason to expect will directly affect that result. Preview first: the tool needs at least 104 complete matching weeks and recent data, and withholds suggestions when the evidence is weak. To test increasing one expense without reducing another, open Forecasts and choose Test extra spending under Plan your next move. These are model-based estimates, not proven causal effects or automatic spending changes.",
  },
  {
    question: "Does Entity Matching create an analysis dataset?",
    answer:
      "Yes. Click Create matched dataset to create and open the linked dataset. If uncertain identities need confirmation, review them and click Create matched dataset again. Keep Full history or choose Custom date range and enter both dates to limit the saved records. Unmatched rows within that scope are retained, and original datasets are unchanged. For a product match, name the required combined total, select an equivalent sales column from every selected dataset, and confirm that their units match and records do not overlap. Combined totals are optional for customer matches. Edit and save the match to update its snapshot. Weekly Reports refreshes its own copy automatically. Matching does not deduplicate transactions across systems.",
  },
  {
    question: "What is Decisionate for?",
    answer:
      "Decisionate brings evidence from different business datasets together to support decisions, outcomes, and lessons learned. Use cross-dataset reports to explore how activity in one source relates to results in another; dashboards provide supporting KPIs and charts.",
  },
  {
    question: "Where are dashboard date and dimension filters?",
    answer:
      "Open Filters for the Date column. In General Business Overview, open Edit dashboard > Select Metrics for the Dimension column and Unique values. In an industry dashboard, use the available Filters or Dataset controls. Use Search values to find choices. Closing the panel keeps your filters; clearing it returns to all rows.",
  },
  {
    question: "How do I compare the same metric across groups?",
    answer: "In General Business Overview, open Edit dashboard > Compare Groups. Pick one metric, select a dimension column such as Channel, and check the values to compare. Each checked value gets its own series. Use Select Metrics instead when you want several measures filtered to the same group.",
  },
  {
    question: "Can recipients change a shared dashboard?",
    answer: "No. Emailed dashboard links are read-only. Recipients can view and enlarge charts, but cannot adjust dates, grouping, aggregation, chart type or scale. The live demo is interactive and uses sample data. Use Manage shared links to stop an individual link.",
  },
  {
    question: "What is the default dashboard period?",
    answer:
      "All dashboards use Start date and End date. New views and Reset normally use the past year through today, with both dates included. If the default range misses all records, the available historical dates are used instead. Choose exact dates or Use available dates when a custom range is empty. Reports and Forecasts have their own date controls.",
  },
  {
    question: "Where have Insights and dashboard Analysis moved?",
    answer:
      "Business Analysis is the on-demand workspace. In Performance Insights, use Add dataset for one or more sources. Correlation is available when you select metrics from at least two datasets. Weekly Reports has a separate page with independent settings. Use the sidebar to move between Business Analysis and Weekly Reports. Old Insights links redirect to Business Analysis. Dashboard Analysis controls and their panels have been removed; use dashboards for charts and KPIs and Forecasts for forward-looking estimates.",
  },
  {
    question: "Why can a year-long report have insufficient relationship evidence?",
    answer:
      "The default minimum is 30 matched historical observations after grouping and filtering, with daily grouping by default, not simply 30 calendar days selected in the form. A year of monthly source data provides only 12 observations; daily grouping does not manufacture more. Different date ranges, missing periods, dimension filters, constant values, and lag tests can reduce usable evidence further. Choose more overlapping source history or a finer grouping only when the source really contains observations at that frequency.",
  },
  {
    question: "How much connector history is imported?",
    answer:
      "Initial connector ingestion requests the latest 90 days first, then backfills up to three years of available history in background chunks. Provider permissions and available source history can limit coverage. Imports longer than 90 days are chunked, and connector data older than the rolling three-year retention window is deleted. Review connection progress before treating a partial import as complete history.",
  },
  {
    question: "Why do I need to select metrics?",
    answer:
      "Metrics tell Decisionate which columns represent the measures you want to analyze. Industry dashboards can use automatic mapping or the manual mapping controls when column names differ from the expected names.",
  },
  {
    question: "How do recommendations become decisions?",
    answer:
      "Review the evidence, then choose Create decision from a Business Analysis or Weekly Reports result, or open Decisions and attach the saved report. Saved reports and budget plans also offer Create decision. The form retains the selected evidence; previewing or saving alone does not record a business action. Continue decision reopens an existing unfinished decision. Name the decision for the action you will take.",
  },
  {
    question: "How does Decisionate learn from outcomes?",
    answer:
      "After a decision is made, record the actual outcome, outcome status, and lesson learned. That evidence is included in later recommendation context for the same workspace and dataset.",
  },
  {
    question: "Why should I archive instead of deleting a decision?",
    answer:
      "Archiving preserves the decision trail and its learning evidence. Permanent deletion is limited to archived records and removes the decision itself while retaining an audit entry in Recent Decision Activity.",
  },
  {
    question: "Who can change workspace configuration?",
    answer:
      "Workspace owners manage settings, members, alerts, connections, and billing. Other workspace members can analyze data and create decisions according to their access level.",
  },
] as const

type ReferenceChapter = {
  id: string
  title: string
  summary: string
  howTos: {
    title: string
    steps: string[]
  }[]
  notes: string[]
}

const referenceChapters: ReferenceChapter[] = [
  {
    id: "reference-orientation",
    title: "1. Decisionate fundamentals",
    summary:
      "Decisionate is a cross-dataset decision-intelligence workspace. The product loop is Data -> Analysis -> Recommendation -> Decision -> Outcome -> Learning. Reports connect evidence across sources; the decision record captures what the business chose and whether it worked.",
    howTos: [
      {
        title: "Start with a business question",
        steps: [
          "Write the decision you need to make in plain language, such as whether to increase campaign spend, change pricing, or address a sales bottleneck.",
          "Identify the outcome measure and the related measures from other datasets, such as advertising spend in a marketing source and orders or revenue in a commerce source.",
          "Choose the period and aggregation that match the question. A daily operational question should not be answered with a yearly total unless that is intentional.",
          "Use Business Analysis to analyze the selected evidence across datasets. Use dashboards, forecasts, saved relationships, and alerts as supporting context, then record the action and expected outcome in Decisions.",
        ],
      },
      {
        title: "Use the decision loop consistently",
        steps: [
          "Observe the selected data and its date range.",
          "Interpret the movement using analysis features and, where configured, AI-assisted recommendations.",
          "Decide by recording the action, owner, metric, expected result, and review date.",
          "Learn by recording the actual outcome, status, and lesson learned after the review date or when evidence is available.",
        ],
      },
    ],
    notes: [
      "Decisionate outputs are decision-support evidence. They do not replace business judgment or approval processes.",
      "A chart can show movement, but a decision record is where accountability, action, and learning are retained.",
    ],
  },
  {
    id: "reference-account-workspaces",
    title: "2. Accounts, workspaces, and access",
    summary:
      "A workspace is the isolation boundary for datasets, connections, dashboards, reports, forecasts, alerts, relationships, decisions, and AI context. Agencies can manage an agency workspace and may be granted access to specific client workspaces.",
    howTos: [
      {
        title: "Create your first workspace",
        steps: [
          "Sign in and open the onboarding or workspace setup page.",
          "Choose Professional for a single business workspace or Agency for an agency that manages client workspaces.",
          "With an active Professional or Agency subscription, open Settings to publish a branded workspace at yourname.decisionate.app.",
          "Enter the organization or workspace name and submit the setup form.",
          "After setup, open the dashboard and confirm that the organization name and branding are correct.",
        ],
      },
      {
        title: "Understand the main roles",
        steps: [
          "Workspace owners manage workspace configuration, members, branding, billing, connections, and data permissions available to the workspace.",
          "Workspace members can analyze permitted data and create or work with decisions according to the permissions assigned to them. Members do not see the Manage group or configuration links.",
          "Client workspace owners can manage datasets and connections, dashboards and saved analyses, weekly email and decisions in their own active workspace. They control sharing and agency access in Settings. The agency retains its subscription and inherited branding controls.",
          "Client users can view permitted data and saved results and preview analyses, but cannot modify datasets or connections, save shared analyses, change decisions, share dashboards or manage weekly email. Only the client owner can grant the agency owner access to client data.",
          "An agency owner may switch to an authorized client workspace. In that client context, the agency owner can use the permitted analysis and decision features but does not get the client Data group for adding datasets or connection parameters.",
        ],
      },
      {
        title: "Switch workspaces safely",
        steps: [
          "Use the workspace selector in the application shell only when your account has an authorized workspace context.",
          "Confirm the workspace name and branding in the shell before reviewing data or making a decision.",
          "Treat every dataset, alert, relationship, and decision as belonging to the active workspace. Do not use a saved link from another workspace as a substitute for selecting the correct workspace.",
          "Client owners normally work in their own isolated client workspace and do not use an agency workspace switcher.",
        ],
      },
    ],
    notes: [
      "Workspace access is enforced by the API as well as the navigation. Hiding a link is not the security boundary.",
      "If a workspace or user appears to have the wrong access, stop creating or changing data and contact support. The request includes the active workspace and authenticated account context automatically.",
    ],
  },
  {
    id: "reference-data-ingestion",
    title: "3. Load and manage data",
    summary:
      "Datasets are the evidence layer for dashboards and analysis. You can upload supported files or configure a connector when that connector is available and correctly configured for the deployment.",
    howTos: [
      {
        title: "Upload a file",
        steps: [
          "Open Data -> Datasets.",
          "Choose the file upload control and select a supported CSV, JSON, Excel, or Parquet file.",
          "Use a header row with stable column names. Include a date or timestamp column when you need trends, periods, forecasts, relationships, or time-based alerts.",
          "Wait for the upload and processing status to complete before opening the dataset details page.",
          "Open dataset details to inspect row count, columns, detected metrics, dimensions, and the available date range.",
        ],
      },
      {
        title: "Configure a connector",
        steps: [
          "Open Data -> Connections -> Connection sources. Choose Add on the provider you want to connect.",
          "Choose from the accounting, commerce, payment, CRM, advertising, analytics, or database sources actually offered by the catalog. Connector availability and required fields can differ by deployment; do not assume every provider is enabled.",
          "After you add a provider, its card moves out of Connection sources. Configure added connections opens so you can choose the account, authorize it and sync. Manage or remove the connection here. Removing the last connection for a provider returns its card to Connection sources.",
          "Google Business Profile requires a Google account that manages the selected location and approved API access. For Lightspeed Retail, choose the matching series: R-Series uses a retail account ID; X-Series uses a store prefix and offers record choices.",
          "Use read-only or minimum-scope credentials wherever the provider supports them.",
          "Run the connection or pull test if the connector exposes one. Resolve provider authentication, permission, identifier, and server-configuration errors before enabling scheduled sync.",
          "Choose the dataset name and sync settings, then perform a manual pull before relying on scheduled ingestion.",
        ],
      },
      {
        title: "Understand initial history and large imports",
        steps: [
          "The initial connector import requests the latest 90 days first so recent data can become available before the historical backfill completes.",
          "The worker then backfills up to a rolling three years of available source history in checkpointed chunks. Background history chunks are at most 30 days, and provider limits or permissions can reduce the history returned.",
          "Manual date ranges longer than 90 days are also split into chunks. Choose a range within the supported three-year history rather than submitting repeated overlapping full imports.",
          "Review connection progress and dataset coverage while the backfill is running. A recent dataset appearing does not mean all historical chunks are complete.",
          "Connector records older than three years are removed by source date where available, even after you disconnect. Uploaded files expire as whole files three years from upload, not the dates written in the file.",
        ],
      },
      {
        title: "Enable scheduled and incremental sync",
        steps: [
          "Open Connections > Configure added connections. Expand Automatic sync on the connection and check Enable automatic sync. Choose Daily or Weekly, a day for weekly syncs, and At local time.",
          "Check Sync time zone. The workspace owner can change it in Settings > Regional settings. Weekly Reports uses the same time zone. Choose the local sync time in Connections and click Save schedule.",
          "New analyses use the currency in your records first. If it is missing, check Default currency under Settings > Regional settings. Automatic uses your business country, then the time zone or browser region. No amounts are converted. Use records in one currency per comparison.",
          "For a practice example, open Datasets > Sample datasets > Connections and source formats. Add halifax-sync-times.csv. Compare January and July: the same 8 a.m. local sync has different UTC times. This file does not start a sync or change Weekly Reports.",
          "Use incremental sync when the provider supports a date or cursor window so each run retrieves new or changed records rather than rebuilding the entire history.",
          "Review the resulting dataset after the first scheduled run. Check the latest period, row count, columns, and connector status.",
          "If a scheduled run fails, inspect the connection status and alert or delivery logs before changing credentials.",
          "If a connected provider requires new permission, the workspace owner receives an email. Open Data -> Connections, find the named connection and select Reconnect with OAuth. After approving access, check the next sync.",
        ],
      },
    ],
    notes: [
      "Connector schemas follow the incoming source data; do not assume that two providers expose identical columns.",
      "Google Drive and OneDrive are file-storage services rather than trend-data connectors in the connection workflow. Use the supported file-import path when available.",
      "Connector data remains source-provider data. Decisionate-generated decisions and supported outputs are separate from the original provider export.",
    ],
  },
  {
    id: "reference-dataset-details",
    title: "4. Dataset details, metrics, and periods",
    summary:
      "Dataset details is where you confirm what the source actually contains. Metric selectors should be based on the detected dataset columns rather than on a fixed schema.",
    howTos: [
      {
        title: "Inspect a dataset",
        steps: [
          "Open Data -> Datasets and select a dataset, or open dataset details from a dashboard selector.",
          "Review the detected date column and date range before interpreting a chart.",
          "Review numeric columns that can be used as measures and non-numeric columns that can be used as dimensions, categories, stages, channels, products, or segments.",
          "Use the metric selector on the page when you need to focus analysis on a particular numeric column.",
          "If a metric is not available, inspect the source column type and values. A numeric-looking field may have been ingested as text because of mixed or invalid values.",
        ],
      },
      {
        title: "Set time scope and aggregation",
        steps: [
          "Choose the start date or period control shown on the page.",
          "Choose the grouping period: daily, weekly, monthly, or quarterly where the page supports it.",
          "Choose the value aggregation in the order provided by the control: Sum, Count, Average, Minimum, or Maximum.",
          "Wait for the charts and KPI values to refresh. A changed control should apply to the charts and KPIs in that dashboard or analysis page.",
          "When comparing pages or a shared view, confirm that the same date, period, and aggregation selections were applied to the shared page.",
        ],
      },
      {
        title: "Choose dimensions for category analysis",
        steps: [
          "Use a non-numeric column such as channel, source, product, service, stage, or customer segment for category labels.",
          "Use a numeric column for the value being measured, such as revenue, spend, orders, leads, or countable records.",
          "For a funnel, use the stage or status column for the stages and the numeric measure for the values.",
          "If a chart shows arbitrary category labels, return to the mapping controls and select a non-numeric column from the actual dataset.",
        ],
      },
    ],
    notes: [
      "A metric name is a source column name. It is not a universal Decisionate field and can differ between connectors.",
      "The selected period and aggregation affect interpretation. Always include them when communicating a chart finding.",
    ],
  },
  {
    id: "reference-dashboards",
    title: "5. Dashboards and chart controls",
    summary:
      "Dashboards provide charts, KPIs, and targets for decision work. Dataset dashboards have a Filters control alongside their other toolbar controls. Business Analysis is the analysis workspace; dashboards no longer have an Analysis panel.",
    howTos: [
      {
        title: "Open and configure a dashboard",
        steps: [
          "Open Dashboards and choose the business or industry dashboard appropriate to your question, including Auto Repair Shop Performance when available. Decision Performance uses decision records rather than dataset date and dimension selectors.",
          "Select a dataset on General Business Overview, or open Dataset in an industry dashboard. Dataset and metric choices are saved for the dashboard where you are working.",
          "Choose the target metric on General Business Overview. Use Edit dashboard to change metric selections, targets, or industry chart mappings where available.",
          "Open Filters for the Date column. In General Business Overview, choose the Dimension column and values under Edit dashboard > Select Metrics. Industry dashboards keep their own Filters or Dataset controls.",
          "Start date and End date normally default to the past year through today. If that window misses all records, the dashboard uses the available historical dates. Reset view or Reset range restores that default. Both dates are included, and charts, KPI totals and anomaly checks use the same range. Click Use available dates if a custom selection has no records.",
          "Use the chart action controls to expand a chart, save a PDF, or share the dashboard when those controls are available.",
        ],
      },
      {
        title: "Filter a dashboard by dimension values",
        steps: [
          "Open Filters to keep the preselected Date column or choose another detected date field. For General Business Overview, open Edit dashboard > Select Metrics for the dimension filter.",
          "Leave Dimension column on All rows for an unfiltered view, or choose a source field such as region, channel, product, or customer segment.",
          "Choose one or more Unique values from the dropdown. Use Search values to find additional options; selected values appear below the controls and can be removed individually.",
          "Choose at least one value after selecting a dimension. An empty value selection is not treated as all rows. Review loading, no-match, or retry messages before interpreting the charts.",
          "Close Filters to make more room for charts. The selected date and dimension values remain applied. Use Clear dimension filter to return to all rows.",
        ],
      },
      {
        title: "Map metrics in an industry dashboard",
        steps: [
          "Open Edit dashboard and identify the chart name first. The mapping card names the chart whose source columns it controls.",
          "Select the numeric value column for a trend, KPI, bar, or funnel value axis.",
          "Select the non-numeric category, channel, product, service, stage, or status column where the chart requires labels.",
          "Leave mappings empty when automatic detection correctly identifies the source columns.",
          "Review the chart after mapping. A mapping without a corresponding chart should not be created or retained.",
        ],
      },
      {
        title: "Set targets and inspect chart detail",
        steps: [
          "Open Edit dashboard on General Business Overview, then choose a Target metric in Select Metrics to show the gauge. To hide it, return the selector to 'Choose a metric'. The checkboxes control which metrics appear in the main chart.",
          "Enter a positive Metric target and click Done editing. The gauge compares the latest plotted period with the target, not all periods added together. A partial last week can show a partial result. Read the percentage below the dial when it is over 100%: the needle stops at the end but the percentage does not.",
          "In Select Metrics, choose a Dimension column and values to filter all selected metrics together.",
          "Open Compare Groups, choose one metric and a dimension column, then check the values to compare. The optional Metric target is shared with Select Metrics and appears as one dashed line across the chart.",
          "Original dimensions appear first for joined data. Pick a dimension from the same source as the metric to split the underlying records. A dimension from another source can only group whole days or months with one known group; it cannot match individual records.",
          "Choose Line, Bar, or Area under Chart. Use the same dates and grouping to compare the colored series. Use Save PDF or Share link to share that group comparison.",
          "Use the chart expand action to open a larger view when the chart is mapped and the action is available.",
          "For a horizontal bar chart opened in a modal, use the expanded vertical presentation to compare category values more easily.",
          "Use the chart legend or direct labels to verify which dataset column each visual encoding represents.",
        ],
      },
    ],
    notes: [
      "All dashboards use Start date and End date instead of a Period selector. The usual default is the past year through today, adjusted to the historical range when needed. Group by and Aggregate control how records within those dates are summarized.",
      "Closing Filters does not clear its settings. Read the active dimension label and chart date labels before comparing dashboards or exports.",
      "Dashboards are not the entire product. Their purpose is to make evidence understandable before a decision is recorded.",
      "The available chart types depend on the dashboard definition, source columns, data cardinality, and selected mappings.",
    ],
  },
  {
    id: "reference-joins",
    title: "6. Merging, joining, and matching datasets",
    summary:
      "In Datasets, use Merge datasets to stack equivalent records, Join datasets to compare measures by date or matching fields, or Entity Matching to link records for the same customer or product.",
    howTos: [
      {
        title: "Create a joined analysis",
        steps: [
          "Open Datasets > Join datasets and select two to five original datasets under Source datasets. Keep or edit Dataset name.",
          "Choose the datasets, source metrics, and date columns used for normalization. Each source has its own dimension filter; choose its Unique values before joining if you need a segment-specific comparison.",
          "Under Match on, choose Date, Matching columns or Date and matching columns. Pair fields in the same order, such as sku with item_code. For dates, Automatic uses full dates when available in every source.",
          "Date range defaults to Full history. The inner join keeps all shared dates or months. To narrow it, choose Custom date range and enter both dates. With Matching columns, dates filter the records but do not have to match.",
          "Under Records to keep, choose only shared groups, all groups in the first dataset or all groups in every dataset. Use Sum for sales totals. Repeated values are grouped before matching. Click Create joined dataset.",
          "The dataset details page opens automatically. Scroll to Dataset Preview, then select the joined dataset under Dataset on a dashboard and review its chart mappings.",
        ],
      },
      {
        title: "Review or remove a saved join",
        steps: [
          "Open the result from Datasets, scroll to Dataset Preview and click Edit join. The saved name, selections, dates and filters reopen.",
          "Change the name or settings, then click Save changes to update the same dataset. To keep a separate version, start a new join from Datasets. Delete an unwanted joined dataset from the Datasets list.",
          "To match the same customers or products instead of matching dates, open Datasets > Entity Matching and click Create matched dataset. Review uncertain identities if requested.",
        ],
      },
      {
        title: "Merge datasets by stacking rows",
        steps: [
          "Open Datasets > Merge datasets. Select two different datasets under First dataset and Second dataset.",
          "For each source, choose Date column and the correct Numeric date order. The Combined date column name defaults to date. Full history keeps every row, even outside the overlap. To narrow the merge, choose Custom date range and enter Start date and End date. Both dates count; undated records are excluded from a custom range.",
          "Under Column pairs, choose one equivalent field from each source. Enter Combined column name to rename the output, or leave it blank to keep the first column's name. Choose Add column pair for each additional field.",
          "Choose Map values only for a column pair you want to reconcile. Values already in both files are kept. Select one unmatched value from each list. Keep or change Mapped value name (optional). The name replaces both values in the merged column. Add mapping lets you select another pair; saving the merge applies the last complete pair too.",
          "Below First dataset and Second dataset, Dataset name is filled from the two source names. Edit it or keep the suggestion, then choose Create merged dataset. The table opens automatically. Dates use YYYY-MM-DD and sort oldest first, with blank dates last. Use source_dataset to see where a row came from.",
          "To revise an existing merge, open it from Datasets and click Edit merge beside Dataset Preview. Change the settings or Dataset name, then click Save changes. The same dataset opens with the updated table. Its sources are unchanged, and no new dataset is added.",
        ],
      },
      {
        title: "Create and edit a matched dataset",
        steps: [
          "Open Datasets > Entity Matching. Choose Customers or Products under Entity type, select at least two sources under Datasets, and keep or edit Dataset name.",
          "Choose an Identity column and Record date column for each source. Keep Full history for all records. To limit the match, choose Custom date range and enter both dates, or click Use shared dates to fill in the overlap.",
          "Under Combine totals, enter Total name and choose equivalent columns. Use Add another total for another metric. Product matching needs a total from every selected source; customer matching can omit totals. Confirm the units and that records are not counted twice.",
          "Click Create matched dataset. If Matches needing confirmation appears, review the uncertain groups and click Create matched dataset again. Dataset details opens automatically. Expand Match summary below Metrics and scroll to Dataset Preview at the bottom to inspect the dated records.",
          "To revise the saved match, select it from Datasets and click Edit match beside Dataset Preview. Change the name or settings, confirm the totals if selected, then click Save changes. The same dataset opens again. Your source datasets are unchanged.",
        ],
      },
    ],
    notes: [
      "For a worked SKU merge, open the Customers and sales PDF above and add the files from Datasets > Sample datasets. Use only one of its two Shopify product-line files; they contain the same sales.",
      "A join is an analysis operation, not proof that one source caused movement in another.",
      "A join can fail when normalized periods do not overlap or when the date columns contain incompatible or invalid values.",
      "Use Business Analysis for multi-metric, multi-dataset analysis and saved report snapshots. Use Relationships for a saved two-metric monitor instead of repeatedly rebuilding an ad hoc dashboard join.",
    ],
  },
  {
    id: "reference-analysis",
    title: "7. Business Analysis, reports, and forecasts",
    summary:
      "Business Analysis contains the same eight tools you can select in Weekly Reports. Choose the tool that matches your question, preview the result, then save. Performance Insights works with one or more datasets. Weekly Reports, Business Impact and Spending Tests have separate sidebar entries; old Insights links redirect to Business Analysis.",
    howTos: [
      {
        title: "Choose the right analysis tool",
        steps: [
          "Open Business Analysis. Choose a tool along the top, or use the Analysis tool dropdown on smaller screens. Each tool keeps its own setup and saved results.",
          "Performance Insights checks trends, unusual changes and relationships. Product sales ranks linked products across sources. Return on spend, Profitability, Customer retention, Sales conversion and Cash flow planning answer the specific questions below.",
          "Choose Forecasts in Business Analysis for future estimates. To assess a change you already made, open Business Impact directly from the sidebar.",
        ],
      },
      {
        title: "Compare past spending with revenue",
        steps: [
          "Choose Return on spend, then Combined return for one overall ratio or Return by channel for separate results. Set the dates and currency. In Combined return, add the non-overlapping revenue and spending sources you want included.",
          "For Return by channel in one dataset, select the channel column under Show separate results for. For separate datasets, pair each channel's revenue with one spending source and click Add channel for the next pair. Only check that sales are credited once using the same method if true. Without that confirmation, no leading channel is named. Check dates, currency, refunds, discounts, tax and spending before confirming.",
          "For once-credited channel sales, choose Add business-wide revenue total to reconcile selected channel revenue with total recorded sales. Combined return may show a separate Modeled revenue breakdown with the full fitted contribution of each expense and the revenue not attributed to them. Neither changes the recorded revenue-per-dollar ratio, and unallocated revenue is not necessarily organic.",
          "Channel 1 is a default result label. Under Channel name, enter a name such as Meta Ads. Pair its spending with the sales credited to Meta, then click Add channel to pair Google spend with Google sales. The names do not assign sales; use Combined return if you only have total store sales.",
          "Choose Show results. Read the amount beside each bar: recorded revenue per dollar spent, not total revenue, profit or proof of attribution. Check the table for the underlying amounts and record warnings. Save report after preview, then Create decision when you are ready to record an action.",
        ],
      },
      {
        title: "Compare recorded and modeled revenue",
        steps: [
          "Open Datasets > Sample datasets > Planning and weekly review. Add attribution-sales and attribution-spend. Check that both names show the Monday that starts the report week.",
          "In Business Analysis > Return on spend choose Return by channel and Revenue and spending in different datasets. Set From to the Monday in the names and To to the following Sunday. Choose CAD, date and Daily totals. Pair paid_search_revenue with search_spend. Click Add channel and pair paid_social_revenue with social_spend.",
          "For these sample records, confirm that each sale has one channel. Click Add business-wide revenue total and select unfiltered net_sales. Confirm the record checks and click Show results. Recorded revenue breakdown leaves CAD 3,947 of CAD 12,759 outside the paid channels. The sales file identifies CAD 3,388 as organic search and CAD 559 as untracked.",
          "Click New report. Choose Combined return with the same dates and separate datasets. Use net_sales once, search_spend and Add spending source for social_spend. Confirm and click Show results. The overall return is CAD 8.93 per dollar. The model assigns about CAD 3,121 to search spend, CAD 3,686 to social spend and CAD 5,952 not attributed to selected expenses. These are full modeled contributions, not credited sales.",
          "Check the matched dates, delays and 95% model ranges. A range crossing zero leaves the direction uncertain. If the model cannot separate expenses reliably, use the recorded figures and check source coverage. An unavailable estimate is not zero. Preview old saved reference-based reports again for the full contributions.",
        ],
      },
      {
        title: "Compare money left after costs",
        steps: [
          "Choose Profitability, the period and currency. Answer Where are your revenue and costs figures stored? Choose Both in the same dataset or Revenue and costs in different datasets, then select revenue and non-overlapping total cost columns. For one dataset, use Show separate results for to select a product, service or location column for individual results, or All records combined for one overall result.",
          "Use total costs for the quantities sold, not unit prices. Do not select both a cost total and its components. Confirm the checks and click Show results. This uses only the selected dates. To compare weeks, save the report and select it in Weekly Reports.",
          "Money left subtracts selected costs from revenue; margin expresses it as a share of positive revenue. Unselected costs are not included, so this is not automatically net profit. Review negative results and missing amounts before saving or creating a decision.",
          "In Money left after selected costs, losses extend left of zero and positive results extend right. Read the exact money amounts beside the bars and compare the margins in the table below.",
        ],
      },
      {
        title: "Check whether customers buy again",
        steps: [
          "Choose Customer retention and a completed-purchase dataset. Select its purchase-date column, customer ID and unique purchase ID. Optionally filter by a dimension such as store. Exclude cancelled purchases and confirm coverage.",
          "Set First recorded purchases from, History through and Time to buy again: 30, 60 or 90 days. A purchase with several line items counts once when its purchase ID is the same.",
          "Choose Show results. The bars show repeat-purchase percentages by first-purchase month, from 0% to 100%. Check the underlying counts in the table. Only customers with the full follow-up period count in the rate. Too early to tell does not mean a customer is lost. These are first purchases in the available records, not necessarily first-ever purchases.",
          "Under the results, enter a Report name and click Save report. Even if all customers are still waiting, you can save the report. Later, choose it under Saved reports, click Edit report and extend History through. Confirm the records, click Show results, then Save changes.",
          "Try new-shop-purchases.csv in Datasets > Sample datasets > Customers and sales. Use date, customer_id and order_id. Choose 30 days and September 1 to 10, 2026. All 10 shoppers are still waiting. Extend History through to October 11, 2026: 5 of 10 returned within 30 days (50%).",
        ],
      },
      {
        title: "Find where potential sales stop progressing",
        steps: [
          "Choose Sales conversion and one dataset. Select the dates and add two to five ordered count columns, such as Enquiries, Quotes and Sales. Under Show separate results for, choose a channel, store or other category column for individual results, or All records combined for one overall result.",
          "Confirm that the steps count the same people or opportunities once at each step and use the same follow-up period. Unrelated totals of website visits and orders are not automatically a valid sales journey.",
          "Click Show results. Compare the final rate with Previous conversion and check the largest drop-off. If a later step has a higher count than an earlier one, review the records. Click Save report to keep the analysis.",
          "Sales conversion compares the selected dates with the immediately preceding period of the same length. Monthly counts use whole months. A rise from 20% to 25% is 5 percentage points. Missing or invalid earlier data is not counted as zero.",
          "For one complete group, each bar shows the count at a sales step. For multiple groups, the bars show the percentage reaching the final step for each complete group. Use the counts in the table to understand a drop-off.",
        ],
      },
      {
        title: "Plan cash from expected receipts and payments",
        steps: [
          "Choose Cash flow planning. Answer Where are your incoming and outgoing payments stored? Use one payment schedule or separate incoming and outgoing datasets. Select the expected-payment dates, amount columns and any dimension filter for each source. Use one currency, then enter starting cash, a start date and 4, 8, 13 or 26 weeks.",
          "Include the obligations you need to plan, such as payroll, tax and supplier payments. Booked revenue is not cash received. Use explicit zeros when a row has no receipt or payment, and confirm the schedule's completeness.",
          "Optionally open Cash buffer and what-if changes to set a minimum balance, change receipt or payment amounts, or delay receipts. Preview the planned weekly balance against the original schedule, then save. Week-end balances can miss a shortfall within the week. No payment is made or rescheduled by this tool.",
        ],
      },
      {
        title: "Plan future spending",
        steps: [
          "Open Spending Tests in the sidebar. Choose one result, two to six spending options, the total budget and the planning period. Only include expenses you have a clear reason to expect will directly affect the result. Options may come from separate datasets or dimension values in one dataset.",
          "Optional Spending limits for each expense displays its name beside Minimum spending and Maximum spending. Enter amounts for that individual expense over the full planning period, not per week or for the combined budget.",
          "Read Recommended spending test first. What to spend gives the usual split, suggested amounts and exactly how much to increase or reduce. Why this change could help shows the expected difference from changing each expense, when supported. The budget stays the same.",
          "In Forecasts, enter a Weekly goal before Test extra spending. Check the first increase from 5% to 20% estimated to reach it for each expense. The suggested test is the least expensive supported option that meets the goal. Leave the goal blank to compare 5%, 10% and 20%.",
          "Keep other expenses unchanged. The gain is the change from usual spending, not the expense's full modeled contribution. Do not add gains to the separate forecast.",
          "Open Detailed expense breakdown to see the full estimated contribution of each expense and the amount not attributed to selected expenses. These amounts add up to the expected result; they do not identify organic sales. Choose Compare expense breakdown for to inspect an extra-spending test. Older saved tests keep their original reference figures; preview again for the updated breakdown.",
          "Preview budget checks whether there are at least 104 complete matching weeks and recent enough data. Weak evidence withholds an allocation instead of inventing a spending split.",
          "Check Spending limits and recent spending for the allowed range. Save the plan, then choose Create Decision to record the spending change and estimated result. Follow How to check if the test worked to review actual orders or sales and costs. The planner does not change real budgets.",
        ],
      },
      {
        title: "Analyze metrics and findings",
        steps: [
          "Open Business Analysis > Performance Insights. In Build analysis, choose Add dataset, search by name and click the dataset. Check the metrics you want and review each source's preselected Date column. To narrow the rows, choose its Dimension column and add Unique values.",
          "One dataset is enough for a report. To compare sources, choose Add dataset again and check a metric from the second source. Remove dataset clears just that source from the draft.",
          "To set a benchmark, enter a Report target under a checked metric and choose At least or At most. It applies to the entire selected Start-to-End window and any filters. Choose Preview analysis and read Metric targets. Saved and shared reports keep the result; use Weekly target under the metric before saving to set a separate goal for each completed week in Weekly Reports.",
          "For a joined dataset, choose a daily join saved with Sum and use period for the date. A date and SKU join works too. Monthly totals and joins without dates cannot show a particular week. Use original sources or create a daily join in Datasets.",
          "Set Start, End and Group results by. Business has seasonal activity is a separate preference under Business context, above Anomaly detection, and remains selectable when detection is off. Under Anomaly detection, Detect unusual changes is checked by default. Clear it to skip detection without changing metric totals or correlation. The seasonal preference affects anomaly checks when they run; it does not adjust correlations. Missing history cannot be replaced by a wider date selection.",
          "Below the datasets and settings, find Outcome and input metrics. For totals and trends only, leave the outcome blank. To check relationships, select an Outcome / revenue metric, such as Shopify orders. Choose Business Analysis > Forecasts to estimate future results.",
          "After choosing your outcome, select at least one metric from another dataset in the Input / expense metrics dropdown. You can search and select more than one metric, and remove a selected metric with its X button. This reveals Relationship analysis with Correlation method, Minimum historical observations and Maximum delay. With multiple inputs and sufficient evidence, the report shows Modeled input contributions and candidate tests. Percentages show predictive contribution, not which input caused sales.",
          "Only include expenses you have a clear reason to expect will directly affect the outcome. For online orders, ad spend can be a reasonable input; office rent usually is not. The analysis cannot prove that an expense caused the result.",
          "Leave Input / expense metrics empty to keep totals, trends, previous-period changes and unusual-change checks without correlation. Saved reports retain their selected roles. Weekly Reports has its own settings.",
          "Choose Preview analysis. In What matters, check Input contributions and Next steps. Select View input details for Modeled input contributions when available. Estimates show historical patterns, not proof of cause.",
          "For a recorded revenue total and one or more recognized spending totals, open View input details > Modeled revenue breakdown. It uses matched past revenue, not forecast sales. Each expense must improve predictions in both later test periods and have a consistent direction. Predictive shares do not divide up revenue.",
          "The table shows each expense's full modeled contribution and revenue not attributed to selected expenses. The balance includes previous revenue, other model terms and unexplained differences, not verified organic sales. Check the delays and 95% model ranges. Open Predictive strength and timing for the separate predictive shares. Preview again for updated results; saved reports stay unchanged.",
          "With two or more separate spending totals in the same known currency, check Next steps for a Same-budget spending test. It shows the amount to move, each expense's percentage change and when to review it. A larger predictive share alone does not qualify an expense for more spending.",
          "Exploratory report interpretation is requested automatically for each new preview. If the AI provider is unavailable or AI credits are exhausted, the report shows clearly labeled deterministic baseline rules instead. Business-change answers are calculated directly and do not need an external AI response. Opening a saved snapshot does not rerun AI.",
          "Treat recommendations as prompts for review. Use Create decision in the result or open Decisions after confirming the source data and business context. Saving evidence does not itself record an action.",
        ],
      },
      {
        title: "Assess a recorded business change",
        steps: [
          "Open Business Impact in the sidebar under Analysis, just below Weekly Reports. On smaller screens, open the menu first.",
          "You can also open an existing decision and choose Assess business impact. The tool has Assessment setup, Assessment preview and Saved assessments. Weekly Reports stays separate. The decision's action and outcome metric are reused. The outcome Date column is beside Outcome metric, preselected from the saved evidence. Enter the actual implementation date, then choose one unaffected comparison dataset and its result. The comparison Date column is beside Dimension column and one Unique value. History starts from the decision's source evidence or the start of shared data, whichever is later, and extends through the latest available date in both date columns, no later than yesterday in the reporting timezone. Grouping follows the source analysis; quarterly sources use weekly impact periods without changing the original lag units. If source metadata is missing, matching assessment history or outcome availability supplies the start, and timing or assessment grouping falls back to daily. The analysis period and grouping are read-only, with no editable Analysis settings. Minimum history requirements and unavailable-data warnings remain visible. Opening a saved snapshot does not change it; returning to Assessment setup prepares a new calculation with current shared dates. Weekly Reports has no assessment tab or setup form. The comparison provides the baseline for normal ups and downs; earlier records determine whether an extra yearly adjustment is supported, without a seasonal-business checkbox. Explain why the comparison was unaffected and check for other major changes. Save assessment to decision attaches the result to that same decision, without creating another decision or overwriting its recorded outcome or lessons.",
          "Timing from earlier analysis reuses reliable driver-to-outcome timing from the decision's original saved correlation. It must pass separate earlier-history checks, end before implementation, and match the outcome's date, aggregation, dimension filter and timezone. Choose the relevant earlier relationship if more than one qualifies; no arbitrary numeric delay is requested. Unknown timing does not become an assumed zero delay. The actual implementation date stays fixed, and early results count in the total. Early and later estimates are shown separately. Weekly impact needs at least 52 complete weeks before implementation and 8 complete later weeks after the timing reference date; daily needs 90 before and 28 later, monthly 24 before and 6 later. Too little later history says Waiting for enough results. These are model-based estimates, not a guaranteed causal delay. Past weekly reports retain their original assessment results.",
          "The Edit decision pencil beside Decision to review opens the selected decision's details to update its action or outcome metric. Missing comparison or timing evidence stays visible as a warning; there are no relationship shortcuts inside the assessment form. Use the tool selector to change analysis tools. Open the earlier analysis is retained only when a specific evidence report is linked.",
          "Decision to review lists only active decisions with a recorded action and saved multi-dataset analysis evidence. The original selected metrics must span at least two datasets. Single-dataset decisions and decisions without that source evidence are not offered. Existing decisions and saved assessments remain unchanged; reliable timing and a fair comparison are still required for an impact estimate.",
          "Business impact analysis derives its title and question from the selected decision, with the decision ID in the title. There is no Report details section to fill in. Automatic history stays within the API's maximum ten-year window. Analyze business impact runs the assessment and opens its preview without saving or creating a decision. Review the results before choosing Save assessment to decision. Existing saved snapshots stay unchanged.",
          "Improvement target is optional. Minimum worthwhile improvement uses the outcome metric's units: a total for values that can be added, or an average per period for other metrics. The estimated range is compared with the target. Costs, profit and break-even are not calculated.",
          "For a positive total, Estimated impact breakdown shows the estimated difference associated with the change and the result not attributed to the assessed change. For example, CAD 1,000 of estimated impact on CAD 10,000 of actual sales is 10% of actual sales, not a 10% growth rate. This assesses one change, not individual channels or organic revenue.",
          "Business-change reports lead with a calculated answer: the change appears to have helped, worked against your goal, or remains unclear. A failed comparison produces no impact amount. The range and checks are explained in ordinary language; model-based evidence is not a randomized test or a guarantee of cause and effect.",
        ],
      },
      {
        title: "Set relationship timing and historical coverage",
        steps: [
          "Choose Spearman (rank-based) or Pearson (straight-line) in Relationship analysis. Minimum historical observations defaults to 30 and counts usable matched observations after grouping and filtering, not the number of dates entered.",
          "Business Analysis and Relationships share the same new-analysis defaults: Spearman, daily grouping, sum aggregation where applicable, 30 minimum historical observations, and a maximum lag of 12 grouped periods. Saved reports keep their original evidence.",
          "In Outcome and input metrics below your datasets, choose one Outcome / revenue metric, then use Input / expense metrics to select one or more metrics from other datasets. The first input turns on correlation and reveals Relationship analysis directly below. Preview analysis is at the bottom. Each input is tested against the later outcome. Extra selected metrics remain in totals, trends and anomaly analysis even when not used for correlation.",
          "Maximum delay names the unit selected in Group results by and is limited to 12. A lag of 2 means two daily, weekly, monthly, or quarterly periods. Performance Insights does not test lag zero, reverse order, or input against input. To change the roles, return to Build analysis and preview again. Weekly Reports keeps its existing relationship settings.",
          "If evidence is insufficient, check real overlapping source dates, selected date columns, missing or constant values, dimension filters, and the observations left after lagging. Twelve monthly observations do not meet the default minimum of 30; a wider form date range cannot create missing source history. The 30-observation minimum must still be met after lagging, so positive-lag tests need additional history.",
        ],
      },
      {
        title: "Read the combined chart",
        steps: [
          "In Analysis preview or the weekly Report preview, find the metric comparison chart. It opens in Indexed when there is a shared positive baseline; otherwise it opens in Actual. The legend identifies each dataset and metric.",
          "Use Chart type to switch between Line, Bar and Area. The full-screen icon expands the current view. The forecast also opens full screen and stays a line chart, with a dashed line for projected values.",
          "Switch between Indexed and Actual beside the chart title. Actual shows original values and units on one numeric scale; different units are not directly comparable. This display choice does not rerun the analysis or change saved evidence.",
          "The chart uses the displayed shared positive baseline date as 100. An index of 120 means 20 percent above that metric's baseline value, not 120 orders or 120 currency units.",
          "Use the metric cards and tooltip for original values and units. Read coverage and baseline warnings; metrics without a usable positive baseline cannot be plotted on the indexed scale. Missing dates stay blank, and isolated observations appear as points.",
          "Compare movement without treating equal index levels as equal business quantities or proof that one metric caused another.",
          "The business impact chart opens in Actual. Its Indexed view uses the same estimated baseline for both actual and without-change lines, so their estimated difference is preserved. Changing After the change to Full history does not change that baseline.",
        ],
      },
      {
        title: "Review anomaly findings",
        steps: [
          "Open Business Analysis in the sidebar and select metrics and dates. Performance Insights has Anomaly detection with Detect unusual changes checked by default. This checks whether each selected metric is unusually high or low compared with its expected range, not just whether it changed from the previous period.",
          "Leave Detect unusual changes checked to assess every selected metric, or clear it to skip those checks. Enable Business has seasonal activity under the separate Business context section when appropriate; it remains selectable when detection is off, and its preference is retained. It affects anomaly checks when detection runs, not correlation. Preview again after a change, then save. Saved reports and weekly copies keep both choices; an off report does not mean that no anomalies occurred.",
          "When anomaly detection is enabled, Weekly Reports checks the completed week as a whole and each day separately, with its own settings.",
          "Review any anomaly finding alongside the underlying chart and time periods. Confirm that the finding is not caused by an incomplete connector sync, a date change, a join, or a source-schema change.",
          "The seasonal setting requests validation of repeating patterns; it does not force seasonal adjustment when history is insufficient. Read any limited-history or trend-only warning, and consider promotions or holidays that are not automatically known to the model.",
          "Record the business response as a decision when action is needed. Include the suspected cause, the expected result, and the date on which the result will be reviewed.",
          "After the review period, record the actual outcome and lesson learned so the evidence can be used in later recommendation context.",
        ],
      },
      {
        title: "Generate a forecast",
        steps: [
          "Open Business Analysis and choose Forecasts next to Performance Insights. On smaller screens, select Forecasts from Analysis tool. Choose a dataset, or use the Forecasts shortcut beside the weekly shop orders or repair shop overtime sample after adding it in Datasets.",
          "Select the metric and review the preselected Date column beside Dimension column. To forecast a segment, choose its dimension field and add one or more Unique values; use Search values to find options or clear the filter for all rows.",
          "Set the history date range, period, grouping, and aggregation. These are forecast controls, not the dashboard's 1-year default period policy.",
          "Enable Business has seasonal activity only when recurring calendar patterns are relevant. Seasonal forecasting validates candidate patterns against past history; review the seasonal basis, fallback, and coverage warnings instead of assuming the checkbox guarantees a seasonal model.",
          "Review the historical series, forecast horizon, confidence information, and any model or fallback status shown by the page.",
          "Check whether the forecast is based on enough comparable periods and whether the source has gaps or recent ingestion delays.",
          "Use the forecast recommendation as decision evidence, then record the expected outcome and review date in a decision.",
        ],
      },
      {
        title: "Build a report",
        steps: [
          "Open Business Analysis in the sidebar and configure the selected datasets and metrics in Build analysis.",
          "Choose your metrics and dates first. Report details contains the editable name and optional business question; leaving the question blank uses a question suited to this report. Preview explains any missing inputs. Review What matters and Next steps, then Save report to keep the completed analysis.",
          "Business Analysis report names are unique starting labels, not descriptions of the business question. Weekly reports default to Weekly Business Report. Custom names are kept; edit a report name to describe its purpose.",
          "To rename a saved result, open it and choose Edit name, then Save name. This works for Business Analysis reports, weekly reports, forecasts, spending tests and saved relationships. The report's calculations and linked decisions are preserved. Renaming the current weekly report also updates its title for future deliveries.",
          "Changing metric, date, dimension, seasonal, or timing settings requires a fresh preview before saving the changed analysis.",
          "Create decision opens a decision form with the report's evidence; it does not implement an action or promise an outcome. Record the action, expected result and review date. Existing linked decisions remain available instead of creating duplicates.",
        ],
      },
      {
        title: "Set up or remove weekly report settings",
        steps: [
          "Check the time zone under Last completed week. The workspace owner can change it for both Weekly Reports and Connections in Settings > Regional settings. Your browser's time zone is suggested for new setups.",
          "Match the Monday under Last completed week to the Monday in the dataset name. For example, weekly-shop-targets-Monday-2026-11-23.csv is for November 23 to 29. Your dates change each week.",
          "Open Weekly Reports > Report setup. New setups start with no analyses selected. Existing weekly setups reopen with their saved selections. Under Analyses to include, check only the reports you want. Under Saved reports, choose one saved report for each selected analysis. If you have none, click Open tool, save a report in this workspace, return and reload its list.",
          "For example, select only Profitability and choose a saved report. To track metrics, first review metrics, date columns, dimension filters and relationships in Business Analysis > Performance Insights. Set any Weekly target under each selected metric here. Preview and save the analysis, then choose this saved report in Weekly Reports. To change a metric, setting or goal, save the revised analysis in Performance Insights and select it again. In Report details, edit the name and business question. Previewing does not save or change the existing weekly setup.",
          "Weekly previews and emails rebuild merged, matched and daily joined datasets from the latest records in the workspace. The weekly copy includes the report week and earlier history, even if the original table used a shorter date range. Your saved dataset stays unchanged. Sync the original sources first.",
          "For a forecast, open Business Analysis > Forecasts, select the source and measure, and save your forecast. In Weekly Reports > Report setup > Analyses to include, select Forecasts, then choose the forecast by name under Saved reports. Select only Forecasts for a forecast-only report. Add a saved Performance Insights report if you also want actuals, targets and relationships.",
          "Choose Preview report. Forecasts refreshes the saved settings with data through the report Sunday. Weekly grouping shows four future weeks. The original forecast stays unchanged. Spending tests are not imported. For practice, use the dated weekly-shop-forecast file with orders, Weekly and Sum.",
          "For a revenue example, import a saved weekly-grain Performance Insights report using net_sales from attribution-sales and both expenses from attribution-spend. Choose UTC and preview. Modeled revenue breakdown uses the last completed week, not the saved report's entire date range. The email includes full modeled contributions when supported. Weekly Reports skips comparisons of modeled returns when the calculation basis, matched coverage or delays differ.",
          "In the weekly preview, What deserves attention pairs each finding with its supported next step and result to track, before the charts. Create decision opens the central form for that finding; View existing decision opens its already-linked action. Limited coverage blocks new decision creation and sending, not access to the evidence.",
          "Each workspace has one current weekly report. After a successful preview, choose Save report for the first setup or Save changes below the results to replace an existing setup for future weeks. A different name does not create another active report. Changing the setup requires another preview before saving. These settings remain independent of Business Analysis.",
          "Weekly history contains sent reports and previously saved legacy reports. Opening history does not change the current setup. Replacing the current report keeps previously sent reports and decision evidence unchanged.",
          "Business impact and Spending Tests are separate tools, not selections under Analyses to include. Existing legacy weekly assessment setups and historical reports remain readable. Open Business Impact takes you to the separate assessment page; it does not change weekly settings. Set up metric monitoring switches to an unsaved monitoring setup only after confirmation; preview and Save changes are still required to replace the weekly configuration.",
          "Saving a weekly report enables automatic delivery to the workspace owner every Monday when the report has sufficient data, without email configuration. Existing explicitly paused schedules stay paused. Open Scheduled email only to add optional additional addresses, send a test, change the delivery day or pause delivery. Save email settings changes email preferences, not report content. Send test email goes to the owner and any saved additional addresses without report results; no report data is needed. Save address changes before testing. The status shows the saved schedule, not unsaved changes.",
          "Weekly reports assess the latest completed week with up to a rolling three years of available history, including unusual changes in the selected metrics. Manual Start and End dates are for the generated snapshot and do not fix the weekly reporting window.",
          "The last completed Monday-Sunday is analyzed daily and as a whole week, while earlier relationship history is grouped into complete weeks ending before that report week. Totals cover the full week and compare with the preceding week. Whole-week assessment compares each selected metric with its normal weekly range; Daily changes checks individual dates. These can differ: daily ups and downs may cancel out, or small daily changes may add up to an unusual week. Incomplete weeks are not scored against complete historical weeks. The weekly page has automatic dates, 30 minimum matched weeks by default and a maximum lag of 12 weeks. Analysis settings remain independent.",
          "After previewing and saving the current weekly report, Email workspace owner emails it only to the workspace owner. Sending does not save unsaved changes. This one-time action works while scheduled delivery is paused and does not change scheduled recipients or mark the scheduled email as already sent.",
          "Copy selection to Weekly Reports copies selected metrics, dimension filters and outcome and input roles into an independent weekly setup with any Weekly targets, not report-period targets or a decision assessment. Daily lags are not interpreted as weeks. Preview and save before using it. Scheduled email manages recipients and the sending switch.",
          "In Report setup, open Report options and choose Remove weekly report setup to pause delivery and clear its configuration while keeping saved snapshots and linked decisions.",
        ],
      },
      {
        title: "Delete a saved report",
        steps: [
          "Choose the saved report from Saved reports and use Delete saved report when your workspace permissions allow it.",
          "Read the confirmation before deleting. Linked decisions and datasets are kept. Deleting a saved snapshot does not remove independent weekly settings or change delivery.",
          "To pause delivery and clear the setup while keeping snapshots, open Report options in Weekly Reports and choose Remove weekly report setup.",
        ],
      },
    ],
    notes: [
      "AI availability depends on the platform provider configuration, model availability, and Decisionate AI credit balance.",
      "When AI is unavailable, the application can show deterministic or rules-based analysis where that feature supports a fallback. Read the analysis source and confidence indicators.",
    ],
  },
  {
    id: "reference-relationships-alerts",
    title: "8. Relationships and weekly email",
    summary:
      "Use Relationships to check how two metrics move together. Use Weekly Reports to choose what to monitor and who receives the report.",
    howTos: [
      {
        title: "Create a cross-source relationship",
        steps: [
          "Open Analysis -> Relationships.",
          "Choose the left and right datasets, date columns, and metrics. Each side has an independent Dimension column filter with Unique values and Search values; choose at least one value for any selected dimension.",
          "The defaults match Business Analysis: Spearman, daily Group by, Sum aggregation, 30 Minimum historical observations and Maximum lag 12. Verify actual overlapping dates after applying filters to each source.",
          "Click Use as outcome on the dataset with the result you want to study. The other dataset is the input. Click Preview relationship. Changing the outcome on an existing preview recalculates it and keeps the previous result visible until the update succeeds. On Relationships, Maximum lag tests zero through that limit. The maximum is 12 grouped periods for every grouping.",
          "The old fixed-lag editor is removed. Existing saved fixed-lag monitors keep their original timing and show it as Saved fixed lag until you explicitly choose a new direction. Saved observation thresholds and grouping are not replaced by the new defaults.",
          "The selected observation minimum is enforced after filtering, grouping and lagging. Too few matched observations produce insufficient data, not a usable correlation. Custom observation and lag settings are saved with the monitor and reused during scheduled evaluation.",
          "Review the strength, direction, matched periods, best observed delay, stability or credibility, and the plain-language explanation.",
          "Save the relationship only when the source columns, period, and interpretation are meaningful for the workspace.",
        ],
      },
      {
        title: "Set up weekly email",
        steps: [
          "In Weekly Reports, select the analyses you need, choose their saved reports, preview and save. The workspace owner receives the scheduled report when delivery is on and there is enough data.",
          "Open Scheduled email to add recipients, change the schedule, send a test or check delivery history.",
        ],
      },
    ],
    notes: [
      "A relationship reports association, not proven causation.",
      "Relationships saves a two-metric monitor. For multiple metrics across datasets, use Performance Insights in Business Analysis. Leave Input / expense metrics empty to review the same selected metrics without correlation.",
    ],
  },
  {
    id: "reference-decisions",
    title: "9. Decisions, outcomes, and learning",
    summary:
      "The decision record is the central accountability object. It connects evidence to an action, an owner, an expected outcome, an actual result, and a reusable lesson.",
    howTos: [
      {
        title: "Create a decision from scratch",
        steps: [
          "Open Decisions and choose Create decision. Select a saved report as evidence, or choose a dataset for a manual decision.",
          "For report evidence, review only the selected report metrics and choose an available outcome metric. For a manual decision, choose the dataset and optional metric offered by that workflow.",
          "Replace the unique generated decision name with a concise title that states the choice, not just the observation. The name is a label, not a reason to overwrite another decision.",
          "Complete Action with the concrete action, scope, owner responsibility, and timing. For example, state what will change and for how long.",
          "Complete Expected outcome with a measurable success condition, target, review date, or hypothesis.",
          "Set the review date and owner fields offered by the form. Your confidence in the decision is an optional personal rating, not calculated statistical confidence. Outcome review separately labels AI interpretation confidence, or Rules-based review when no AI rating is available.",
        ],
      },
      {
        title: "Continue a report-linked decision",
        steps: [
          "Open a report and look under Decisions and outcomes for Create decision, Continue decision or linked active decisions. An unavailable action explains missing report coverage.",
          "Create decision opens the form with the report's evidence; Continue decision reopens an unfinished decision. Review its selected metrics, record a concrete action and expected outcome, add reasoning and a review date where required, then explicitly save the decision.",
          "An earlier draft is not a completed decision. Continue the existing record when it represents the same action; updating a decision edits that record instead of requiring another decision with the same name.",
          "Use Manage decisions for the central Decisions page. Archived decisions remain in the report's separate archived-history section rather than being presented as active actions.",
        ],
      },
      {
        title: "Use a decision template",
        steps: [
          "Open decision creation and choose a template instead of Start from scratch.",
          "Select the dataset and metric before editing the generated content when possible.",
          "Confirm that the title, action, description, and expected outcome refer to the selected metric.",
          "Replace generic text with the actual action, amount, segment, time period, accountable owner, and measurable outcome.",
          "Save the decision only after reviewing every generated field. A template is a starting structure, not a final business decision.",
        ],
      },
      {
        title: "Record the result and lesson",
        steps: [
          "Open the decision when the review date arrives or when the outcome is known.",
          "Record the actual outcome using concrete values, observations, and the period measured.",
          "Set the outcome status to Successful, Partially Successful, or Unsuccessful when the evidence supports a classification.",
          "Write the lesson learned: what should be repeated, changed, tested next, or avoided.",
          "Save the outcome and learning fields. Review the activity history to confirm who changed the record and when.",
        ],
      },
      {
        title: "Work through Action Needed",
        steps: [
          "Open Decisions -> Action Needed to focus on decisions that require follow-up, an outcome update, or an owner action.",
          "Open each item and confirm the owner, expected outcome, review date, and current status before taking action.",
          "Update the decision record when the action is complete or when new evidence changes the expected result.",
          "Record the actual outcome and lesson learned so the item leaves the follow-up loop with an auditable result.",
        ],
      },
      {
        title: "Archive, delete, and export decisions",
        steps: [
          "Archive a decision when it should leave the active portfolio but remain available for history and learning.",
          "Only the decision owner or a workspace owner can archive or delete a decision under the workspace permissions.",
          "Use permanent deletion only when the record should no longer be retained. Deletion is deliberate and should be treated as irreversible.",
          "Workspace owners can export filtered decisions as CSV for analysis or JSON for complete structured records, including supported outcome and activity details.",
          "Export only the current filtered scope and store the file according to the workspace's governance requirements.",
        ],
      },
    ],
    notes: [
      "A metric selection identifies the evidence target; it does not automatically define the action. The Action field must state what the business will do.",
      "Historical outcomes and lessons are used as context for future decision-support recommendations within the authorized workspace scope.",
      "Recent Decision Activity identifies the actor and change type so the decision trail can be reviewed.",
    ],
  },
  {
    id: "reference-sharing-exports",
    title: "10. Sharing, PDFs, and exports",
    summary:
      "Dashboard sharing is designed for review by people who receive a share link. Decision exports are a separate owner-only governance feature.",
    howTos: [
      {
        title: "Share a dashboard",
        steps: [
          "Open Dashboards and select the dashboard you want to share.",
          "Confirm the dataset, metrics, mappings, period, aggregation, chart names, and visual state before sharing.",
          "Choose Share link, enter up to ten email addresses separated by commas or new lines, then Send email. Each recipient gets a different link. Opening or canceling the dialog sends nothing.",
          "Open the link in a private browser session to verify the branding, date range and selected metrics or groups. The recipient cannot adjust the saved settings. A Select Metrics share shows the KPI gauge only if a target metric was selected.",
          "Choose Manage shared links, or find Shared links inside the email dialog. Find the recipient and creation date, select the trash icon, then confirm Stop this link. Other links stay active and your data stays intact. Dashboards also has a Shared links list for the workspace. A Legacy shared link may have been reused in older emails; stopping it affects those copies, not new links.",
        ],
      },
      {
        title: "Email a single-dataset or multi-dataset report",
        steps: [
          "In Business Analysis, preview the report and choose Share link. Enter recipients and Send email. An unsaved preview is saved as a report when you send; the dialog states this before sending.",
          "Recipients see read-only saved results, charts, anomaly checks and included relationships. Internal decision records and workspace controls are not included. The link does not refresh or rerun the analysis.",
          "Anyone holding or receiving a forwarded link can view the results without signing in. Each recipient gets a separate link. Use Manage shared links or the email dialog's Shared links list to stop one link without deleting the report or stopping other links. New sends create new links. Copies already viewed or downloaded cannot be recalled. Deleting the report or its source also removes access.",
          "If delivery is partial or unconfirmed, check recipients' inboxes before sending again. The app does not automatically repeat uncertain deliveries.",
        ],
      },
      {
        title: "Save a dashboard PDF",
        steps: [
          "Open the desired dashboard and select Save PDF.",
          "Check the print preview for the branded title, chart labels, legends, chart proportions, and page breaks.",
          "Confirm that navigation and interactive-only controls are excluded from the saved page.",
          "Save the PDF as a review artifact and remember that it is a snapshot, not a live dashboard.",
        ],
      },
      {
        title: "Export decision records",
        steps: [
          "Open Decisions and apply the filters needed for the export.",
          "Choose CSV for tabular analysis or JSON for the complete structured record.",
          "Confirm that the current filters represent the records you intend to export.",
          "Keep the export activity within the workspace governance process. Connector source data is not treated as a Decisionate connector-file download.",
        ],
      },
    ],
    notes: [
      "A share link can expose the dashboard content permitted by that link. Stop sharing when the review is complete.",
      "Sharing dashboards does not grant the recipient workspace configuration, connector, member-management, or billing access.",
    ],
  },
  {
    id: "reference-settings-billing-admin",
    title: "11. Settings, billing, and platform administration",
    summary:
      "Settings control the workspace. Billing controls the workspace subscription. Platform administration is a separate operator function and is not a customer workspace feature.",
    howTos: [
      {
        title: "Configure workspace settings",
        steps: [
          "Open Manage -> Settings as a workspace owner.",
          "Professional: under Branding, choose Workspace branding for the workspace name, logo, colors and report display name, or Hosted portal settings for your decisionate.app address and branded welcome screen. Only the selected form is visible. Agency shows Hosted portal settings directly.",
          "To put a hosted portal online, choose an available address, save a draft, preview it, and activate or publish it. Switching editors does not publish changes. If a trial ends without an active paid plan, the address is released, but the workspace is not deleted by that release.",
          "Manage agency members, client workspace access, one client owner and one client user per client workspace, invitations, ownership assignments, and invitation revocation where those controls are available to your plan and role.",
          "Once a client accepts ownership, only that client owner can delete the workspace. An agency can remove it from its list without deleting the client's data.",
          "In client Settings, use Agency access to control whether the agency may enter the workspace, or Unlink agency to end the relationship. An agency can invite a detached client again using Create and invite owner or Link an existing workspace in Settings. An eligible detached workspace is reused only after its owner selects Join agency. The owner can instead open Billing to start an eligible trial or choose an independent plan.",
          "Manage weekly report recipients and timing in Weekly Reports -> Scheduled email.",
          "Save one section at a time and verify the resulting workspace name, branding, and access behavior in a fresh page load.",
        ],
      },
      {
        title: "Delete your workspace",
        steps: [
          "Open Settings in the workspace you own and find Delete workspace at the bottom. Other owners' workspaces and ordinary member access do not provide this control.",
          "Cancel any active paid subscription in Billing and wait for it to end. Agency owners first remove or unlink their client workspaces; accepted clients keep their workspaces and data. A paused client owner first unlinks from their agency.",
          "Choose Delete workspace, read the permanent-deletion warning, type the workspace name, then choose Permanently delete. Cancel or close the confirmation to keep the workspace.",
          "Deletion removes supported live workspace records, files, and shared links, not your other workspaces, original provider data, Clerk sign-in, or copies already downloaded. See Privacy for backups and records kept for legal or service purposes.",
          "If a running task blocks deletion, wait for it to finish and try again. You are signed out only after deletion succeeds.",
        ],
      },
      {
        title: "Review billing and subscription status",
        steps: [
          "Open Manage -> Billing as the workspace owner.",
          "Review the current plan, trial or subscription status, renewal or expiration information, included workspace allowance, and included Decisionate AI credits shown by the page.",
          "For an Agency plan, review included client workspaces and any additional client-workspace allowance shown by the billing implementation.",
          "Use the billing action provided by the page for checkout, plan change, or cancellation. Do not place payment-card details in datasets or support messages.",
          "After cancellation or expiration, review the displayed access and retention status and contact support for an authority-verified data request.",
        ],
      },
      {
        title: "Use the platform admin portal",
        steps: [
          "Use the platform-admin route only with an authorized platform-admin account.",
          "Review workspace, user, usage, AI-credit, alert-delivery, audit, email, and billing information available to your assigned admin permissions.",
          "Create or manage evaluation workspaces and invitations only when you are authorized to do so.",
          "Use the search and CSV download functions for audit and performance review where available.",
          "Treat platform-admin deletion as destructive: verify the workspace, users, and confirmation details before approving a deletion.",
        ],
      },
    ],
    notes: [
      "Workspace owners and platform administrators are different roles. A workspace owner does not automatically become a platform administrator.",
      "Decisionate AI credits are internal usage units. They are not a one-to-one statement of OpenAI tokens or OpenAI billing credits.",
    ],
  },
  {
    id: "reference-ai-data-security",
    title: "12. AI, storage, retention, and security",
    summary:
      "AI and analytics operate on authorized workspace evidence. Read the Security, Privacy, and Terms pages for the deployment-specific legal and security statements; this section explains the operational workflow.",
    howTos: [
      {
        title: "Understand the AI analysis path",
        steps: [
          "The user selects report metrics, source date columns, dimension filters, analysis settings, or a forecast or decision context.",
          "Changing dashboard charts or opening Filters does not request the removed dashboard AI Analysis panel. Open Business Analysis when you need interpretation of the selected evidence.",
          "Decisionate computes or retrieves the permitted data summary and supporting evidence for that workspace.",
          "Where the AI provider is configured and credits are available, the application sends the configured analysis context to the AI service and receives a structured summary, recommendations, risks, and confidence information.",
          "Where the provider is unavailable or unsupported, the feature may use a deterministic fallback when one is implemented for that page.",
          "The user reviews the result and decides whether to create a decision. AI does not execute business actions automatically.",
        ],
      },
      {
        title: "Manage historical decision learning",
        steps: [
          "Record outcomes and lessons in the decision detail page instead of leaving the result only in an email or external note.",
          "Keep the lesson specific: describe the action, evidence, result, confounding factors, and what should change next time.",
          "Future recommendation context uses authorized historical decision evidence for the relevant workspace, dataset, metric, or decision scope.",
          "Review the AI source and learning-context indicators before treating a recommendation as informed by historical evidence.",
        ],
      },
      {
        title: "Understand data storage and retention",
        steps: [
          "Uploaded and connector data are handled through the configured storage and analytics providers of the deployment.",
          "Connector ingestion imports recent data first, backfills older history in checkpointed chunks, and can use partitioned and summarized storage paths so analysis does not require an unbounded single file.",
          "Historical summaries preserve analytical aggregates and relevant low-cardinality grouping dimensions; row-level detail removed by summarization cannot be recovered from the summary.",
          "Uploaded files, saved reports, decisions and other workspace history expire on a rolling three-year basis, based on when they were uploaded, saved or recorded. The workspace stays open. Export anything you need before expiry; related reports and links may disappear sooner if their source expires. See Privacy and Terms for exceptions and backups.",
          "Request deletion or export through an authorized support request when self-service behavior does not cover the required scope.",
        ],
      },
    ],
    notes: [
      "Never send passwords, API keys, full payment-card details, or secrets in a support form.",
      "Review the public Security page for the current claims about hosting, encryption, workspace isolation, backups, subprocessors, and deletion.",
      "A workspace boundary is expected to protect datasets, decisions, alerts, relationships, and AI context from crossing into another workspace.",
    ],
  },
  {
    id: "reference-troubleshooting",
    title: "13. Troubleshooting and support diagnostics",
    summary:
      "Most failures can be narrowed down by identifying whether the issue is authentication, workspace access, dataset loading, provider configuration, analysis availability, or email delivery.",
    howTos: [
      {
        title: "The page says no datasets are available",
        steps: [
          "Confirm the workspace name in the application shell. You may be viewing an isolated workspace that has no datasets yet.",
          "Open Data -> Datasets and check whether the dataset appears there.",
          "If the dataset is missing, confirm that the upload or connector pull completed successfully and that you have access to the active workspace.",
          "If the dataset appears in the selector but the page still shows an empty state, refresh once and report the page URL, workspace, and dataset name through Help & Support.",
        ],
      },
      {
        title: "The API or analysis service is unavailable",
        steps: [
          "Capture the exact error message and the page where it occurred.",
          "Check whether other pages load. If all pages fail, the backend or authentication session may be unavailable.",
          "If only one connector or analysis fails, check that provider credentials, environment configuration, and required identifiers are valid.",
          "Retry once after confirming the session is still signed in. Do not repeatedly submit a connector pull if the provider may be rate limiting it.",
          "Send support the route, connector name, exact error, and safe reproduction details. The request includes the timestamp, active workspace, and session context automatically. Never include secrets.",
        ],
      },
      {
        title: "Dashboard filters or expected analysis are missing",
        steps: [
          "On a dataset dashboard, open Filters beside the toolbar controls to reveal Date column and Dimension column. The panel starts closed; this does not mean filtering has been removed.",
          "If a dimension is selected, choose at least one Unique value. Clear dimension filter restores all rows; closing the Filters panel does not clear it.",
          "If filtering is loading or failed, use the visible status or Retry filtered dashboard control. Do not interpret previous or unfiltered figures as a successful filtered result.",
          "Dashboard Analysis panels and a separate Insights workspace are no longer part of this workflow. Open Business Analysis for single- or multi-dataset analysis, or select Forecasts within Business Analysis for projections.",
          "For a period change, new or reset dashboards use 1 year, while other supported saved periods remain. Saved 5-year or All selections reopen as 1 year.",
        ],
      },
      {
        title: "A shared dashboard is stale or different",
        steps: [
          "Confirm the share link is still active and that the dashboard owner has not stopped sharing it.",
          "Compare dataset, metric, date range, period, aggregation, mappings, joins, and chart names between the owner dashboard and the shared page.",
          "Refresh the owner dashboard and save the intended state before generating a new share link or PDF.",
          "If only the shared page is wrong, give support the dashboard name and a description of the mismatch. Do not send the token or a working share URL; it grants access without sign-in.",
        ],
      },
    ],
    notes: [
      "A browser refresh can resolve a stale client state, but it cannot repair a missing backend permission or provider credential.",
      "Support requests are most useful when they include the exact error and reproducible steps. The page URL, timestamp, active workspace, authenticated account, request type, and browser context are attached automatically.",
    ],
  },
]

export default function HelpSupportPage() {
  const { user } = useUser()
  const { activeWorkspaceId } = useActiveWorkspace(user?.id)
  const [completedItems, setCompletedItems] =
    useState<Record<string, boolean>>({})
  const [guidesOpen, setGuidesOpen] = useState(false)
  const [supportFormOpen, setSupportFormOpen] =
    useState(false)
  const [supportRequestType, setSupportRequestType] =
    useState<SupportRequestType>("support")
  const [supportRequesterEmail, setSupportRequesterEmail] =
    useState("")
  const [supportSubject, setSupportSubject] =
    useState(supportRequestSubjects.support)
  const [supportMessage, setSupportMessage] =
    useState("")
  const [supportSubmitting, setSupportSubmitting] =
    useState(false)
  const [supportFormError, setSupportFormError] =
    useState("")
  const [supportFormSuccess, setSupportFormSuccess] =
    useState("")
  const supportFormRef = useRef<HTMLFormElement | null>(null)

  useEffect(() => {
    if (supportFormOpen) {
      supportFormRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
      supportFormRef.current?.querySelector("textarea")?.focus({ preventScroll: true })
    }
  }, [supportFormOpen])

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(
          checklistStorageKey
        )

        if (saved) {
          const parsed = JSON.parse(saved)

          if (parsed && typeof parsed === "object") {
            setCompletedItems(
              parsed as Record<string, boolean>
            )
          }
        }
      } catch {
        // The checklist is a convenience and should never block support access.
      }
    }, 0)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [])

  const completedCount = useMemo(
    () =>
      gettingStartedItems.filter(
        item => completedItems[item.id]
      ).length,
    [completedItems]
  )

  function toggleChecklistItem(id: string) {
    setCompletedItems(current => {
      const next = {
        ...current,
        [id]: !current[id],
      }

      try {
        window.localStorage.setItem(
          checklistStorageKey,
          JSON.stringify(next)
        )
      } catch {
        // Keep the checklist usable when browser storage is unavailable.
      }

      return next
    })
  }

  function openSupportForm(
    requestType: SupportRequestType
  ) {
    const accountEmail =
      user?.primaryEmailAddress?.emailAddress ?? ""

    if (accountEmail && !supportRequesterEmail) {
      setSupportRequesterEmail(accountEmail)
    }

    setSupportRequestType(requestType)
    setSupportSubject(
      supportRequestSubjects[requestType]
    )
    setSupportFormError("")
    setSupportFormSuccess("")
    setSupportFormOpen(true)
  }

  async function handleSupportSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()

    if (!user?.id) {
      setSupportFormError(
        "Your workspace session is still loading. Please try again shortly."
      )
      return
    }

    try {
      setSupportSubmitting(true)
      setSupportFormError("")
      setSupportFormSuccess("")

      const response = await submitSupportRequest(
        {
          request_type: supportRequestType,
          requester_email: supportRequesterEmail,
          subject: supportSubject,
          message: supportMessage,
          page_url: window.location.href,
        },
        user.id,
        activeWorkspaceId,
        supportRequesterEmail
      )

      setSupportFormSuccess(response.message)
      setSupportMessage("")
    } catch (error) {
      setSupportFormError(
        error instanceof Error
          ? error.message
          : "Unable to send your support message."
      )
    } finally {
      setSupportSubmitting(false)
    }
  }

  return (
    <div className="space-y-7">
      <DashboardPageHeader
        eyebrow="Support"
        title="Help & Support"
        description="Product guides, step-by-step workflows, and support for your workspace."
      />

      <PracticeLibrary />

      <ProductGuidance
        key={`${user?.id ?? ""}:${activeWorkspaceId}`}
        userId={user?.id ?? ""}
        workspaceId={activeWorkspaceId}
        onContactSupport={message => {
          openSupportForm("support")
          if (message) setSupportMessage(message)
        }}
      />

      <section aria-labelledby="workflow-guides-title" className="border-b border-gray-200 pb-5">
        <h2 id="workflow-guides-title" className="text-lg font-semibold">Workflow guides</h2>
        <button type="button" aria-expanded={guidesOpen} aria-controls="workflow-guides" onClick={() => setGuidesOpen(open => !open)}
          className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium">
          <BookOpen size={16} aria-hidden="true" />{guidesOpen ? "Hide guides" : "Browse all tool guides"}
        </button>
        <div id="workflow-guides" hidden={!guidesOpen}>{guidesOpen && <WorkflowGuides />}</div>
      </section>

      <section
        id="quick-start"
        className="rounded-2xl border border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[var(--decisionate-brand-primary-text)]">
              <Rocket size={20} aria-hidden="true" />
              <h2 className="text-lg font-semibold">Getting Started</h2>
            </div>
            <p className="mt-1 text-sm text-gray-600">
              Follow the decision loop from data to learning. Your progress is saved in this browser.
            </p>
          </div>

          <span className="w-fit rounded-full bg-white px-3 py-1 text-xs font-semibold text-gray-700">
            {completedCount} of {gettingStartedItems.length} complete
          </span>
        </div>

        <div className="mt-5 grid gap-3 lg:grid-cols-5">
          {gettingStartedItems.map(item => {
            const complete = Boolean(completedItems[item.id])

            return (
              <div
                key={item.id}
                className={`flex min-h-44 flex-col rounded-xl border bg-white p-4 ${
                  complete
                    ? "border-green-200"
                    : "border-gray-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleChecklistItem(item.id)}
                  title={`${complete ? "Mark" : "Mark as"} ${item.title.toLowerCase()} ${complete ? "incomplete" : "complete"}`}
                  aria-label={`${complete ? "Mark" : "Mark as"} ${item.title.toLowerCase()} ${complete ? "incomplete" : "complete"}`}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                    complete
                      ? "border-green-500 bg-green-500 text-white"
                      : "border-gray-300 bg-white text-transparent hover:border-[var(--decisionate-brand-primary)]"
                  }`}
                >
                  <Check size={16} aria-hidden="true" />
                </button>

                <p className="mt-3 text-sm font-semibold text-gray-900">
                  {item.title}
                </p>
                <p className="mt-1 flex-1 text-xs leading-5 text-gray-500">
                  {item.description}
                </p>

                  <Link
                    href={item.id === "decision" ? "/decisions" : item.href}
                    title={item.description}
                    className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[var(--decisionate-brand-primary-text)] hover:underline"
                  >
                    {item.id === "decision" ? "View decisions" : item.action}
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
              </div>
            )
          })}
        </div>
      </section>

      <section
        id="support-actions"
        className="space-y-4"
      >
        <div className="grid gap-4 md:grid-cols-3">
          <button
            type="button"
            onClick={() => openSupportForm("support")}
            title="Open the support message form"
            className="group rounded-2xl border border-gray-200 bg-white p-5 text-left shadow-sm transition hover:border-[var(--decisionate-brand-primary-ring)] hover:shadow-md"
          >
            <LifeBuoy
              size={21}
              className="text-[var(--decisionate-brand-primary-text)]"
              aria-hidden="true"
            />
            <span className="mt-4 block text-base font-semibold text-gray-900">
              Contact Support
            </span>
            <span className="mt-1 block text-sm leading-6 text-gray-500">
              Send the issue details; workspace, account, page, and session context are attached automatically.
            </span>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-[var(--decisionate-brand-primary-text)]">
              Open support form
              <ArrowRight size={14} aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => openSupportForm("bug")}
            title="Open the bug report form"
            className="group rounded-2xl border border-gray-200 bg-white p-5 text-left shadow-sm transition hover:border-red-200 hover:shadow-md"
          >
            <Bug size={21} className="text-red-600" aria-hidden="true" />
            <span className="mt-4 block text-base font-semibold text-gray-900">
              Report a Bug
            </span>
            <span className="mt-1 block text-sm leading-6 text-gray-500">
              Include the error message, URL, browser, and steps that led to the problem.
            </span>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-red-700">
              Open bug form
              <ArrowRight size={14} aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => openSupportForm("feature")}
            title="Open the feature request form"
            className="group rounded-2xl border border-gray-200 bg-white p-5 text-left shadow-sm transition hover:border-amber-200 hover:shadow-md"
          >
            <MessageSquarePlus size={21} className="text-amber-600" aria-hidden="true" />
            <span className="mt-4 block text-base font-semibold text-gray-900">
              Request a Feature
            </span>
            <span className="mt-1 block text-sm leading-6 text-gray-500">
              Describe the decision workflow, users, and outcome the feature should improve.
            </span>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-amber-700">
              Open feature form
              <ArrowRight size={14} aria-hidden="true" />
            </span>
          </button>
        </div>

        {supportFormOpen && (
          <form
            ref={supportFormRef}
            onSubmit={handleSupportSubmit}
            className="scroll-mt-24 rounded-2xl border border-[var(--decisionate-brand-primary-ring)] bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--decisionate-brand-primary-text)]">
                  Support message
                </p>
                <h2 className="mt-1 text-lg font-semibold text-gray-900">
                  Send a message to Decisionate support
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  Your signed-in account, workspace, current page, and request context are included automatically. Use a different reply email only when needed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSupportFormOpen(false)}
                title="Close support form"
                aria-label="Close support form"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-900"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium text-gray-700">
                <span>Request type</span>
                <select
                  value={supportRequestType}
                  onChange={event => {
                    const value = event.target.value as SupportRequestType
                    setSupportRequestType(value)
                    setSupportSubject(supportRequestSubjects[value])
                  }}
                  className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                >
                  <option value="support">Support</option>
                  <option value="bug">Bug report</option>
                  <option value="feature">Feature request</option>
                </select>
              </label>

              <label className="space-y-1 text-sm font-medium text-gray-700">
                <span>Reply email</span>
                <input
                  type="email"
                  required
                  value={supportRequesterEmail}
                  onChange={event => setSupportRequesterEmail(event.target.value)}
                  placeholder="you@example.com"
                  className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                />
              </label>

              <label className="space-y-1 text-sm font-medium text-gray-700 sm:col-span-2">
                <span>Subject</span>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={supportSubject}
                  onChange={event => setSupportSubject(event.target.value)}
                  className="h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                />
              </label>

              <label className="space-y-1 text-sm font-medium text-gray-700 sm:col-span-2">
                <span>Message</span>
                <textarea
                  required
                  maxLength={10000}
                  rows={6}
                  value={supportMessage}
                  onChange={event => setSupportMessage(event.target.value)}
                  placeholder="Tell us what happened, what you expected, and what would help."
                  className="w-full resize-y rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                />
              </label>
            </div>

            {supportFormError && (
              <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {supportFormError}
              </p>
            )}
            {supportFormSuccess && (
              <p role="status" className="mt-4 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
                {supportFormSuccess}
              </p>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="submit"
                disabled={supportSubmitting}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--decisionate-brand-primary)] px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send size={16} aria-hidden="true" />
                {supportSubmitting ? "Sending..." : "Send message"}
              </button>
            </div>
          </form>
        )}
      </section>

      <section
        id="decision-loop"
        className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span
            title="Decision intelligence workflow"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--decisionate-brand-primary-soft)] text-[var(--decisionate-brand-primary-text)]"
          >
            <Target size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              The Decisionate workflow
            </h2>
            <p className="mt-1 text-sm leading-6 text-gray-500">
              Keep the focus on decisions: use data as evidence, recommendations as prompts, and outcomes as learning.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-4">
          {[
            ["1", "Observe", "Load data and select the metrics and period that frame the question."],
            ["2", "Interpret", "Compare selected metrics across datasets in Business Analysis; use forecasts, relationships, and alerts for context."],
            ["3", "Decide", "Record the chosen action, expected outcome, owner, and review date."],
            ["4", "Learn", "Capture what happened and what to repeat or avoid next time."],
          ].map(([number, title, description]) => (
            <div key={number} className="border-l-2 border-gray-200 pl-4">
              <span className="text-xs font-bold text-[var(--decisionate-brand-primary-text)]">
                {number}
              </span>
              <h3 className="mt-1 text-sm font-semibold text-gray-900">
                {title}
              </h3>
              <p className="mt-1 text-xs leading-5 text-gray-500">
                {description}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section
        id="faq"
        className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex items-center gap-2">
          <CircleHelp
            size={20}
            className="text-[var(--decisionate-brand-primary-text)]"
            aria-hidden="true"
          />
          <h2 className="text-lg font-semibold text-gray-900">
            Frequently Asked Questions
          </h2>
        </div>

        <div className="mt-4 divide-y divide-gray-100">
          {faqItems.map(item => (
            <details key={item.question} className="group py-4">
              <summary className="cursor-pointer list-none pr-6 text-sm font-semibold text-gray-900 marker:hidden">
                <span className="flex items-center justify-between gap-4">
                  {item.question}
                  <ArrowRight
                    size={16}
                    className="shrink-0 text-gray-400 transition group-open:rotate-90"
                    aria-hidden="true"
                  />
                </span>
              </summary>
              <p className="mt-3 max-w-3xl text-sm leading-6 text-gray-600">
                {item.answer}
              </p>
            </details>
          ))}
        </div>
      </section>

      <section
        id="reference-guide"
        className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span
            title="Decisionate reference guide"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--decisionate-brand-primary-soft)] text-[var(--decisionate-brand-primary-text)]"
          >
            <BookOpen size={20} aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--decisionate-brand-primary-text)]">
              Platform reference
            </p>
            <h2 className="mt-1 text-xl font-semibold text-gray-900">
              Decisionate user manual
            </h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-gray-500">
              Use this guide as the operating reference for the platform. Each chapter explains the purpose of a feature, the normal workflow, and the checks that prevent misleading analysis.
            </p>
          </div>
        </div>

        <nav
          aria-label="User manual contents"
          className="mt-5 rounded-xl border border-gray-100 bg-gray-50 p-4"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">
            Contents
          </p>
          <div className="mt-3 grid gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {referenceChapters.map(chapter => (
              <a
                key={chapter.id}
                href={`#${chapter.id}`}
                className="text-sm font-medium text-[var(--decisionate-brand-primary-text)] hover:underline"
              >
                {chapter.title}
              </a>
            ))}
          </div>
        </nav>

        <div className="mt-5 space-y-3">
          {referenceChapters.map(chapter => (
            <details
              key={chapter.id}
              id={chapter.id}
              className="group scroll-mt-6 rounded-xl border border-gray-200 bg-white"
            >
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 px-4 py-4 marker:hidden sm:px-5">
                <span>
                  <span className="block text-base font-semibold text-gray-900">
                    {chapter.title}
                  </span>
                  <span className="mt-1 block text-sm leading-6 text-gray-500">
                    {chapter.summary}
                  </span>
                </span>
                <ArrowRight
                  size={17}
                  className="mt-1 shrink-0 text-gray-400 transition group-open:rotate-90"
                  aria-hidden="true"
                />
              </summary>

              <div className="border-t border-gray-100 px-4 py-4 sm:px-5">
                <div className="space-y-5">
                  {chapter.howTos.map(howTo => (
                    <div key={howTo.title}>
                      <h3 className="text-sm font-semibold text-gray-900">
                        {howTo.title}
                      </h3>
                      <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6 text-gray-600">
                        {howTo.steps.map(step => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>

                <div className="mt-5 rounded-lg border border-amber-100 bg-amber-50 px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                    Important notes
                  </p>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-amber-900">
                    {chapter.notes.map(note => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>

                <a
                  href="#reference-guide"
                  className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[var(--decisionate-brand-primary-text)] hover:underline"
                >
                  Back to contents
                  <ArrowRight size={13} aria-hidden="true" />
                </a>
              </div>
            </details>
          ))}
        </div>
      </section>

      <section
        id="guides"
        className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
      >
        <Link
          href="#reference-account-workspaces"
          title="Open workspace setup guidance"
          className="flex items-start gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-[var(--decisionate-brand-primary-ring)] hover:shadow-md"
        >
          <BookOpen
            size={21}
            className="mt-0.5 text-[var(--decisionate-brand-primary-text)]"
            aria-hidden="true"
          />
          <span>
            <span className="block text-sm font-semibold text-gray-900">
              Workspace setup guidance
            </span>
            <span className="mt-1 block text-sm leading-6 text-gray-500">
              Review workspace roles, access, and switching without leaving the current workspace.
            </span>
          </span>
        </Link>

        <a
          href="#quick-start"
          title="Open the Decisionate quick-start checklist"
          className="flex items-start gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-[var(--decisionate-brand-primary-ring)] hover:shadow-md"
        >
          <Lightbulb
            size={21}
            className="mt-0.5 text-amber-600"
            aria-hidden="true"
          />
          <span>
            <span className="block text-sm font-semibold text-gray-900">
              Quick-start guide
            </span>
            <span className="mt-1 block text-sm leading-6 text-gray-500">
              Jump back to the five-step checklist for the shortest path from data to learning.
            </span>
          </span>
        </a>

        <div className="flex items-start gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <LifeBuoy
            size={21}
            className="mt-0.5 text-[var(--decisionate-brand-primary-text)]"
            aria-hidden="true"
          />
          <span>
            <span className="block text-sm font-semibold text-gray-900">
              Security and legal reference
            </span>
            <span className="mt-1 block text-sm leading-6 text-gray-500">
              Review the current statements for security practices, privacy, and service terms.
            </span>
            <span className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold text-[var(--decisionate-brand-primary-text)]">
              <Link href="/security" className="hover:underline">
                Security
              </Link>
              <Link href="/privacy" className="hover:underline">
                Privacy
              </Link>
              <Link href="/terms" className="hover:underline">
                Terms
              </Link>
            </span>
          </span>
        </div>
      </section>

      <p className="flex items-center gap-2 text-xs text-gray-400">
        <LifeBuoy size={14} aria-hidden="true" />
        Workspace, account, page, request type, and session context are included automatically. Add a decision or dataset name only when relevant to your request.
      </p>
    </div>
  )
}
