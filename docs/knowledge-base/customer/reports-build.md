# Build single and multi dataset reports

Business Analysis is the on-demand analysis workspace. Performance Insights (formerly Compare metrics) uses the same builder for one or more original datasets. Weekly Reports
has its own page and settings, automatic dates, whole-week and daily checks,
and earlier relationship history grouped weekly.
Use the sidebar to move between these separate workflows; neither page has tabs
for the other workflow. Business Analysis has Build analysis and Analysis preview;
Weekly Reports has Report setup and Report preview. Business Impact has its own
sidebar entry with Assessment setup, Assessment preview and Saved assessments.
Business Analysis uses approved
dataset metrics, date policies, anomaly detection and report snapshots.

## Which report should I choose?

Performance Insights is the renamed Compare metrics tool, with the same saved
reports and links.

Open Business Analysis in the sidebar. In the Performance Insights tab (or Analysis
tool dropdown on a smaller screen), choose Add dataset, search by name, and click
the original dataset. Select metrics and review its date column. Use the optional
dimension filter to narrow the rows. For a one-source report, stop adding sources.
To compare more sources, repeat Add dataset and select their metrics.

Set the report dates and grouping, then preview before saving. With metrics
from only one dataset, correlation is hidden and no relationship tests run.
After selecting metrics and dates, continue down to Outcome and input metrics.
For totals and trends, leave the outcome blank. To test relationships, choose
an outcome and at least one input from another dataset.
Relationship analysis then appears directly below your selections.
Remove dataset clears that source's choices without deleting the dataset. Anomaly detection has Detect unusual changes
checked by default; clear it to skip the detection calculations.
The seasonal-business choice is under a separate Business context section and
remains selectable while detection is off.
The editable Report name and optional Business question are at the
top of Build analysis, above the dataset and metric selection. Leaving the
question blank uses a default suited to the report: metric movements or
relationships. A custom question is kept and shown in the preview.
Missing metrics, dates, dimension values or invalid relationship settings are
explained beside Preview; those inputs must be resolved before running analysis.
The report name still has a unique default for one-off analysis and can be edited.
A saved report keeps its correlation and detection choices. Older relationship and
combined-metric reports both open in Performance Insights. This does not join
source rows or infer which metric caused another to change.
Copying a report with correlation disabled to Weekly Reports preserves its metric-only
setting; automatic weekly dates and weekly history still apply.

Joined datasets are excluded from Performance Insights. Choose original datasets instead.
This rule applies to new single- and multi-dataset report
calculations and weekly setups, not to reading existing saved snapshots. If an
older setup contains joined sources, Remove joined datasets clears only those
sources and their dimension filters; the remaining selections are kept. Preview
again before saving a replacement. Dataset names are not used to decide whether
a source is joined.

To start over in Performance Insights, click New report beside the report actions.
This opens Build analysis with a fresh name, no selected datasets or metrics, and
the default settings. Save a preview first if you want to keep it. Reports already
saved are still available under Saved reports.

## How do I set metric targets in Performance Insights?

1. Open Business Analysis > Performance Insights. In Build analysis, choose Add
   dataset, select the source, and check each metric you want to report on.
   You can use one or more datasets.
2. Under a checked metric in Datasets and metrics, enter a Report target
   (optional). Choose At least for a minimum such as 300 orders, or At most for
   a limit such as CA$500 in spend. Clear the number to remove the target.
3. Set Start and End under Analysis settings. The target is for the metric's
   result over those dates and any selected filters, not for each point in the
   chart. Use the metric's own units.
4. Choose Preview analysis and read Metric targets near the top of the report.
   It shows the target, actual result when assessable, and whether the target
   was met or missed. A missing reporting period or unconfirmed currency can
   leave the target unassessed; missing data is not counted as zero.

Save the report to keep its targets and results. Shared reports show the
saved assessment. To track a weekly goal, enter a **Weekly target (optional)**
under the selected metric in Performance Insights before saving. Choose At
least or At most. The report target covers the entire analysis; the weekly
target applies only to a completed week. Weekly Reports imports the weekly
target when you select this saved report, not the full-period amount.

