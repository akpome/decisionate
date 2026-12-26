# Read and manage report evidence

## Start with the business takeaways

Performance Insights previews show coverage,
then What matters and Next steps before the detailed charts. Next steps uses
calculated results, even when AI selects the summary wording. It can suggest
a small test, a specific check or keeping the current plan.
Anomalies shows the number of distinct flagged periods and the total number
of metric flags. Two flagged metrics in the same week count as one unusual
week and two metric flags. For weekly grouping, the dates are week starts.
More next steps preserves additional actions. Interpretation
source and cautions keeps provider/fallback details and risks available.
These are evidence-based suggestions, not measured profit or proof of causation.

If you chose an outcome and inputs, choose View input details. Input contributions shows each tested input's share
of predictive value when the evidence supports it. It does not divide revenue
among channels. If no reliable shares are available, the report explains why.
When the evidence supports a test, Next steps describes the change to try and
when to check the outcome. For future estimates, open Business Analysis > Forecasts. Weekly Reports can include a saved forecast separately.

Decisions and outcomes appears beside this review flow. Create decision opens
the decision form on the Business Analysis result with the report evidence; it does not implement the action or
save a completed decision automatically. Existing decisions and unfinished
drafts remain accessible. Preview only / Not saved distinguishes an unsaved
calculation from a saved report. Saving, deciding and emailing remain separate actions.

## How much revenue is not attributed to the selected expenses?

Choose a recorded revenue total as the Outcome / revenue metric,
and one or more separate, directly relevant spending totals as Input / expense
metrics. Preview the report and open View input details. When validated
regression evidence is sufficient, Modeled revenue breakdown shows recorded
revenue for the complete matched reporting periods, each expense's full modeled
revenue contribution, and revenue not attributed to selected expenses.
Amounts and percentages reconcile to that recorded revenue, not to a future sales estimate. Missing periods are excluded and coverage is shown.

Check the timing under each expense. A one-week delay matches this week's
sales to last week's spending. A two-to-four-week delay uses the average from
those three earlier weeks, not three separate credits for the same sale.
Wait for the full window before judging a change. A missing amount within
that window is not treated as zero.

Adjusted correlation measures how closely spending and later sales moved
together after accounting for other inputs, earlier revenue and time patterns.
It uses earlier history and can differ from the two-metric correlation above.
A value of 0.8 does not mean 80% of revenue. The model estimates each
contribution using its fitted expense coefficient and matched spending.
It checks for a change of direction over time and whether sales have a
stronger consistent link to spending that happened afterwards.
The amount not attributed to
the selected expenses consists of the other fitted terms (including previous
revenue, trend, seasonal patterns and other selected inputs) plus the
unexplained difference between recorded and fitted revenue. This is the same
full-component approach used in Spending Tests, adapted to recorded revenue
rather than a future prediction. Negative contributions remain signed.

The model compares a single delay with averages over up to four consecutive
periods within the maximum delay. A wider window must predict later sales
better than using any one delay in that window alone.
Each selected expense must improve prediction accuracy in both later test
periods and have a consistent direction across fits. The 95% model ranges
reflect uncertainty in the fitted expense coefficients for the selected delays
and matched spending. A range crossing zero leaves its direction uncertain.
The combined range accounts for estimates moving together; do not add the
endpoints.

For example, if recorded revenue is 10,000, the model assigns 3,500 to one
expense and 1,500 to another. The remaining 5,000 (50%) includes 4,000 from
other modeled factors and 1,000 unexplained. This is not verified organic
revenue or the amount that would continue if spending stopped. The report uses
the full fitted contribution, not only the change above a low spending level.
Earlier revenue can itself reflect earlier spending. Predictive shares are
a separate model diagnostic under Predictive strength and timing; never
multiply them by sales. If an expense
cannot be reliably separated, no breakdown is substituted. Saved reports from
the previous reference-based method retain those figures; run a new report
for full contributions.

## Which tools show full modeled expense contributions?

