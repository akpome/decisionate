# Connected business examples

Three fictional but coherent small businesses use different combinations of sources. Open Help & Support > Step-by-step product guides > Guides by business and connected tools. Use Datasets > Sample datasets to add the corresponding files. These answers are computed from the examples, not from your account.

Import only files needed for each question; use the fixed dates below. All amounts are CAD major units. These are prepared CSV exports, not raw connector schemas or a promise of provider data availability.

## Shopify + QuickBooks + Stripe + Google Ads

Maple Home sells homewares online. Shopify records net sales; Stripe collects those same sales. QuickBooks cost exports exclude the Stripe fees and Google Ads costs, which are supplied separately.

Open Datasets > Sample datasets > Shopify + QuickBooks + Stripe + Google Ads. Click Add to workspace beside the files named below; wait for Added. Start a new analysis for each question.

- maple-shopify-sales.csv: Daily completed orders and net sales, after refunds/discounts and excluding tax.
- maple-quickbooks-costs.csv: Daily inventory, fulfillment and operating costs, plus their total; no ads or payment fees.
- maple-stripe-payments.csv: Daily net collections and processing fees; net after fees is not a bank payout.
- maple-google-search.csv: Daily performance for the Search campaign only.
- maple-google-shopping.csv: Daily performance for the Shopping campaign only; no overlap with Search.

For your own records: Use completed Shopify sales once. Reconcile Stripe collections/fees separately. Prepare a QuickBooks cost total excluding fees and ads already selected. For Google Ads, use campaign filters or separate non-overlapping campaign exports.

## Which Google Ads campaign returns more recorded sales per dollar?

Use Shopify + QuickBooks + Stripe + Google Ads in Sample datasets. Add: maple-google-search.csv, maple-google-shopping.csv.

1. Business Analysis > Return on spend. Choose Return by channel and Revenue and spending in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Name the first channel Search. Select maple-google-search.csv for both Revenue (conversions_value) and Spending (cost). Click Add channel; name Shopping and repeat with maple-google-shopping.csv.
3. Leave Each sale is credited to one channel using the same tracking method unchecked. For each source, open Dates and filters: use its date column and Daily totals. Confirm the records, then click Compare results.
4. Compare Revenue / 1 CAD for each campaign. Do not count both campaign conversion values as actual store revenue.

Sample answer: Search: CAD 8,125.00 / CAD 1,905.00 = 4.27 per CAD 1 spent. Shopping: CAD 3,835.00 / CAD 1,502.00 = 2.55 per CAD 1 spent.

Next step: Use the higher recorded ratio as a candidate for a controlled campaign test; verify the actual store margin before scaling.

Google's reported conversion value is not independent, deduplicated Shopify sales or profit.

## How much store revenue do we make per dollar of Google Ads spend?

Use Shopify + QuickBooks + Stripe + Google Ads in Sample datasets. Add: maple-shopify-sales.csv, maple-google-search.csv, maple-google-shopping.csv.

1. Business Analysis > Return on spend. Choose Combined return and Revenue and spending in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Revenue dataset: maple-shopify-sales.csv; Revenue column: net_sales. Do not select the Stripe collections or Google conversion values as extra sales.
3. Choose maple-google-search.csv / cost. Click Add spending source, then choose maple-google-shopping.csv / cost. For each source, open Dates and filters: use its date column and Daily totals. Confirm the records, then click Compare results.
4. Read recorded revenue per dollar in the Business row. Modeled revenue breakdown shows full estimated contributions and revenue not attributed to the two expenses. Both campaigns spend every week.

Sample answer: Business: CAD 41,275.00 / CAD 3,407.00 = 12.11 per CAD 1 spent. Model: Search CAD 21,320 (51.7%); Shopping CAD 6,683 (16.2%); not attributed CAD 13,272 (32.2%).

Next step: Track the same 4-week ratio alongside money left after costs; do not allocate Shopify revenue to individual campaigns from this total.

Organic and returning-customer sales are included. This is blended efficiency, not incremental ad return.

## Are Shopify sales leaving money after products, ads and Stripe fees?