To practise, open Datasets > Sample datasets > Physical shops and click Add to
workspace for north-shop-door-counts.csv. Add it to Performance Insights and select
date and store_visits. Set Start to 2026-11-23 and End to 2026-11-29, with
Group results by set to weekly. Enter a Report target of 1000 and choose At
least. Preview analysis shows 1,200 visits and Target met under Metric targets.

## Set up relationship analysis

1. Open Business Analysis > Performance Insights. Use
   Add dataset to add at least two original datasets, then choose dated metrics,
   the date range and grouping. Both sources need usable data in matching periods.
2. Below the datasets and settings, find Outcome and input metrics. Under Outcome / revenue metric, choose a result such
   as Shopify orders. Open the Input / expense metrics dropdown, search or browse,
   and select one or more measures from other datasets, such as Meta spend and
   Google Ads cost. Only include expenses you have a clear reason to expect will
   directly affect the outcome. For online orders, ad spend can be a reasonable
   input; office rent usually is not. Click a selected option again or use its X
   button to remove it. Other selected metrics still appear in the report but
   are not tested for correlation. Once
   both roles are assigned, Relationship analysis appears directly below your selections; there is no enable checkbox.
3. Set Maximum delay under Delay to check, then choose Preview analysis. Each
   input is tested separately against the outcome one or more calendar periods
   later. Compare the correlation, observed delay and matched observations.
   The report does not test same-period, reverse or input-to-input relationships.
   To change roles, return to Build analysis and preview again. Timing is not
   proof that an input caused the outcome.

To compare trends without testing relationships, leave Input / expense metrics empty.
You still get totals, charts and any enabled unusual-change checks.

## How do I forecast an outcome in Performance Insights?

Use **Business Analysis > Forecasts** for future estimates. Performance Insights
compares past results. Choosing an outcome does not generate a forecast.
To include estimates in Weekly Reports, save the forecast in **Business Analysis > Forecasts**,
then select **Forecasts** under **Analyses to include** and choose that saved
report. You do not need to select Performance Insights.

## How do I review what changed before sales changed?

1. Select the recorded outcome under **Outcome / revenue metric**.
2. To test potential inputs, choose one or more Input / expense metrics from
   other datasets and set Maximum delay under Relationship analysis. Preview
   again. With multiple inputs, open View input details and read Modeled input contributions when available. Percentages describe relative predictive value on
   later dates, not the share of sales caused by each input. When supported, Candidate test compares a small input
   change with the model's estimated outcome holding the other inputs steady.
   Treat this as a test idea, not as a budget instruction or profit estimate.
   A recorded revenue total and at least one recognized spending total can also
   produce a Modeled revenue breakdown. It shows the full modeled contribution
   of each selected expense and the remaining
   unallocated revenue. This is separate from relative predictive shares.

Input analysis uses up to three years of selected, filtered outcome history and
needs at least 28 consecutive daily or 16 consecutive weekly measurements.
The report does not fill missing measurements with zeros. With too little shared
history, inputs that move too closely together, or weak later predictions,
it withholds contribution percentages. Grouping by month or quarter still works
for comparisons but not for modeled input shares.

## How can I practice revenue attribution in Performance Insights and Weekly Reports?

To see why the timing matters, add **shop-sales-timing.csv** and
**shop-spending-timing.csv** with the same Monday date from **Datasets >
Sample datasets > Planning and weekly review**. In **Performance Insights**,
use date and Sum for net_sales in the first file and search_spend and
social_spend in the second. Select the last four complete weeks and group
by Weekly. Make net_sales the outcome, choose both expenses as inputs, set
Maximum delay to 4 weeks and select **Preview analysis**. Under **View input
details**, search leads sales by one week. Social uses average spending two
to four weeks earlier. Save this setup to repeat the calculation in Weekly Reports.

Try a second analysis using only net_sales and restock_spend. In this
example the shop replenishes stock after selling it. The timing check
withholds attribution rather than crediting restocking for earlier sales.

