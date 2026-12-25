# Everyday business questions

Nine decisions for a shop or service business. Work through the numbers, then choose a practical next step.

For the illustrated workbook, open Help & Support > Step-by-step product guides > Everyday business questions. Use a practice workspace. Each example uses fictional data, not your account's results.

## The shop felt busier. Did we actually sell more?

1. Open Datasets > Sample datasets > Physical shops. Click Add to workspace beside each file: north-shop-door-counts.csv and lightspeed-x-north-orders.csv. Wait for Added.
2. Open Business Analysis > Performance Insights > Build analysis. Start a New report if needed. Name it North Shop traffic and enter the question above under Business question.
3. Click Add dataset, search for north-shop-door-counts.csv and select it. Under Date column choose date. Check store_visits.
4. Click Add dataset again. Select lightspeed-x-north-orders.csv, choose date and check orders. Leave both files unfiltered.
5. Set Start to 2026-11-23 and End to 2026-11-29. Group results by weekly. Leave the correlation roles unassigned. Click Preview analysis and read the two metric cards and their previous-week values.

Sample answer: Visits rose from 1,000 to 1,200 (+20%). Orders slipped from 447 to 442 (five fewer). More people came through the door, but the till did not record more orders.

Next step: Before buying more foot traffic, ask the team about stockouts or queues that week. Check the next week's orders alongside visits.

A door counter counts entries, not unique shoppers. These two files cannot tell you which visitors bought.

## Which ads brought in more sales for each dollar we spent?

1. Open Datasets > Sample datasets > Online and mixed sales. Click Add to workspace beside sales-by-channel.csv. Wait for Added.
2. Open Business Analysis > Return on spend. Choose Return by channel and Both in the same dataset. Under Dataset, select sales-by-channel.csv.
3. Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD. Use date as the Date column and Daily totals for the records.
4. Choose net_sales for Revenue column and spend for Spending column. Under Show separate results for choose channel, and keep all rows.
5. Check Each sale is credited to one channel using the same tracking method. Check the dates, currency and single-counting confirmation. Click Show results and read Revenue / 1 CAD.

Sample answer: Search returned CAD 4.42 in recorded sales per CAD 1 spent; paid social returned CAD 3.23. For search, CAD 252,061.32 in assigned sales divided by CAD 57,064 in spending gives 4.42.

Next step: Investigate search first for a small test. Check the costs of fulfilling those sales before moving the advertising budget.

This is revenue, not profit or proof the ad caused the sale. Total store sales alone cannot rank channels.

## Should I make room for more repairs or sell more starter kits?

1. Open Datasets > Sample datasets > Money and cash. Click Add to workspace beside quickbooks-product-margin.csv. Wait for Added.
2. Open Business Analysis > Profitability. Choose Both in the same dataset. Under Dataset select quickbooks-product-margin.csv.
3. Set From to 2026-01-01, To to 2026-11-29 and Currency to CAD. Choose date as the Date column and Daily totals for the records.
4. Set Revenue column to net_sales and Cost column to inventory_cost. Click Add another cost and select fulfillment_cost for Cost column 2.
5. Set Show separate results for to product. Keep all rows, confirm the figures and click Show results. Compare money left as well as margin.

Sample answer: Repairs left CAD 156,847 after the two selected costs (60.91% of sales); starter kits left CAD 44,028 (20.69%). For repairs: CAD 257,510 in sales minus CAD 100,663 in costs.

Next step: Check repair labour and technician availability before making room for more bookings. The larger amount makes repairs worth investigating, not automatically expanding.

The sample does not measure profit per technician hour or subtract unselected overhead.

## Can we cover bills if customers pay a week late?

1. Open Datasets > Sample datasets > Money and cash. Click Add to workspace beside xero-cash-schedule.csv. Wait for Added.
2. Open Business Analysis > Cash flow planning. Choose Both in the same dataset. Under Payment schedule dataset select xero-cash-schedule.csv.
3. Choose expected_payment_date for Expected payment date column, expected_revenue for Expected money in and expected_expenses for Expected money out.
4. Set Plan starts to 2026-11-30, Plan length to 8 weeks, Cash available at the start to 2000 and Currency to CAD. Open Cash buffer and what-if changes.
5. Set Minimum cash to keep to 1000, Money in adjustment to 0%, Money out adjustment to 20% and Receipts arrive later to 7 days. Confirm the records, click Preview cash plan and inspect the first week.

Sample answer: As scheduled, CAD 2,000 + 2,600 in - 2,500 out leaves CAD 2,100. With late receipts and higher bills, CAD 2,000 + 0 in - 3,000 out leaves minus CAD 1,000: CAD 2,000 below the buffer.

Next step: Call about the earliest receipts before bills fall due. To isolate late payment alone, click Edit report, set Money out adjustment to 0%, confirm and preview again. The first week closes at minus CAD 500.

Delaying a receipt moves it to a later date; it is not a lost sale. This scenario makes no bank transfer.

## Are enough first-time shoppers coming back within 60 days?

1. Open Datasets > Sample datasets > Customers and sales. Click Add to workspace beside square-customer-purchases.csv. Wait for Added.
2. Open Business Analysis > Customer retention. Under Purchase records choose One purchase dataset. Under Purchase dataset select square-customer-purchases.csv.
3. Choose date for Purchase date column, customer_id for Customer ID column and order_id for Purchase ID column.
4. Set First recorded purchases from to 2025-01-01, History through to 2026-11-29 and Time to buy again to 60 days. Leave the dimension filter on All rows.
5. Confirm that the purchases are complete and not duplicated. Click Show results. Check Too early to tell. Below the table, enter a Report name and click Save report. You can save even when everyone is still waiting.

