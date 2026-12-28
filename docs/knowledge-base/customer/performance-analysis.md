# Business Analysis tools for growing businesses

## Sales are up. Is profit up too?

Open Business Analysis > Profitability. Higher sales can still leave less
money if your costs rose faster.

1. Connect or upload the records you need: sales revenue, relevant total costs
   from accounting, and marketing spend if you want to include it and it is
   not already in your costs. Use revenue after refunds and discounts, excluding
   tax. Use the same currency and do not count the same cost twice.
2. Choose where the revenue and costs are stored, select the dataset and
   columns for each, and run Show results for the earlier period. Run it
   again for the later period. Compare equally long, complete periods using the
   same definitions, cost columns and filters.
3. Look at Revenue and Money left for both periods. Money left is revenue
   minus the costs you selected. Call it net profit only if you've included all
   relevant costs. Margin is the share of revenue left, not the amount left.
4. If you want to try a change, choose Create decision on the results. Record
   the action, the result you want, and when you will review it. The app does
   not change prices, spending or source records for you.

## How do I find where my money goes further?

Open Business Analysis and pick the tab that answers your question:

1. Which ads earned more revenue per dollar? Choose Return on spend.
   Set the dates and currency, then pick the revenue and spending columns. If
   both figures are in one dataset, choose Channel under Show separate
   results for. If they're in different datasets, add one comparison per
   channel. Choose Show results to see recorded revenue divided by
   spending. For a fair ranking, count each sale under just one channel using
   the same tracking method. Don't give every channel the store's total sales.
2. Which products leave the most money after costs? Choose Profitability.
   Set the dates and currency, then pick revenue and the total cost columns
   without counting any cost twice. When the figures are in one dataset,
   choose Product under Show separate results for. When they're in
   separate datasets, add a comparison for each product using records filtered
   to that product. Choose Show results and look at Money left:
   revenue minus the costs you selected.

Return on spend measures recorded revenue, not profit. Profitability only
subtracts the costs you include.

## How do I use Return on spend?

Open Business Analysis in the sidebar. Select the Return on spend tab along
the top (or choose it in the Analysis tool dropdown on a smaller screen).
Use it to compare revenue recorded for each dollar already spent.

1. Under How do you want to compare revenue and spend?, choose Combined return
   for one overall result or Return by channel for separate results.
2. Set From, To and Currency. Use dates and a currency shared by the selected
   revenue and spend. Answer Where are your revenue and spending figures stored?
3. If Both in the same dataset, choose the Dataset, Revenue column and Spending
   column. With Combined return you can use Add spending column if the file has
   several separate costs. With Return by channel, under Show separate results
   for choose the column that identifies the channel for both amounts.
4. For Revenue and spending in different datasets, choose the Revenue dataset
   and Revenue column, and the Spending dataset and Spending column. With
   Combined return, use Add revenue source and Add spending source to add
   non-overlapping amounts. With Return by channel, enter a Channel name and
   choose that channel's revenue and one spending source. Click Add channel
   to pair a different spending source with that other channel's own revenue.
   Channel 1 is the first pair's default label, not an extra data source.
5. Review Date column and Records contain for each source, and set any filters.
   For a channel comparison, only check Each sale is credited to one channel
   using the same tracking method if that is true for your records. Otherwise,
   returns stay separate without a leading channel. Confirm the dates, currency
   and that revenue excludes refunds, discounts and tax. Do not double-count
   sales or spend within a result.
6. Choose Show results. Read the amount beside each bar in the revenue per
   dollar chart. Bar lengths compare completed results on the same scale; they
   do not show total revenue or spending. Use the table below for those amounts
   and any missing-data warnings. Choose Create decision to record an action right there, or
   Save report to keep the evidence without making a decision.

For example, 300 dollars of revenue divided by 100 dollars of spending gives
3 dollars of revenue per dollar spent. This is revenue return, not profit.
Show separate results for uses the categories already in your records. It does
not determine which channel generated a sale. Combined return includes
only the selected dates and any dimension filter, not the dataset's entire history.
For a fair channel ranking, each sale must be counted once under one channel, with the same tracking method used for every channel. Do not
give every channel the store's entire revenue. For an overall comparison, you
can add online and in-store sales together and divide by the combined Meta Ads
and Google Ads spending. That does not tell you which platform earned the
sales. Independently platform-reported sales must stay in separate comparisons,
with one sales and one spending source in each and no overall winner. Combining
adds the selected totals; it cannot detect the same sale or cost in separate files.

## How do I see revenue not allocated to spending in Return on spend?

- For Return by channel, confirm that each sale is credited once using the
  same tracking method. Select **Add business-wide revenue total**, choose the
  dataset, revenue column, date column and record format, and confirm it covers
  the selected channels and all other sales in the same scope. The Recorded
  revenue breakdown subtracts the selected channels' recorded sales from this
  independent total. A remainder can include other channels, direct sales or
  untracked sales; it is not proven organic revenue. Overlapping platform
  claims, missing records or channel sales exceeding total sales cannot be
  reconciled. Do not use an unfiltered channel's sales as its own independent
  total. If the supplied total cannot be reconciled, including when a channel
  has negative net sales, check the filters and refunds before comparing
  channels. No winner is shown. The recorded return per dollar is unchanged.
