# Configure Weekly Reports

Weekly Reports can monitor metrics, run saved analyses, or do both. Open Weekly Reports
in the sidebar. Business Analysis is a separate page and does not control the
weekly report's dates or time grouping.
The pages do not share a workflow tab bar. Weekly Reports uses Report
setup and Report preview; Business Analysis uses Build analysis and Analysis preview.

## Which analyses can I include in Weekly Reports?

1. Open **Weekly Reports > Report setup**. A new setup starts with nothing
   selected. An existing setup opens with its saved selections.
2. Under **Analyses to include**, check just the analyses you want. Under
   **Saved reports**, choose one saved report for each selected analysis.
   For example, select Profitability and choose your saved comparison.
   You do not need to select Performance Insights as well.
3. If the list is empty, click **Open tool**. Create and save the report
   in the same workspace, return to Weekly Reports and reload its list.
   To remove a section, uncheck the analysis. Unchecking does not delete
   its saved source report.
4. Check the time zone under **Last completed week**. To change it, open **Settings > Regional settings**.
   Select **Preview report** and review the
   results. Choose **Save report** or **Save changes** below the preview
   to update the workspace's current report. Preview alone does not send email.

The report recalculates from the source records. It does not reuse the figures
from the date you saved the comparison.

- **Performance Insights** imports the selected report's metric configuration,
  date columns, filters, outcome and inputs into the weekly setup. The latest
  completed week replaces the original report dates. The saved weekly targets come
  with the report. Report targets for the full date range stay in Performance Insights. Changes to the original saved report do not change the
  imported configuration. Clear your choice, then choose the saved report again
  to refresh it. Other saved analysis selections remain unchanged.
- **Forecasts** is independent. Choose a saved forecast to estimate future
  values without importing Performance Insights. The saved settings are
  applied to updated records, not the old projections.
- **Return on spend**, **Profitability**, **Product sales** and **Sales
  conversion** compare the last completed Monday-Sunday week with the week
  before. Use records detailed enough for weekly reporting, not monthly totals.
  Product sales shows the combined total and up to five leading products.
- **Customer retention** compares customers whose full return window ended
  in each week. New buyers still in their return window are not counted as lost.
- **Cash flow planning** keeps the saved opening balance, date and scenario
  period. It is not a live bank balance. Replace a plan that has ended.
These eight choices match the tools in Business Analysis.
Spending Tests and Business Impact are separate sidebar tools, not
selectable weekly analyses. Other selections in an earlier weekly setup
remain usable. If no analysis remains, scheduled delivery is paused; choose a
supported analysis, preview and save, then resume sending as needed.
Previously saved plans, decision assessments and report history remain available.

**Not assessed** explains why a result could not be calculated. An unavailable
previous value does not mean zero. If a saved setup changes, preview and save
the weekly report again. If it is removed, select a replacement or deselect
that analysis. Without Performance Insights, delivery needs at least one usable
analysis. With Performance Insights, its data coverage requirements still apply.

## Will my joined, merged or matched data refresh each week?

Yes. Each preview, manual send and scheduled report rebuilds a temporary copy
from the latest source datasets available in this workspace. A short date
range on the saved table does not limit the weekly copy. The report uses
the completed Monday through Sunday and earlier records for the previous week,
trends, forecasts and customer history. Cash plans still use scheduled payments.
The saved dataset, its date range and past reports are not overwritten.

- **Join datasets:** choose Daily and Sum for weekly comparisons. The join can
  also match columns such as SKU. An inner join still needs matching dates.
  Monthly totals or a list of SKUs without dates cannot describe a specific week.
- **Merge datasets:** the same column pairs, value mappings and source labels apply.
- **Entity Matching:** the same identity columns and combined totals apply.
  Unconfirmed uncertain links stay separate. Reopen Edit match to review them.

Sync the original sources before the report runs. For uploads, update the
same datasets. A separate upload does not replace a selected source. If a
source is missing or a column changes, check the combination in Datasets,
then preview again. The report cannot recover records absent from the sources.

## Configure weekly analysis and sending separately