- Performance Insights and Weekly Reports: Modeled revenue breakdown divides matched recorded revenue into full fitted expense contributions and a remaining balance, including unexplained differences.
- Return on spend > Combined return: the same historical method, separate from the recorded sales-per-dollar ratio.
- Spending Tests and Forecasts > Test extra spending: Detailed expense breakdown divides expected future results into full fitted expense contributions and other modeled factors. The additional gain is the change between two predictions, not the whole contribution.
- Return on spend > Return by channel: uses actual credited sales, not a model. Add the business-wide total to see recorded sales not credited to the selected channels.
- Business impact: shows the part of the actual result associated with the specific assessed change and the part not attributed to that change. It does not estimate other channels' shares.

None of the modeled balances guarantees sales without spending or identifies verified organic sales. Older saved reports may show the previous reference-based calculation; preview again for the full breakdown.

## Should I reduce spending when the correlation is weak?

No, not on that evidence alone. A weak relationship (a coefficient between
-0.4 and +0.4, excluding the endpoints) means the two series did not move
together consistently in the test. It does not show that the expense was
wasted. A negative relationship alone does not justify a cut either.

1. In Business Analysis > Performance Insights, check both date columns, the
   selected segments and the delay between spending and results. Fix gaps
   and rerun Preview analysis. Do not enter missing observations as zero.
2. Keep spending steady while checking actual cost per verified result
   against your limit. Where you have sales credited to each channel without
   overlap, compare Return on spend and then verify costs in Profitability.
3. If there is separate evidence for a spending change, choose one measured
   test. Keep a comparable group unchanged, record the cost limit and result
   you need, and check both on the review date. Weak correlation is not a
   percentage to cut.

## Why does a report suggest testing a 10% or 5% increase?

In Business Analysis > Performance Insights, choose daily or weekly grouping.
Select an Outcome / revenue metric and one relevant spending
total under Input / expense metrics. Select Preview analysis and read Next
steps. Weekly Reports uses the same checks with weekly spending.

A 10% increase is a test size, not an optimal budget or a predicted 10% gain.
The input must precede the outcome. A strong positive relationship (at least
0.7) must pass adjusted reliability checks and repeat at the same delay in
changes across two separate periods. The spending total needs a known currency
and usable history. A higher outcome must be desirable. Incomplete data
or existing targets can rule out a test.

If the selected outcome or spending metric has flagged periods, the report
checks that the same positive relationship and delay are still supported
without those periods in the timing history. Flags on unrelated metrics do
not block this check. The totals and anomaly table keep the original
records. If the test depends on the flagged periods, or recent spending is
unusual, check the source records before changing spending.

For example, a seven-day average of $100 a day gives a possible test of $110
a day. At least three of the last 28 days must have reached $110. Otherwise
the report checks $105 and can recommend holding steady instead. Weekly tests
use the last four weeks' average and check the last 16 weeks.

Only proceed if affordable. Record a spending limit and minimum acceptable
result. Keep other inputs steady, allow for the reported delay, then compare
seven days or four weeks of actual results with the baseline and an unchanged
group. Stop if the limits are breached. Check the benefit after costs before
expanding. Decisionate does not change your spending.

## How can I shift spending between expenses in Performance Insights?

Open Business Analysis > Performance Insights. Add the outcome dataset and the
sources for at least two separate expenses. Select the metrics and dates, then
choose daily or weekly grouping. Under Outcome / revenue metric,
choose the result you want to increase. Select the spending totals under
Input / expense metrics and choose Preview analysis. Read Next steps and
look for Same-budget spending test. View input details shows the model evidence.

The model looks for an expense with both a higher predictive share and a
consistently better estimated response per unit of spending than the expense
to cut. When several pairs qualify, it shows one pair with the largest
modeled improvement within the test limits. A share is not a percentage of sales caused by an expense. The test
moves the same whole-currency amount each way, capped at 5% of either
expense's recent average and kept within both historical ranges. The averages
use the last seven days or four completed weeks. For example, moving $5 from
$200 to $100 per week means cutting the first by 2.5% and raising the second
by 5%. Total weekly spending stays $300.