- For Combined return, enter actual revenue once and each separate spending
  total. If the dated history supports a validated model, Modeled revenue
  breakdown shows each expense's full fitted revenue contribution, plus
  revenue not attributed to selected expenses (other model terms and unexplained differences). It
  reports the matched reporting periods, not sales assigned to channels.
  The model checks each expense separately. For a delay of two to four days,
  it averages spending two, three and four days before each sales date.
  Adjusted correlation helps choose the timing, not the percentage of sales.
  When the pattern reverses or sales appear to lead spending, check the dates
  and how spending was decided before trying an increase. A missing estimate
  is not zero. By-channel results still use your recorded sales credits.
  Each expense must improve predictions in both later validation periods.
  The 95% model ranges reflect uncertainty in the expense effects for that
  matched spending and those delays. A range crossing zero leaves direction unclear.
  It uses up to three years of history ending no later than the report end;
  What is included shows the model's later-period validation improvement.
  Daily models test positive delays up to seven days; complete weekly records
  can support a separate weekly model up to four weeks if daily evidence is
  insufficient. Monthly totals and unreliable models do not provide a
  breakdown. The overall recorded ratio remains separate and usable.

For practice, select only Paid social from sales-by-channel.csv under Return
by channel, using the channel grouping filter. Use the same file's net_sales
column without a filter as the business-wide total. The unallocated balance
contains the Search campaign sales, not necessarily organic revenue. Selecting
both paid channels accounts for all revenue in this particular sample.

## Is unallocated revenue the same as organic sales?

No. In **Return by channel**, it means recorded sales outside the channels
you selected. Look for a separately tracked organic source in your sales
records. Do not relabel unknown sales as organic.

Try this in **Datasets > Sample datasets > Planning and weekly review**:

1. Add attribution-sales and attribution-spend for one report week. Match
   the Monday in both names. Set From to that Monday and To to the following
   Sunday. Use CAD, date and Daily totals.
2. In **Business Analysis > Return on spend**, choose **Return by channel**
   and **Revenue and spending in different datasets**. Pair paid_search_revenue
   with search_spend. Click **Add channel** to pair paid_social_revenue with
   social_spend. Confirm the single-credit rule for this fictional ledger.
3. Choose **Add business-wide revenue total** and select unfiltered net_sales.
   Confirm the checks and click **Show results**. CAD 12,759 minus CAD 4,678
   for Search and CAD 4,134 for Social leaves CAD 3,947. The sales file records
   CAD 3,388 as organic search and CAD 559 as untracked.
4. Click **New report**, then **Combined return**. Use the same dates, separate
   datasets and daily totals. Select net_sales once and both spending columns
   using **Add spending source**. Confirm and compare. Recorded sales per
   dollar are CAD 8.93. The separate model estimates about CAD 6,807 associated
   with prior spending and CAD 5,952 unallocated.

The model does not read the channel labels. It assigns about CAD 3,121 to
search spending and CAD 3,686 to social spending. The unallocated amount
is roughly CAD 5,782 from other modeled factors plus CAD 170 that the model
did not explain. It is not what the business would necessarily sell without ads.
For the illustrated exercise open **Help & Support > Step-by-step product
guides > Planning and weekly review**.

## How do I use Profitability?

Open Business Analysis in the sidebar. Select the Profitability tab (or choose
it in the Analysis tool dropdown on a smaller screen) to see money left after costs.

1. Set From, To and Currency. Answer Where are your revenue and costs figures stored?
   Choose Both in the same dataset or Revenue and costs in different datasets.
2. Select Revenue column and the relevant Cost column. Add another cost
   includes another non-overlapping total cost. Do not count a total and its
   components twice, or use unit cost as the total cost of all items sold.
3. For one dataset, use Show separate results for to select a product, service
   or location column for individual results. Choose All records combined for
   one overall result within the selected dates and filters. With separate
   datasets, name each comparison and choose its revenue and costs. Use
   Add revenue source and Add cost source to include up to four sources on
   each side. For example, combine in-store and online sales on one side and
   supplier, payroll and advertising costs on the other. Review each source's
   date column, record type and dimension filter.
4. Check the confirmation list: dates and currency match, revenue has refunds,
   discounts and tax removed, and sales and costs are counted once. Choose
   Show results. In Money left after selected costs, a loss extends left
   from zero and a positive result extends right. Read the exact amounts beside
   the bars and check the Margin and Record checks columns in the table below.
5. Choose Create decision on the results to record a price or cost change to test.
   This saves the comparison as evidence; it does not change prices or source data.

Money left is revenue minus the selected costs, not automatically net profit.
Missing overhead, fees and other costs are not invented or allocated for you.

## How do I use Product sales?

Open Business Analysis > Product sales to answer which products sell best
across your locations or website.