Sample answer: 111 of 213 buyers with a full 60 days to return bought again (52.11%). Another 20 are too recent to judge. Counting them as lost would make repeat buying look worse.

Next step: Use 52.11% as a starting point, not a pass mark. Try a reminder with one group and compare later groups only after each has had 60 days.

First-time here means first seen in these records. The result does not show whether a reminder would cause a second purchase.

## Should my team follow up on new enquiries or chase old quotes?

1. Open Datasets > Sample datasets > Customers and sales. Click Add to workspace beside hubspot-enquiry-cohorts.csv. Wait for Added.
2. Open Business Analysis > Sales conversion. Under Sales process dataset select hubspot-enquiry-cohorts.csv. Choose date and Daily counts.
3. Set From to 2026-08-01 and To to 2026-09-30. Under Show separate results for choose lead_source. Keep All rows under Dimension column.
4. Name Step 1 Enquiries and choose enquiry_leads as its count. Name Step 2 Quotes and choose quoted_leads. Click Add step, name it Sales and choose closed_orders.
5. Confirm the steps cover the same opportunities with the same follow-up time. Click Show results. Compare the final rate with Previous conversion, then check how many reached each step. Click Save report to keep it.

Sample answer: From August to September, 505 of 1,923 enquiries became sales (26.26%). In June and July, 532 of 1,988 did (26.76%). Conversion fell 0.50 percentage points. The biggest loss came before the quote: only 850 enquiries reached that step.

Next step: Start by reviewing a few enquiries that never received a quote. Check response time and whether the enquiries were a good fit before changing prices.

The counts locate the drop. They do not identify its cause or prove that every missed quote could have become a sale.

## Did we hit both our order target and our sales target last week?

1. Open Datasets > Sample datasets > Planning and weekly review. Click Add to workspace beside weekly-shop-targets.csv. Wait for Added.
2. In Business Analysis > Performance Insights, add the newest weekly-shop-targets copy. Select date, orders and net_sales. Set the four completed weeks ending on the report Sunday. Under Weekly target (optional), enter 300 for orders and 9300 for net sales. Choose At least for both. Name it Weekly shop performance, preview and Save report.
3. Open Weekly Reports > Report setup. Select Performance Insights and choose Weekly shop performance under Saved reports. To change a goal, edit it in Performance Insights, save and select that report again.
4. New weekly setups detect your browser's time zone. For this sample, choose UTC under Reporting timezone. Match Last completed week to the Monday in the dataset name. If they differ, add the latest sample and update the saved report.
5. Click Preview report. In Report preview find Weekly targets and compare each actual with its target. You do not have to save the report or email anyone to do this exercise.

Sample answer: The practice week finished with 380 orders against 300 and CAD 11,780 in net sales against CAD 9,300. Both targets were met: 80 orders and CAD 2,480 above target.

Next step: Review both measures before changing the target. A shop could reach its order goal by discounting and still miss the sales goal.

Previewing does not change delivery settings. Missing days in your own data are not zero-activity days.

## We sold more last week. Why did we keep less money?

1. Open Datasets > Sample datasets > Planning and weekly review. Click Add to workspace beside weekly-shop-economics-history.csv. Wait for Added.
2. Use the latest copy. Set From to the Monday in the name and To to the following Sunday. Choose Both in the same dataset, date, Daily totals and CAD.
3. In Business Analysis > Profitability, keep All records combined under Show separate results for. Choose net_sales as revenue and inventory_cost as cost. Click Add another cost and choose ad_spend. Confirm, click Show results, then Save report.
4. In Business Analysis > Return on spend, select Combined return. Use net_sales for revenue and ad_spend for spending. Confirm, click Show results, then Save report.
5. In Weekly Reports > Report setup, select only Profitability and Return on spend. Choose the two saved setups, use UTC and click Preview report.

Sample answer: Sales rose CAD 899. Inventory cost rose CAD 1,166 and ads cost CAD 650 more. That left CAD 3,450 after these costs, down CAD 917. Sales per ad dollar fell from 6.80 to 5.24.

Next step: Check invoices: cost per box rose from CAD 14 to 16. Check other costs and campaign-level sales before raising or cutting ad spend.

Total sales per ad dollar do not show which ads caused sales. Preview only in a practice workspace.

## Are sales outside our paid channels all organic?

1. Open Datasets > Sample datasets > Planning and weekly review. Click Add to workspace beside each file: attribution-sales.csv and attribution-spend.csv. Wait for Added.
2. Open Business Analysis > Return on spend. Choose Return by channel and Revenue and spending in different datasets. Set CAD. Check both files show the same Monday. Use that Monday for From and the following Sunday for To.
3. Name the first channel Search. Pair paid_search_revenue from the sales file with search_spend from the spend file. Click Add channel. Name it Social and pair paid_social_revenue with social_spend.
4. For this sample check Each sale is credited to one channel using the same tracking method. Click Add business-wide revenue total and choose net_sales from the sales file without a filter.
5. Set date and Daily totals for each source. Confirm the record checks. Click Show results and read Recorded revenue breakdown.

Sample answer: No. Of CAD 12,759 in sales, CAD 3,947 was not credited to Search or Social. The records identify CAD 3,388 as organic search. The other CAD 559 has no known source.

Next step: Check tracking on the unassigned sales. Keep them separate from organic search until you know where they came from.

Combined return uses a model to estimate differences associated with spending. It cannot identify the source of an untracked sale.