1. Open Weekly Reports > Report setup. Under Analyses to include, choose the analyses you need. Select
   one saved report for each under Saved reports. If you want to track
   metrics, first choose the datasets and metrics in Business Analysis >
   Performance Insights, preview the analysis and save it with a name.
   Back in Weekly Reports, select Performance Insights and choose that name.
2. Check the reporting timezone. To change datasets, metrics, filters,
   relationships or weekly targets, save a revised report in Performance
   Insights and select it here. In Report details, edit the name or add a
   Business question. If it is blank, the report asks what changed last week
   and what needs attention next.
3. Select Preview report. In Report preview, check coverage and findings, then
   choose Save report or Save changes at the bottom to make this the workspace's current weekly report.
   To rename the current saved report later, choose Edit name beside its
   title and Save name. The new title carries through to future weekly
   reports; its calculation and scheduled email settings stay the same.
4. After saving, use Email workspace owner for a one-time send, or open
   Scheduled email to manage the automatic send or add recipients.

Previewing calculates the draft without changing the saved weekly setup or sending email.
After a successful preview, choose Save report for the first setup or Save changes
to update an existing setup. Each workspace has one current
weekly report. Saving replaces that report and its setup for future weeks,
even if you change its name; it does not create another active report.
The default name is Weekly Business Report, not a random identifier. You can
use a custom name; it stays the same when the report is updated. Existing
generated names are replaced in the current setup and future reports, while
historical reports and decision evidence keep their original names.
There is no separate Save snapshot or Save weekly settings action on this page.
Changing the setup requires another preview before saving. A failed preview or
save leaves the previously saved setup unchanged. If the reporting week, source
data or saved setup changes before saving, generate a fresh preview.
Weekly history contains sent reports and previously saved legacy reports, not
alternative active setups. Opening history does not replace the current setup.
Reports already sent and evidence attached to decisions stay unchanged when
the current report is replaced. Sent-report history is recorded automatically
for new deliveries; old delivery logs cannot reconstruct missing report contents.
Removed pairs remain excluded
from weekly relationship analysis, while their selected metrics still receive
KPI and anomaly analysis. Saving a weekly report enables automatic email to the
workspace owner every Monday when the report has sufficient data. No recipient
configuration is needed. Explicitly paused schedules remain paused when the
report is edited; saving never sends an immediate email or changes additional addresses.

## Review the weekly report and follow up

With Performance Insights selected, This week at a glance summarizes the report.
Look for What deserves attention
before the detailed charts. Look for **Next step** and **Result to track** under
each finding with a supported recommendation. The summary counts unusual days
and whole weeks separately from metric flags. **Why it was flagged** shows an
unusual day's or week's recorded result and how far it fell outside its
historical range. Create decision opens the central form with that
finding's evidence; it does not execute an action or assume improvement.
View existing decision opens an already-linked decision instead of duplicating it.
Supporting evidence and Expected result and limitations remain available with
the finding. An incomplete report states its coverage problem at the top and
does not offer new decision creation or email delivery. Detailed metric charts,
relationship evidence, decision progress and source quality remain available.

A saved business analysis offers Copy selection to Weekly Reports. This is an
independent copy, not a live link. It can carry the outcome and inputs plus any weekly targets. It does
not carry report-period targets. A non-weekly maximum delay resets to the
weekly default of 12 weeks; a three-day lag is not converted to three weeks.
Preview and save the independent weekly setup before use.

## How do I forecast an outcome in Weekly Reports?

1. In **Business Analysis > Forecasts**, choose the dataset, date, metric, grouping and calculation.
   For example, choose orders, Weekly and Sum to estimate weekly order totals.
   Use a history range that can include new records. Review the chart, then
   click **Save forecast**, enter a name and choose **Save forecast only**.
2. Open **Weekly Reports > Report setup**. Under **Analyses to include**, check
   **Forecasts**. Select only Forecasts to see projections on their own,
   or add a saved Performance Insights report for actuals and targets.
3. Under **Saved reports**, choose the forecast by name. If it is missing,
   use **Open tool** to save it in this workspace, then reload the list.
   Importing Performance Insights never selects a forecast.
4. Choose **Preview report**. The Forecasts table shows estimates by period
   starting date. A weekly setup projects four weeks, daily projects seven
   days, and monthly or quarterly projects three periods. These estimates
   are not actual results or weekly target assessments.