1. Under Linked products, choose a saved product match. To set one up, choose
   Match product datasets. Match the same product codes (such as SKUs), select
   each record date, and name a total under Combine totals. Keep Full history
   or choose Custom date range and enter both dates to limit the saved match.
   Choose an
   equivalent column from each dataset, such as quantity and units_sold.
   Confirm the units and that the sources do
   not count the same sale twice. Click Create matched dataset, confirming uncertain
   groups if requested. On the linked dataset choose Compare product sales.
2. Under Rank products by, choose a saved measure, such as Units sold or Net
   sales. Recorded dates by source shows the saved history for each source.
   From and To start with their shared recorded date range (up to three years),
   when available. Adjust the dates or click Use available dates to restore
   the suggestion. Confirm the coverage and check for overlap, then choose
   Show results. Dates entirely outside a source's history block the button.
3. The results rank products by the selected measure and show the combined
   amount and each source's contribution. The Total row sums each column
   across all eligible ranked products. When only the first 50 are shown,
   the Subtotal (shown products) row covers just those rows. Older saved
   comparisons with hidden products show only the subtotal if the full total
   was not saved; rerun to calculate it. Select a product name to see its
   trend and recent source rows. Under Trend source, switch between the combined
   view and an individual source. No record is not the same as zero sales.
4. Choose Save report. Reopen it under Saved reports and use Edit report
   to change dates or rerun it without mapping the columns again.
   If the original sources changed, rebuild the linked history first.

The ranking checks all eligible products and displays the top 50. Products
with incomplete amounts are not ranked; a source with no records in the date
range blocks the comparison. Matching the product does not deduplicate sales.
A shared purchase reference, date and matched product can flag possible overlap;
different references do not prove the records are distinct. A net-sales ranking
is not a profit ranking. Use Profitability to compare money left after costs.

To practise, create a product match from square-product-lines.csv and
shopify-product-lines.csv with sku as the identity, date as the record date,
and a combined total named Units sold using quantity from both sources. Keep
Full history when creating the match. The saved dataset has 64 rows. Under
Product sales, choose that linked dataset and Units sold. Use available dates
sets From to 2025-01-02 and To to 2025-02-01, the period covered by both sources.
Confirm the records and click Show results. The Total row shows 186 units:
110 from Square and 76 from Shopify. The ranking period is narrower than the
saved matched history; it does not change or remove the saved source rows.

## How do I use Customer retention?

Open Business Analysis in the sidebar. Select the Customer retention tab (or
choose it in the Analysis tool dropdown on a smaller screen) to check repeat purchases.

1. Under Purchase records, choose One purchase dataset for the standard view.
   Select a Purchase dataset containing completed purchases, then choose its
   Purchase date column, Customer ID column and Purchase ID column.
2. Set First recorded purchases from and History through. Time to buy again
   gives customers 30, 60 or 90 days to make a second distinct purchase.
3. Apply a dimension filter if you want a particular store or group. Confirm
   the selected records meet the stated requirements.
4. Choose Show results. The bars show repeat-purchase rates for first-purchase
   months with enough follow-up, on a 0% to 100% scale. Read the counts and
   customers marked Too early to tell in the table below.
5. Below the results, enter a **Report name** and choose **Save report**.
   You can save even if all customers are still waiting. If no purchases
   qualify, check the dates and filters before trying again.
6. Once a repeat rate is available, choose Create decision to record a
   follow-up action, such as testing a reminder before the next purchase.

Only customers with the complete follow-up window enter the rate. The first
purchase means first in the available filtered records, not necessarily
first-ever. Compare 30, 60 or 90 days to see how much repeat buying happened
by each cutoff. For example, use those results to choose a reminder timing to
test, then record it as a decision. The retention report does not pick an
optimal send date, send reminders or predict which customers will leave.

## How do I save Customer retention when it is too early to tell?

Try this with **new-shop-purchases.csv** in Datasets > Sample datasets >
Customers and sales. Click **Add to workspace**. The file includes later
purchases, so you can practise both steps now.

1. Open Business Analysis > Customer retention. Choose One purchase dataset
   and select new-shop-purchases.csv. Use **date** for Purchase date column,
   **customer_id** for Customer ID column and **order_id** for Purchase ID column.
2. Set **First recorded purchases from** to 2026-09-01, **History through**
   to 2026-09-10 and **Time to buy again** to 30 days. Confirm the records
   and click **Show results**. All 10 customers are under **Too early to tell**.
   A rate is not yet available. That does not mean 0% returned.
3. Below the table, enter **New shop repeat buyers** under **Report name**.
   Click **Save report**. To return later, choose that name under **Saved reports**.
4. Click **Edit report**, extend **History through** to 2026-10-11 and leave
   the 30-day limit unchanged. Confirm, click **Show results**, then **Save changes**.
   This updates the same report.

Five of ten shoppers returned within 30 days (50%). Six bought again in total.
The purchase on day 30 counts; the one on day 31 does not. With your own
records, check that the later purchases are in the dataset before rerunning.