To compare the modeled amounts with sales that already have channel labels:

1. Open **Datasets > Sample datasets > Planning and weekly review**. Add
   the dated copies of attribution-sales.csv and attribution-spend.csv. Check that both names show the Monday
   that starts the report week, for example Monday-2026-11-23.
   The examples use UTC and fictional daily totals in CAD.
2. In **Business Analysis > Performance Insights**, select net_sales from
   the sales file. Add the spending file and select search_spend and
   social_spend. Use date and Sum for both sources. Choose four complete
   weeks ending on the Sunday following that Monday and group results by week.
3. Select net_sales as **Outcome / revenue metric** and both
   expenses as **Input / expense metrics**. Set **Maximum delay** to four
   weeks. Name the report Shop revenue and click **Preview analysis**.
   Check CAD 51,050 of recorded sales. Open **View input details** and
   read **Modeled revenue breakdown**, not the predictive percentages.
   Click **Save report**.
4. Open **Weekly Reports > Report setup**. Select only Performance Insights
   and choose Shop revenue under **Saved reports**. Check the workspace time zone and click
   **Preview report**. The weekly result uses the last completed week, not
   all four saved weeks. Expect CAD 12,759 in sales, about CAD 3,121 associated
   with search spending, CAD 3,686 with social spending and CAD 5,952 unallocated.
   These full modeled components reconcile to recorded sales. None is a
   sales estimate or a count of sales tagged to a channel.

For the same example in Return on spend, compare the modeled balance with
the recorded balance using the sales file's own channel columns. If a week
has passed, add fresh copies of both files and select them in the setup.

## Where did correlation settings go? Is Reports a decision review?

With metrics from two or more datasets, assign an outcome and at least one input
in Outcome and input metrics below the datasets. Relationship analysis then shows the correlation
method, minimum historical observations and maximum delay. Leave the input roles
unassigned to review metrics without
correlation. Choose **Business Impact** in the sidebar to assess an existing decision; there is no Analysis type
tab in Business Analysis. Saved reports keep their original analysis type, and
old decision, assessment and running-job links open the appropriate page. Neither workflow replaces
decision creation or decision review on the Decisions page.

## Analyze one dataset

Open Business Analysis > Performance Insights. In Datasets and metrics, choose Add
dataset, search for the source by name, and select it. Check the metrics you
want and review the preselected Date column. To filter rows, select a Dimension
column and one or more Unique values. Leave All rows to keep the dataset unfiltered.
Correlation controls are hidden for a single dataset.

To replace the source, use Remove dataset and add a different one. Removing
one source leaves the other selections intact. Saved reports reopen with the
sources, metrics and filters used for that report.

Set the report dates and grouping to match the data. Enter an optional Business
question to give the report context. Choose Preview analysis, review the totals,
trends and any unusual changes, then choose Save report to keep the result.

## How can I practise comparing shop visits and orders?

1. Open **Datasets** in the sidebar, then **Sample datasets > Physical shops**.
   Click **Add to workspace** beside `north-shop-door-counts.csv` and
   `lightspeed-x-north-orders.csv`. Wait for each file to be added. Use the
   exercise dates below, not today's date.
2. Open **Business Analysis > Performance Insights > Build analysis**. If you have
   another report open, save anything you want to keep before clicking **New report**.
   Click **Add dataset**, search for the door-counts file and select it.
   Under **Date column** select `date`; check `store_visits`.
3. Under **Report name** enter *North Shop visits*. In **Analysis settings**
   set **Start** to November 23, 2026, **End** to November 29, 2026 and
   **Group results by** to **weekly**. Click **Preview analysis**. The seven
   daily counts add up to **1,200 visits**, versus **1,000** in the previous
   week: 200 extra visits divided by 1,000 is a 20% increase.
4. Click **Build analysis**, then **Add dataset** again. Select the Lightspeed
   file, set **Date column** to `date` and check `orders`. Keep `store_visits`
   selected. Leave the correlation roles unassigned: this question needs totals,
   not a relationship test.
