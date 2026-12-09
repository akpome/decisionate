# Forecast a selected metric

Forecasts estimates future values using observed source history. It is separate
from Business Analysis, which reviews evidence and relationships over historical periods.
A projection is not a commitment that the business will achieve that outcome.

## Generate a forecast

1. Open Forecasts in the sidebar. In Forecast setup, choose a Dataset and a
   Metric you want to project, for example weekly orders.
2. Review Date column beside Dimension column. Select Unique values if the
   forecast should cover a segment rather than all eligible rows.
3. Set Start date and Period for the history to use. Up to 3 years lets the
   forecast use the latest available history within that limit when no start
   date is set. Choose Group by and Aggregate, for example Weekly and Sum for
   weekly orders. These change the historical input, not the length of the
   future projection. Reset range restores the default history controls.
4. Enable Business has seasonal activity when recurring calendar patterns matter.
5. The results load as you change the setup. Review both the observed history
   and the forecast. Check the model basis, validation and warnings before
   using the projection to plan. Use Retry forecast if the request fails.

The forecast uses the selected date field and dimension filter. Dashboard period
defaults do not silently define a forecast's history. A filter can leave too
little history even when the unfiltered dataset looks large.

## How do I test whether my spending split could close a forecast gap?

For a supported sales, revenue or orders forecast, select **Use weekly totals to test a
goal** if you are not already viewing Weekly and Sum. Choose **Week starting**
and enter your **Weekly goal**. For example, if 100 orders are forecast and you
want 120, the gap is 20 orders. It is not a prediction that extra spending will
deliver those orders.

Choose **Test a spending split** for a Monday within the next four weeks.
Budget Allocation opens with the outcome dataset, metric, date column, segment,
week and goal already selected. Check **Records contain** against the source
file, enter a total budget and at least two spending options, confirm the
assumptions, then choose **Preview budget**. Compare both spending estimates
with the goal. Do not add the estimated improvement to the standalone forecast:
they are different models. For a cash balance forecast, choose **Open Cash flow
planning** to test payment dates and bills instead.

## Seasonal support and fallback

Seasonal candidates use a bounded history of up to three years and past-only
validation. Annual patterns need enough preceding cycles and coverage. Trend-only
or non-seasonal fallback can be appropriate when seasonal support is not
established. Read the stated basis rather than assuming the checkbox guarantees
a seasonal model or that a fallback has the same capabilities.

## Quality and unavailable results

If Forecast unavailable says the date column needs a year, its values include
month names or month/day labels without a year. Forecasts cannot infer the real
year from labels such as Jan or 01/15. Choose another date column with years or
update the dataset with the actual dates, for example 2025-01. Retrying unchanged
data will not resolve this validation issue. No year is guessed for you.

Validation errors describe performance on the available held-out history, not a
guaranteed future error bound. Gaps, changing business conditions, source delays
and exceptional events can undermine a forecast. Do not infer promotions or
holidays that were not provided as facts.

An API that does not support a requested seasonal, date or dimension policy
should not silently satisfy it with a different calculation. Preserve the
selection, retry after a confirmed service recovery and escalate persistent
unavailability. Forecasts were not moved into the Reports analysis-worker queue;
healthy report-worker status alone does not verify forecasting.

Retry forecast repeats the request with the current selections after a temporary
failure. Retry dataset load reloads the dataset list when no dataset is selected.
Neither retry changes the selected period or removes a dimension filter.

## How can I estimate future sales for one store or product?

Open Forecasts, choose the dataset and sales metric, and review its Date column.
Use Dimension column and selected Unique values for the store, product or
channel of interest. Select a suitable history range, grouping and aggregation,
then read the projected dates, trend, model basis and warnings. Filtering can
leave less usable history than the full dataset.

The forecast extends the selected metric's historical pattern. It does not
predict the effect of a proposed price, staffing or advertising change. Budget
Allocation handles supported future spending scenarios; Cash flow planning uses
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
