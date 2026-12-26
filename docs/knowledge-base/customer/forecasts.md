# Forecast a selected metric

Open **Business Analysis** in the sidebar and choose **Forecasts** next to
**Performance Insights**. On smaller screens, use **Analysis tool** and select
**Forecasts**. Performance Insights reviews past results. Forecasts uses past
records to estimate what might happen next.
A projection is not a commitment that the business will achieve that outcome.

## Can I include a saved forecast in Weekly Reports?

Yes. Select Save forecast, enter a name and choose Save forecast only. In
Weekly Reports > Report setup, check Forecasts under Analyses to include and
choose your saved forecast under Saved reports. Performance Insights is optional
and does not make projections. Preview and save the weekly setup. Each report
uses updated history without changing the original forecast or including an
attached spending test. See [Weekly Reports](/weekly-reports).

## Generate a forecast

1. Open **Business Analysis > Forecasts**. In Forecast setup, choose a Dataset and a
   Metric you want to project, for example weekly orders.
2. Review Date column beside Dimension column. Select Unique values if the
   forecast should cover a segment rather than all eligible rows.
3. Set Start date and Period for the history to use. Up to 3 years lets the
   forecast use the latest available history within that limit when no start
   date is set. Choose Group by and Aggregate, for example Weekly and Sum for
   weekly orders. These change the historical input, not the length of the
   future projection. Reset range restores the default history controls.
4. Enable Business has seasonal activity when recurring calendar patterns matter.
5. The results load as you change the setup. When Forecast Summary appears,
   click **View forecast chart** at the top of the page, or scroll below
   Forecast Summary and Forecast analysis to **Forecast Trend**. It is a
   section of the same page, not a separate tab. Check the model basis,
   validation and warnings before using the projection to plan.
   If no result appears, check the message below Forecast setup, confirm the
   dataset, metric, date column, filters and history, and use Retry forecast
   if offered. The chart link is only available after a forecast succeeds.

With weekly grouping, the chart shows each week's start date, and the
tooltip shows the full Monday-Sunday range. The solid line extends across
the last recorded week and switches to dashes at the first projected
Monday. The point on that Monday is a forecast for the week ahead.
Missing weeks are left blank.
The forecast can include a week in progress. To start a spending test, choose
a Monday that has not passed in the planning calendar.

At the bottom of **Forecasts**, **Recommended Action** gives a forecast-only
next step. After a spending test finishes, its recommendation replaces the
forecast-only recommendation in the same spot.

The forecast uses the selected date field and dimension filter. Dashboard period
defaults do not silently define a forecast's history. A filter can leave too
little history even when the unfiltered dataset looks large.

## Why are the forecast values in the summary and Next step different?

**Current Value** is what you recorded in the latest period. **Forecast Value**
is the estimate for the last period in the forecast, and **Change** compares
those two values. The repair shop example's latest actual is 96 orders, and
its final forecast is about 93 orders. The summary compares those figures,
regardless of what the intermediate forecast points do.

At the bottom of **Forecasts**, **Recommended Action** gives you a different
comparison: **Next step** names the first forecast period and its estimate.
In the repair shop example, this is about 95 orders. Once that day, week,
month or quarter ends, compare actuals with the forecast for that same period. In a
weekly chart, hover over a point to see its Monday-to-Sunday dates. Do not
compare the first week's actual result with the last week's estimate.

After an extra spending test, **Recommended Action** reflects that test instead.
To review the earlier forecast commentary, expand **Forecast analysis before
the spending test**. The spending model's estimate at usual spending is a
different baseline from the chart forecast. Do not add the test's gain to the chart.

## How do I save and reopen a forecast with its spending test?

1. Open **Business Analysis > Forecasts** and generate the forecast. To include a
   spending test, choose an upcoming week under **Plan your next move**,
   click **Test extra spending**, configure the expense and confirm the
   assumptions, then run **Preview budget**. A
   completed test for the same outcome can be saved even if it found no
   supported spending change.
2. Below **Recommended Action**, click **Save forecast with spending test**
   (or **Save forecast** if you did not run a test). Enter a **Forecast name**,
   then choose **Save forecast and spending test** (or **Save forecast only**).
   The confirmation appears beside the save action. The Saved forecasts
   selector at the top is updated after saving.
3. To reopen it, return to **Business Analysis > Forecasts** in the same workspace. Under
   **Saved forecasts**, select its name. Review the saved forecast setup,
   chart and, if included, **Saved spending test**. **Recommended Action** stays
   at the bottom of the page.
   Opening it does not recalculate the forecast or the test from newer data.
   To rename it, choose **Edit name** beside the Saved forecasts selector,
   enter the new title and choose **Save name**. The forecast and its
   spending test are preserved together.