## Where did customers buy again across sources?

Open Business Analysis > Customer retention. Under Purchase records, choose
Customers matched across sources. Use this when a buyer can shop online first
and return in-store, or visit different locations.

1. Under Linked customers, choose a saved customer match. To create one, use
   Match customer datasets in Entity Matching. Verify shared customer keys and
   dates, then click Create matched dataset and choose Compare repeat purchases on the dataset.
2. Choose the Purchase ID column for every source. This is an order or receipt
   identifier, not the customer ID. Set First recorded purchases from, History
   through, and Time to buy again (30, 60 or 90 days). Confirm the sources cover
   the dates and each completed purchase appears only once across sources.
3. Choose Show results. Check repeat purchases by first purchase source. Where
   customers bought again shows the source of the first repeat purchase within
   the window. Use Save report to reopen the setup or results later.

The report counts purchase lines with the same purchase ID within a source
once. When different sources have the same purchase reference, date, and
matched customer, check for duplicate sales. Only a later date can count as a
repeat in this view. Purchases on the same day in several sources are shown
as ambiguous, not assigned an order. The first purchase is the first one in the
saved history, not necessarily first-ever. Incomplete matching can make repeat
purchases look lower. Results do not display customer identifiers.

## How do I use Sales conversion?

Open Business Analysis in the sidebar. Select the Sales conversion tab (or
choose it in the Analysis tool dropdown on a smaller screen) to find where
potential sales stop progressing.

1. Select a Sales process dataset and Date column, set From and To, and choose
   the Records contain option that describes your counts.
2. Name and order two to five steps, such as Enquiries, Quotes and Sales.
   Choose the Count column for each step. Use Add step or the move controls
   to arrange the process in its actual order.
3. Under Show separate results for, choose a channel, store or other category
   column for individual results, or All records combined for one overall
   result within the selected dates and filters. A dimension filter limits
   which records are included. Confirm the counts describe the same people
   or opportunities, counted once per step under the same follow-up window.
4. Choose Show results. For one complete group, People or opportunities at each
   step shows counts. With multiple groups, Reached the final step shows each
   complete group's percentage from 0% to 100%. Check the counts in the table
   to see where the largest number of people did not continue.
5. Check **Previous conversion** for the immediately preceding period of the
   same length. If earlier records are incomplete, do not treat a missing
   comparison as zero. Use **Save report** to keep the result or Create
   decision to record an improvement to test at the step you identified.

Use counts, not percentages or unrelated totals from different populations.
A drop-off shows where to investigate, not why it happened or how many sales
can definitely be recovered.

## How do I use Cash flow planning?

Open Business Analysis in the sidebar. Select the Cash flow planning tab (or
choose it in the Analysis tool dropdown on a smaller screen) to check expected
cash against upcoming payments.

1. Answer Where are your incoming and outgoing payments stored? Choose Both in
   the same dataset or Incoming and outgoing payments in different datasets.
2. For one dataset, select Payment schedule dataset, Expected payment date
   column, Expected money in and Expected money out. For different datasets,
   select Money in dataset and Money out dataset, and their amount columns. Open Dates and
   filters to choose each source's expected payment date and optional dimension
   filter. Use Add money in source and Add money out source for up to four on each
   side, for example separate card payouts and invoice receipts, or payroll and bills.
3. Set Plan starts, Plan length of 4, 8, 13 or 26 weeks, Currency and
   Cash available at the start.
4. Optionally open Cash buffer and what-if changes to set Minimum cash to keep,
   adjust receipts or costs, or use Receipts arrive later (days) to move the
   selected incoming payments up to 90 days later. It shifts the selected
   receipts together, not an individual invoice. To test a specific late
   payment, use a separate copy of the schedule with only that payment's
   expected date changed.
5. Confirm that the schedules include the receipts and obligations you intend
   to plan. Choose Preview cash plan and review weekly cash, the lowest balance
   and any shortfall against your minimum. The weekly table shows Money in,
   Money out and Closing cash side by side for Original schedule and With
   adjustments. Both start with the same opening cash. Each week's closing
   cash is its starting cash plus money in minus money out. Older saved plans
   keep their closing balances; preview them again to show the original amounts.
6. Choose Create decision on the cash plan to record an action and review date,
   or Save report to keep the scenario without taking action.

Separate sources are totaled into the same planning weeks. Their payment dates
do not have to match, and the records are not joined together. Use the chosen
currency for every source and count each payment once across all datasets.
Older saved plans with one or two datasets continue to work.

This is a scenario from your payment schedule, not a guarantee or bank balance
check. Include relevant bills, wages and other obligations yourself. Weekly
closing balances can miss a shortage inside a week; saving does not move money.

## Which advertising platform gave better value for my money?

For "which channel gave me more bang for my dollar?", open Business Analysis,
then Return on spend. This compares money already spent
with recorded revenue, not a future budget. It is available for any eligible
source, not only Meta, Google or Shopify.