Use Shopify + QuickBooks + Stripe + Google Ads in Sample datasets. Add: maple-shopify-sales.csv, maple-quickbooks-costs.csv, maple-stripe-payments.csv, maple-google-search.csv, maple-google-shopping.csv.

1. Business Analysis > Profitability. Choose Revenue and costs in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Revenue: maple-shopify-sales.csv / net_sales. Cost: maple-quickbooks-costs.csv / total_cost (inventory, fulfillment and operating costs combined). Do not add the individual components again.
3. Add cost sources: maple-stripe-payments.csv / processing_cost; maple-google-search.csv / cost; maple-google-shopping.csv / cost. For each source, open Dates and filters: use its date column and Daily totals. Confirm the records, then click Compare results.
4. Read Money left and Margin. Keep actual sales in the revenue column once.

Sample answer: CAD 41,275.00 sales minus CAD 28,269.50 selected costs leaves CAD 13,005.50 (31.51% margin).

Next step: Review whether a small ad test adds enough contribution to pay for its extra ad cost. Reconcile other overhead before treating this as final profit.

The sample costs are non-overlapping; in real QuickBooks records, Stripe fees or ad invoices may already be included.

## Why does the amount after Stripe fees differ from Shopify sales?

Use Shopify + QuickBooks + Stripe + Google Ads in Sample datasets. Add: maple-shopify-sales.csv, maple-stripe-payments.csv.

1. Business Analysis > Performance Insights > Build analysis. Name the report Reconcile sales and Stripe collections.
2. Click Add dataset and choose maple-shopify-sales.csv, Date column date, check net_sales. Add maple-stripe-payments.csv, Date column date; check amount_paid, processing_cost and net_paid_amount.
3. Set Start to 2026-11-16, End to 2026-12-13 and Group results by to weekly. Keep All rows; leave outcome and inputs unassigned.
4. Click Preview analysis. Compare the four metric cards; net after fees = amount paid minus fees.

Sample answer: Shopify recorded CAD 41,275.00 and Stripe collected CAD 41,275.00. Fees of CAD 1,387.50 leave CAD 39,887.50 before payout timing.

Next step: Match payment records to orders and payout statements when reconciling the bank; investigate unmatched collections before treating the gap as lost sales.

Collections are assumed same-day in this exercise. Actual payouts can also differ because of taxes, timing, reserves and refunds.

## Which Google Ads spend could we test to improve Shopify revenue?

Use Shopify + QuickBooks + Stripe + Google Ads in Sample datasets. Add: maple-shopify-sales.csv, maple-google-search.csv, maple-google-shopping.csv.

1. Business Analysis > Performance Insights > Build analysis. Add maple-shopify-sales.csv / net_sales, maple-google-search.csv / cost and maple-google-shopping.csv / cost. For each use date and All rows.
2. Under Outcome / revenue metric to forecast choose Shopify net_sales. Under Input / expense metrics select both cost metrics. Include only spending that could directly affect the outcome.
3. Set Start to 2024-12-16, End to 2026-12-13 and Group results by to weekly. Choose Spearman (rank-based), minimum 30 observations and maximum delay 4 weeks. Leave seasonal adjustment off. Click Preview analysis.
4. Open View forecast details. Modeled revenue breakdown shows each expense's full historical contribution and the remaining revenue, not organic sales. Review Next steps.

Sample answer: Four-week forecast averages CAD 10,651.32 per week. Past sales (103 matched weeks): Search CAD 650,763 (59.5%); Shopping CAD 208,830 (19.1%); not attributed CAD 234,681 (21.4%).

Next step: Test moving CAD 18.00 per week from Shopping (down 4.8%) to Search (up 3.8%). The model estimates CAD 115.85 more weekly sales after the delay; check actual contribution before continuing.

The regression describes predictive evidence, not a causal or transaction-level attribution. The synthetic histories deliberately contain lagged responses.

## Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA)

Cedar Garden sells in one physical shop using Lightspeed Retail. Its Google Ads export contains Search and a separately identified Local inventory campaign. Profile actions are not visits or purchases. QuickBooks costs exclude Google Ads.

Open Datasets > Sample datasets > Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA). Click Add to workspace beside the files named below; wait for Added. Start a new analysis for each question.