4. Choose **Back to forecast setup** to run a new forecast. Your saved
   forecast is unchanged. A plan saved separately in **Spending Tests** is
   not an earlier forecast and does not appear in this list.

## How do I test extra spending against a forecast goal?

Start in **Business Analysis > Forecasts > Forecast setup**. Select a dataset, a supported sales,
revenue or orders metric and its date column. Set the history and choose
**Weekly** and **Sum**. Wait until **Forecast Trend** appears and review the
recorded and projected values. If you already have a forecast with a different
grouping, select **Use weekly totals to test a goal** under **Plan your next
move** and wait for the recalculation. Choose **Week starting** below the chart.
You can enter a **Weekly goal** to find an increase estimated to reach it, or leave it
blank. For example, if 100 orders are forecast and you
want 120, the gap is 20 orders. It is not a prediction that extra spending will
deliver those orders.

Below the chart, in **Plan your next move**, choose **Test extra spending**
for a Monday within the next four weeks. The form opens with the outcome dataset,
metric, date column, segment and week already selected. Choose one or more relevant
expenses, then choose **Preview budget** after checking the confirmations.
You do not need to enter a budget. The test changes one expense at a time,
keeping the rest at their usual levels. With a goal, it finds the first increase
between 5% and 20% estimated to meet the goal for each expense. It keeps the
5%, 10% and 20% rows for comparison. Do not add its estimated
gain to the forecast: they are different models. If a test is supported,
**Create Decision** saves the plan and links the decision to it.

The gap above the test uses the selected week when it matches a one-week test
for the same outcome and data selection. To change the goal, close the test,
update **Weekly goal**, and reopen **Test extra spending**. The spending model's
estimate at usual spending is a separate baseline and can differ from the forecast.

After a preview for the forecast's outcome and data selection finishes, read
**Recommended Action** at the bottom of the page. It shows the recommended
spending change and whether it meets any goal you entered. If the evidence does
not support an increase, it shows why to leave spending unchanged. Editing the
setup brings back the forecast-only recommendation until you preview again.

## Where do I test a different split without increasing my budget?

Open **Spending Tests** in the sidebar. Choose **New plan**, set your total
budget and at least two spending options, then select **Preview budget**. If
you started with a forecast, select the same result metric and enter your goal
for the same dates. The tool compares a different mix at the same total budget.
That test is separate from **Test extra spending** in Forecasts.

## How can I tell which expense to increase and by how much?

1. Open **Business Analysis > Forecasts**. Choose the sales, revenue or orders dataset and metric,
   select **Weekly** and **Sum**, then go below the chart to **Plan your next move**.
2. Choose an upcoming **Week starting**, optionally enter your **Weekly goal**, and select
   **Test extra spending**. This tests adding money without cutting another expense.
3. Check **Currency**, the outcome, and the dates. Under **Records contain**, choose
   **Daily totals** or **Complete weekly totals (Monday dates)** for all
   sources. If the sources use different formats, prepare them at the same
   frequency before previewing. For revenue in the
   spending currency, you can enter the share left after variable costs, before
   the expense being tested.
4. Name the expense and select its dataset, spending metric and date column.
   Only include expenses you have a clear reason
   to expect will directly affect the chosen outcome, such as ad spend for
   online orders. Test one expense on its own or use **Add spending
   option** to compare up to six. Include other relevant business influences,
   confirm the assumptions, then choose **Preview budget**. The model needs
   at least 104 complete matching weeks for the outcome and spending records.
5. Read **Each row is a separate test**. Both estimates use the same spending
   model: compare usual spending with raising just one expense. Usual spending
   is the last eight complete weeks' average, scaled to the plan length.
   Read the extra dollars, expected result and estimated gain for 5%, 10%,
   and 20% more per expense. If an increase exceeds the highest weekly amount
   observed, the row has no estimate; it is not silently lowered. If you
   entered a goal, **Compared with goal** marks the **First estimate to meet goal**
   for each expense. It can fall between the standard rows. Read **Assessment**
   before acting: an estimate can reach the goal but fail the evidence checks.
   The model range is for the gain, not a promise about next week's sales.
   Open **Detailed expense breakdown** to see the full modeled contribution
   of each expense and the amount not attributed to the selected expenses. Choose
   **Compare expense breakdown for** to inspect any estimated increase for a
   particular expense alongside usual spending. Each column reconciles to its
   own modeled total. Unsupported rows have no invented breakdown. The
   expense amounts include the full modeled terms, including earlier spending
   effects. The unallocated result reflects trends, seasonality and other
   modeled factors, not verified organic revenue or a result without spending.
   Older saved tests show their original low-spending reference; run a new
   test to obtain the full contributions. The 90% model
   ranges show variation across refits using historical errors. Compare
   each increase against usual spending, not the separate forecast. A test
   can qualify without a full breakdown if another expense does not add
   reliable information in both later test periods.
   Check each expense's timing. If results usually follow two weeks later,
   extra spending in the selected week cannot help that same week's estimate
   in the model. Earlier spending can still contribute. Adjusted correlation
   describes a pattern, not the share of sales. The forecast itself does not
   allocate sales to expenses.