5. Select **Save report** or **Save changes** to include this section in
   future previews and scheduled emails. Each run refreshes the saved setup
   using available history through the report Sunday, excluding unfinished
   months or quarters. The original saved forecast stays unchanged. Any
   attached spending test stays in Forecasts.

If the last complete period is missing, refresh the source or check the saved
date range and filters. A missing or deleted setup must be replaced. If you
only want actuals, clear Forecasts and preview again. For input evidence,
select **Performance Insights** and choose a saved report with an outcome and inputs.

## How do I review spending evidence in Weekly Reports?

Start in Business Analysis > Performance Insights. Choose recorded revenue
as your outcome and the relevant expenses from separate sources as inputs.
Save the analysis. In Weekly Reports select Performance Insights, choose
that saved report and click Preview report.

If two or more inputs have enough separate predictive value, the report
   shows modeled contribution percentages and may suggest a small test. A
   same-budget spending test names the expense to cut, the expense to raise
   and the weekly amount to move. These are predictions, not sales attribution
   or proof of cause and effect. Nothing is spent automatically.
   For a recorded revenue outcome and one or more recognized spending totals,
   Modeled revenue breakdown shows the full modeled amounts and percentages
   for each expense and the remaining unallocated revenue in the report
   week. The unallocated amount includes other model terms and unexplained differences,
   not proven organic revenue. The weekly email includes this calculation
   and 95% model ranges. In a saved Combined return analysis, previous
   modeled amounts are hidden when the calculation basis,
   the delays or the time grouping change, or either week has incomplete
   matched coverage. Recorded returns can still be compared.

Read the timing next to each expense. For example, a two-to-four-week
response uses average spending two, three and four weeks before the sales
week. Wait through week four before judging a change. Adjusted correlation
is not a percentage of sales. When the pattern changes direction or sales
appear to come first, check the dates before changing spending.

Spending suggestions only appear when recommendations are enabled and the evidence supports them.

## How do I act on a weekly recommendation?

Open **Weekly Reports**, then **Report preview**. Under **What deserves
attention**, look for **Next step** on the finding. There is no separate
recommendations page. **Result to track** tells you which metric to check.
Open **Supporting evidence** for the report week, previous week and days
covered. Address failed imports or missing records first.

For an unusually busy or quiet day, the recommendation may be to verify
the source records and check for events on that date, not to change the plan.
For a missed target, compare the actual value and target, then check the
segment with the largest gap where a breakdown is available. If the evidence
does not support an action, the report says so.

With a single spending input, a repeated strong positive pattern may support
a 10% or 5% spending test within the observed range. A weak pattern alone
does not justify cutting spending. With several inputs a separately validated
model may support a same-budget transfer. Do not add the tests together.
Flagged periods in the selected outcome or inputs are set aside for a spending
check. The recommendation must still be supported without those periods. This
does not remove the flags or values from the report.

Use Create decision to record what you will test. If a linked decision is
already open, choose View existing decision and review it before starting
another. In Scheduled email, Include recommendations and decision follow-ups
controls whether recommendations accompany the weekly summary.

## What does Why it was flagged mean in Weekly Reports?

In **Weekly Reports > Report preview**, go to **What deserves attention**.
On an unusual result, **Why it was flagged** names the day or completed week,
the recorded value, the expected range and how far the result was above or
below that range. The range comes from earlier records, not from your weekly
target. It shows what was unusual, not what caused it.

In the weekly shop sample, one day recorded **78 orders**. The expected
daily range was **23.81 to 70.44**. The count was **7.56 above** the upper end,
so the report flagged that day. Open **Supporting evidence** to see the
separate weekly comparison: **380 orders** that week versus **351** the previous
week. The daily alert is not based on the difference between those two totals.

Under **Next step**, check the selected day's count against the source for
missing or duplicate records. If the count is right, look for a promotion,
an event or another change that might explain it. A single unusual day does
not justify raising or cutting spending. To see both checks, expand
**Daily and whole-week anomaly checks** below the findings.

## Send or schedule the weekly report