- cedar-lightspeed-sales.csv: Daily completed till orders and net sales for the one shop.
- cedar-quickbooks-costs.csv: Daily merchandise, staffing and operating costs, excluding ads.
- cedar-google-profile.csv: Prepared daily profile export: direction requests and call clicks in separate columns (pivoted from metric rows).
- cedar-google-ads.csv: Daily campaign-level spend, impressions and clicks for Search and Local inventory.

For your own records: Use completed Lightspeed sales and QuickBooks costs excluding ads. Filter Profile metric rows to direction requests, or prepare a separate column. Identify LIA from the actual campaign scope; a name alone cannot split a mixed campaign.

## More Google direction requests, but did more people buy in store?

Use Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA) in Sample datasets. Add: cedar-lightspeed-sales.csv, cedar-google-profile.csv.

1. Business Analysis > Performance Insights > Build analysis. Add cedar-lightspeed-sales.csv, use date and orders.
2. Add cedar-google-profile.csv, choose date and directions_clicks. This prepared file has separate columns for profile actions; keep All rows. Do not sum calls and directions.
3. Set Start to 2026-12-07 and End to 2026-12-13. Group results by daily for seven daily points and previous-week totals. Leave outcome and input roles unassigned.
4. Click Preview analysis. Compare orders and profile direction requests with their previous-week values.

Sample answer: Direction requests rose from 90 to 135 (+50.0%). Orders fell from 330 to 310 (down 6.1%). More profile activity did not coincide with more orders.

Next step: Check whether stock availability, hours or in-store conversion could be limiting sales. Review the next week's directions and orders separately before increasing ads.

Direction requests are actions on the profile, not verified visits or unique customers. This comparison does not measure store conversion.

## What is our store revenue per dollar spent on Search and local inventory ads?

Use Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA) in Sample datasets. Add: cedar-lightspeed-sales.csv, cedar-google-ads.csv.

1. Business Analysis > Return on spend. Choose Combined return and Revenue and spending in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Revenue: cedar-lightspeed-sales.csv / net_sales. Use date, Daily totals and All rows.
3. Spending: cedar-google-ads.csv / cost. Use date and Daily totals. Keep All rows to include Search and Local inventory. Confirm the records and click Compare results.
4. Compare recorded store revenue with total ad cost. Do not split store sales across campaigns without separately credited sales.

Sample answer: Business: CAD 51,912.00 / CAD 2,617.00 = 19.84 per CAD 1 spent. Model: Ads CAD 24,729 (47.6%); not attributed CAD 27,183 (52.4%).

Next step: If the local inventory campaign is the only campaign in your account, include just that campaign's spend. For a test, compare changes in store sales and margin, not clicks alone.

The exercise uses a named LIA campaign, not a special LIA connector or proof of ad-driven store visits.

## Is Cedar Garden making enough after stock, staffing and local advertising?

Use Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA) in Sample datasets. Add: cedar-lightspeed-sales.csv, cedar-quickbooks-costs.csv, cedar-google-ads.csv.

1. Business Analysis > Profitability. Choose Revenue and costs in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Revenue: cedar-lightspeed-sales.csv / net_sales. Add cedar-quickbooks-costs.csv / inventory_cost, staffing_cost and operating_cost as separate Cost sources.
3. Click Add cost source and select cedar-google-ads.csv / cost, All rows. For each source, open Dates and filters: use its date column and Daily totals. Confirm the records, then click Compare results.
4. Compare Money left with revenue; do not interpret a high sales-per-ad-dollar ratio as profit.

Sample answer: CAD 51,912.00 sales minus CAD 47,285.00 selected costs leaves CAD 4,627.00 (8.91% margin).

Next step: Compare money left with the owner's required cash and profit targets; review staffing and stock availability before making cuts. Measure the incremental margin from an ad test.

Only the costs listed here are deducted; real accounts may have other expenses, taxes or adjustments.

## Could more local inventory ad spend lead to more Lightspeed orders?

Use Lightspeed + QuickBooks + Google Business Profile + Google Ads (LIA) in Sample datasets. Add: cedar-lightspeed-sales.csv, cedar-google-ads.csv.