5. Click **Preview analysis**. For the same seven days, the sample shows
   **1,200 visits and 442 orders**. Click **Save report** to keep it. Door
   counts include repeat entries; these files don't link people to orders.
   The result is not a customer conversion rate.

## Where is Business impact and how do I use it?

Open Business Impact in the sidebar under Analysis, just below Weekly Reports.
On smaller screens, open the menu first. Business Impact is separate from
Business Analysis and Weekly Reports because it reviews a decision you have
already implemented. You can also open the decision and choose Assess business impact.

1. In Assessment setup, use Decision to review to search for and select an
   eligible decision. Its recorded action and outcome metric are filled in for you.
2. Fill in When did you implement the change? Use the date you actually made the
   change, not the date you recorded the decision. Select whether success means
   an increase or decrease in Desired improvement. Decisionate sets the analysis
   period from the saved evidence and available dates. It uses reliable timing
   from the earlier analysis without running a new correlation or guessing a delay.
3. Choose a Comparison dataset and Comparison metric from a similar store, region
   or business line that was unaffected. Check the Date column and any optional
   dimension filter. Explain why the comparison was unaffected and say whether
   anything else major changed at the same time.
4. Select Analyze business impact. Assessment preview starts with whether the
   change appears to have helped, the estimated difference and measured dates
   when available, and a next step. If the data does not support a reliable
   estimate, the reason stays visible. Open Show the evidence for the
   uncertainty range, early and later results, chart, and data checks.
   An estimate does not prove what caused the result.
5. Select Save assessment to decision to attach the preview to the original
   decision without changing its recorded outcome. Reopen it from Saved assessments.

Old Business impact links still work. This workflow does not change Weekly Reports.

To practise, open **Datasets > Sample datasets > Physical shops**. Use
north-shop-staff-hours.csv and north-shop-staffing-orders.csv in Performance
Insights through March 1, 2026. Follow the Physical shops guide to create the
staffing decision. Then open Business Impact, select that decision and enter
March 2, 2026 as the change date. Use orders from lightspeed-r-lake-orders.csv
as the comparison because Lake Shop kept its staffing unchanged.

## Did my business change help?

Open an existing decision and choose Assess business impact, or select Decision
to review on the Business Impact page. This is one searchable dropdown: type a decision
name to filter its choices, then select the decision. Typing alone does not change
the selected decision. The dropdown lists only active decisions with a recorded
action and saved multi-dataset analysis evidence: the original selection must
contain metrics from at least two different datasets. Single-dataset decisions,
manual decisions without that evidence, and unfinished evidence placeholders
are not offered. Search and pagination use the same eligibility rule. Existing
decisions and saved assessments are not deleted by this filter. Being listed
does not establish reliable timing or an impact estimate; those checks still apply.
Each dropdown choice shows its evidence readiness and a reason. Ready to set up
impact analysis means the original saved analysis has a reliable relationship
and verified timing for this decision's outcome. It does not guarantee an impact
estimate: the implementation date, unaffected comparison and before-and-after
records still need checking. Missing relationship or timing evidence explains
what is unavailable, including a deleted or inaccessible original analysis.
Missing outcome metric means the decision needs a result selected in Decision
Details. Choose the supporting relationship means several reliable relationships
are available and one must be selected. These decisions stay visible and selectable
so their details can be inspected. The selected decision's status stays visible
below the selector. Older API responses without a check say Readiness not checked,
not Ready.
The decision's action and outcome metric are
reused, not entered as a second decision. The Edit decision pencil beside the
selected decision opens its Decision Details. Use it to update the original action
or outcome metric; it appears only after a decision is selected. If no outcome
metric was recorded, choose it in Decision Details first. Confirm when the action
actually started; the planned start and decision creation dates are not assumed
to be the implementation date.
When did you implement the change? means the real action date, not the date you
expect results. Do not shift it to make the result look better.

## How does Business impact allow time for results?