Weekly Reports and Connections use the time zone set by the workspace owner
in **Settings > Regional settings > Workspace time zone**. Click **Save regional settings**
to change the calendar for future reports, scheduled emails and connection
syncs. Until the workspace has a saved zone, new setups use the browser's
time zone when available. Travelling does not change a saved schedule.

Use Scheduled email to add optional additional addresses, change the delivery
day, and check email readiness and delivery history.
The **Canada - cities** group includes the Canadian IANA timezone locations,
major metropolitan centres and all provincial and territorial capitals.
Choose by city and province: for example, Halifax, NS - Atlantic Time (AST/ADT),
Ottawa, ON - Eastern Time, or Calgary, AB - Alberta Time. Cities sharing
timezone rules save the same regional IANA identifier; when reopening a report,
the reference city may be displayed instead of the city you originally chose.
Other common and geographic timezone groups remain available worldwide.
The API calculates the reporting week using its timezone rules, including
local changes to standard or daylight time. The separate Fixed UTC offsets
(no daylight saving) group is for reporting at a fixed offset all year.
Save email settings updates only
delivery preferences, not report selections. The status reflects the saved
schedule; unsaved changes are labeled separately. The workspace owner is always
included, including the client owner in a managed client workspace. An owner
listed among additional addresses receives only one copy. Automatic delivery can
be paused. Opening this page does not run another analysis.
A test email is a delivery check without report results or data requirements,
sent to the workspace owner and any saved additional addresses, even while delivery is paused.
Save recipient changes before testing. Successful saves clear their notice after
five seconds; failures remain visible. Earlier metric-email selections and targets
are preserved; new report content is configured and previewed in Weekly Reports.
A successful scheduler invocation means a job was queued, not that an email was
delivered. Check terminal analysis status and delivery history separately.

Email workspace owner (previously Send report now) emails the current weekly report only to the workspace owner,
including the client owner in a managed client workspace. First preview and save
the current weekly report. Sending does not save unsaved changes. This one-time
send can run while scheduled delivery is paused;
it does not change recipients, enable delivery or replace a scheduled send.
Only authorized workspace managers can use it. If the owner's account has no
usable email address, sending is blocked rather than using another recipient.

Sending with Performance Insights requires usable data in the last completed week. A one-dataset report
needs usable metrics from that dataset; a multi-dataset report needs usable
metrics from at least two of its datasets. If the preview has insufficient coverage, Email workspace owner is
disabled and shows the exact dates needed. Sync or upload data for that week,
then preview again. Historical demo files belong in Business Analysis; weekly
reports do not shift to the most recent dates in an old file. Saved weekly
settings load only their selected datasets, not unrelated workspace sources.

After a confirmed failure before delivery starts, a deliberate retry starts a
fresh attempt. If delivery might have started, check delivery history before
trying again. Uncertain status reads keep the same request to avoid duplicates.
When the server confirms report preparation stopped before delivery, the page
explicitly says no email was sent. Older attempts without that confirmation
remain conservative; they are not silently resent.

## Check weekly targets

In **Business Analysis > Performance Insights**, select a metric. Under
**Weekly target (optional)**, enter a number and choose **At least** for a
minimum, such as 100 orders, or **At most** for a limit, such as $2,000
in advertising spend. Leave it blank to monitor the metric without a goal.
A **Report target** covers the full analysis date range. It is never divided
into weeks or treated as a weekly goal.

Preview and save the Performance Insights report. In Weekly Reports, select
Performance Insights and choose the saved report. Click **Preview report** to
see **Weekly targets** in the results. To change a target, save the revised
Performance Insights report and select it again in Weekly Reports. Preview
and save the weekly setup to use it for future weeks.

The report and scheduled or one-time weekly email show the actual result and
whether each configured target was met or missed for the last completed week.
An exact match meets either rule. If any day lacks a usable result, the metric
is unavailable, or its currency cannot be confirmed, the target is not assessed.
Missing days are not treated as zero, even if the available days appear to meet
the target. A missing previous-week baseline alone does not prevent the check.
Changing targets does not change reports already sent or start an instant alert.

## Dates and historical context

Each run reviews the latest completed Monday-Sunday week in the platform
reporting timezone, compared with the preceding week. The manual report's Start
and End are not a permanent weekly window. Historical context rolls with the
current run date and is capped at three years where used for weekly analysis.