1. Business Analysis > Performance Insights > Build analysis. Add cedar-lightspeed-sales.csv / orders and cedar-google-ads.csv / cost, both with date.
2. For the Ads dataset choose campaign_name under Dimension column, then Local inventory only. Assign Lightspeed orders as Outcome / revenue metric to forecast and Google Ads cost as Input / expense metrics.
3. Set Start to 2024-12-16, End to 2026-12-13 and Group results by to weekly. Choose Spearman (rank-based), minimum 30 observations and maximum delay 4 weeks. Leave seasonal adjustment off. Click Preview analysis.
4. Read the forecast and the relationship's strength, delay and timing validation. With one input, the report does not calculate a multi-input attribution split.

Sample answer: Four-week forecast averages 283 orders per week. LIA spend and later orders have r = 0.88, lag 1 week(s). Timing validation: supported.

Next step: The report suggests a 10% LIA spend test, from CAD 447.50 to CAD 492.25 per week. Check anomalous weeks first. Keep other inputs steady, allow one week for the delay, then compare four weeks of orders and margin with an unchanged group.

Profile actions, clicks and orders do not identify which customers visited or purchased because of LIA.

## Square + Xero + Meta Ads

Harbour Studio takes payment through Square. Its daily sales extract and purchase-detail extract describe the same completed sales: never add them together. Xero costs exclude Meta Ads; the separate cash schedule covers future expected payments only.

Open Datasets > Sample datasets > Square + Xero + Meta Ads. Click Add to workspace beside the files named below; wait for Added. Start a new analysis for each question.

- harbour-square-sales.csv: Daily orders and net sales, excluding tax.
- harbour-square-purchases.csv: Completed purchase detail with synthetic customer and order IDs.
- harbour-xero-costs.csv: Daily supplies, staff, payment fees and operating costs, plus their total; no advertising.
- harbour-meta-ads.csv: Daily Meta campaign spend and platform-reported purchase value.
- harbour-xero-cash-schedule.csv: Eight weeks of future expected receipts and bills, not past sales.

For your own records: Use either Square sales totals or purchase detail, not both as revenue. Prepare Xero cost and expected-payment schedules separately. Use Meta's reported conversion value only with its own spend; check account currency before comparing.

## What does Meta report for each dollar spent on studio advertising?

Use Square + Xero + Meta Ads in Sample datasets. Add: harbour-meta-ads.csv.

1. Business Analysis > Return on spend. Choose Return by channel and Both in the same dataset. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Dataset: harbour-meta-ads.csv. Set Revenue column to purchase_revenue, Spending column to spend, Show separate results for to campaign_name.
3. Use date_start, Daily totals and All rows. Leave Each sale is credited to one channel using the same tracking method unchecked; confirm the record checks.
4. Click Compare results. Meta's reported purchase value is not Square's total sales.

Sample answer: Studio appointments: CAD 3,250.00 / CAD 1,036.00 = 3.14 per CAD 1 spent.

Next step: Reconcile purchase tracking with actual Square records; test a small extra amount only after checking the margin on additional appointments.

Reported conversion value depends on tracking and attribution; it is not a verified transaction-by-transaction link.

## How much actual Square revenue do we earn per dollar of Meta spend?

Use Square + Xero + Meta Ads in Sample datasets. Add: harbour-square-sales.csv, harbour-meta-ads.csv.

1. Business Analysis > Return on spend. Choose Combined return and Revenue and spending in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Revenue: harbour-square-sales.csv / net_sales; date and Daily totals. Do not also add the Square purchase-detail file.
3. Spending: harbour-meta-ads.csv / spend; use date_start and Daily totals. Confirm the records and click Compare results.
4. The Business row uses all Square sales, including regular clients, and all Meta advertising expenditure.

Sample answer: Business: CAD 28,445.00 / CAD 1,036.00 = 27.46 per CAD 1 spent. Historical spending does not support a reliable revenue breakdown.

Next step: Compare this metric with the platform-reported ratio, but do not use their difference to infer untracked ad sales. Check contribution after costs.

This is a blended store-level measure; it cannot assign every Square sale to Meta.