6. Read **Recommended Action** at the bottom of the page. It updates after the preview
   with the expense, extra amount, expected result and what to review, or the
   reason no increase is supported. If a test is suggested, choose **Create
   Decision** in its results, review the extra amount, expected result and
   review date, then confirm. No spending changes automatically.
   If history is weak or no increase passes the checks, keep spending unchanged
   based on this model. Use **Create a decision from this forecast** for a
   manual test instead. Never add the gain to the separate forecast.

Close spending test collapses its setup. Open **Review completed spending test**
to inspect the same results without rerunning. Saving the forecast with its
spending test also preserves each estimated scenario's breakdown; reopening
it does not recalculate the figures. For an older saved test that has only a
usual and suggested breakdown, run a new test to compare all scenarios.

## What do Suggested test and Supported increase mean?

In **Forecasts**, after running **Test extra spending**, read the **Assessment**
column in the results. **Suggested test** is the least expensive supported
increase estimated to reach your goal. With no goal, it is the least expensive
supported increase among 5%, 10% and 20%. **Supported increase** also
passed but was not chosen as the suggested test. These labels mean there is
model evidence for a gain within the observed spending range. If you supplied
a contribution margin, the lower end of the estimated gain at that margin
must exceed the extra cost.
Neither label proves that spending caused the gain.

## What percentage increase in spending could reach my goal?

Enter the result you want under **Weekly goal**. The spending model checks each
expense separately from 5% to 20% in steps of 0.01 percentage points, rounding
spend to cents. In the repair shop sample, 5% more overtime gives about 102
orders and 10% gives about 104. The first estimate to reach **108 orders** is
**17.51%**, or **CA$70.26 extra**. At 20%, the estimate is about 109.

If usual spending already meets the goal, no increase is suggested. If no
supported test reaches the goal, the app will not recommend a smaller increase
that falls short. For example, a goal of 111 orders is beyond this sample's
estimates. The model does not recommend exceeding 20% or spending more per
week than your history supports. The estimate is not a guarantee. Older saved
forecasts may suggest a smaller test that fell short. Run a new test with your
goal to find the first estimated increase that meets it.

If a test would raise spending above the highest observed weekly amount, its
outcome shows **Not estimated** and the assessment explains why. If the model
can make an estimate but the evidence for a gain is weak, read the reason in
**Assessment**; that row is not a recommendation. Review costs and what you
can afford before committing to any real change.

## How do I try the repair shop overtime sample in Forecasts?

Use this example to answer: "Could a little more overtime help us finish 108
repair orders next week?" It uses one expense, not a transfer between budgets.

1. In the sidebar, open **Datasets**. Click **Sample datasets**, open **Planning
   and weekly review**, then click **Add to workspace** beside
   **repair-shop-overtime-weekly.csv**. Use the newly dated copy. Each of its
   144 rows represents one complete week: the Monday date, orders finished and
   the overtime bill in Canadian dollars.
2. Click **Forecasts** beside **Added**, or open **Business Analysis > Forecasts**.
   If a saved forecast is open, select
   **Back to forecast setup**. Under **Dataset** select the repair shop
   file. Under **Metric** select **service orders**. Select **date** as the
   date column, leave all rows selected, leave Start date blank and set Period
   to Up to 3 years. Use **Weekly** and **Sum**, with seasonal activity off.
   Wait for the forecast to load automatically. Review the summary (96 actual
   orders and about 93 in the final forecast week) below setup. Click View
   forecast chart at the top, or scroll below the summary and analysis to
   Forecast Trend. Review validation and Recommended Action as well.
   Under **Plan your next move**, choose next week's Monday and enter **108**
   as the weekly goal. The sample forecast for that week is about 93.9 orders,
   leaving a gap of 14.1. Only then click **Test extra spending**. All subsequent
   steps use the repair shop file and the selected forecast week.
3. Name the plan **Repair shop overtime**, select **CAD**, and keep **1**
   planning week. Set **Records contain**
   to **Complete weekly totals (Monday dates)**. For the outcome, keep
   **service orders** and **date**.
4. Name the first spending option **Overtime**. Select the same repair shop
   dataset, **overtime spend** and **date**. Leave all rows selected; do not
   add a second expense. Check the
   two spending and business-context confirmations and click **Preview budget**.