Only test the proposed change if you have a clear reason to expect both expenses
to directly affect the outcome and they do not overlap. Hold other
changes steady and review actual results after both indicated delays. Nothing
is spent automatically. Unknown or different currencies, too little usable
history or an unclear advantage can rule out a transfer. Do not use the shares
to invent one. When relevant periods are flagged, the refitted model must
still support the same proposed change for it to appear in Next steps.
Older saved snapshots do not gain a new calculation; preview
the setup again to check it against the current data.

## Read a business-change result

A report built with Business impact analysis starts with a direct answer, its
estimated difference and range, and what to do next. A range including no effect
means the result is unclear. A failed comparison gives no impact amount at all.
This is not a guarantee that the action caused the result.

Estimated change in the chosen result is the leading number, with its estimated
range and the time after the change that it covers. Estimated impact breakdown
shows the actual measured additive result, the result not attributed to the
assessed change (expected without that change), and the estimated difference
associated with the change. The two
estimated components add to the actual total; their percentages use actual
as the denominator. A negative impact gives a negative share, and an expected
result above actual can exceed 100%. The expected result may still include
other spending and business activity. This is an estimate of one intervention,
not a channel attribution model. Rates and averages are labeled
per period, not as totals. An unclear result is not presented as a win. What to
do next remains visible, while the full calculation narrative, checks, earlier
history and assumptions are under What we checked and what could change the answer.

Its main chart compares the actual result with the model's estimate without the
change, initially in the result's original units. Switch between Actual and
Indexed beside the chart title. Indexed uses the first positive estimated
without-change value after the change as 100 for both lines, keeping the
actual-versus-estimated gap visible rather than normalizing each line separately.
That same baseline is retained when changing the visible history. If no positive
estimated baseline exists, use Actual instead. The dashed estimate is not observed data,
and the effect range is not a prediction band around each chart point. Check the
dates: the estimated difference covers the complete periods after the change,
while the supporting metric cards can cover the full before-and-after window.
The chart opens with After the change. Full history can show the earlier records
without changing the calculation or the saved assessment. The legend names the
actual result and the estimate without the change separately. The start of the
first measured period is not presented as a guessed implementation date.

For a positive measured total, Estimated impact breakdown also shows the
model's 95% range as a share of that total. For example, 100 to 300 additional
orders out of 2,000 recorded orders is 5% to 15% of actual. That is not a
5% to 15% growth rate. The corresponding estimate without this specific
change is 85% to 95% of actual, not an estimate without all advertising.

Supporting business results contains the selected-metric charts, unusual
changes and metric movements, not a second correlation analysis. Relationship
findings are available under Performance Insights with correlation enabled instead. Older impact snapshots
also omit their old relationship findings when displayed, without changing the
stored snapshot. These results support the main answer rather than replacing
it. A saved impact estimate can support a separate follow-up action without
replacing the assessed decision. In Performance Insights, Create decision opens the
form in the preview; it does not record a decision until submitted.
Continue decision opens an existing unfinished
decision instead of creating another. The action is a highlighted button when
available. If report coverage is incomplete, the disabled action states which
dates lack usable dataset values. Saving a report does not make missing data
usable; a strong correlation or previous-period baseline is not required.

Read the metric movements, unusual changes, impact checks, follow-up
actions and limitations together. With correlation enabled, read the relationship
findings alongside the other evidence. A significant relationship is not required for
a period comparison to be useful; nor does it establish that a change caused
the business outcome.

Multi-dataset reports with no inputs assigned include totals, trends, earlier-period changes and
unusual-change checks across multiple datasets, without Relationship findings,
correlation coefficients or delay tests. Single dataset report uses one source
and also omits cross-dataset relationships. Saved reports retain this choice
and reopen in the merged tab with their selected roles preserved.
Anomaly detection is on by default. If the saved report explicitly disabled it,
the preview states that detection is off, not that no unusual changes occurred.
Reopening a snapshot does not run a detector that was disabled when it was created.