Choose Return by channel and the historical dates and currency. With Both in
the same dataset, choose the revenue and spending columns. Under Show separate
results for, select a channel or campaign column. With Revenue and spending in
different datasets, name each channel and select its own revenue and spending
amounts. A dimension filter can select the channel's sales from a
shared sales dataset. Do not assign the entire store's revenue to every channel.

Daily totals need every date, including explicit zeros for no activity. Monthly
totals need complete months. Individual transactions may be sparse, but you must
confirm the selected period's records are complete. These controls are not time
groupings for a correlation analysis.

Revenue per dollar is total selected revenue divided by total spending. It is
not an average of daily returns, a correlation coefficient, a profit margin or
proof of incremental sales caused by advertising. Refunds and discounts should
already be accounted for in revenue, with tax excluded. All amounts must use
the same currency. Decisionate does not convert currencies here.

Check Each sale is credited to one channel using the same tracking method
only if true. If the figures come from independently reported platform sales,
leave it unchecked. Returns are displayed separately without a leading
channel because the same sale may appear in more than one platform's report.
Total store revenue alone cannot assign a sale to a channel. Combined return
can separately estimate historical revenue differences associated with changes
in spending when the dated records support it. These estimates cannot replace
missing sales records in a channel ranking.
Choose Show results and compare the recorded revenue per dollar across
channels only when the source and coverage checks support a fair comparison.

## Should I use Combined return or Return by channel?

In Business Analysis > Return on spend, the two choices control the result:

- Combined return adds the selected revenue once and divides it by the total
  selected spend. For example, CA$900 in Shopify sales against CA$100 in
  Google spend and CA$200 in Meta spend gives CA$3 in sales per CA$1 spent.
  Without Shopify channel assignments, this is an overall ratio; it does not
  tell you what either platform earned. Do not add overlapping platform-reported
  sales to create a combined total.
- Return by channel divides each channel's sales by that channel's own spend.
  If both amounts share a channel column in one dataset, choose it under
  Show separate results for. Otherwise, name each channel, select its revenue
  and one spending source, and use Add channel for the next one. For the
  sample files, pair paid-social-sales.csv with meta-ads-daily.csv in one row
  and paid-search-sales.csv with google-ads-daily.csv in a second row. Both
  spending files in one row would combine them, so that setup cannot run in
  Return by channel. Never reuse all Shopify sales as the revenue for both.

If each platform reports its own sales, leave the one-channel-per-sale
confirmation unchecked. Decisionate shows the separate ratios without naming
a leading channel. Neither mode shows profit or proves advertising caused the sales.

## What does Channel 1 mean in Return on spend?

**Spend** is the amount paid. A **channel** is where you spent it, such as Meta
Ads or Google Ads. **Channel 1** is the default name for the first pair of
revenue and spending inputs when you choose **Return by channel** and use
separate datasets. You can replace it under **Channel name**. The name labels
the result; it does not assign sales or determine which records are included.

To compare the example Meta and Google channels:

1. In **Datasets > Sample datasets > Online and mixed sales**, click **Add to
   workspace** for paid-social-sales.csv, paid-search-sales.csv,
   meta-ads-daily.csv and google-ads-daily.csv.
2. Open **Business Analysis > Return on spend**. Choose **Return by channel**
   and **Revenue and spending in different datasets**. Set **From** to
   2026-01-01, **To** to 2026-11-29, and **Currency** to CAD for these samples.
3. Under **Channel 1**, set **Channel name** to Meta Ads. Under **Spending
   dataset**, select meta-ads-daily.csv and choose spend under **Spending
   column**. Under **Revenue dataset**, select paid-social-sales.csv and
   choose net sales under **Revenue column**.
4. Click **Add channel** and name it Google Ads. Choose google-ads-daily.csv
   and cost for spending, and paid-search-sales.csv and net sales for revenue.
5. Open **Dates and filters** for each source. Select date_start for the Meta
   spending file and date for the other three files. Choose **Daily totals**
   under **Records contain**. Leave the sample records unfiltered.
6. For these sample sales records, check **Each sale is credited to one
   channel using the same tracking method**. Review and check **I have
   checked the following**, then click **Show results**. The table shows
   two rows: Meta Ads at CA$3.23 and Google Ads at CA$4.42 in recorded revenue
   per CA$1 spent. This is revenue, not profit.

Each channel uses one spending source. **Add channel** adds a new revenue and
spending pair; it does not split your sales automatically. If you only have
total Shopify sales and two ad spend files, use **Combined return** instead.
That gives one overall sales-to-spend ratio, not one return per platform.

## Can Decisionate tell which ads generated sales?

Decisionate can calculate return on ad spend from sales already assigned to a
channel or campaign. It cannot figure out which ad earned a sale from spending
and total store sales alone.

In Business Analysis, open [Return on spend](/business-analysis/returns) and select the recorded revenue and ad
spending for the same channel, dates and currency. For example, CAD 3,000 in
sales assigned to one channel divided by CAD 1,000 spent gives CAD 3 in sales
per CAD 1 spent. That is revenue, not profit.

