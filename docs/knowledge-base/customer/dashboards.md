# Use dashboards for KPIs and charts

Dashboard and the selectable industry dashboards are supporting views of metrics
and trends. Use Reports for the integrated findings, anomalies and cross-dataset
analysis workflow. The removed dashboard Analysis tab is not a hidden setting.

## Choose a dashboard

1. Check the workspace name, then open Dashboards from the sidebar.
2. Choose a view that matches the job. General Business Overview uses selected
   dataset metrics. A view marked Uses decision records uses saved decisions
   instead. Industry views can need manual metric mappings.
3. Choose Use Dashboard to make it your main workspace view, or Open Dashboard
   on the view already selected. The Dashboard link opens that view.
4. For a dataset view, select your dataset, check the metric mappings and set
   dates within the available records. Choose Edit dashboard in General
   Business Overview to select metrics or compare groups.

Changing the view does not add a data source or delete an existing dashboard
share. Use Shared links on Dashboards to manage emailed dashboard links.

## Configure a view

Open Dashboard from the sidebar. To change its main view, open Dashboards first
and choose the dashboard you want to use.

Select the dataset and measures, then review the chart and any manual metric
mappings. Industry dashboard names describe a view, not proof that a connector's
schema contains every expected column. Confirm the mapping and units before
interpreting a tile as revenue, cost or conversion performance.

The dataset field combines search and selection. Typing narrows its list; choose
an option to change the dashboard's dataset. Leaving the field without choosing
keeps the existing selection. Clear dataset selection removes it explicitly.

Open Filters for the Date column. In General Business Overview, use Edit
dashboard > Select Metrics for the shared dimension filter. On other
dataset-based dashboards, use the dimension control in Filters or Dataset.
Unique values and Search values narrow a segment. Closing the controls does
not clear the date or dimension choices.

## How do I choose metrics and add a target?

1. Open General Business Overview, choose a dataset, and select Edit dashboard
   > Select Metrics. Check the measures to show in the main chart.
2. For a narrower view, choose a Dimension column and one or more values. For
   example, show Orders and Net sales just for the Downtown location. This
   filters all checked metrics together; it does not draw a separate series
   per location.
3. To show the KPI gauge, choose a Target metric and enter a positive number under
   Metric target. Choose Done editing. Leave Target metric on Choose a metric to
   hide the gauge. This choice is separate
   from the metric checkboxes; the main chart only draws the target line in
   Actual scale when the target metric is among its series.
4. Choose Executive or Performance for the layout. These are two arrangements
   of the dashboard. Compare Groups is a separate way to plot the data, not a
   third layout.

Targets belong to metrics, not individual dimension values. If you set a target
for the same metric in Compare Groups, the target value is shared.

## How do I read the KPI gauge?

In General Business Overview, check the metric name, Current Value and Target
beside the gauge. Current Value is the latest plotted period in the filtered
date range, not the sum of all periods on the chart. For example, with Group by
set to Weekly and Aggregate set to Sum for Orders, compare the most recent
plotted week's order count against a weekly order target. If the date range ends
partway through a week, that last value can be a partial week.

The percentage is the current value divided by the positive target, expressed
as a rounded percentage. For example, 125 orders against a target of 100 is
125%. The needle ends at 100% even when the percentage printed below it is
higher. A gauge labeled No target set has no positive target to compare.

The Recharts update changed how live charts are drawn, not how data is filtered,
aggregated or compared. Shared and printed dashboard views retain their existing
target and chart settings. Change the filters or dates before sharing again if
you want to send different results.

## How do I compare groups on a dashboard?

1. In the sidebar, click Dashboards. Find General Business Overview and click
   Use Dashboard, or Open Dashboard if it is already selected. Under Dataset,
   select the file you want to chart.
2. In the dashboard toolbar, click Filters. Under Date column, select the
   column that contains the dates to plot. Click Filters again to close it.
3. Click Edit dashboard and select Compare Groups. Under Metric to compare,
   select what you want to measure, such as Orders. Under Dimension column,
   select what separates the groups, such as branch. Check the values to
   compare. Each checked value gets its own colour and line or bar.
4. Click Done editing to close the editor and keep the comparison visible.
   In the controls above the chart, set Start date and End date. Under Group by,
   choose a period, such as Weekly, and under Aggregate, choose how to combine
   the records within each period, such as Sum for total orders.
5. Use Chart to choose Line, Bar or Area. Use Actual under Scale for the
   original amounts, or Indexed to compare relative movement. If a group is
   missing, check the date range and dimension selection. Missing values do
   not count as zero.
6. To email a read-only comparison, click Share link, enter Recipients and
   click Send email. For a PDF, choose Save PDF where available.

To practise, open Datasets > Sample datasets > Physical shops and click Add to
workspace beside square-store-daily.csv. In the exercise, use Orders as Metric
to compare, branch as Dimension column and check North Shop and Lake Shop.

For joined data, choose an original dimension from the metric's own source to
split its underlying records. If the dimension is from another source, the
chart groups shared monthly totals only where each month has one known group.
It does not match individual records across sources.

## Date range

All dashboards use Start date and End date instead of an End date plus a Period
selector. A new or reset view normally starts on the same calendar date last
year and ends today, using the browser's local calendar. This is the past year through
today, not January 1 through today. On February 29 the previous-year start is
clamped to February 28. Both boundary dates are included. If that default
window misses all the dataset's recorded dates, the dashboard opens the
available historical range instead.

Choose exact dates for a historical window. Charts, KPI totals, anomaly checks
and newly joined data use the same range; records outside it are excluded. An
empty range does not fall back to all-time totals. Group by and Aggregate still
control the summary of records inside the range. Reset view or Reset range
restores the default range, adjusted for available historical dates when needed.
Saved custom ranges are retained. An empty custom range displays No records in
the selected dates and a Use available dates button when dated records exist.
Older
saved period choices become equivalent explicit dates; retired or invalid
preferences use the one-year default. An obsolete Start-only preference is not
treated as a new custom range. Shared dashboards show the saved dates without
date or grouping controls. Forecasts and Reports have their own date controls.

## Why is my linked entity dataset empty on the dashboard?

From Dashboards, select General Business Overview. Under Dataset, select the
linked history saved from Datasets > Entity Matching. Open Filters and choose
record_date under Date column. Click Edit dashboard > Select Metrics and
select the combined measures you named in Entity Matching, then click Done
editing and close Filters. Each measure includes records from both sources.
To compare stores separately, choose Compare Groups, select one measure under
Metric to compare and source_dataset under Dimension column, then select the
source filenames and click Done editing.

Check Start date and End date above the chart. For the Square and Shopify
product-line samples, the records run from 2025-01-01 to 2025-02-02. If a later
range excludes them, select those dates or click Use available dates. Reset
view also restores the historical range when the default past-year window
has no records. Records without a record_date do not count in time charts.

## Targets, PDFs and sharing

Targets are benchmarks, not proof that increasing a measure is desirable.
Compare the chart, KPI values and coverage within the same filtered window.
Save PDF exports the dashboard view where supported; it is not the same as a
weekly email or a saved report snapshot. Shared links have separate access and
refresh considerations. Do not publish a view until its active workspace,
filters, mappings and intended audience are correct.