The last completed week's charts and unusual-change checks use daily detail:
one point for each Monday-Sunday date. KPI totals still cover the full week and
are compared with the preceding full week. A separate Whole-week assessment
checks each selected metric's full-week value against its expected weekly range,
using earlier complete weeks and seasonal adjustment when supported. Daily
changes and whole-week results can differ: opposing daily changes may cancel
out, or small daily changes may add up to an unusual week. Incomplete weeks are
excluded rather than treating missing dates as zero. If there is not enough
usable weekly history, the whole-week assessment is labeled unassessed.
Both views are included in the preview and email, and supplied as bounded facts
for interpretation. Earlier relationship history is
grouped into complete weekly periods, ending on the Sunday before the report
week; daily points are not mixed into the weekly relationship series.
There is no manual Start/End or Group by selector on the weekly page. Relationship
defaults are Spearman, 30 minimum matched weeks, same-period comparison, and a
maximum directional lag of 12 weeks. Use the saved Performance Insights report
for relationships. Lag zero compares the same week. The selected metric's
approved aggregation policy is preserved: weekly grouping does not turn every
metric into a sum. Per-metric anomaly results include seasonal support and history warnings.

Changing Business Analysis dates, daily/weekly/monthly/quarterly grouping, or timing
settings does not change the saved weekly settings. Changing weekly settings does
not alter Business Analysis or either workflow's saved snapshots.

## Follow up on a business change

Weekly Reports has no **Business impact analysis** tab or assessment setup form. Configure
assessments in Business Impact in the sidebar, or choose Assess business impact from Decision Details.
Business impact is not an option under Analyses to include. Follow up on a
decision from Business impact or Decision Details. Select Performance Insights
in Weekly Reports to monitor targets, unusual changes and relationships.
Old weekly decision links open the separate Business Impact page. Older explicit copy links copy
only metrics and dimension filters, not the assessment; the Business impact tool
does not offer a Copy selection to Weekly Reports action.

Existing weekly assessment configurations are preserved, not silently converted
or deleted. Their setup is read-only, with an Open Business Impact link.
Set up metric monitoring explicitly starts an unsaved monitoring setup using the
same selected metrics. The existing weekly configuration is replaced only after
preview and Save changes; saved decision assessments and report history remain.
Simply opening the page, following the link or previewing does not change the saved
weekly configuration. Changes in Business Impact do not silently update that configuration.

An existing assessment's weekly preview includes a short Decision update with
the assessment period and a link to the decision, when available. Its evidence
remains available under Assessment evidence. The weekly email retains its answer,
estimated range when available, and next steps. It keeps the original change date,
result and unaffected comparison. Its study uses weekly grouping, starting at the rolling
three-year cutoff and ending with the latest completed week. It needs at least
52 complete weeks before the change and 8 after, plus the other comparison checks.
This is separate from the email's seven-day KPI totals; it does not attempt to
estimate a business impact from seven days alone.
An impact report keeps its own comparison checks and anomaly detection, but
does not also run an exploratory correlation or include Relationship findings
in its preview or email. A monitoring configuration checks selected relationships.
Previewing or emailing a weekly report does not create a decision or overwrite
its outcome. Explicitly saving a linked assessment attaches it to the selected
decision. Existing standalone weekly studies can continue under their original
saved configuration; new assessments require selecting a decision on Business Impact.

As old history leaves the three-year window, the study can lose enough earlier
data to support an estimate. The email then explains the missing evidence rather
than repeating an old number. The original saved snapshot remains unchanged.

## Stop or remove a template

In Report setup, Report options -> Remove weekly report setup pauses delivery while retaining saved snapshots and linked
decisions. Deleting a saved snapshot does not delete the independent weekly
settings or change delivery. Neither action deletes source datasets or creates a
business decision. Removing a selected source dataset clears its weekly settings
and pauses delivery so a different report is not silently substituted.

For failures or unexpected recipients, do not send repeated test emails. Confirm
the current preferences and ask support to review delivery history first.

## Can I monitor weekly metrics without correlation?