For a fair comparison, count each order under one channel and use the same
tracking rule for every channel. If you use the ad platforms' own sales figures,
view each return separately: both platforms might claim the same sale. With
only store-wide sales and ad spend, use [Performance Insights](/business-analysis) to see whether they
moved together, not to assign sales to an ad. Attribution gives a channel credit
for a sale; it does not prove that the sale would not have happened without it.

## Can I compare channels with only ad spend and total store revenue?

Not as a fair revenue-per-dollar ranking. The total store revenue does not say
which channel earned each sale, and assigning that total to every channel counts
the same sales more than once. Use Combined return for one store-wide
sales-to-spend ratio without claiming the ads earned those sales. To compare
the platforms, first provide consistently assigned channel
revenue, or keep platform-reported returns separate without declaring a winner.

Combined return and Performance Insights can also show a Modeled revenue
breakdown when spending improves predictions on later dates. Check the
matched spending, delays and 95% model ranges. This is not a ranking of
sales per dollar. A higher correlation does not prove one platform caused
more sales.
Spending Tests is for testing future spending choices; it is not a substitute for
measuring the return on past spending. Ask Decisionate can explain these choices,
but cannot determine your winning channel from chat or inspect your account.

## Which products or services leave the most money?

Open Business Analysis, then Profitability. Select recorded revenue and one or
more non-overlapping total cost columns. Under Show separate results for, choose
a product, service, customer or location column to see each one's result, or
All records combined for one overall result. Unit costs must first be converted into the
correct total cost for the recorded quantities. Do not include both a total cost
and its component costs.

Choose Show results. Money left is revenue minus the selected costs. Margin is that amount divided
by positive revenue, expressed as a percentage. Neither is presented as net
profit unless all relevant costs have actually been included. Costs such as
delivery, payment fees or advertising are not automatically invented or allocated.
Negative results remain visible. The leading group is based on money left,
not automatically the highest margin or highest sales.

## Preview, evidence and decisions

In Return on spend and Profitability, **Show results** previews the dates
you choose. Neither automatically compares two periods. To see the last completed
week beside the previous week, save the report and select it in Weekly Reports.
Save report is available only after at least one complete result. Saved reports remain
historical snapshots; changing a selection requires another preview and
confirmation. Repeated saves of one preview do not create duplicate records.
If the connection drops, the page first tries to reconnect. If it offers
Resume preview, use that to retrieve the same job without re-entering your setup.
Create decision is available directly on a preview with at least one complete
result. Enter what you will do, the result you expect and when you will review
it. Submitting saves the comparison as evidence if needed, and Open decision
links to the new record without requiring you to leave the result. It does not change
advertising budgets or product prices. Deleting a comparison keeps its decision.

## How do I track a combined financial outcome?

For Return on spend, Profitability and Cash flow planning, choose an Outcome
metric when creating the decision or later in Decision Details. Choose one
column used in the analysis, or track a combined result: revenue per dollar
spent, money left after selected costs, or actual net cash flow. For actual net
cash flow, confirm the sources record completed payments and receipts, not
forecasts or unpaid invoices. What-if delays, adjustments and opening cash are
not included in actual net cash flow. Grouped comparisons can use their source
columns; combined tracking is available for named comparisons without grouping.

Set the planned start date and a later review date for a combined result. The
review uses fresh data with the original columns and filters. It compares the
period starting on the planned start date and ending the day before review with
an equal earlier period. With monthly totals, use the first of a month for both
dates and compare the same number of full months. Missing or incompatible records
do not count as zero. Review results in the decision or choose Compare before
and after to check again. This shows what changed, not what caused it.

## Reading the financial results

Missing dates or amounts, incompatible currencies, unavailable columns and
zero spending have explicit notes. Missing costs are not treated as zero.
Incomplete comparisons do not declare an overall winner. The chosen date
window applies to both spending and revenue; later sales outside that window
are not counted. The recorded ratio does not shift sales by a lag. The
separate modeled breakdown can use spending from before the selected window
to explain sales inside it.

Use Performance Insights for trends and relationships and Spending Tests for
future spending choices. Open Business Impact in the sidebar to assess an
actual recorded change. Weekly Reports is unchanged by saving a comparison.
Customer retention, Sales conversion and Cash flow planning use the same
preview, save and decision workflow. These five tools remain within Business
Analysis. On smaller screens, use the Analysis tool selector.

## How do I reopen, change or delete a saved comparison?

Open the same tool in Business Analysis. Once there is history, choose a report
from Saved reports. Search by name if needed; Load more shows additional records.
Each tool has its own list. Saving Return on spend does not replace a cash plan
or the workspace's current weekly report.

A name-only change does not require a new preview. Open the saved report,
choose Edit name, enter the replacement name and choose Save name. The saved
report and its linked decision keep the same identity and calculated results.