Timing from earlier analysis uses the decision's original saved correlation,
checking the changed driver and the result to measure. It does not use the
unaffected comparison to invent a delay. A timing guide is available only when
the same delay stands out across two separate earlier-history checks. The source
history must end before implementation and use matching outcome date, aggregation,
dimension filter and timezone settings. Same-period-only analysis does not prove
zero delay. Old snapshots without these checks cannot supply a verified delay.
If several earlier relationships qualify, choose which one informed the decision.
There is no numeric lag input. Unknown or inconsistent timing produces an
explanation and no impact amount, not an assumed immediate effect.
When a specific earlier report is linked, Open the earlier analysis opens that
evidence. Missing timing still shows its warning, without a generic relationship
navigation link.

## What is a fair comparison for Business impact?

The setup is arranged around choosing the decision, choosing one fair comparison,
and checking the analysis. The recorded action
and Outcome metric appear together. Desired improvement names that metric and
lets you choose Increase or Decrease. A new decision review starts with its recorded outcome, not unrelated
metrics from a previous correlation analysis. A matching earlier saved assessment
can retain its deliberate study choices and extra results.

Choose Comparison dataset and Comparison metric directly from the available
approved dataset results; there is no separate metric-checkbox selection first.
Without a fair comparison, the impact estimate remains unavailable. The form has
no shortcut that clears the assessment and switches to relationship analysis;
use the sidebar to deliberately change workflows.
Missing choices are named beside Analyze business impact. If a selected result or
date is unavailable, review that dataset or choose another comparison.

Choose an unaffected comparison from another dataset. A similar store that did
not make the change may help; increased ad
spending is not unaffected if the change was to increase that spending.

Explain why the comparison was unaffected, confirm you checked for indirect
effects, and say whether another major change happened at the same time. Choose
whether more or less of the result is better. An optional minimum worthwhile
improvement expresses your business target in the result's own units. Costs are
not automatically deducted.
The optional target is under Improvement target and labeled Minimum worthwhile
improvement. It is a total for values that can be added, and an average per period
for other metrics. The verdict checks the estimated range against this target,
not just the point estimate. It does not calculate costs, profit or break-even.
The decision supplies the outcome;
the main setup has only one Comparison dataset and Comparison metric. Its Date
column sits alongside Dimension column and Unique value. Unique value is a
searchable dropdown: type to filter choices, then select one. Searching alone
does not replace the selected comparison value. These controls belong to that
comparison, not to a second editable outcome dataset. All rows keeps the
comparison unfiltered; choosing a dimension without a value blocks the assessment.
Choosing another value replaces the current value rather than adding a segment.
Saved multi-value comparison filters remain visible and require an explicit
single-value choice before another assessment. A saved outcome segment is retained
and displayed beside the decision, with a clear control; it is not silently removed.

## Where do the Business impact dates come from?

Business impact analysis sets its history period and grouping automatically.
The history starts from the decision's original report evidence, or the beginning
of shared data if that is later. The end extends to the latest available date
in both selected date columns, capped at yesterday in the reporting timezone.
The period also stays within the API's maximum ten-year history window.
Changing the comparison or date column recalculates this shared range. It cannot
create missing records; gaps within the period still prevent a reliable estimate.
If no source period was saved, a matching previous assessment's start or the
outcome dataset's available dates provide the starting point. The decision's
creation date is never used as its data period or action date.
Grouping follows the decision's source analysis. Legacy sources without grouping
use verified timing, a matching earlier assessment, or daily grouping, in that order.
Quarterly sources use weekly impact analysis because the impact model supports
daily, weekly and monthly periods. Historical lag always keeps its original units.
The action's implementation date is the only date input.
The outcome Date column is beside Outcome metric and starts with the decision's
saved selection. The comparison date column remains beside its dimension filter.
There is no editable Analysis settings section. The analysis period and grouping
are read-only; data availability and minimum-history warnings remain visible.
Open Business Impact in the sidebar or choose Assess business impact from Decision
Details. Weekly Reports has no assessment tab or setup form. Minimum history
requirements appear beside assessment readiness, outside the settings disclosures.
Datasets with no overlapping dates, no completed shared period, or no history
before or after implementation are blocked with an explicit message.
Opening a saved snapshot keeps its stored dates and results. Returning to Assessment
setup prepares an updated period for a new calculation; it does not rewrite
the old snapshot or save an assessment automatically.
Changing the selected comparison, date column or dimension filters requires the
comparison confirmation again. Existing weekly assessment configurations remain
read-only in Weekly Reports, with a link to Business Impact and an explicit option to
switch to metric monitoring after preview and save. Historical evidence is kept.
Existing extra selected results stay visible under Other selected results
and can be removed deliberately. Business impact analysis has no Report details
section: its title and question are derived from the selected decision. The title
includes the decision ID to distinguish decisions with the same name. Each new
calculation uses the current decision name; existing saved snapshots stay unchanged.
Existing weekly assessments keep automatic dates and weekly study
grouping; they do not expose manual weekly email dates.