Yes. Open Business Analysis > Performance Insights. Choose metrics from one or several datasets
and leave Input / expense metrics empty. Preview and save your report. Under
Weekly Reports > Report setup select Performance Insights and choose that
saved report. Choose Forecasts separately for projections.

Each metric still receives weekly totals, previous-week comparisons and
unusual-change checks where history supports them. A single dataset is enough
for email when it has usable metrics in the latest completed week.

Preview report, review the results, then Save report or Save changes to update the workspace's
single current weekly report. Owner delivery is enabled by default, but saving
does not send an immediate email and preserves an explicitly paused schedule.
For an on-demand report or older dates, use Business Analysis.
For regular delivery, check Scheduled email separately. A seasonal setting
affects supported unusual-change baselines, not proof that two metrics are related.

## Which sample datasets work with Weekly Reports?

Open **Datasets > Sample datasets > Planning and weekly review**. Click **Add to
workspace** for the files you need. Search by the part before .csv in the list
below. For weekly samples, the Monday in the name is the start of the
last completed report week in UTC. It is not the full history in the file.

For example, **weekly-shop-targets-Monday-2026-11-23.csv** is for Monday,
November 23 through Sunday, November 29, 2026. In **Weekly Reports**, select an analysis
and its saved report. Match the start of **Last completed week** to the
Monday in the name. If you need two files, use the same Monday for both.
Use the week shown in your report, not the example dates. After a new week starts, add fresh samples and select them
in your report. Previously imported copies keep their original names and dates.

- **Performance Insights:** weekly-shop-targets.csv for orders and sales, plus
  weekly-shop-operations.csv for staffing costs.
- **Revenue attribution:** attribution-sales.csv and attribution-spend.csv
- **Timing of sales:** shop-sales-timing.csv and shop-spending-timing.csv.
  Select net_sales as the outcome, search_spend and social_spend as inputs,
  Weekly grouping and a four-week maximum delay in Performance Insights.
  Save it and select that report in Weekly Reports. Search leads by one
  week; social spending is averaged over weeks two through four before sales.
  contain 148 weeks of daily sales and expenses from a separate sample business.
  Use them together in Performance Insights or Return on spend, not with the
  weekly-shop sales totals.
- **Profitability, Return on spend and Sales conversion:** weekly-shop-economics-history.csv.
  This is 148 weeks of daily sales, inventory costs, advertising spend and
  enquiries. It is another view of the same shop's orders; do not add its sales
  to the targets file. The example shows why higher sales left CAD 917 less after costs.
- **Customer retention:** weekly-shop-members.csv.
- **Product sales:** match weekly-shop-counter.csv and weekly-shop-web.csv by
  SKU in Entity Matching first. Keep Full history and combine quantity as Units
  sold. These two samples cover 12 weeks. Expect 380 units for the report week
  versus 351 previously. Alternatively merge quantity for a single total, or
  join by date with Daily and Sum for separate columns in Performance Insights:
  244 counter and 136 web, versus 225 and 126. These are three views of the
  same sales. Never add the combined total to its parts.
- **Cash flow planning:** weekly-shop-cash.csv contains upcoming payments.

To practice importing multiple saved reports, use weekly-shop-economics-history.csv:

1. In Business Analysis > Performance Insights choose its newest dated copy,
   the date column, orders and net_sales. Choose four completed weeks ending
   on the report Sunday and group by weekly. Under **Weekly target (optional)**,
   set At least 300 for orders and 9300 for net_sales. Leave **Report target**
   blank: that field covers all four weeks. Name the report Shop performance -
   last 4 weeks, click Preview analysis, then Save report. The sample totals
   are 1,410 orders and CAD 43,710 in sales.
2. In Profitability and Return on spend choose Both in the same dataset,
   the latest copy, date, Daily totals and CAD. Set From to the Monday in
   the name and To to the following Sunday. In Profitability, keep All records
   combined under Show separate results for. Choose net_sales as revenue,
   inventory_cost as cost and Add another cost for ad_spend. Confirm the
   checks, click Show results, then Save report. In Return on
   spend, choose Combined return, net_sales and ad_spend. Confirm the checks,
   click Show results, then Save report.