5. At the usual **CA$401.25** of overtime, the spending model estimates about
   **100 orders**. Compare the rows: **5%** adds **CA$20.06** for about
   **102 orders**; **10%** adds **CA$40.13** for about **104 orders**;
   **20%** adds **CA$80.25** for about **109 orders**. The suggested test is
   **17.51%** more overtime, raising spending from **CA$401.25** to **CA$471.51**
   for an estimated **108 orders**. Look for **First estimate to meet goal**.
6. Read **Recommended Action** below the test. To track the recommended test,
   click **Create Decision**, review the action, expected result and review
   date, then confirm. These are estimates from sample data. Do not add the
   estimated gain to the separate chart forecast.

## How do I create a decision from a forecast?

Open **Business Analysis > Forecasts**, select the dataset and metric, and wait for the forecast.
Below the chart, under **Plan your next move**, choose **Create a decision from
this forecast**. Enter what you will change, the result you want, and when to
review it. If you entered a goal for an upcoming spending-test week, the form
suggests the target and dates; you can edit them. Choose **Create decision**.
You stay on Forecasts and get an **Open decision** link.

The decision keeps the forecasted metric and baseline as evidence. This
workflow is a manual review, useful for changes like staffing or pricing
where the forecast doesn't estimate the effect of that change.

## How can I test a cash scenario alongside my forecast?

Open **Business Analysis** in the sidebar and select **Cash flow planning**.
This tool is separate from Forecasts. Select records with expected
receipts, bills and their payment dates. Enter your actual opening cash and
use **Cash buffer and what-if changes** to test a late payment or a different
amount. Choose **Preview cash plan** and check whether the balance falls below
your minimum. If the result supports an action, choose **Create decision**.
Forecasted sales alone are not cash receipts; they aren't copied into the plan.

## Seasonal support and fallback

Seasonal candidates use a bounded history of up to three years and past-only
validation. Annual patterns need enough preceding cycles and coverage. Trend-only
or non-seasonal fallback can be appropriate when seasonal support is not
established. Read the stated basis rather than assuming the checkbox guarantees
a seasonal model or that a fallback has the same capabilities.

## Quality and unavailable results

No historical validation score guarantees future forecast accuracy. It tells
you how far off the forecast was on past periods set aside for testing. If the
shop changes its hours or a supplier runs out next week, that history may no
longer be a good guide.

If Forecast unavailable says the date column needs a year, its values include
month names or month/day labels without a year. Forecasts cannot infer the real
year from labels such as Jan or 01/15. Choose another date column with years or
update the dataset with the actual dates, for example 2025-01. Retrying unchanged
data will not resolve this validation issue. No year is guessed for you.

Gaps and source delays can also undermine a forecast. Do not infer promotions
or holidays that were not provided as facts.

An API that does not support a requested seasonal, date or dimension policy
should not silently satisfy it with a different calculation. Preserve the
selection, retry after a confirmed service recovery and escalate persistent
unavailability. Forecasts were not moved into the Reports analysis-worker queue;
healthy report-worker status alone does not verify forecasting.

Retry forecast repeats the request with the current selections after a temporary
failure. Retry dataset load reloads the dataset list when no dataset is selected.
Neither retry changes the selected period or removes a dimension filter.

## How can I estimate future sales for one store or product?

Open Business Analysis > Forecasts, choose the dataset and sales metric, and review its Date column.
Use Dimension column and selected Unique values for the store, product or
channel of interest. Select a suitable history range, grouping and aggregation,
then read the projected dates, trend, model basis and warnings. Filtering can
leave less usable history than the full dataset.

The forecast extends the selected metric's historical pattern. It does not
predict the effect of a proposed price, staffing or advertising change.
Spending Tests compares supported spending changes; Cash flow planning uses
expected receipts and payment dates. A sales projection alone is neither a
complete cash plan nor an inventory purchase recommendation. Ask Decisionate
can explain the setup but does not read your sales or produce an account-specific
forecast in chat.

## Can I trust a seasonal forecast for Christmas or a quiet season?

Enable Business has seasonal activity when recurring busy and quiet calendar
periods matter. Forecasts evaluates seasonal candidates against held-out past
data and uses up to three years of history. Enough calendar time alone is not
enough: repeated cycles and adequate observations must support the pattern.
A trend-only fallback can be the honest result when seasonality is unsupported.

The model does not automatically know this year's promotion, closure, stockout
or exceptional holiday demand. Check coverage, validation and the stated model
basis, then use business judgment for events outside that evidence. Historical
validation error is not a guaranteed bound on future sales. The seasonal
checkbox does not force a pattern or guarantee the forecast will be accurate.