## Does saving an assessment change my decision?

Analyze business impact runs the assessment and opens its preview. It does not
create a decision, save the assessment, or change the decision's recorded outcome.
Save assessment to decision attaches the calculated assessment to that same
decision and saves its report snapshot. It does not create a new decision or
mark an outcome successful. Return to decision to review the assessment and
record the actual outcome and lessons yourself. Later reviews retain earlier
assessments; changed actions or outcome metrics mark older results as historical.
Archived decisions can show their history but cannot receive new assessments.
Old standalone impact snapshots remain readable; new assessments require an
existing decision. When an estimate is available and you have a new action,
choose Create follow-up decision on the assessment. For an unsaved assessment,
choose Save assessment and plan a follow-up. Saving the assessment alone does
not create the follow-up.

## Why is Business impact waiting for enough results?

The history must include dates before and after the change. At least 52 complete weeks before and
8 after are needed with weekly grouping; daily needs 90 before and 28 after,
and monthly needs 24 before and 6 after. A partial week or month, or a period crossing the
change date, is not counted. Missing comparison periods are not filled with zero.
The required later observations must also be available after the timing reference
date. For example, a two-week historical lead places this reference date two weeks
after implementation. This is not a promised date for results. The real implementation date stays fixed;
those first two weeks are not discarded or treated as zero effect. Early results,
later results and the overall estimate are reported separately. A daily lag keeps
its original days even when impact is grouped weekly. Later weekly results start
at the first complete week after the suggested date.

Waiting for enough results means there are too few complete later observations to
assess the change yet. Future dates and today's incomplete day do not count. Keep
both datasets up to date; a new impact analysis includes their latest shared dates,
while saved snapshots retain their original dates and results. Weekly reviews use their automatic
rolling history. Historical timing is advice, not a promise about when results
will arrive or proof of cause and effect.

## Usual ups and downs in impact assessments

There is no seasonal-business checkbox in Business impact analysis. The comparison
provides the expected baseline, with reliability checked on records before the action;
the two results are not forced to have equal levels or identical seasonal behavior.
Earlier records must show that the comparison helps explain the outcome beyond
ordinary trends and calendar effects. Otherwise no impact amount is presented.

An extra yearly adjustment is considered only with about two years of pre-action
history. It must improve two earlier prediction checks before being used, and
the chosen baseline must then pass a separate held-back earlier-period check.
Records after the action are not used to choose the adjustment. A supported yearly
pattern cannot bypass missing-data, false-alarm, business-context or stability checks.
With shorter history, the report explicitly says that separate yearly differences
could not be checked reliably. Existing seasonal settings do not force or disable
this automatic impact-baseline choice; other report settings are unchanged.

The report answers whether the change appears to have helped, worked against the
goal, or remains unclear. It shows the estimated difference and a range, checks
earlier predictions and false alarms, and explains the next step in ordinary
business language. If the comparison fails the checks or other changes prevent
a fair comparison, no impact amount is presented. A range including zero means
the effect is unclear, not that the action definitely had no effect.
The range assumes the selected baseline is appropriate and does not cover every
uncertainty from choosing that baseline.