3. In Weekly Reports > Report setup select Performance Insights, Profitability
   and Return on spend. Under Saved reports choose all three reports. Click
   Preview report. To change the metrics or weekly targets, edit
   and save the report in Performance Insights, then clear and reselect it
   under Saved reports in Weekly Reports.
4. The weekly review shows 380 orders, CAD 11,780 in sales, CAD 3,450 left
   after the selected costs, and CAD 5.24 in sales per dollar spent. The
   four-week report remains unchanged. Save report or Save changes only
   when you want to activate that weekly configuration.

The Planning and weekly review guide also contains separate Spending Tests
and Forecasts exercises. For Business impact, use the staffing exercise in
the Physical shops guide.

For the exact setup and expected results, open **Help & Support > Step-by-step
product guides > Browse chapter guides > Planning and weekly review**. Save
each added analysis in its own tool before selecting it in **Weekly Reports >
Report setup > Analyses to include**. Use **Preview report** to practise
without replacing your scheduled report.

## How can orders rise while sales conversion falls?

1. In Business Analysis > Sales conversion, choose the latest
   weekly-shop-economics-history.csv from Planning and weekly review. Select
   date and Daily counts. Use the Monday in its name through the following
   Sunday. Leave all records combined.
2. Name the steps Enquiries and Orders. Select enquiry_leads for the first
   count and orders for the second. Confirm the records and click **Show results**.
   The tool also checks the previous Monday through Sunday. Click **Save report**.
3. In Weekly Reports, select Sales conversion and choose that saved report.
   Click **Preview report**. You can
   use Sales conversion on its own without adding Performance Insights.

The shop received 1,400 enquiries and 380 orders (27.14%), compared with 1,260
enquiries and 351 orders (27.86%) the week before. That is 29 more orders,
but enquiries grew faster than orders. Check a sample of enquiries that did
not turn into orders before changing your follow-up process.

## Practise weekly targets with one dataset

1. In the sidebar open Datasets, then Sample datasets. Open Planning and weekly
   review and click Add to workspace beside weekly-shop-targets.csv. Use the
   newly dated copy; older imports do not move forward with the calendar.
2. Click **Performance Insights** beside **Added**, or open Business Analysis >
   Performance Insights and choose the dated weekly-shop-targets file. Select
   date, orders and net_sales. Choose four complete weeks ending on the report
   Sunday. Under **Weekly target (optional)**, set At least 300 for orders and
   At least 9300 for net_sales. Name it **Weekly shop performance**, preview
   and click Save report.
3. In Weekly Reports > Report setup select **Performance Insights**. Under
   **Saved reports** choose **Weekly shop performance**.
   Match the report Monday to the Monday in the file name.
4. Click Preview report and read Weekly targets. The fictional final week has
   380 orders and CAD 11,780 in net sales, so both targets are met. No second
   file or relationship check is needed. Stop at preview to practise without
   replacing a workspace's saved weekly report or changing email delivery.
5. To add a forecast, import the dated **weekly-shop-forecast.csv** from
   Planning and weekly review. It contains weekly totals, not extra sales.
   Click **Forecasts** beside **Added** to open **Business Analysis > Forecasts**
   with that file selected. Choose date, orders, Weekly and Sum. Save the forecast as
   Shop orders. In Weekly Reports select Forecasts, choose Shop orders and
   preview. The last recorded week had 380 orders. The next four estimates
   start after that Sunday. Do not add those weekly totals to the daily totals.

## Why did saving my weekly report not send an email?

Saving updates the current report and future weekly setup. By default, the
workspace owner receives it every Monday when the report has sufficient data;
no email configuration is required. Saving does not send an immediate email.
Weekly report saved / Automatic email off means an explicitly paused schedule
remains paused. Use Scheduled email to resume it. This page also manages
optional additional addresses and test emails; adding an owner address is unnecessary.

An authorized manager can choose Email workspace owner after a successful preview and
save with usable data for the required week. That one-time send goes to the
workspace owner, can work while scheduled delivery is paused, and does not
change the schedule or recipients. Unsaved selections are not silently saved.
If delivery is uncertain, check delivery history before sending again. A queued
job is not proof of inbox delivery, and Ask Decisionate cannot inspect your
current delivery status from documentation.