A saved comparison is a snapshot. Choose Edit report to change the inputs,
confirm the records again, and run another preview. The original comparison stays
selected. Enter a Report name below the preview or keep the suggested name.
Choose Save changes to replace its results while keeping its linked decision.
Choose New report to start a separate analysis, then Save report below the
results to keep it. When a comparison already has a linked decision,
use Open decision. Otherwise a supported preview can offer Create decision.
The delete button removes the saved comparison after confirmation when your role
allows it. Linked decisions are kept. Saving never changes the original dataset.

## Are customers coming back?

Choose Customer retention, a purchase dataset, its purchase-date column, a
stable customer ID and a unique purchase ID. A dimension filter can select a
store or another group. Include only completed purchases, excluding cancelled
purchases and duplicate exports. Multiple lines belonging to one purchase ID
count as one purchase; conflicting customers or dates for that ID are rejected.

First recorded purchases from sets the earliest first-observed purchase to
include. History through sets the last date to consider. Time to buy again
gives each customer 30, 60 or 90 days to make a second distinct purchase.
Only customers with the full follow-up window are included in the rate. Newer
customers are shown as Too early to tell, not lost. Follow-up cannot extend
beyond the last available purchase date, the selected end date or today.

Choose **Show results**. Under the results, enter a **Report name** and click
**Save report**. If every customer is still waiting, you can save the setup
and run it again when you have more purchase history. A missing rate is not
a zero. If no purchases qualify, check the dates and purchase IDs first.

The result compares first-purchase months and shows how many customers bought
again within the same window. It uses the first purchase in the available,
filtered records, not necessarily a person's first-ever purchase. A customer
who did not return within the window is not automatically lost. This tool
measures repeat purchases, not subscription cancellations. Customer IDs and
individual purchase IDs are not included in results or decision evidence.

## Where are potential sales being lost?

Open Business Analysis > Sales conversion. Choose one dataset containing
counts for the same group of people or sales opportunities. Name and order two to
five steps, for example Enquiries, Quotes and Sales. Choose each step's count,
the dates, and optionally compare a dimension such as channel or location.
Daily and monthly counts need complete dates or full months respectively.
One count per group accepts separate cohort summaries with confirmed coverage.

Each person or opportunity must be counted once at each step, under the same
follow-up window. Independent counts of sessions, orders and customers do not
automatically describe the same group. Decisionate does not link individual
customers across systems in this tool. Confirm that the chosen counts belong
together; a later step exceeding an earlier step is flagged, not forced into
a percentage. Rates, money amounts, negative and fractional counts are rejected.

Choose Show results. The result shows the share reaching the final step and where the largest
number did not continue. Across groups, the overall rate uses total final-step
counts divided by total first-step counts, not an average of group percentages.
A drop-off identifies where to investigate, not its cause or a guaranteed
number of recoverable sales. Incomplete groups do not produce an overall conclusion.

### How does the sales conversion comparison work?

Choose **Show results**. The previous period ends the day before your From
date. It covers the same number of days, or the same number of whole calendar
months for monthly counts. The same steps and filters apply. **Previous
conversion** shows the rate for the same group. A move from 20% to 25% is an
increase of 5 percentage points. If earlier records are missing or invalid,
the current result stays visible and the report explains why it cannot compare.

Try hubspot-enquiry-cohorts.csv for August 1 to September 30, 2026 with
enquiry_leads, quoted_leads and closed_orders. Of 1,923 enquiries, 505 became
sales (26.26%), compared with 532 of 1,988 (26.76%) from June 1 to July 31.
Check how many enquiries got quotes before changing the offer.

## When might cash run short?

Choose Cash flow planning and either one combined payment schedule or separate
incoming and outgoing datasets. Choose the expected payment dates, amount columns
and any dimension filter for each source. Use a single currency. Different
datasets can use the same amount column name; they do not need matching dates.
Enter cash available before the plan begins, its start date and a length of
4, 8, 13 or 26 weeks. Each plan week is seven days from the selected start.
The schedule must include the actual cash receipts and obligations being planned,
not merely booked revenue or accounting profit. Explicit zeros are needed when
a row has no receipt or no payment; missing amounts are not guessed.

Cash buffer and what-if changes is optional. Minimum cash to keep sets the
warning level. Money in adjustment and Money out adjustment change selected
receipts and payments by a percentage, without changing source data. Receipts
arrive later shifts expected collection dates by the chosen number of days.
Collections moved past the plan's last date are excluded from the plan, not
counted as cash already received.

Weekly closing cash equals opening cash plus expected receipts minus expected
payments. The result shows the adjusted plan against the original schedule,
ending cash, the lowest planned balance including opening cash, and any gap
below the chosen minimum. Empty weeks mean no payments in the confirmed schedule.
A completely empty plan cannot produce a reassuring cash plan. One source may
have no payments in the plan dates while the other does; missing amounts in a
scheduled payment are still flagged rather than treated as zero.

This is a payment-schedule scenario, not an automated statistical cash forecast
or a guarantee. It only includes the selected obligations; tax, payroll, debt,
inventory and other payments must be included in the schedule when relevant.
Week-end balances can miss a shortfall within a week. No money is moved and no
payment date is changed by previewing or saving a plan.

## Does a return of 3 mean I made 3 dollars of profit?