This is a model-based estimate under stated assumptions, not a randomized test
or automatic proof of cause and effect. New timed assessments compare actual
results with a baseline fitted before implementation; early and later results
can differ. They do not establish an exact causal delay, attribute an ad-spend
correlation alone, or rule out unknown concurrent events. Old standalone snapshots
can retain their original immediate, ongoing-level-change assumption. The main
answer is calculated directly, so an AI provider cannot invent
an impact amount or upgrade weak evidence. Details are available under the checks.
Supporting charts and unusual-change tables are kept in Supporting business
results, rather than crowding the main answer and decision links.
Business impact analysis does not run a separate correlation or lag search and
does not show Relationship findings. Its own comparison checks and estimated
impact are independent of the correlation settings. This applies to Business Impact
and Weekly Reports. Reopened older impact snapshots also omit their
old correlation findings from the preview; their stored calculations are not
rewritten or recalculated.
The original timing evidence is reused, not searched again against post-action
results. Timing, phase estimates and waiting status are included in weekly emails.
Saved assessments keep their historical evidence even if the source report is
later deleted; new calculations cannot reuse a deleted or inaccessible source.

Choose **Business Analysis** for exploratory relationships without a recorded
business change. Existing saved reports keep their original workflow.

## Build an analysis

Performance Insights is the new name for Compare metrics. Open it for both
single-dataset and multi-dataset reports. Your saved reports and existing links
are unchanged.

1. Open Business Analysis from the sidebar. Choose Performance Insights, then Build analysis. Enter a Business question if you want the report
   to focus on a specific question.
2. Replace the generated report name with a useful description. Its unique
   starting label prevents name collisions; it is not a business conclusion.
3. In Datasets and metrics, choose Add dataset for each source, then select its measures.
4. Review each preselected Date column. Apply a dataset-local Dimension column
   filter and Unique values if you want a segment rather than all eligible rows.
5. Set Start, End and Group results by. Under Anomaly detection, Detect unusual
   changes is checked by default. Clear it to skip those checks. Business has
   seasonal activity is under the separate Business context section, above
   Anomaly detection, and remains selectable when detection is off. It affects
   anomaly checks when they run; it does not adjust correlations or prove matching seasonality.
6. Continue down to Outcome and input metrics. Choose one
   Outcome / revenue metric for daily or weekly grouping. To test relationships,
   use the Input / expense metrics dropdown to select measures from other datasets and set Maximum delay in
   Relationship analysis directly below. Without both roles, you can preview trends and totals without correlation.
7. Choose Preview analysis. Review the results and any missing-data warnings
   before choosing Save report. Use Create decision if you want to record
   a change and follow up on it.

## Limits and evidence

New Multi-dataset reports share their defaults with Relationships: Spearman, daily grouping,
Sum aggregation where applicable, 30 minimum historical observations, and maximum
lag 12 grouped periods. Saved snapshots and their historical results are
retained rather than replaced simply because the defaults changed.
Minimum historical observations counts matched observations in the
chosen grouping, not just the length of the calendar window. Weekly Reports uses
weeks for its relationship history regardless of the grouping on Business Analysis.

A report supports at most 25 selected metrics. Performance Insights supports
a maximum of 12 lag periods and a conservative budget of 1,000 cross-dataset pair/lag checks with correlation enabled; those timing
and test-count limits do not apply with correlation disabled or in Business impact analysis, which do not
run those tests. Reduce metrics or timing complexity if the correlation
analysis exceeds these limits. Metrics left out of the correlation settings
do not consume relationship tests. The default
relationship observation threshold is 30 matched periods; selecting more calendar
dates is not equivalent to having more observations.

Exploratory report previews request AI interpretation automatically, with a clearly
labeled rules-based fallback if the provider or credits are unavailable.
The computed report does not require a successful external AI response. A saved snapshot
retains its original result; changing a filter, metric, date, pair selection or
timing setting requires a new preview to calculate new evidence.

Single- and multi-dataset reports show evidence and linked decisions. In the
preview, choose Create decision to act on that evidence without leaving the
analysis. Choose a review date and either track two measurable targets or
record a manually reviewed action. Generating the preview alone does not create
a decision or execute the action.