## What is left after Xero costs and Meta advertising?

Use Square + Xero + Meta Ads in Sample datasets. Add: harbour-square-sales.csv, harbour-xero-costs.csv, harbour-meta-ads.csv.

1. Business Analysis > Profitability. Choose Revenue and costs in different datasets. Set From to 2026-11-16, To to 2026-12-13, Currency to CAD.
2. Revenue: harbour-square-sales.csv / net_sales. Cost: harbour-xero-costs.csv / total_cost, which already includes supplies, staff, processing fees and overhead.
3. Add harbour-meta-ads.csv / spend as another cost source. Use date_start for Meta and date for other sources; choose Daily totals for all. Confirm and click Compare results.
4. Check the total revenue, total costs and Money left; compare Margin with the return-on-spend report.

Sample answer: CAD 28,445.00 sales minus CAD 19,248.37 selected costs leaves CAD 9,196.63 (32.33% margin).

Next step: Track the additional appointments and direct costs of any new ad offer; compare extra contribution with its advertising cost and staff capacity.

This sample excludes any costs not explicitly named; high revenue per ad dollar alone is not evidence of profitability.

## How many new Square clients come back within 60 days?

Use Square + Xero + Meta Ads in Sample datasets. Add: harbour-square-purchases.csv.

1. Business Analysis > Customer retention. Under Purchase records choose One purchase dataset; select harbour-square-purchases.csv.
2. Choose date as Purchase date column, customer_id as Customer ID column and order_id as Purchase ID column.
3. Set First recorded purchases from to 2024-12-16, History through to 2026-12-13 and Time to buy again to 60 days. Keep All rows.
4. Confirm completed, distinct purchases and click Show results. Compare Customers with enough follow-up, Bought again and Too early to tell.

Sample answer: 2,450 of 3,304 eligible clients bought again (74.2%). Another 287 have not had 60 days to return.

Next step: Try a reminder or rebooking prompt in a randomly chosen group; compare 60-day repeat buying with an unchanged group only after follow-up is complete.

First observed purchase is not necessarily a person's first-ever appointment. The sample IDs contain no personal information.

## Can we pay next week's bills if expected receipts arrive seven days late?

Use Square + Xero + Meta Ads in Sample datasets. Add: harbour-xero-cash-schedule.csv.

1. Business Analysis > Cash flow planning. Choose Both in the same dataset and select harbour-xero-cash-schedule.csv.
2. Set Expected payment date column to expected_payment_date, Expected money in to expected_revenue and Expected money out to expected_expenses.
3. Plan starts 2026-12-14; Plan length 8 weeks; Cash available at the start 3500; Currency CAD. Under Cash buffer and what-if changes enter Minimum cash to keep 1500 and Receipts arrive later 7 days. Leave both percentage adjustments at zero.
4. Confirm records, click Preview cash plan and inspect the first week in Closing cash by week.

Sample answer: Week of Dec 14: scheduled closing cash CAD 4,050.00; with late receipts negative CAD 1,250.00. The delayed case is CAD 2,750.00 below the buffer.

Next step: Bring forward confirmed receipts or arrange a buffer before bills fall due. Review the forecasted shortfall with the owner; do not count future invoices as available cash.

This is a historical practice scenario with fictional opening cash and due dates; it does not check your bank or move money.

## Turn the result into a decision

1. First complete one of this guide's questions and leave its result open. Enter a descriptive report name and click Save report below the results. Keep results you want to revisit.
2. Click Create decision. Enter What will you change?, What result do you want?, Planned start and Review on when available. Include the test cost, success measure and stop condition in the action and expected result.
3. Open Decisions in the sidebar after the test and review its outcome. Compare actual revenue or orders, expense and contribution with the baseline. An observed improvement is not automatically caused by the test.
4. Use current data, not these fixed-date files. In Weekly Reports > Report setup select Performance Insights and other needed analyses. Choose their Saved reports from live data. For Performance Insights you can also leave its saved report unselected and use Add dataset. Preview before saving or scheduling.

The archived sample files do not advance with the calendar. Use current connected or uploaded records for recurring Weekly Reports.