No. In Return on spend, 3 means three dollars of recorded revenue for each
dollar spent. For example, 300 dollars of assigned sales divided by 100 dollars
of advertising is a return of 3. That leaves product costs, fulfilment, fees and
other expenses uncounted. It does not mean three dollars of profit or three
dollars of extra sales caused by the advertising.

Use Profitability to subtract the relevant, non-overlapping total costs. A
high-return channel can still leave little money after those costs. To assess
whether an implemented change helped, use Business impact only when the decision
and comparison satisfy its evidence requirements. Ask Decisionate explains the
calculation; it cannot tell you your actual return without an account analysis.

## Why is there no winning channel or return figure?

Combined return shows one number, not a leading channel. In Return by channel,
Decisionate withholds a leading channel when comparisons are incomplete or you
cannot confirm that sales were credited once under the same tracking rule.
Zero spending does not produce an
infinite return. Missing revenue, missing spending, gaps in daily totals, partial
months or incompatible currencies need resolving before a fair comparison.

Use the same dates and a consistent sales-assignment rule for every channel.
Do not convert missing amounts into zero unless the source actually records no
activity. Daily totals, monthly totals and individual transactions have different
coverage requirements; choose the option that describes the records, not the one
that removes a warning. Later sales outside the chosen window are not counted
automatically. A useful comparison may require better source records, not a
different chart or a lower evidence threshold.

## Why can a high-margin product leave less money?

Profitability shows both money left and margin. For illustration, 100 dollars
of revenue with 20 dollars left has a 20% margin. Another product with 1,000
dollars of revenue and 100 dollars left has a 10% margin but leaves more money
in total. The leading group is based on money left, not the margin percentage.

Under Show separate results for, select a product, service or location column.
Use the same dates, currency and cost definitions for each result. Include total
costs for the quantities sold, not a unit price used
as a total. Shared overhead is not allocated automatically. If it is missing,
describe the result as money left after selected costs, not final net profit.
This comparison does not determine the best selling price, stock order or
product assortment, and it cannot promise that dropping an item raises profit.

## Can retention tell me which customers will leave or their lifetime value?

Customer retention measures observed repeat purchases, not an individual's
likelihood of leaving, subscription churn or predicted lifetime value. It shows
whether customers made another distinct purchase within the same 30, 60 or
90-day window. Recent customers without that much follow-up are too early to
tell, not lost. Changing the window changes the question being measured.

Use stable customer and purchase identifiers in completed-purchase records.
Monthly totals alone cannot reveal who returned. Multiple product lines for one
purchase do not count as repeat visits. Filtering to a store or product changes
the observed purchase history: a purchase elsewhere may no longer count.
The first purchase in the available records is not necessarily the first-ever
purchase. Use the results to choose a follow-up test; the tool does not contact
customers or reveal their individual identifiers in the result.

## Can I combine advertising clicks and store orders into a sales funnel?

Not simply by dividing unrelated totals. Sales conversion needs one dataset
with two to five ordered count columns describing the same people or sales
opportunities, counted once at each step under the same follow-up window.
For example, 100 eligible enquiries, 40 quotes and 10 sales gives a 10% overall
conversion rate for that group. It does not show why the other enquiries stopped.

Clicks, sessions, customers and orders can describe different populations or
repeat events. Prepare comparable counts first; the tool does not match people
across platforms. Percentages are not valid count inputs. A later step greater
than an earlier step signals a definition or data problem. The biggest numerical
drop-off suggests where to investigate, not a proven cause or a guaranteed
number of sales that can be recovered.

## Can a profitable business still run out of cash?

Yes. Profitability compares recorded revenue and selected costs; Cash flow
planning follows expected payment dates and cash available at the start. A sale
recorded today may not be paid until next month, while wages or suppliers are
due sooner. Profit and available bank cash therefore answer different questions.

For cash planning, include expected receipts and obligations in one combined
payment schedule or separate incoming and outgoing datasets, including payroll, suppliers, tax and debt payments where
relevant. Enter starting cash and a minimum buffer. Review the lowest planned
balance as well as ending cash. The calculation does not connect to a bank to
verify that balance, automatically discover bills, arrange credit or move money.
Weekly closing cash can also miss a shortfall inside a week.

## What if customers pay late or expenses rise?

Open Business Analysis > Cash flow planning. Enter the cash available at the
start and select the dates and amounts of expected receipts and payments. Then
open Cash buffer and what-if changes. Receipts arrive later shifts expected
money-in dates by up to 90 days. Money in adjustment and
Money out adjustment change the selected amounts by a percentage; Minimum cash
to keep sets the warning level. Compare the adjusted plan with the original
payment schedule. Use 4, 8, 13 or 26 weeks, in one currency.

For example, a payment pushed beyond the plan's last day no longer counts as
cash received during that plan. This is a scenario, not a prediction of which
customer will pay late. The controls do not change source records, invoice due
dates or payment instructions. Include all relevant obligations before drawing
conclusions; a missing payment is not automatically zero.