## Indexed and actual metric comparison

The comparison chart uses the same chart styles as the dashboard. Use Chart
type above the chart to choose Line, Bar or Area. The legend identifies each
dataset and metric by color. Use the full-screen icon at the top right of the
chart to expand the current view. Close it with the X button or Escape.

It opens in Indexed when there is a shared positive baseline. If there is no
shared positive baseline, the report opens in Actual automatically and explains
why Indexed cannot be selected. When both scales are available, switch beside
the chart title. Actual shows original values on one numeric scale, with each
metric's units in the legend and tooltip.
Different units are not directly comparable, and a large-valued metric can
visually flatten smaller-valued metrics. Changing the scale or chart type
changes only the view, not the calculations, KPI cards, saved evidence or
selected metrics.

Indexed uses the displayed shared positive baseline date as index 100. The index is
value divided by that metric's baseline value, multiplied by 100. An index of
120 means 20 percent above its baseline, not 120 orders or currency units.

Use KPI cards and tooltip original values for actual business amounts. Equal
index levels across spend and orders do not mean equal units, profitability or
advertising return. Missing periods remain gaps. Zero, negative or unavailable
baselines can prevent indexing; warnings should not be removed by inventing
positive values or assigning unrelated baseline dates.
Actual can still plot available zero and negative values, or metrics without a
shared positive baseline. Missing observations remain gaps in either view;
isolated measurements are shown as points in Line and Area. If there are no
usable measurements, check the selected dates, date columns and filters.

## Save and update

Success confirmations disappear after five seconds. The saved-report status,
delivery status, errors and delivery warnings remain visible independently.

In Business Analysis, finish Preview analysis, then choose Save report to
keep the completed analysis. Give the report a recognizable name. Later,
choose it from Saved reports. Reopening it does not recalculate the data
or update its narrative. Editing the settings starts an unsaved analysis.
Preview again and save a new snapshot to keep a different period or setup;
the name is not an overwrite key.

To change just the name, open the report and choose Edit name beside its
title. Enter a new name and choose Save name. On a preview, the new title
is kept when you save the report. On a saved report, this updates its
existing entry immediately without recalculating or creating another report.
Linked decisions and calculated evidence are unchanged.

On Weekly Reports, preview first, then choose Save changes. This replaces the
workspace's one current weekly report and its setup for future weeks. It does
not add another active report, even when the name changes. Previewing alone does not
save the setup. There is no separate snapshot or settings save on the weekly
page. Saving does not send email or change delivery preferences.
Sent reports and decision evidence remain unchanged. Weekly history lists sent
reports and older saved reports; opening one does not change the active setup.
Edit name on the current weekly report also updates its title for future
weekly deliveries without changing the delivery settings.

## Delete versus remove weekly settings

In Business Analysis, open Saved reports and choose the report. Select the
trash button labelled Delete saved report and confirm. This removes the snapshot,
not its source datasets, linked decisions or independent weekly delivery settings.
In Weekly Reports > Report setup, open Report options and choose Remove weekly
report setup to clear the weekly configuration and pause delivery while keeping
saved snapshots and linked decisions. Only authorized workspace users can delete.
For an older setup that still relies only on the deleted report as its weekly
template, deleting that report also removes the template and pauses delivery.
The deletion confirmation identifies that case; current independent weekly
settings are not removed by deleting a historical snapshot.

Performance Insights in Business Analysis and the six focused analysis tools use
Saved reports, separately for each tool. Preview the result and choose Save report
below the results, or Save changes when editing a focused report. Business impact
uses Saved assessments for evidence attached to existing decisions. Weekly Reports
uses Weekly history. These lists do not combine unrelated types. Deleting a historical report also
removes its associated temporary preview. An old link to a deleted or expired
analysis cannot restore it. Choose a saved report or generate a new preview;
this is different from an analysis failing.

Decisions and outcomes shows linked work, not a requirement for a fixed number
of decisions. A legacy editable draft is not a recorded business action.
